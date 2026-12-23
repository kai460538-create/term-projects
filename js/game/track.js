// track.js —— 关卡构建与查询
//
// 一次构建把整个关卡烘成：
//   mesh      —— 全部静态几何合并后的单个网格（一次 draw call）
//   solids    —— 世界空间的 AABB 碰撞盒
//   floors    —— 世界空间的地板矩形（判断「有没有踩空」）
//   pickups   —— 收集物世界坐标
//   segments  —— 每个图案的入口矩阵与累计距离（球的定位、相机的朝向都查这里）
//
// 关键点：图案之间的变换是「累积」出来的，第 N 段的朝向取决于前 N−1 次转向。
// 这正是教材 Ch9 场景图与矩阵栈在本项目里不可回避的原因。

(function (RS) {
    "use strict";

    function transformPoint(m, x, y, z) {
        return [
            m[0] * x + m[4] * y + m[8] * z + m[12],
            m[1] * x + m[5] * y + m[9] * z + m[13],
            m[2] * x + m[6] * y + m[10] * z + m[14]
        ];
    }

    /** 局部 AABB → 世界 AABB。只支持绕 Y 轴 90° 的整数倍旋转，此时轴对齐性保持。 */
    function transformAabb(box, m) {
        const xs = [], ys = [], zs = [];
        for (let i = 0; i < 8; i++) {
            const x = (i & 1) ? box.x1 : box.x0;
            const y = (i & 2) ? box.y1 : box.y0;
            const z = (i & 4) ? box.z1 : box.z0;
            const p = transformPoint(m, x, y, z);
            xs.push(p[0]); ys.push(p[1]); zs.push(p[2]);
        }
        return {
            x0: Math.min.apply(null, xs), x1: Math.max.apply(null, xs),
            y0: Math.min.apply(null, ys), y1: Math.max.apply(null, ys),
            z0: Math.min.apply(null, zs), z1: Math.max.apply(null, zs)
        };
    }

    /** 局部地板矩形 → 世界矩形（取四个角点的包围盒）。 */
    function transformRect(rect, m) {
        const pts = [
            transformPoint(m, rect.x0, 0, rect.z0),
            transformPoint(m, rect.x1, 0, rect.z0),
            transformPoint(m, rect.x0, 0, rect.z1),
            transformPoint(m, rect.x1, 0, rect.z1)
        ];
        return {
            x0: Math.min(pts[0][0], pts[1][0], pts[2][0], pts[3][0]),
            x1: Math.max(pts[0][0], pts[1][0], pts[2][0], pts[3][0]),
            z0: Math.min(pts[0][2], pts[1][2], pts[2][2], pts[3][2]),
            z1: Math.max(pts[0][2], pts[1][2], pts[2][2], pts[3][2])
        };
    }

    /** 备用的重生点长度：落点之后这么多米内必须既没有动态障碍、也没有静态实体。 */
    const CHECK_CLEAR_LEN = 9.5;

    /**
     * 拐角轨迹补正的长度：弯道段最后这么多米内把球的落点从旧朝向混到新朝向。
     * 取 2.6 米是因为枢轴前后各有 2 米是拐角方块，混进这个范围内球不会离开甲板；
     * 时间上 9 m/s 时约 0.29 秒、13 m/s（加速带）时约 0.2 秒，读起来是「甩过去」而不是「跳过去」。
     */
    const BEND_LEN = 2.6;

    /**
     * 落点能不能当重生点（图案没声明 checkpointSafe 时的备用判定）。
     *
     * @param {number} off 相对段起点的前移量。转弯后的第一段要往前挪几米，
     *                     否则标志正好压在拐角方块里，重生点也贴着转角口。
     *
     * 四个条件：
     *   1. 落点踩在静态实地上（前后各 0.8 米都是），断层段、纯幻影段直接排除；
     *   2. 落点没压会消失 / 会平移的地面上（按球半径放宽，边缘蹭到也不算）；
     *   3. 落点后 9.5 米内没有动态障碍；
     *   4. 落点后 9.5 米内没有静态实体 —— 单侧封堵那种墙就在段内 9 米处，
     *      重生在它脚下等于「一睁眼就要躲」，不如不给这个点。
     * 按 9 m/s 算，9.5 米刚好过 1 秒，够把手放回键盘。
     *
     * 注意 PatternContext.floors 里 z0 是远端、z1 是近端（图案起点在 z = 0），
     * 所以落点坐标写成 z = -off。
     */
    function startIsClear(ctx, off) {
        const z = -off;
        const R = 0.4;                       // 球半径：边缘蹭到也算压上

        let solid = false;
        for (let i = 0; i < ctx.floors.length; i++) {
            const f = ctx.floors[i];
            // 落点本身必须踩实，前方 0.6 米也要是实地。
            // 不要求落点「后方」也有板：段起点 z = 0 正好是段与段的接缝，
            // 后面那半米属于上一段，这一段的 floors 里当然没有。
            if (f.x0 <= 0 && f.x1 >= 0 && f.z0 <= z - 0.6 && f.z1 >= z) { solid = true; break; }
        }
        if (!solid) return false;

        for (let i = 0; i < ctx.phantomTiles.length; i++) {
            const p = ctx.phantomTiles[i];
            if (Math.abs(p.x) < p.w / 2 + R && Math.abs(z - p.z) < p.d / 2 + R) return false;
        }
        for (let i = 0; i < ctx.slideTiles.length; i++) {
            const s = ctx.slideTiles[i];
            // 会平移：把摆动幅度也算进去，免得重生在它「刚扫过来」的落点上
            if (Math.abs(s.x) < s.w / 2 + R + s.amp && Math.abs(z - s.z) < s.d / 2 + R) return false;
        }
        for (let i = 0; i < ctx.movers.length; i++) {
            if (z - ctx.movers[i].z < CHECK_CLEAR_LEN) return false;
        }
        for (let i = 0; i < ctx.solids.length; i++) {
            // 落点落在实体内部时差值取负，一样会被这条挡掉
            if (z - ctx.solids[i].z1 < CHECK_CLEAR_LEN) return false;
        }
        return true;
    }

    function Track() {
        this.mesh = null;
        this.solids = [];
        this.floors = [];
        this.pickups = [];
        this.segments = [];
        this.totalLength = 0;
        this.checkpoints = [];
        this.phantomFloors = [];     // 会周期性消失的地面：up = 当前这帧站得住
        this.slideFloors = [];       // 会横向平移的地面：cur = 当前位移，delta = 本帧增量
        this.theme = null;
    }

    /**
     * 构建关卡。
     * @param {object} level  { id, name, edgeColor, patterns:[{id, params}] }
     * @param {object} theme
     * @param {Array}  edgeColor 覆盖边条色（玩家装备的光边）；不传就按关卡自己的那一色
     */
    Track.build = function (level, theme, edgeColor) {
        const track = new Track();
        track.theme = theme;
        track.movers = [];
        track.zones = [];
        edgeColor = edgeColor || level.edgeColor || theme.edgeColor;

        const builder = new RS.GeoBuilder();
        let world = mat4();
        let heading = 0;          // 度，正为右转
        let dist = 0;
        let lastCheckpointSeg = -99;
        let prevTurn = false;     // 上一段是不是转弯：转弯后的第一段不当重生点
        let prevTurnDir = 0;      // 上一段的转向（度）：决定拐角压住哪一侧路沿

        level.patterns.forEach(function (entry, index) {
            const pat = RS.Patterns.get(entry.id);
            // 转弯后的第一段：被拐角方块压住的那一侧路沿让出前 2 米（那 2 米是接缝，不是边缘）
            const ctx = new RS.PatternContext({
                theme: theme, edgeColor: edgeColor, dist: dist,
                entryGap: prevTurn ? 1.9 : 0,
                entryGapSide: prevTurnDir > 0 ? 1 : -1
            });
            pat.build(ctx, entry.params || {});
            builder.merge(ctx.builder.build(), world);

            ctx.solids.forEach(function (s) { track.solids.push(transformAabb(s, world)); });
            ctx.floors.forEach(function (f) { track.floors.push(transformRect(f, world)); });

            // 地形类的两块：矩形搬到世界空间，同时把「局部 X 轴」在世界里的方向也算出来，
            // 这样移动地板在转过 90° 的段里也不会朝错方向。
            const axisW = transformPoint(world, 1, 0, 0);
            const originW = transformPoint(world, 0, 0, 0);
            const ax = axisW[0] - originW[0], az = axisW[2] - originW[2];

            ctx.phantomTiles.forEach(function (p) {
                const r = transformRect({ x0: p.x - p.w / 2, x1: p.x + p.w / 2,
                    z0: p.z + p.d / 2, z1: p.z - p.d / 2 }, world);
                track.phantomFloors.push({
                    base: r, period: p.period, phase: p.phase, duty: p.duty,
                    up: true, sink: 0
                });
            });
            ctx.slideTiles.forEach(function (s) {
                const r = transformRect({ x0: s.x - s.w / 2, x1: s.x + s.w / 2,
                    z0: s.z + s.d / 2, z1: s.z - s.d / 2 }, world);
                track.slideFloors.push({
                    base: r, amp: s.amp, period: s.period, phase: s.phase,
                    ax: ax, az: az, cur: 0, delta: 0
                });
            });
            ctx.pickups.forEach(function (p) {
                const w = transformPoint(world, p.x, p.y, p.z);
                track.pickups.push({
                    x: w[0], y: w[1], z: w[2],
                    core: !!p.core,
                    value: p.value || 1,
                    taken: false
                });
            });
            ctx.movers.forEach(function (m) {
                track.movers.push({
                    type: m.type,
                    anchor: mult(world, translate(m.x, 0, m.z)),
                    params: m.params
                });
            });
            ctx.zones.forEach(function (z) {
                track.zones.push({
                    kind: z.kind,
                    r: transformRect(z.r, world)
                });
            });

            track.segments.push({
                index: index,
                id: pat.id,
                entry: world,
                heading: heading * Math.PI / 180,
                startDist: dist,
                length: pat.length,
                width: pat.width,
                // 转向角（度）：旁生结构要避开拐角，护轨要在这里接圆弧
                turn: pat.turn || 0,
                // 转向角（弧度）+ 这一个弯的旋转矩阵：positionAt 要用它们在拐角处
                // 把「旧方向走到底」和「新方向从枢轴起」两个位置插值成一条斜线。
                turnRad: (pat.turn || 0) * Math.PI / 180,
                turnMat: pat.turn ? rotate(-pat.turn, 0, 1, 0) : null,
                checkpointSafe: !!pat.checkpointSafe
            });

            // 检查点：优先放在「无动态障碍的直线段」边界，避免重生瞬间被障碍撞死。
            // 间隔取 2 而不是更大，是为了让失败一次的代价控制在 30 米左右 —— 演示时
            // 观众不必看玩家把同一条直道重跑三遍。
            //
            // 只看 checkpointSafe 会留下大空洞：正式关 226–400 米这一段全是动态障碍图案，
            // 一个声明都没有，死一次要退回 174 米。所以再加一条退路 ——
            // 起点后面 9.5 米确实是干净实地面（没有会动的地面、没有障碍）也允许落点。
            //
            // 转弯后的第一段：重生点和标志都往前挪 8 米，不然它们正好落在拐角方块里，
            // 既难看又容易和转角边缘的发光条叠在一起。
            const cpOff = prevTurn ? Math.min(8.0, Math.max(0, pat.length - 6)) : 0;
            // 间隔可以按关收放：五章这种一段接一段的连招关，2 段一次会让重生点密到像打卡，
            // 4 段一次又太长；关卡自己声明 checkpointEvery 就能单独调。
            const cpEvery = level.checkpointEvery || 2;

            // 无尽模式没有重生这回事（死了直接结算），level.noCheckpoints 会把这一步整个跳过，
            // 免得每块跑道头上都多出一根没用的白桩。
            if (!level.noCheckpoints && !pat.turn && index - lastCheckpointSeg >= cpEvery &&
                (pat.checkpointSafe || startIsClear(ctx, cpOff))) {
                track.checkpoints.push({
                    dist: dist + cpOff, x: 0, heading: heading * Math.PI / 180
                });
                lastCheckpointSeg = index;

                // 存档点的视觉标志：横跨跑道的一道白线 + 两侧一对矮发光桩。
                // 直接并进这一段的静态几何里，运行时零额外 draw call；
                // 只画不登记 solids —— 它是路标不是障碍，撞不到也不该撞到。
                const mark = new RS.PatternContext({ theme: theme, edgeColor: edgeColor, dist: dist });
                const mh = pat.width / 2;
                mark.box(-mh + 0.80, mh - 0.80, 0, 0.035, 0.13, -0.13,
                    [0.88, 0.96, 1.00], { emissive: 1 });
                [-1, 1].forEach(function (s) {
                    const cx = s * (mh - 0.22);
                    // 桩压到 0.5 米高：1.1 米的白色立柱在拐角和障碍旁边太抢眼，
                    // 还会跟「双柱夹缝」那类障碍混在一起；矮桩更像路缘上的灯
                    mark.box(cx - 0.06, cx + 0.06, 0, 0.50, 0.06, -0.06,
                        [0.88, 0.96, 1.00], { emissive: 1 });
                    mark.box(cx - 0.11, cx + 0.11, 0.50, 0.62, 0.11, -0.11,
                        [0.88, 0.96, 1.00], { emissive: 1 });
                });
                builder.merge(mark.builder.build(),
                    cpOff ? mult(world, translate(0, 0, -cpOff)) : world);
            }
            prevTurn = !!pat.turn;
            prevTurnDir = pat.turn || 0;

            dist += pat.length;
            world = mult(world, translate(0, 0, -pat.length));

            if (pat.turn) {
                // 转角补块。
                //
                // 弯道图案的 runway 只铺到枢轴前 2 米，枢轴附近这 2 米是「空走区」，
                // 靠下一段跑道从枢轴起铺 + 这块补块拼起来才是一个完整的转角方块：
                //   出口那一侧（新方向）→ 下一段跑道自己铺
                //   入口那一侧（外侧一半）→ 就是这里补的这块
                // 两块在 x = 0 处对齐，与上一段跑道在 z 方向首尾相接，谁都不跟谁重叠。
                const hw = pat.width / 2;              // pat.width 是全宽，半宽 = 2
                const dir = pat.turn > 0 ? -1 : 1;     // 右转的缺口在 −X，左转在 +X
                const xa = Math.min(0, dir * hw);
                const xb = Math.max(0, dir * hw);
                const corner = new RS.PatternContext({ theme: theme, edgeColor: edgeColor, dist: dist });

                corner.box(xa, xb, -corner.thickness, 0, hw, -hw, theme.trackTop, { grid: 1 });

                // 补块的外侧边缘补路沿，把拐角外角描成一个完整的 L：
                //   一条沿 z（转弯前方向）——外角的「长边」
                //   一条沿 x（远端那一头）——外角的「顶边」，正好和下一段跑道远侧路沿接上
                // 两条都在转弯前坐标系里贴着补块的真实边界，不会横在任何路面上。
                const ew2 = 0.09, inset2 = 0.10;
                const ex = dir * hw;
                const ea = ex - dir * inset2, eb = ex - dir * (inset2 + ew2);
                corner.box(Math.min(ea, eb), Math.max(ea, eb), 0, 0.05, hw, -hw,
                    edgeColor, { emissive: 1 });
                corner.box(xa, xb, 0, 0.05,
                    -hw + inset2, -hw + inset2 + ew2, edgeColor, { emissive: 1 });

                builder.merge(corner.builder.build(), world);
                track.floors.push(transformRect({ x0: xa, x1: xb, z0: -hw, z1: hw }, world));

                world = mult(world, rotate(-pat.turn, 0, 1, 0)); // MV 的 rotate 正角度是逆时针（向左）
                heading += pat.turn;
            }
        });

        track.totalLength = dist;
        track.mesh = builder.build();
        // 出口矩阵与出口朝向：无尽模式靠它把下一块接在当前块尾部，
        // 块与块之间不用再猜「上一块最后转到哪了」
        track.exitWorld = world;
        track.exitHeading = heading;
        return track;
    };

    /** 二分查找：给定累计距离，返回所在段。 */
    Track.prototype.segmentAt = function (d) {
        const segs = this.segments;
        let lo = 0, hi = segs.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (segs[mid].startDist <= d) lo = mid; else hi = mid - 1;
        }
        return segs[lo];
    };

    /**
     * 把 (累计距离, 横向偏移) 还原成世界坐标。
     * 球的位置始终用这两个数表示，不做世界坐标积分——这样过弯天然连续，
     * 重生时只需要重置这两个数，不需要清任何缓存。
     */
    Track.prototype.positionAt = function (d, x, out) {
        const seg = this.segmentAt(d);
        const s = d - seg.startDist;
        const m = seg.entry;
        out[0] = m[0] * x + m[8] * (-s) + m[12];
        out[1] = m[1] * x + m[9] * (-s) + m[13];
        out[2] = m[2] * x + m[10] * (-s) + m[14];

        // 拐角处的轨迹补正。
        //
        // 一段弯道在段边界上「换坐标系」：边界前按旧朝向走，边界后按新朝向走。
        // 直接这么算，球的落点在边界那一帧会横跳最多 |x|·√2 米（偏 1.5 米时是 2.1 米）——
        // 画面里就是球在拐角处瞬移一下，相机也跟着抖一下。
        //
        // 补法：在最后 BEND_LEN 米内，同时算出「按旧方向走到头」的点 A 和
        // 「按新方向从枢轴起」的点 B（B 就是下一段在边界处的同一个点，所以边界上两者
        // 严格相等，衔接处不会出现二次跳变），用 smoothstep 把 A 混到 B。
        // 两点都落在拐角方块内，弦线也不会离开甲板，所以踩空判定不受影响。
        const t = seg.turnMat ? (s - (seg.length - BEND_LEN)) / BEND_LEN : 0;
        if (t > 0) {
            const u = t >= 1 ? 1 : t * t * (3 - 2 * t);
            const rx = seg.turnMat[0] * x;
            const rz = seg.turnMat[2] * x;
            const lz = -seg.length + rz;                 // 枢轴 + 新方向上的偏移
            const bx = m[0] * rx + m[8] * lz + m[12];
            const by = m[1] * rx + m[9] * lz + m[13];
            const bz = m[2] * rx + m[10] * lz + m[14];
            out[0] += (bx - out[0]) * u;
            out[1] += (by - out[1]) * u;
            out[2] += (bz - out[2]) * u;
        }
        return seg;
    };

    /** 与 positionAt 对应的朝向：拐角内提前把机位转向，而不是等球撞到边界才「世界一转」。 */
    Track.prototype.headingAt = function (d) {
        const seg = this.segmentAt(d);
        if (!seg.turnMat) return seg.heading;
        const t = (d - seg.startDist - (seg.length - BEND_LEN)) / BEND_LEN;
        if (t <= 0) return seg.heading;
        const u = t >= 1 ? 1 : t * t * (3 - 2 * t);
        return seg.heading + seg.turnRad * u;
    };

    /**
     * 每帧推进一次地形状态。
     * 必须在球的 update 之前调用：球要靠这里算出的 up / delta 判断站不站得住。
     */
    Track.prototype.updateDynamic = function (t) {
        const ph = this.phantomFloors;
        for (let i = 0; i < ph.length; i++) {
            const f = ph[i];
            const k = (t / f.period + f.phase) % 1;
            f.up = k < f.duty;
            // 消失前 13% 个周期先暗下去：给的是「要没了」的预告，不是突然消失。
            // 注意暗下去的时候它还是站得住的，真正沉下去才不承重——看到的和踩到的一致。
            f.warn = f.up ? RS.clamp((k - (f.duty - 0.13)) / 0.13, 0, 1) : 1;
            f.sink = f.up ? 0 : RS.clamp((k - f.duty) / 0.06, 0, 1);
        }
        const sl = this.slideFloors;
        for (let i = 0; i < sl.length; i++) {
            const f = sl[i];
            const k = (t / f.period + f.phase) % 1;
            const want = Math.sin(k * Math.PI * 2) * f.amp;
            f.delta = want - f.cur;
            f.cur = want;
        }
    };

    /** 世界坐标是否落在任意一块地板上。返回 true 表示还站得住。 */
    Track.prototype.isOnFloor = function (px, pz) {
        const floors = this.floors;
        for (let i = 0; i < floors.length; i++) {
            const f = floors[i];
            if (px >= f.x0 && px <= f.x1 && pz >= f.z0 && pz <= f.z1) return true;
        }
        const ph = this.phantomFloors;
        for (let i = 0; i < ph.length; i++) {
            const f = ph[i];
            if (!f.up) continue;
            if (px >= f.base.x0 && px <= f.base.x1 && pz >= f.base.z0 && pz <= f.base.z1) return true;
        }
        const sl = this.slideFloors;
        for (let i = 0; i < sl.length; i++) {
            const f = sl[i];
            const dx = f.ax * f.cur, dz = f.az * f.cur;
            if (px >= f.base.x0 + dx && px <= f.base.x1 + dx &&
                pz >= f.base.z0 + dz && pz <= f.base.z1 + dz) return true;
        }
        return false;
    };

    /**
     * 球站在移动地板上时，本帧应该被带走多少（沿跑道横向）。
     * 沿局部 X 轴的位移量本身就是横向偏移量，所以直接返回标量。
     */
    Track.prototype.slidePush = function (px, pz) {
        const sl = this.slideFloors;
        for (let i = 0; i < sl.length; i++) {
            const f = sl[i];
            const dx = f.ax * f.cur, dz = f.az * f.cur;
            if (px >= f.base.x0 + dx && px <= f.base.x1 + dx &&
                pz >= f.base.z0 + dz && pz <= f.base.z1 + dz) return f.delta;
        }
        return 0;
    };

    /**
     * 一帧走过的线段有没有穿过矩形（只判 x/z 两个轴，2D slab 裁剪）。
     * 只用来判触发区，不需要精确的入射点，所以直接返回真假。
     */
    function segHitsRect(ax, az, bx, bz, r) {
        let t0 = 0, t1 = 1;
        const dx = bx - ax, dz = bz - az;
        if (Math.abs(dx) < 1e-9) {
            if (ax < r.x0 || ax > r.x1) return false;
        } else {
            let ta = (r.x0 - ax) / dx, tb = (r.x1 - ax) / dx;
            if (ta > tb) { const t = ta; ta = tb; tb = t; }
            if (ta > t0) t0 = ta;
            if (tb < t1) t1 = tb;
            if (t0 > t1) return false;
        }
        if (Math.abs(dz) < 1e-9) {
            if (az < r.z0 || az > r.z1) return false;
        } else {
            let ta = (r.z0 - az) / dz, tb = (r.z1 - az) / dz;
            if (ta > tb) { const t = ta; ta = tb; tb = t; }
            if (ta > t0) t0 = ta;
            if (tb < t1) t1 = tb;
            if (t0 > t1) return false;
        }
        return true;
    }

    /**
     * 站在哪个触发区上。没有就返回 null。
     *
     * 传了上一帧位置 (fx, fz) 就改成「这一帧走过的线段」判定，而不是只看当前点。
     * 这不是可选的美化：球最快 16 米/秒、dt 钳在 1/30，一帧要走 0.53 米，
     * 而弹跃板的判定区只有 1.8 米深——按点判定时球有 1/4 的概率整帧跨过判定区，
     * 于是「明明踩在板上却没起跳」，接着一头撞进板后的旋刃。玩法上这叫随机死亡。
     */
    Track.prototype.zoneAt = function (px, pz, fx, fz) {
        const zones = this.zones;
        const sweep = fx !== undefined;
        for (let i = 0; i < zones.length; i++) {
            const r = zones[i].r;
            if (sweep) {
                if (segHitsRect(fx, fz, px, pz, r)) return zones[i];
            } else if (px >= r.x0 && px <= r.x1 && pz >= r.z0 && pz <= r.z1) {
                return zones[i];
            }
        }
        return null;
    };

    RS.Track = Track;

    // 只支持 90° 整数倍旋转的 AABB 变换，动态障碍算碰撞盒也要用（见 obstacles.js）
    RS.transformAabb = transformAabb;

})(window.RS = window.RS || {});
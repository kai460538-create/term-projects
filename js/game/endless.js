// endless.js —— 无尽模式：分块烘焙 + 槽位复用
//
// 正式关是「一整条跑道烘成一个 mesh」，因为它是有限长的。无尽模式跑不到头，
// 这条路走不通：顶点数会一直涨，跑到十分钟就已经几十万顶点。
//
// 这里的做法是把关卡切成约 44 米一块，只保留球前后几块：
//   1. 每块从图案池里现抽图案，烘成自己的 mesh（块内坐标以块入口为原点）；
//   2. 块与块之间用「上一块的出口矩阵」拼接，于是 90° 转弯会在块之间累积朝向——
//      跑到第六个弯时，世界坐标早就转过好几圈了，但每块内部的顶点始终在原点附近，
//      浮点精度不会退化。这正是场景图（局部坐标 + 变换矩阵）在无限场景里的用处；
//   3. 跑出视野的块被回收：mesh 对象还给槽位池，几何用 upload() 覆盖进同一批 VBO。
//
// 对外暴露的接口与 Track 完全一致（positionAt / isOnFloor / solids / pickups ...），
// 所以 ball.js、obstacles.js、main.js 都不需要知道自己在跑无尽模式。

(function (RS) {
    "use strict";

    const DEG = Math.PI / 180;
    const _p = new Float32Array(3);

    function xformPoint(m, x, y, z, out) {
        out[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
        out[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
        out[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        return out;
    }

    /**
     * 局部矩形（y=0 平面）→ 世界矩形。
     * 只处理绕 Y 轴 90° 整数倍的块变换，此时矩形仍然轴对齐，所以取包围盒就够了。
     */
    function xformRect(r, m) {
        const box = RS.transformAabb(
            { x0: r.x0, x1: r.x1, y0: 0, y1: 0, z0: r.z0, z1: r.z1 }, m);
        return { x0: box.x0, x1: box.x1, z0: box.z0, z1: box.z1 };
    }

    function EndlessTrack(opts) {
        this.gl = opts.gl;
        this.theme = opts.theme;
        this.edgeColor = opts.edgeColor || opts.theme.edgeColor;
        this.pool = opts.pool;

        this.chunkLen = opts.chunkLen || 44;     // 每块目标长度（米）
        this.ahead = opts.ahead || 4;            // 球前方保留几块
        this.behind = opts.behind || 1;          // 球身后保留几块
        this.seed = opts.seed || 20261212;
        // 旁生结构的参数（和关卡数据里同一套 spec）。给了就每块各烘一份，
        // 顶点烘在块内坐标系里，跟跑道网格共用同一个世界矩阵。
        this.decorSpec = opts.decor || null;

        this.rng = RS.makeRandom(this.seed);
        this.bags = {};                          // 每一档一只「洗过的袋子」，见 _pickId
        this.lastId = "";                        // 上一张抽出来的图案，重洗时避开它
        this.chunks = [];                        // 按 startDist 升序
        this.slots = [];                         // { mesh, decorMesh, busy } 槽位池

        // 与 Track 同名同义的合并视图，每块变动时重建一次
        this.solids = [];
        this.floors = [];
        this.pickups = [];
        this.phantomFloors = [];
        this.slideFloors = [];
        this.zones = [];
        this.checkpoints = [];                   // 无尽模式不设检查点：死了就结算
        this.segments = [];                      // 仅用于统计
        this.dynamicSolids = [];

        this.totalLength = Infinity;
        this.tailWorld = mat4();
        this.tailDist = 0;
        this.tailHeading = 0;                    // 弧度
        this.lastWasTurn = false;
        this.generated = 0;

        // 动态障碍全场景只有一个实例，换块时只换实例列表，几何按类型缓存
        this.obstacles = new RS.Obstacles(this.gl, { movers: [] }, this.theme, this.edgeColor);
        this.dynamicSolids = this.obstacles.solids;

        // 自交防护用的占用格网：键是 "gx|gz"，值是第一次压到这里时的里程。
        // 无尽模式的路径是「一块 + 随机 90° 转弯」累出来的，没有任何约束的话
        // 两千米左右必然绕回来压在自己头上——同一个高度上两条跑道相交，
        // 看起来就是一段路凭空插进另一段路里。
        this.occ = new Map();
        this.OCC = 4;           // 格网边长（米），正好等于跑道全宽
        this.OCC_PAD = 4;       // 判定时外扩一格：贴在一起看着也像交叉
        this.OCC_SAFE = 100;    // 里程差小于这个值不算冲突（相邻块本来就首尾相接）
        this.occFails = 0;      // 备选全试完仍绕回来的块数，调试用
        this.occFailAt = [];

        for (let i = 0; i < this.ahead + 1; i++) this._append();
    }

    // ---------------- 槽位 ----------------
    EndlessTrack.prototype._acquireMesh = function (data, decorData) {
        for (let i = 0; i < this.slots.length; i++) {
            const s = this.slots[i];
            if (!s.busy) {
                s.mesh.upload(data);
                this._uploadDecor(s, decorData);
                s.busy = true;
                return s;
            }
        }
        const slot = { mesh: new RS.Mesh(this.gl, data), decorMesh: null, decorHas: false, busy: true };
        this.slots.push(slot);
        this._uploadDecor(slot, decorData);
        return slot;
    };

    /**
     * 装饰槽位：块换了装饰跟着换。
     * decorData 为空（这一段没有装饰可长）时只摘标记、不动旧网格，
     * 下一块用得上时 upload 覆盖掉——省一次 dispose/create。
     */
    EndlessTrack.prototype._uploadDecor = function (slot, decorData) {
        if (!decorData) {
            slot.decorHas = false;
            return;
        }
        if (slot.decorMesh) slot.decorMesh.upload(decorData);
        else slot.decorMesh = new RS.Mesh(this.gl, decorData);
        slot.decorHas = true;
    };

    EndlessTrack.prototype._releaseMesh = function (slot) {
        slot.busy = false;
    };

    // ---------------- 抽图案 ----------------
    /**
     * 抽一个图案 id。每一档用一只「洗过的袋子」，抽空再重新洗。
     *
     * 为什么不用「重抽几次跳出重复」：中场池 7 个、窗口 3 个时，重抽 4 次仍有
     * 3% 的漏网率，一路跑下来照样会撞见连着两块同一个图案（第一版实测就撞见了）。
     * 袋子能保证一整轮抽完之前不重复；池子里的重复项（"straight" 写两次）就是权重，
     * 洗进袋子自然生效，不用另立一套权重表。
     */
    EndlessTrack.prototype._pickId = function (list, tier) {
        let bag = this.bags[tier];
        if (!bag || !bag.length) {
            bag = list.slice();
            // Fisher-Yates
            for (let i = bag.length - 1; i > 0; i--) {
                const j = (this.rng() * (i + 1)) | 0;
                const t = bag[i]; bag[i] = bag[j]; bag[j] = t;
            }
            // 从尾部取牌，所以「跟上一次撞」只会发生在最后一张：换到中间去
            const last = bag[bag.length - 1];
            if (bag.length > 1 && last === this.lastId) {
                const m = bag.length >> 1;
                bag[bag.length - 1] = bag[m];
                bag[m] = last;
            }
            this.bags[tier] = bag;
        }
        return bag.pop();
    };

    /**
     * 抽一段序列，凑够一块。
     * 规则：转弯段一定作为块的结尾，这样下一块从新朝向的开头重新起算，
     * 不会出现「转弯被切在块边界上」的半截路。
     */
    EndlessTrack.prototype._pickSequence = function () {
        const d = this.tailDist;
        const tier = d < 140 ? "early" : (d < 360 ? "mid" : "late");
        const list = this.pool[tier] || this.pool.mid;

        const ids = [];
        let len = 0;
        let turnSum = 0;        // 本块内已经转了几次，判断终点航向要连它一起算
        for (let guard = 0; guard < 6 && len < this.chunkLen; guard++) {
            let id = this._pickId(list, tier);
            // 刚转过弯的下一块，第一段给直道：转弯瞬间视野还在扫，不该迎面撞障碍
            if (guard === 0 && this.lastWasTurn) id = "straight";
            let pat = RS.Patterns.get(id);
            // 航向只许落在「刚出发时的前进方向 ±90°」这个扇面里。
            // 一旦允许转到 ±180°，路就会掉头铺回已经走过的地方——
            // 这是两千多米后必然绕回来、压在自己头上的根源。
            if (pat.turn && !this._headingOk(turnSum + pat.turn)) {
                id = "straight";
                pat = RS.Patterns.get(id);
            }
            // 已经偏出中线太远的，就不再往同一边拐，免得整条路斜着漂走
            if (pat.turn && Math.abs(this.tailWorld[12]) > 60 &&
                pat.turn * this.tailWorld[12] > 0) {
                id = "straight";
                pat = RS.Patterns.get(id);
            }
            ids.push(id);
            // 记下最终落地的这一张：袋子重洗时要拿它避开「跟上一张一样」
            this.lastId = id;
            turnSum += pat.turn || 0;
            len += pat.length;
            if (pat.turn) break;
        }
        if (!ids.length) ids.push("straight");
        return ids;
    };

    EndlessTrack.prototype._headingOk = function (extraTurn) {
        const TWO = Math.PI * 2;
        let h = this.tailHeading + extraTurn * DEG;
        h = ((h + Math.PI) % TWO + TWO) % TWO - Math.PI;
        return Math.abs(h) <= Math.PI / 2 + 1e-6;
    };

    // ---------------- 自交防护 ----------------

    /** 把一个轴对齐矩形覆盖的格子记成「在这个里程上已经铺过路」。 */
    EndlessTrack.prototype._markOcc = function (x0, x1, z0, z1, dist) {
        const S = this.OCC;
        const gx0 = Math.floor(x0 / S), gx1 = Math.floor(x1 / S);
        const gz0 = Math.floor(z0 / S), gz1 = Math.floor(z1 / S);
        for (let gx = gx0; gx <= gx1; gx++) {
            for (let gz = gz0; gz <= gz1; gz++) {
                const k = gx + "|" + gz;
                const old = this.occ.get(k);
                if (old === undefined || dist < old) this.occ.set(k, dist);
            }
        }
    };

    /** 这个矩形有没有压到「远处已经铺过的路」。 */
    EndlessTrack.prototype._hitsOcc = function (x0, x1, z0, z1, dist) {
        const S = this.OCC, pad = this.OCC_PAD;
        const gx0 = Math.floor((x0 - pad) / S), gx1 = Math.floor((x1 + pad) / S);
        const gz0 = Math.floor((z0 - pad) / S), gz1 = Math.floor((z1 + pad) / S);
        for (let gx = gx0; gx <= gx1; gx++) {
            for (let gz = gz0; gz <= gz1; gz++) {
                const old = this.occ.get(gx + "|" + gz);
                if (old !== undefined && Math.abs(dist - old) > this.OCC_SAFE) return true;
            }
        }
        return false;
    };

    /**
     * 这一块会不会和旧路打架。
     * 除了块自身的每一段地面，还要看「出口往后两块」的那条走廊：
     * 转弯刚转完就迎面顶上旧路，是跑着跑着路突然断掉最常见的原因。
     */
    EndlessTrack.prototype._conflicts = function (track, world, dist) {
        for (let i = 0; i < track.floors.length; i++) {
            const r = xformRect(track.floors[i], world);
            if (this._hitsOcc(r.x0, r.x1, r.z0, r.z1, dist)) return true;
        }
        const exit = mult(world, track.exitWorld);
        const len = this.chunkLen * 2 + 8;
        // 前进方向是局部 -Z，取它在世界里的轴向；90° 网格上只可能是四个正方向之一
        const fx = -exit[8], fz = -exit[10];
        const useX = Math.abs(fx) > Math.abs(fz);
        const ox = exit[12], oz = exit[14];
        const ax = ox + (useX ? (fx > 0 ? len : -len) : 0);
        const az = oz + (useX ? 0 : (fz > 0 ? len : -len));
        const x0 = Math.min(ox, ax) - 2, x1 = Math.max(ox, ax) + 2;
        const z0 = Math.min(oz, az) - 2, z1 = Math.max(oz, az) + 2;
        return this._hitsOcc(x0, x1, z0, z1, dist + this.chunkLen);
    };

    // ---------------- 造块 ----------------
    EndlessTrack.prototype._append = function () {
        let ids = this._pickSequence();
        let track = RS.Track.build(this._makeLevel(ids), this.theme, this.edgeColor);

        // 会撞旧路就另找一条走法。每块最多多烘几次，44 米才发生一次，
        // 这个成本可以忽略；真找不到也不硬卡，照原样出块。
        if (this._conflicts(track, this.tailWorld, this.tailDist)) {
            const alt = this._reroute(ids);
            if (alt) {
                ids = alt.ids;
                track = alt.track;
            }
        }

        const world = this.tailWorld;
        // 旁生结构：这一块的 track 本身就是「长度 44 米、块内坐标」的跑道，
        // Decor.build 要的三样（totalLength / segmentAt / positionAt）它全有，
        // 所以顶点直接烘在块内坐标系里，跟跑道网格共用同一个世界矩阵——
        // 块怎么转，墙就跟着怎么转，转弯段由 parapet 自己整段跳过。
        const decorData = this.decorSpec ? RS.Decor.build(track, this.decorSpec) : null;
        const slot = this._acquireMesh(track.mesh, decorData);

        const chunk = {
            startDist: this.tailDist,
            length: track.totalLength,
            world: world,
            heading: this.tailHeading,
            track: track,
            mesh: slot.mesh,
            decor: slot.decorHas ? slot.decorMesh : null,
            slot: slot
        };

        // 把块内的局部数据统统搬到世界空间：
        // 球的碰撞与落脚判定都是拿世界坐标查的，这里搬完以后查询逻辑一行都不用改。
        chunk.solids = track.solids.map(function (s) { return RS.transformAabb(s, world); });
        chunk.floors = track.floors.map(function (f) { return xformRect(f, world); });
        chunk.zones = track.zones.map(function (z) {
            return { kind: z.kind, r: xformRect(z.r, world) };
        });
        chunk.pickups = track.pickups.map(function (p) {
            const w = xformPoint(world, p.x, p.y, p.z, [0, 0, 0]);
            return { x: w[0], y: w[1], z: w[2], core: p.core, value: p.value, taken: false };
        });
        chunk.phantom = track.phantomFloors.map(function (f) {
            return {
                base: xformRect(f.base, world), period: f.period, phase: f.phase,
                duty: f.duty, up: true, sink: 0, warn: 0
            };
        });
        chunk.slide = track.slideFloors.map(function (f) {
            // 局部 X 轴在世界里的方向：移动地板的位移方向必须跟着块的朝向一起转
            const o = xformPoint(world, 0, 0, 0, [0, 0, 0]);
            const a = xformPoint(world, f.ax, 0, f.az, [0, 0, 0]);
            return {
                base: xformRect(f.base, world), amp: f.amp, period: f.period, phase: f.phase,
                ax: a[0] - o[0], az: a[2] - o[2], cur: 0, delta: 0
            };
        });
        chunk.movers = track.movers.map(function (m) {
            return {
                type: m.type,
                anchor: mult(world, m.anchor),
                params: m.params
            };
        });

        this.chunks.push(chunk);
        // 记住这一块铺到了哪些格子，后面造块时拿它判自交
        for (let i = 0; i < chunk.floors.length; i++) {
            const f = chunk.floors[i];
            this._markOcc(f.x0, f.x1, f.z0, f.z1, this.tailDist);
        }
        this.tailDist += track.totalLength;
        // exitWorld / exitHeading 都是「块内局部」的，必须先乘上本块的世界矩阵再存，
        // 否则下一块会从原点重新起步——表现为每换一块，跑道就整体跳回起点。
        this.tailWorld = mult(world, track.exitWorld);
        this.tailHeading += track.exitHeading * DEG;
        this.lastWasTurn = this._lastIsTurn(ids);
        this.generated++;

        this._rebuild();
        return chunk;
    };

    /**
     * 这一块会压到旧路时找一条替代走法：先只换结尾的转弯（改动最小），
     * 再把整块图案重抽几套；都不行返回 null，让调用方接受现状——
     * 宁可偶尔绕回来一次，也不能卡着不出块。
     */
    EndlessTrack.prototype._reroute = function (ids) {
        const w = this.tailWorld, d = this.tailDist;
        const alts = this._lastIsTurn(ids)
            ? ["straight", "turn_left", "turn_right"]
            : ["turn_left", "turn_right"];
        for (let i = 0; i < alts.length; i++) {
            const alt = ids.slice();
            if (this._lastIsTurn(alt)) alt[alt.length - 1] = alts[i];
            else alt.push(alts[i]);
            const altTrack = RS.Track.build(this._makeLevel(alt), this.theme, this.edgeColor);
            if (!this._conflicts(altTrack, w, d)) return { ids: alt, track: altTrack };
        }
        for (let i = 0; i < 5; i++) {
            const alt = this._pickSequence();
            const altTrack = RS.Track.build(this._makeLevel(alt), this.theme, this.edgeColor);
            if (!this._conflicts(altTrack, w, d)) return { ids: alt, track: altTrack };
        }
        this.occFails++;
        this.occFailAt.push(Math.round(d));
        return null;
    };

    EndlessTrack.prototype._lastIsTurn = function (ids) {
        const pat = RS.Patterns.get(ids[ids.length - 1]);
        return !!(pat && pat.turn);
    };

    EndlessTrack.prototype._makeLevel = function (ids) {
        return {
            id: "endless",
            name: "无尽回廊",
            edgeColor: this.edgeColor,
            noCheckpoints: true,     // 无尽模式死了直接结算，不需要重生标志
            patterns: ids.map(function (id) { return { id: id }; })
        };
    };

    /** 回收块：把 mesh 还给槽位，把它从列表里摘掉。 */
    EndlessTrack.prototype._retire = function (chunk) {
        this._releaseMesh(chunk.slot);
        chunk.decor = null;
        if (chunk.track) chunk.track.mesh = null;   // CPU 端顶点交给 GC
        chunk.track = null;
    };

    /** 重建合并视图与动态障碍实例列表。只在块增删时调用，不是每帧。 */
    EndlessTrack.prototype._rebuild = function () {
        const cs = this.chunks;
        const solids = [], floors = [], pickups = [], phantom = [], slide = [], zones = [], movers = [];
        const segments = [];
        for (let i = 0; i < cs.length; i++) {
            const c = cs[i];
            for (let k = 0; k < c.solids.length; k++) solids.push(c.solids[k]);
            for (let k = 0; k < c.floors.length; k++) floors.push(c.floors[k]);
            for (let k = 0; k < c.pickups.length; k++) pickups.push(c.pickups[k]);
            for (let k = 0; k < c.phantom.length; k++) phantom.push(c.phantom[k]);
            for (let k = 0; k < c.slide.length; k++) slide.push(c.slide[k]);
            for (let k = 0; k < c.zones.length; k++) zones.push(c.zones[k]);
            for (let k = 0; k < c.movers.length; k++) movers.push(c.movers[k]);
            segments.push({ startDist: c.startDist, length: c.length });
        }
        this.solids = solids;
        this.floors = floors;
        this.pickups = pickups;
        this.phantomFloors = phantom;
        this.slideFloors = slide;
        this.zones = zones;
        this.segments = segments;
        this.obstacles.setMovers(movers);
    };

    /**
     * 每帧推进：补齐前方、回收身后。
     * @param {number} ballDist 球当前的累计距离
     */
    EndlessTrack.prototype.stream = function (ballDist) {
        const target = ballDist + this.chunkLen * this.ahead;

        // 球一下跳得太远：整条链重来，别让它一步步追
        if (target - this.tailDist > this.chunkLen * (this.ahead + 3)) {
            this._resetTo(ballDist);
            return true;
        }

        let changed = false;

        // 前方不够就补
        let guard = 0;
        while (this.tailDist < target && guard++ < 8) {
            this._append();          // _append 内部已经重建过视图
            changed = true;
        }

        // 身后留 behind 块，再老的回收
        let retired = 0;
        while (this.chunks.length > 2) {
            const c = this.chunks[0];
            if (ballDist - c.startDist < c.length + this.chunkLen * this.behind) break;
            this._retire(c);
            this.chunks.shift();
            retired++;
        }
        if (retired) this._rebuild();
        return changed;
    };

    /**
     * 整条链重建。
     * 球一下跳出很远时（调试 ?at=、长时间卡顿）逐块补要补上百次，
     * 而且「先补后删」的顺序会让中间那些块刚建好就被回收。直接重开一条更稳。
     * 代价是累积朝向归零——正常游玩每帧只前进 0.3 米，永远走不到这条分支。
     */
    EndlessTrack.prototype._resetTo = function (ballDist) {
        for (let i = 0; i < this.chunks.length; i++) this._releaseMesh(this.chunks[i].slot);
        this.chunks.length = 0;
        this.tailWorld = mat4();
        this.tailHeading = 0;
        this.occ.clear();        // 整条链重来，占用格网也要跟着清零
        this.tailDist = Math.max(0, ballDist - this.chunkLen);
        this.lastWasTurn = false;
        while (this.tailDist < ballDist + this.chunkLen * this.ahead) this._append();
        this._trimSlots();
    };

    /** 槽位只留够用的量：大跳之后可能攒下十几个空闲槽，白占显存。 */
    EndlessTrack.prototype._trimSlots = function () {
        const keep = this.ahead + 3;
        for (let i = this.slots.length - 1; i >= 0 && this.slots.length > keep; i--) {
            if (!this.slots[i].busy) {
                this.slots[i].mesh.dispose();
                this.slots.splice(i, 1);
            }
        }
    };

    // ---------------- 与 Track 同名的查询接口 ----------------

    EndlessTrack.prototype.chunkAt = function (d) {
        const cs = this.chunks;
        if (!cs.length) return null;
        for (let i = cs.length - 1; i >= 0; i--) {
            if (d >= cs[i].startDist - 0.001) return cs[i];
        }
        return cs[0];
    };

    EndlessTrack.prototype.segmentAt = function (d) {
        const c = this.chunkAt(d);
        if (!c) return { id: "straight", heading: 0, startDist: 0, length: 1, width: 8 };
        const ld = RS.clamp(d - c.startDist, 0, c.length - 0.001);
        const seg = c.track.segmentAt(ld);
        return {
            id: seg.id,
            heading: seg.heading + c.heading,
            startDist: c.startDist + seg.startDist,
            length: seg.length,
            width: seg.width
        };
    };

    EndlessTrack.prototype.positionAt = function (d, x, out) {
        const c = this.chunkAt(d);
        if (!c) {
            out[0] = 0; out[1] = 0; out[2] = 0;
            return this.segmentAt(d);
        }
        const ld = RS.clamp(d - c.startDist, 0, c.length - 0.001);
        c.track.positionAt(ld, x, _p);
        xformPoint(c.world, _p[0], _p[1], _p[2], out);
        return this.segmentAt(d);
    };

    /** 朝向要和块内的 positionAt 一致：拐角处提前转，块自身的累积朝向再补上。 */
    EndlessTrack.prototype.headingAt = function (d) {
        const c = this.chunkAt(d);
        if (!c) return 0;
        const ld = RS.clamp(d - c.startDist, 0, c.length - 0.001);
        return c.track.headingAt(ld) + c.heading;
    };

    EndlessTrack.prototype.updateDynamic = function (t) {
        const ph = this.phantomFloors;
        for (let i = 0; i < ph.length; i++) {
            const f = ph[i];
            const k = (t / f.period + f.phase) % 1;
            f.up = k < f.duty;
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
        this.obstacles.update(t);
        this.dynamicSolids = this.obstacles.solids;
    };

    EndlessTrack.prototype.isOnFloor = function (px, pz) {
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

    EndlessTrack.prototype.slidePush = function (px, pz) {
        const sl = this.slideFloors;
        for (let i = 0; i < sl.length; i++) {
            const f = sl[i];
            const dx = f.ax * f.cur, dz = f.az * f.cur;
            if (px >= f.base.x0 + dx && px <= f.base.x1 + dx &&
                pz >= f.base.z0 + dz && pz <= f.base.z1 + dz) return f.delta;
        }
        return 0;
    };

    EndlessTrack.prototype.zoneAt = function (px, pz) {
        const zones = this.zones;
        for (let i = 0; i < zones.length; i++) {
            const r = zones[i].r;
            if (px >= r.x0 && px <= r.x1 && pz >= r.z0 && pz <= r.z1) return zones[i];
        }
        return null;
    };

    /** 当前前几块加起来还有多长没跑，HUD 需要用它换算进度条。 */
    EndlessTrack.prototype.bufferLength = function () {
        const cs = this.chunks;
        if (!cs.length) return 0;
        const last = cs[cs.length - 1];
        return last.startDist + last.length;
    };

    EndlessTrack.prototype.dispose = function () {
        for (let i = 0; i < this.slots.length; i++) {
            this.slots[i].mesh.dispose();
            if (this.slots[i].decorMesh) this.slots[i].decorMesh.dispose();
        }
        this.slots = [];
        this.chunks = [];
        this.obstacles.dispose();
    };

    RS.EndlessTrack = EndlessTrack;

})(window.RS = window.RS || {});
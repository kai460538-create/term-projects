// obstacles.js —— 动态障碍
//
// 静态障碍在关卡烘焙时就已经并进整条跑道的那一个 mesh 里了，动不了。
// 会动的那一批必须单独画：几何按「类型」共享一份，运行时每个实例只算自己的变换和碰撞盒。
//
// 新增一种障碍 = 在 TYPES 里加一条（几何 + 运动 + 碰撞盒），
// 然后在图案里 ctx.mover("id", x, z, { ... }) 摆一个。
//
// 每种类型提供三样东西：
//   geo(b, theme, edge)          往 GeoBuilder 里画一份「原点在锚点、朝向和跑道一致」的几何
//   pose(t, p) -> { m, box }     t 是游戏时间，p 是图案给的参数；
//                                m 是相对锚点的局部位移矩阵，box 是局部碰撞盒（null 表示这帧不挡路）
//   period                       默认周期，运动到端点的时长，用于让发光呼吸对上拍子

(function (RS) {
    "use strict";

    const TYPES = {};

    function define(id, spec) { TYPES[id] = spec; }

    // ---------- 升降柱 ----------
    // 从地板里顶出来，挡住整条道；沉下去的时候可以过。
    // 视觉：柱身 + 顶上的一圈发光环，环的亮度跟着上升速度走，升起来的那一下最亮。
    define("lift", {
        defaultPeriod: 2.4,
        geo: function (b, theme, edge) {
            const h = 3.4, r = 0.55;
            b.add(RS.Geometry.cylinder(r, h, 12), translate(0, h / 2, 0),
                { color: theme.obstacle });
            b.add(RS.Geometry.cylinder(r * 1.10, 0.16, 12), translate(0, h - 0.08, 0),
                { color: edge, emissive: 1 });
        },
        pose: function (t, p) {
            const period = p.period || 2.4;
            // 0..1 走一圈：cos 让它两头停留得久一点，中间过得快
            const ph = (t / period + (p.phase || 0)) % 1;
            const k = 0.5 - 0.5 * Math.cos(ph * Math.PI * 2);
            const dy = -3.4 * (1 - k);
            return {
                m: translate(0, dy, 0),
                box: { x0: -0.5, x1: 0.5, y0: dy, y1: dy + 3.4, z0: -0.5, z1: 0.5 }
            };
        }
    });

    // ---------- 横摆锤 ----------
    // 吊在 3.2 米高的轴上左右摆，锤头刚好扫过球的高度。
    // 锤头摆动幅度小于半条跑道，所以永远留得出一条缝，但要等它摆开。
    // ---------- 横摆锤 ----------
    // 吊在 4.2 米高的横梁上左右摆。摆幅取 28°：锤头在正中时压到球的高度，
    // 荡到两端时会抬高到球顶之上——所以它是「等它荡开」的障碍，不是「过不去」的障碍。
    const PIVOT_Y = 4.2, ARM_L = 3.1, HEAD_R = 0.62;

    define("pendulum", {
        defaultPeriod: 3.0,
        geo: function (b, theme, edge) {
            // 几何以「悬挂轴」为原点、锤头垂在 -Y 方向：
            // 运行时 pose 把原点抬到横梁高度再绕 Z 转一下，就是完整的摆动。
            b.add(RS.Geometry.box(0.62, 0.30, 0.62), mat4(), { color: theme.obstacle });
            b.add(RS.Geometry.cylinder(0.13, ARM_L, 8), translate(0, -ARM_L / 2, 0),
                { color: theme.obstacle });
            b.add(RS.Geometry.box(HEAD_R * 2, HEAD_R * 2, HEAD_R * 2), translate(0, -ARM_L, 0),
                { color: theme.obstacle });
            b.add(RS.Geometry.box(HEAD_R * 2.1, 0.12, HEAD_R * 2.1), translate(0, -ARM_L + HEAD_R, 0),
                { color: edge, emissive: 1 });
        },
        pose: function (t, p) {
            const period = p.period || 3.0;
            const amp = p.amp || 28;                     // 摆动角度（度）
            const ph = (t / period + (p.phase || 0)) % 1;
            const ang = Math.sin(ph * Math.PI * 2) * amp;
            const rad = ang * Math.PI / 180;
            const headX = Math.sin(rad) * ARM_L;
            const headY = PIVOT_Y - Math.cos(rad) * ARM_L;
            return {
                m: mult(translate(0, PIVOT_Y, 0), rotate(ang, 0, 0, 1)),
                box: {
                    x0: headX - HEAD_R, x1: headX + HEAD_R,
                    y0: headY - HEAD_R, y1: headY + HEAD_R,
                    z0: -HEAD_R, z1: HEAD_R
                }
            };
        }
    });

    // ---------- 平移石门 ----------
    // 一整块墙在跑道上来回横移，只在一侧留下能过的缝，缝的位置随时间换边。
    define("gate", {
        defaultPeriod: 4.0,
        geo: function (b, theme, edge) {
            b.add(RS.Geometry.box(2.0, 2.6, 0.36), translate(0, 1.3, 0),
                { color: theme.obstacle });
            b.add(RS.Geometry.box(2.0, 0.10, 0.42), translate(0, 2.6, 0),
                { color: edge, emissive: 1 });
            b.add(RS.Geometry.box(0.10, 1.2, 0.42), translate(0.95, 1.3, 0),
                { color: edge, emissive: 1 });
        },
        pose: function (t, p) {
            const period = p.period || 4.0;
            const amp = p.amp || 1.45;
            const ph = (t / period + (p.phase || 0)) % 1;
            const dx = Math.sin(ph * Math.PI * 2) * amp;
            return {
                m: translate(dx, 0, 0),
                box: { x0: dx - 1.0, x1: dx + 1.0, y0: 0, y1: 2.6, z0: -0.18, z1: 0.18 }
            };
        }
    });

    // ---------- 滚石 ----------
    // 一颗大石头横向滚过跑道再滚回来，滚动角与位移严格对应，不会看出打滑。
    define("roller", {
        defaultPeriod: 3.6,
        geo: function (b, theme, edge) {
            const r = 0.62;
            b.add(RS.Geometry.sphere(r, 12, 8), mat4(), { color: [0.40, 0.36, 0.52] });
            // 四个发光钉：既是暗背景里的识别点，也让「它在滚」这件事一眼看得出来
            const d = r * 0.62;
            [[d, 0, 0], [-d, 0, 0], [0, d, 0], [0, -d, 0]].forEach(function (p) {
                b.add(RS.Geometry.octahedron(0.16), translate(p[0], p[1], p[2]),
                    { color: edge, emissive: 1 });
            });
        },
        pose: function (t, p) {
            const period = p.period || 3.6;
            const amp = p.amp || 1.6;
            const r = 0.62;
            const ph = (t / period + (p.phase || 0)) % 1;
            const dx = Math.sin(ph * Math.PI * 2) * amp;
            // 滚动角 = 位移 / 半径，符号与位移一致，看着才是「滚」过去的
            const roll = -dx / r * 180 / Math.PI;
            return {
                m: mult(translate(dx, r, 0), rotate(roll, 0, 0, 1)),
                box: { x0: dx - r, x1: dx + r, y0: 0, y1: r * 2, z0: -r, z1: r }
            };
        }
    });

    // ---------- 冲撞滑块 ----------
    // 先在一侧停一下，再猛地横穿到另一侧。停的那一下就是提示：
    // 它不会突然动，玩家看得到它停在哪边，只需要在它换边之前让开。
    define("dash", {
        defaultPeriod: 3.2,
        geo: function (b, theme, edge) {
            b.add(RS.Geometry.box(1.3, 1.5, 1.3), translate(0, 0.75, 0), { color: theme.obstacle });
            // 迎球的一面点一条亮边，方向一眼可辨
            b.add(RS.Geometry.box(1.3, 0.14, 0.10), translate(0, 1.30, 0.66),
                { color: edge, emissive: 1 });
            b.add(RS.Geometry.box(0.14, 1.1, 0.10), translate(0.58, 0.72, 0.66),
                { color: edge, emissive: 1 });
        },
        pose: function (t, p) {
            const period = p.period || 3.2;
            const amp = p.amp || 2.0;
            const ph = (t / period + (p.phase || 0)) % 1;
            // 四段：停左 / 冲右 / 停右 / 冲左。中间两段各占 0.12，冲刺时间约 0.38 秒
            let k = 0;
            if (ph < 0.30) k = 0;
            else if (ph < 0.42) k = (ph - 0.30) / 0.12;
            else if (ph < 0.72) k = 1;
            else if (ph < 0.84) k = 1 - (ph - 0.72) / 0.12;
            else k = 0;
            const dx = -amp + 2 * amp * k;
            return {
                m: translate(dx, 0, 0),
                box: { x0: dx - 0.65, x1: dx + 0.65, y0: 0, y1: 1.5, z0: -0.65, z1: 0.65 }
            };
        }
    });

    // ---------- 落锤 ----------
    // 悬在跑道上方的方块，突然砸下来把半边道封死，停一会儿再收上去。
    // 只占半边：另一侧永远留着路，所以它是「看到它抬起来就走」而不是「停下来等」。
    define("slam", {
        defaultPeriod: 2.8,
        geo: function (b, theme, edge) {
            const w = 1.4, h = 1.5, d = 1.7;
            b.add(RS.Geometry.box(w, h, d), translate(0, h / 2, 0), { color: theme.obstacle });
            // 底面一圈亮边：砸下来的那一刻最显眼，也提示它落地的位置
            b.add(RS.Geometry.box(w, 0.12, d), translate(0, 0.06, 0), { color: edge, emissive: 1 });
            // 上面接一根导轨，说明它是「从上面下来」的
            b.add(RS.Geometry.box(0.22, 2.4, 0.22), translate(0, h + 1.2, 0), { color: theme.obstacle });
        },
        pose: function (t, p) {
            const period = p.period || 2.8;
            const top = 3.4;                     // 收起时方块底面离地高度
            const ph = (t / period + (p.phase || 0)) % 1;
            let dy;
            if (ph < 0.46) dy = top;                       // 悬停
            else if (ph < 0.52) dy = top * (1 - (ph - 0.46) / 0.06);  // 砸下（约 0.17 秒）
            else if (ph < 0.74) dy = 0;                    // 压在地面
            else if (ph < 1.00) dy = top * ((ph - 0.74) / 0.26);      // 缓慢收回
            else dy = top;
            return {
                m: translate(0, dy, 0),
                // 收起来的时候仍在球的跳跃高度之上，这里干脆不给碰撞盒，省一次无用的相交测试
                box: dy > 2.6 ? null : { x0: -0.70, x1: 0.70, y0: dy, y1: dy + 1.5, z0: -0.85, z1: 0.85 }
            };
        }
    });

    // ---------- 旋转横杆 ----------
    // 一根横杆绕场地中央的竖轴匀速旋转，杆端扫到跑道外。
    // 转到与跑道垂直时封住全宽（必须跳过或等），转到与跑道平行时它顺着中心线躺着，
    // 两侧各留一条缝（够绕过去，但要提前挪）——「掐着节拍冲」与落锤那种「停下来等」正好相反。
    //
    // 杆长 3.6 米是个容易被忽略的硬约束：杆绕中心扫过的是一个直径 3.6 米的圆盘，
    // 球直接从中间穿过去，所以「跳过去」要求球在整条弦上都在杆顶之上——弦长 = 2×(半长 + 杆厚 + 球半径)。
    // 杆太长的话，弹跃板的滞空段盖不住这条弦，就会出现「板明明弹了、球还是被杆尾扫下来」，
    // 而杆转到哪个角度全看相位，表现就是「有时候能过、有时候不能」。
    const SPIN_HALF = 1.8, SPIN_SEGS = 8;

    define("spinner", {
        defaultPeriod: 2.4,
        geo: function (b, theme, edge) {
            // 中心柱：说明这根杆绕的是什么在转
            b.add(RS.Geometry.cylinder(0.20, 1.10, 10), translate(0, 0.55, 0),
                { color: theme.obstacle });
            b.add(RS.Geometry.cylinder(0.24, 0.10, 10), translate(0, 1.10, 0),
                { color: edge, emissive: 1 });
            // 杆身：几何躺平沿 X 轴，运行时整体绕 Y 转
            b.add(RS.Geometry.box(SPIN_HALF * 2, 0.26, 0.26), translate(0, 0.52, 0),
                { color: theme.obstacle });
            // 两端各一颗发光头：暗背景里一眼看出杆转到哪了
            b.add(RS.Geometry.octahedron(0.20), translate(SPIN_HALF, 0.52, 0),
                { color: edge, emissive: 1 });
            b.add(RS.Geometry.octahedron(0.20), translate(-SPIN_HALF, 0.52, 0),
                { color: edge, emissive: 1 });
        },
        pose: function (t, p) {
            const period = p.period || 2.4;
            const dir = p.dir < 0 ? -1 : 1;
            const ph = (t / period + (p.phase || 0)) % 1;
            const ang = ph * 360 * dir;
            const rad = ang * Math.PI / 180;
            const cos = Math.cos(rad), sin = Math.sin(rad);

            // 斜杆没法用一个 AABB 表示：转到 45° 时包围盒面积大约是杆本身的两倍。
            // 沿杆切成 8 段、每段各取一个包围盒，球半径 0.4 时误差不到 0.1 米。
            const segLen = SPIN_HALF * 2 / SPIN_SEGS;
            const thick = 0.14;
            const boxes = [];
            for (let i = 0; i < SPIN_SEGS; i++) {
                const u0 = -SPIN_HALF + i * segLen;
                const u1 = u0 + segLen;
                // 绕 Y 转 θ 时 (u,0,0) 落到 (u·cosθ, 0, −u·sinθ)，与 MV.rotate 的符号一致
                const ax = cos * u0, az = -sin * u0;
                const bx = cos * u1, bz = -sin * u1;
                boxes.push({
                    x0: Math.min(ax, bx) - thick, x1: Math.max(ax, bx) + thick,
                    y0: 0.30, y1: 0.74,
                    z0: Math.min(az, bz) - thick, z1: Math.max(az, bz) + thick
                });
            }
            return { m: rotate(ang, 0, 1, 0), box: boxes };
        }
    });

    // ---------- 力场幕（半幅） ----------
    // 一扇幕只封住半条跑道，图案里并排放两扇、相位差半个周期：
    // 任何时刻至少有一半是开着的，玩家靠左右移动就能过去，不必干等。
    //
    // 早期版本是整面封全宽，只能等它自己缩下去——玩家的操作解决不了，那不合理。
    // 会改之后时序也要跟着收：挡路+过渡的总占比必须 ≤ 50%，否则两扇总有同时挡住的瞬间
    // （见下方 pose 的 0.08 / 0.42 / 0.50 分段，k > 0.22 的实际区间长度是 0.465 个周期）。
    //
    // 视觉上用发光竖条拼栅栏而不是半透明面（管线里没做 alpha 混合），
    // 生长交给缩放矩阵，不需要额外的动画状态。
    const FIELD_H = 3.0, FIELD_W = 2.1;

    define("field", {
        defaultPeriod: 2.8,
        geo: function (b, theme, edge) {
            // 竖条要够密：间距 0.23 米时它读起来是「一整面」，不是「几根能钻过去的柱子」，
            // 否则玩家会以为能从缝里挤过去，而碰撞其实是一整扇
            const n = 9, step = FIELD_W / n;
            for (let i = 0; i < n; i++) {
                const x = -FIELD_W / 2 + (i + 0.5) * step;
                b.add(RS.Geometry.box(0.055, FIELD_H, 0.055), translate(x, FIELD_H / 2, 0),
                    { color: edge, emissive: 1 });
            }
            // 顶梁、中梁、地梁：三道横线把竖条收成一扇「幕」
            b.add(RS.Geometry.box(FIELD_W, 0.13, 0.13), translate(0, FIELD_H - 0.065, 0),
                { color: edge, emissive: 1 });
            b.add(RS.Geometry.box(FIELD_W, 0.07, 0.07), translate(0, FIELD_H * 0.5, 0),
                { color: edge, emissive: 1 });
            b.add(RS.Geometry.box(FIELD_W, 0.09, 0.09), translate(0, 0.045, 0),
                { color: edge, emissive: 1 });
        },
        pose: function (t, p) {
            const period = p.period || 2.8;
            const ph = (t / period + (p.phase || 0)) % 1;
            // 0.00–0.08 长起来 / 0.08–0.42 挡路 / 0.42–0.50 退下去 / 0.50–1.00 空窗
            let k;
            if (ph < 0.08) k = ph / 0.08;
            else if (ph < 0.42) k = 1;
            else if (ph < 0.50) k = 1 - (ph - 0.42) / 0.08;
            else k = 0;

            return {
                // 下限不再压到 0.015：留 0.15 米高的一条矮栏，
                // 这样「这一侧现在是开着的」也看得出这里有一扇门，而不是凭空消失
                m: scale(1, Math.max(0.05, k), 1),
                // 长过球心高度才实打实地挡；更低的时候不给盒子，
                // 免得球从刚冒头的一排竖条上方擦过去也被判死
                box: k > 0.22 ? {
                    x0: -FIELD_W / 2, x1: FIELD_W / 2,
                    y0: 0, y1: FIELD_H * k,
                    z0: -0.10, z1: 0.10
                } : null
            };
        }
    });

    // ---------- 运行期 ----------

    function Obstacles(gl, track, theme, edgeColor) {
        this.gl = gl;
        this.track = track;
        this.theme = theme;
        this.edgeColor = edgeColor;
        this.items = [];
        this.solids = [];        // 本帧的世界空间碰撞盒，供球的碰撞查询使用
        this.meshes = {};        // 类型 -> Mesh（同类型共用一份几何）

        const self = this;
        (track.movers || []).forEach(function (m) {
            const spec = TYPES[m.type];
            if (!spec) {
                console.warn("[障碍] 未知类型:", m.type);
                return;
            }
            if (!self.meshes[m.type]) {
                const b = new RS.GeoBuilder();
                spec.geo(b, theme, edgeColor);
                self.meshes[m.type] = new RS.Mesh(gl, b.build());
            }
            self.items.push({
                spec: spec,
                mesh: self.meshes[m.type],
                anchor: m.anchor,
                params: m.params
            });
        });
    }

    /**
     * 推进到时间 t。
     * 同时刷新碰撞盒与绘制项——两者用的是同一个 pose，不会出现「看得见的和撞得到的」错位。
     */
    Obstacles.prototype.update = function (t) {
        const solids = this.solids;
        solids.length = 0;
        for (let i = 0; i < this.items.length; i++) {
            const it = this.items[i];
            const pose = it.spec.pose(t, it.params);
            it.model = mult(it.anchor, pose.m);
            if (pose.box) {
                // 一个障碍一帧可能对应多个碰撞盒（旋转横杆就是沿杆切成的 8 段），
                // 统一按数组处理，单个盒子的类型不用改
                const list = Array.isArray(pose.box) ? pose.box : [pose.box];
                for (let j = 0; j < list.length; j++) {
                    const w = RS.transformAabb(list[j], it.anchor);
                    w.moving = true;
                    solids.push(w);
                }
            }
        }
    };

    /**
     * 换一批实例（无尽模式回收块时用）。
     * 几何按类型缓存，实例只是「类型 + 世界锚点 + 参数」的列表，
     * 所以换块不需要重建任何 mesh，只重建这几十条记录。
     */
    Obstacles.prototype.setMovers = function (movers) {
        this.items.length = 0;
        const self = this;
        (movers || []).forEach(function (m) {
            const spec = TYPES[m.type];
            if (!spec) return;
            if (!self.meshes[m.type]) {
                const b = new RS.GeoBuilder();
                spec.geo(b, self.theme, self.edgeColor);
                self.meshes[m.type] = new RS.Mesh(self.gl, b.build());
            }
            self.items.push({
                spec: spec,
                mesh: self.meshes[m.type],
                anchor: m.anchor,
                // 先给一个合法矩阵占位：换块发生在球推进之后、本帧绘制之前，
                // 这一帧还没来得及跑 update()，model 是 undefined 会把 uniform 传炸
                model: m.anchor,
                params: m.params
            });
        });
    };

    /** 收集绘制项，交给 renderer 的 dynamicItems。 */
    Obstacles.prototype.collectDrawItems = function (out) {
        for (let i = 0; i < this.items.length; i++) {
            const it = this.items[i];
            out.push({ mesh: it.mesh, model: it.model, pulse: 0, castShadow: true });
        }
    };

    Obstacles.prototype.dispose = function () {
        for (const k in this.meshes) this.meshes[k].dispose();
        this.meshes = {};
        this.items = [];
        this.solids = [];
    };

    RS.Obstacles = Obstacles;
    RS.ObstacleTypes = TYPES;

})(window.RS = window.RS || {});
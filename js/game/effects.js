// effects.js —— 死亡、收集与拖尾的粒子演出
//
// 碰撞死亡：球碎成若干块，沿撞击法线方向飞散，受重力，逐渐缩小消失。
// 掉落死亡：不做粒子，由相机与球本身的坠落下沉承担（见 main.js 的 dying 状态）。
// 这样两种死法在视觉语言上是区分开的，而不是同一套特效换个颜色。
//
// 拖尾是第三套粒子：从球心撒出去、几乎不受重力、留在原地淡出。
// 因为粒子留在世界坐标里、而相机跟着球走，一串粒子自然就被拉成一条尾巴。

(function (RS) {
    "use strict";

    // 拖尾是持续发射的，池子要比纯演出时大得多，否则跑一会就开始"掉帧式"地断尾
    const MAX_PARTICLES = 168;

    function Effects(gl, theme) {
        this.gl = gl;
        this.items = [];
        // 单位立方体，靠模型矩阵缩放成不同大小；三种颜色各建一份网格
        this.meshes = [
            this.makeBoxMesh(theme.ball, 0),
            this.makeBoxMesh(theme.obstacle, 1),
            this.makeBoxMesh(theme.collectible, 2)
        ];
        // 拖尾的颜色是商品数据，换一次要重建网格（颜色写在顶点属性里，不能逐次绘制改）
        this.trailMesh = null;
        this.trailDef = null;
        this.rand = RS.makeRandom(9182);
        // 复用的临时矩阵，避免每帧给 GC 制造垃圾
        this._m = mat4();
        this._t = mat4();
        this._r = mat4();
        this._s = mat4();
    }

    Effects.prototype.makeBoxMesh = function (color, id) {
        const b = new RS.GeoBuilder();
        b.addBox(1, 1, 1, mat4(), { color: color });
        const mesh = new RS.Mesh(this.gl, b.build());
        mesh.variant = id;
        return mesh;
    };

    /** 撞击碎片。normal 是从碰撞点指向球心的方向，碎片大致沿它飞出去。 */
    Effects.prototype.spawnCrash = function (origin, normal, variant) {
        const count = 14;
        for (let i = 0; i < count; i++) {
            if (this.items.length >= MAX_PARTICLES) break;
            const spread = 3.2;
            const vx = normal[0] * (2.0 + this.rand() * 2.4) + (this.rand() - 0.5) * spread;
            const vy = 2.2 + this.rand() * 3.4;
            const vz = normal[2] * (2.0 + this.rand() * 2.4) + (this.rand() - 0.5) * spread;
            this.items.push({
                x: origin[0], y: origin[1], z: origin[2],
                vx: vx, vy: vy, vz: vz,
                size: 0.10 + this.rand() * 0.14,
                life: 0.55 + this.rand() * 0.45,
                maxLife: 1.0,
                angle: this.rand() * 360,
                axis: [this.rand() - 0.5, this.rand() - 0.5, this.rand() - 0.5],
                spin: 240 + this.rand() * 480,
                variant: variant === undefined ? 0 : variant
            });
        }
    };

    /**
     * 换一条拖尾。rate 为 0 就是关掉。
     * 用八面体而不是方块：方块在深空背景里一眼就是"方片"，八面体缩到十来个像素
     * 看起来更像一颗光点，和收集物是同一个家族。
     */
    Effects.prototype.setTrail = function (def) {
        // 换一次颜色就换一份网格，旧的必须释放，否则在商店里来回选会一路泄漏显存
        if (this.trailMesh) this.trailMesh.dispose();
        this.trailMesh = null;
        if (!def || !(def.rate > 0)) {
            this.trailDef = null;
            return;
        }
        this.trailDef = def;
        // 发光走的是 base*1.7+0.1，用原始商品色会直接顶成白色，
        // 先乘 0.55 才能把青色/金色留在屏幕上
        const cc = [def.color[0] * 0.55, def.color[1] * 0.55, def.color[2] * 0.55];
        const b = new RS.GeoBuilder();
        b.add(RS.Geometry.octahedron(0.5), mat4(), { color: cc, emissive: 1 });
        this.trailMesh = new RS.Mesh(this.gl, b.build());
    };

    /** 从球心撒一颗拖尾粒子。可见性靠寿命与缩小，不需要额外算淡出。 */
    Effects.prototype.spawnTrail = function (x, y, z) {
        const d = this.trailDef;
        if (!d || !this.trailMesh) return;
        if (this.items.length >= MAX_PARTICLES) return;

        const a = this.rand() * Math.PI * 2;
        const r = this.rand() * 0.20;
        this.items.push({
            x: x + Math.cos(a) * r,
            // 稍微偏下：尾巴贴着球走过的路面，比绕着球心撒更像"滚动带起的尘"
            y: y - 0.16 + (this.rand() - 0.5) * 0.20,
            z: z + Math.sin(a) * r,
            vx: (this.rand() - 0.5) * 0.55,
            vy: d.gravity ? 0.35 + this.rand() * 0.5 : -0.20 + this.rand() * 0.30,
            // driftZ：关卡里球自己在前进，粒子留在原地就是尾迹；
            // 商店里球只是原地滚、跑道在流动，得让粒子跟着跑道一起往后退，才拉得出尾巴
            vz: (this.rand() - 0.5) * 0.55 + (this.driftZ || 0),
            grav: d.gravity || 0,
            // 直径给到 radius 的 0.5~1.0 倍：球在屏幕上只有六十来像素，
            // 拖尾颗粒再大就成了一条白带子，看不出是"粒子"
            size: d.radius * (0.55 + this.rand() * 0.45),
            life: d.life * (0.72 + this.rand() * 0.52),
            maxLife: d.life,
            angle: this.rand() * 360,
            axis: [0.3, 1, 0.2],
            spin: 90,
            variant: -1
        });
    };

    /** 收集物被吃掉时的小爆开。 */
    Effects.prototype.spawnPickup = function (origin) {
        for (let i = 0; i < 7; i++) {
            if (this.items.length >= MAX_PARTICLES) break;
            const a = (i / 7) * Math.PI * 2;
            this.items.push({
                x: origin[0], y: origin[1], z: origin[2],
                vx: Math.cos(a) * 2.2, vy: 1.6 + this.rand() * 1.4, vz: Math.sin(a) * 2.2,
                size: 0.07 + this.rand() * 0.06,
                life: 0.34 + this.rand() * 0.18,
                maxLife: 0.52,
                angle: this.rand() * 360,
                axis: [0, 1, 0],
                spin: 360,
                variant: 2
            });
        }
    };

    Effects.prototype.update = function (dt) {
        const g = 18.0;
        for (let i = this.items.length - 1; i >= 0; i--) {
            const p = this.items[i];
            p.vy -= (p.grav === undefined ? g : p.grav) * dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            p.angle += p.spin * dt;
            p.life -= dt;
            if (p.life <= 0 || p.y < -18) this.items.splice(i, 1);
        }
    };

    Effects.prototype.clear = function () {
        this.items.length = 0;
    };

    /** 把粒子转成渲染器的 draw item。 */
    Effects.prototype.collectDrawItems = function (out) {
        for (let i = 0; i < this.items.length; i++) {
            const p = this.items[i];
            const lifeRatio = Math.max(0, p.life) / p.maxLife;
            const s = p.size * (0.4 + 0.6 * lifeRatio);
            const T = translate(p.x, p.y, p.z);
            const R = rotate(p.angle, p.axis[0], p.axis[1], p.axis[2]);
            const S = scale(s, s, s);
            const mesh = p.variant < 0 ? this.trailMesh : this.meshes[p.variant];
            if (!mesh) continue;
            out.push({
                mesh: mesh,
                model: mult(T, mult(R, S)),
                pulse: 0.5,
                castShadow: false
            });
        }
    };

    RS.Effects = Effects;

})(window.RS = window.RS || {});
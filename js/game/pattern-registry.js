// pattern-registry.js —— 图案注册表与图案构建上下文
//
// 「图案」是关卡的最小复用单元：一段 12~22 米长的跑道，自带造型和障碍。
// 图案在自己的局部空间里描述自己：
//   原点在入口中心，前进方向是 -Z，顶面在 y=0，左右是 ±X。
// 关卡构建时再把它整体搬到世界空间，所以图案定义完全不关心自己排在第几段、朝哪个方向。

(function (RS) {
    "use strict";

    const registry = {};

    /** 单四边形几何，UV 显式给（跑道顶面要用「米」做 UV 才能画出真实尺度的网格线）。 */
    function quadGeo(a, b, c, d, ua, ub, uc, ud) {
        const bld = new RS.Geometry.Builder();
        bld.quadUv(a, b, c, d, ua, ub, uc, ud);
        return bld.build();
    }

    /**
     * 图案构建上下文。
     * 所有坐标都是图案局部坐标；碰撞盒、地板矩形、收集物也一并登记在这里，
     * 由关卡构建器统一搬到世界空间——避免「画的位置」和「判定的位置」写两遍而写不一致。
     */
    function PatternContext(opts) {
        this.builder = new RS.GeoBuilder();
        this.theme = opts.theme;
        this.edgeColor = opts.edgeColor;
        this.dist = opts.dist || 0;      // 图案起点在关卡中的累计距离，用于网格 UV 连续
        this.floors = [];
        this.solids = [];
        this.pickups = [];
        this.movers = [];            // 动态障碍：只登记锚点与参数，几何与运动在 obstacles.js
        this.zones = [];             // 地面触发区（加速带 / 弹跃板）
        this.phantomTiles = [];      // 会周期性消失的地面块
        this.slideTiles = [];        // 会横向平移的地面块
        this.thickness = 0.7;
        // 转弯后的第一段用：从段起点往前这一段距离内，被拐角方块压住的那一侧路沿不画。
        // 那几米落在拐角方块内部，是两块地面的接缝而不是跑道边缘，
        // 画出来就是球还没拐弯时正前方横在路上的一条亮线。
        // 压住的是哪一侧由转向决定：右转压 +X，左转压 −X。
        this.entryGap = opts.entryGap || 0;
        this.entryGapSide = opts.entryGapSide || 1;
    }

    /** 通用长方体（局部坐标，y0 < y1）。 */
    PatternContext.prototype.box = function (x0, x1, y0, y1, z0, z1, color, opts) {
        opts = opts || {};
        const b = this.builder;
        const M = mat4();
        const style = { color: color, emissive: opts.emissive ? 1 : 0, grid: opts.grid ? 1 : 0 };
        const ua = [x0, this.dist - z0];
        const ub = [x1, this.dist - z0];
        const uc = [x1, this.dist - z1];
        const ud = [x0, this.dist - z1];

        // 顶面（+Y）
        b.add(quadGeo([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], ua, ub, uc, ud), M, style);
        // 底面（-Y）
        b.add(quadGeo([x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0],
            ud, uc, ub, ua), M, { color: color, emissive: style.emissive });
        // 左（-X）
        b.add(quadGeo([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1],
            [0, 0], [1, 0], [1, 1], [0, 1]), M, { color: color, emissive: style.emissive });
        // 右（+X）
        b.add(quadGeo([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0],
            [0, 0], [0, 1], [1, 1], [1, 0]), M, { color: color, emissive: style.emissive });
        // 前（+Z）
        b.add(quadGeo([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
            [0, 0], [1, 0], [1, 1], [0, 1]), M, { color: color, emissive: style.emissive });
        // 后（-Z）
        b.add(quadGeo([x1, y0, z1], [x0, y0, z1], [x0, y1, z1], [x1, y1, z1],
            [0, 0], [1, 0], [1, 1], [0, 1]), M, { color: color, emissive: style.emissive });
    };

    /**
     * 一段跑道（局部坐标，z0 > z1，即从 z0 延伸到更远的 z1）。
     * 自动登记地板矩形与两侧发光条。
     */
    PatternContext.prototype.runway = function (z0, z1, width, opts) {
        opts = opts || {};
        const w = width || 4;
        const half = w / 2;
        this.box(-half, half, -this.thickness, 0, z0, z1, this.theme.trackTop, { grid: 1 });
        this.floors.push({ x0: -half, x1: half, z0: z1, z1: z0 });

        if (opts.edge !== false) {
            const ew = 0.09;
            const inset = 0.10;
            // 被拐角方块压住的那一侧要往后让一段（见构造函数里的 entryGap）
            const gap = (z0 === 0) ? this.entryGap : 0;
            const mx0 = (gap && this.entryGapSide < 0) ? -gap : z0;
            const px0 = (gap && this.entryGapSide > 0) ? -gap : z0;
            this.box(-half + inset, -half + inset + ew, 0, 0.05, mx0, z1,
                this.edgeColor, { emissive: true });
            this.box(half - inset - ew, half - inset, 0, 0.05, px0, z1,
                this.edgeColor, { emissive: true });
        }
        return this;
    };

    /**
     * 幻影地板：一块会周期性消失的地面。
     * 只登记矩形与时间参数，几何由 main.js 用一份共用的小方块网格按实例画出来——
     * 因为每块地板的亮灭时刻都不一样，烘进整关的大 mesh 里就没法单独控制了。
     * @param opts { period, phase, duty }  duty 是一个周期里「有板」所占的比例
     */
    PatternContext.prototype.phantomTile = function (x, z, w, d, opts) {
        opts = opts || {};
        this.phantomTiles.push({
            x: x, z: z, w: w, d: d,
            period: opts.period || 2.6,
            phase: opts.phase || 0,
            duty: opts.duty === undefined ? 0.55 : opts.duty
        });
        return this;
    };

    /** 移动地板：整块地面沿局部 X 轴来回平移，站在上面的球会被一起带走。 */
    PatternContext.prototype.slideTile = function (x, z, w, d, opts) {
        opts = opts || {};
        this.slideTiles.push({
            x: x, z: z, w: w, d: d,
            amp: opts.amp === undefined ? 1.2 : opts.amp,
            period: opts.period || 3.0,
            phase: opts.phase || 0
        });
        return this;
    };

    /** 石柱：视觉上是圆柱，判定用外接方柱，玩家感知不到差别。 */
    PatternContext.prototype.pillar = function (x, z, radius, height) {
        const M = mult(translate(x, 0, z), translate(0, height / 2, 0));
        this.builder.add(RS.Geometry.cylinder(radius, height, 10), M,
            { color: this.theme.obstacle });
        // 柱顶发光环，让障碍在深色背景里更醒目
        const ringM = mult(translate(x, height - 0.12, z), mat4());
        this.builder.add(RS.Geometry.cylinder(radius * 1.06, 0.12, 10), ringM,
            { color: this.edgeColor, emissive: true });
        this.solid(x - radius * 0.85, -0.1, z - radius * 0.85,
            x + radius * 0.85, height, z + radius * 0.85);
        return this;
    };

    /**
     * 残栏柱：断面上的装饰短柱，**不登记碰撞盒**。
     * 只要立的位置在可站范围之外（球心最远到 |x| = 走廊半宽 − 球半径，球面再往外一个半径），
     * 就该不登记：一个「看得见、摸不着、却会判死」的柱子是隐形杀手。
     * 断口用一小块斜面收口，读作「上半截断了」，比一根齐头的圆棒更像废墟。
     */
    PatternContext.prototype.post = function (x, z, radius, height, color) {
        const col = color || this.theme.obstacle;
        const M = mult(translate(x, 0, z), translate(0, height / 2, 0));
        this.builder.add(RS.Geometry.cylinder(radius, height, 8), M, { color: col });
        const capM = mult(translate(x, height, z), rotate(16, 1, 0, 0));
        this.builder.add(RS.Geometry.pyramid(radius * 2.6, radius * 2.2), capM, { color: col });
        return this;
    };

    /** 矮墙：横向的一段实体，需要在缺口处走。 */
    PatternContext.prototype.wall = function (x0, x1, z, thickness, height) {
        const hz = thickness / 2;
        this.box(x0, x1, 0, height, z + hz, z - hz, this.theme.obstacle);
        this.box(x0, x1, height, height + 0.06, z + hz, z - hz,
            this.edgeColor, { emissive: true });
        this.solid(x0, -0.1, z - hz, x1, height, z + hz);
        return this;
    };

    /** 尖锥：跳板落点旁的威胁。 */
    PatternContext.prototype.cone = function (x, z, base, height) {
        const M = translate(x, 0, z);
        this.builder.add(RS.Geometry.pyramid(base, height), M, { color: this.theme.obstacle });
        this.solid(x - base / 2, -0.1, z - base / 2, x + base / 2, height * 0.55, z + base / 2);
        return this;
    };

    /** 登记一个动态障碍。（x, z）是它的锚点，运动方式由类型自己决定。 */
    PatternContext.prototype.mover = function (type, x, z, params) {
        this.movers.push({ type: type, x: x, z: z, params: params || {} });
        return this;
    };

    /** 登记一个地面触发区。（x, z）是中心，w × d 是它在跑道上的占地。 */
    PatternContext.prototype.zone = function (kind, x, z, w, d) {
        this.zones.push({
            kind: kind,
            r: { x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 }
        });
        return this;
    };

    /** 加速带：一段发光的横条，压过去就提速。 */
    PatternContext.prototype.boostPad = function (z, length) {
        const w = RS.Config.game.padWidth, d = length || 3.0;
        this.zone("boost", 0, z, w, d);
        // 三道横向亮条：既是提示，也是「这里能加速」的视觉语言
        for (let i = 0; i < 3; i++) {
            const zz = z + d / 2 - 0.5 - i * (d - 1) / 2;
            this.box(-1.2, 1.2, 0, 0.04, zz + 0.12, zz - 0.12, this.edgeColor, { emissive: 1 });
        }
        return this;
    };

    /** 弹跃板：一块嵌在地面里的发光板，踩上去把球弹起来。 */
    PatternContext.prototype.jumpPad = function (z) {
        const w = RS.Config.game.padWidth;
        // 判定区：横向 4.6 米。走廊半宽 2.0，取满 4 米时 x 正好落在边界上那一帧的浮点
        // 比较可能把球判在区外，索性放宽 0.6 米——贴边跑也算踩上。
        // 纵向：**近端必须留在 z−0.55**。起跳面一改，板后那条抛物线、落点、下一块板
        // 踩不踩得到、锥子摆哪，全都要重算；所以只往远端加深（1.8 → 2.6 米）：远端从
        // z−2.35 拉到 z−3.15，多出来的 0.8 米是「起跳晚了、在板后落地」的保险——落地
        // 那一帧仍然会被这一跳接住，而不是平地滚进后面的旋杆。
        this.zone("jump", 0, z - 1.85, 4.6, 2.6);
        // 板面与跑道齐平：抬高会让球的底部穿进去，一眼就看得出不对
        const z0 = z + 0.9, z1 = z - 0.9;      // z0 远端，z1 近端
        this.box(-w / 2, w / 2, 0, 0.04, z0, z1, this.theme.obstacle, { grid: 0 });
        // 一圈发光外沿：和「加速带的三道横条」区分开，看到边框就知道是块板
        const b = 0.10;
        this.box(-w / 2, w / 2, 0.04, 0.09, z0, z0 - b, this.edgeColor, { emissive: 1 });
        this.box(-w / 2, w / 2, 0.04, 0.09, z1 + b, z1, this.edgeColor, { emissive: 1 });
        this.box(-w / 2, -w / 2 + b, 0.04, 0.09, z0 - b, z1 + b, this.edgeColor, { emissive: 1 });
        this.box(w / 2 - b, w / 2, 0.04, 0.09, z0 - b, z1 + b, this.edgeColor, { emissive: 1 });
        // 板心一个朝前的三角箭头：读作「往前弹」，比一条横杠更像跳板
        this.box(-0.62, 0.62, 0.04, 0.09, z + 0.46, z + 0.18, this.edgeColor, { emissive: 1 });
        this.box(-0.38, 0.38, 0.04, 0.09, z + 0.18, z - 0.10, this.edgeColor, { emissive: 1 });
        this.box(-0.14, 0.14, 0.04, 0.09, z - 0.10, z - 0.38, this.edgeColor, { emissive: 1 });
        return this;
    };

    /** 登记一个实体碰撞盒（局部坐标）。 */
    PatternContext.prototype.solid = function (x0, y0, z0, x1, y1, z1) {
        this.solids.push({
            x0: Math.min(x0, x1), y0: Math.min(y0, y1), z0: Math.min(z0, z1),
            x1: Math.max(x0, x1), y1: Math.max(y0, y1), z1: Math.max(z0, z1)
        });
        return this;
    };

    /**
     * 收集物：默认悬在跑道上方 0.8 米，也可以指定高度（跳跃弧线上要用）。
     * opts.core 表示星核：体积更大、单颗分值更高，摆成三连就是一段值得冒险的路线。
     */
    PatternContext.prototype.pickup = function (x, z, y, opts) {
        const core = !!(opts && opts.core);
        this.pickups.push({
            x: x,
            y: (y === undefined ? 0.8 : y),
            z: z,
            core: core,
            value: core ? (opts.value || 3) : 1
        });
        return this;
    };

    /** 星核三连：横向排三颗，逼玩家在窄道上做一次小幅横移。 */
    PatternContext.prototype.pickupTriple = function (x, z, gap, y) {
        const g = gap === undefined ? 1.5 : gap;
        const h = y === undefined ? 0.8 : y;
        this.pickup(x - g, z, h, { core: true });
        this.pickup(x, z, h + 0.15, { core: true });
        this.pickup(x + g, z, h, { core: true });
        return this;
    };

    /** 沿跑道中线摆一排收集物。 */
    PatternContext.prototype.pickupLine = function (x, z0, z1, step) {
        const s = step || 2.5;
        for (let z = z0; z > z1 + 0.01; z -= s) this.pickup(x, z);
        return this;
    };

    RS.PatternContext = PatternContext;

    RS.Patterns = {
        register: function (def) {
            if (!def || !def.id) throw new Error("图案定义缺少 id");
            registry[def.id] = def;
        },
        get: function (id) {
            const p = registry[id];
            if (!p) throw new Error("未注册的图案: " + id);
            return p;
        },
        has: function (id) { return !!registry[id]; },
        ids: function () { return Object.keys(registry); }
    };

})(window.RS = window.RS || {});
// level-select.js —— 选关场景
//
// 选关不是一张贴图背景，而是真三维：两座发光石碑立在浮空石台上，
// 镜头在碑前缓慢横移；鼠标划到碑上会亮，点中则沿三次贝塞尔曲线飞进关卡。
//
// 拾取用射线与包围球求交，不读像素、不加额外的拾取缓冲：
// 由 camera.invViewProj 把屏幕坐标反投影成世界射线，再与每座碑的包围球算最近交点。

(function (RS) {
    "use strict";

    /** 碑的尺寸（米）。改这里就能调整体比例，几何会跟着重烘。 */
    const DIM = {
        baseW: 5.0, baseH: 0.5, baseD: 2.6,
        bodyW: 4.2, bodyH: 5.0, bodyD: 0.8,
        // 图标不再给固定的 y/z：它必须落在「眼点 → 碑面中心」那条射线上，
        // 由 iconGap（沿射线离碑面的距离）决定前后位置，见 collectDrawItems。
        iconGap: 1.05, iconR: 0.52
    };

    /** 齐次反投影：把 NDC 点搬到世界空间。 */
    function unproject(m, x, y, z, out) {
        const px = m[0] * x + m[4] * y + m[8] * z + m[12];
        const py = m[1] * x + m[5] * y + m[9] * z + m[13];
        const pz = m[2] * x + m[6] * y + m[10] * z + m[14];
        const pw = m[3] * x + m[7] * y + m[11] * z + m[15];
        const inv = 1 / (pw || 1);
        out[0] = px * inv;
        out[1] = py * inv;
        out[2] = pz * inv;
        return out;
    }

    /** 射线与球求交，返回最近的正向距离，不相交返回 -1。 */
    function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
        const mx = ox - cx, my = oy - cy, mz = oz - cz;
        const b = mx * dx + my * dy + mz * dz;
        const c = mx * mx + my * my + mz * mz - r * r;
        const disc = b * b - c;
        if (disc < 0) return -1;
        const s = Math.sqrt(disc);
        const t0 = -b - s;
        const t1 = -b + s;
        if (t0 > 0) return t0;
        if (t1 > 0) return t1;      // 视点在球内
        return -1;
    }

    function LevelSelect(gl, theme, levels) {
        this._gl = gl;
        this.theme = theme;
        this.cfg = RS.Config.select;
        this.levels = levels;
        this.hover = -1;
        this.debugHover = -1;      // 调试用：?hover=N 固定高亮某一座
        this.entries = [];
        this._a = new Float32Array(3);
        this._b = new Float32Array(3);

        // 五座碑从左到右，顺序与键盘 1 / 2 / 3 / 4 / 5 一一对应。
        // 间距 5.2 米：碑宽 4.2，两碑之间还剩 1.0 米空隙，名牌勉强不互相压住；
        // 最外一座的中心在 ±10.4，碑身边缘 12.5，台面半宽给到 13.6。
        // 正式关那一座是个「章节门」：点进去换成五章，同一套场景、同一套布局。
        this.layout = [
            { key: "tutorial", x: -10.4, label: "教学关", note: "入门" },
            {
                key: "chapter", x: -5.2, label: "正式关", note: "五章",
                kind: "chapter", color: [1.00, 0.32, 0.78]
            },
            {
                key: "editor", x: 0, label: "编辑关卡", note: "自制序列",
                kind: "editor", color: [0.70, 0.76, 0.88]
            },
            { key: "endless", x: 5.2, label: "无尽模式", note: "直到坠落" },
            {
                key: "shop", x: 10.4, label: "商店", note: "星币兑换",
                kind: "shop", color: [1.00, 0.82, 0.42]
            }
        ];

        this.setLayout(this.layout);
        this.plateMesh = this._buildPlate();
    }

    /**
     * 换一批碑。
     * 主菜单和「正式关五章」共用这一个方法：主菜单点正式关时整批换成五章，
     * 从关卡退回主菜单时再换回来。碑的网格、名牌 DOM 都要跟着重建，
     * 否则旧碑会留在场景里、旧文字会贴在新的位置上。
     * @param {Array} layout [{key, x, label, note, kind, def, color, icon}]
     */
    LevelSelect.prototype.setLayout = function (layout) {
        for (let i = 0; i < this.entries.length; i++) {
            this.entries[i].mesh.dispose();
            this.entries[i].icon.dispose();
        }
        this.entries.length = 0;
        this.hover = -1;

        // 名牌是每帧投影贴上去的 DOM，entries 换了就得整批清掉重建
        const box = document.getElementById("select-labels");
        if (box) box.innerHTML = "";
        this._labels = null;

        for (let i = 0; i < layout.length; i++) {
            const it = layout[i];
            const def = it.def || (it.key ? this.levels[it.key] : null);
            // 编辑关卡 / 章节门 / 商店没有对应的 Level 定义，靠 kind 标记
            if (!def && !it.kind) continue;
            const color = it.color || (def && def.edgeColor) || this.theme.edgeColor;
            // 通关小星：这一关通关过几次，碑顶就亮几颗（最多三颗）。
            // 五关全开、不设顺序，所以「打过哪些」只能靠这个交代。
            const stars = it.kind === "shop" || it.kind === "chapter" || it.kind === "editor"
                ? 0 : Math.min(3, RS.Profile.clearCount(it.key));
            this.entries.push({
                key: it.key,
                kind: it.kind || "level",
                def: def,
                x: it.x,
                label: it.label,
                note: it.note,
                color: color,
                center: [it.x, 3.0, 0.3],
                labelPos: [it.x, 6.6, 0],
                mesh: this._buildBeacon(color, it.x, stars),
                icon: this._buildIcon(color, it.icon || it.key)
            });
        }
    };

    /** 回到主菜单那五座碑。 */
    LevelSelect.prototype.setRoot = function () {
        this.setLayout(this.layout);
    };

    /** 一座碑：底座 + 碑身 + 内凹面 + 左右竖光条 + 顶横光条 + 地面光环。 */
    LevelSelect.prototype._buildBeacon = function (color, x, stars) {
        const theme = this.theme;
        const stone = [0.17, 0.19, 0.30];
        const stoneLit = [0.24, 0.27, 0.41];
        // 发光部分压到 0.62：不压的话 emissive 会把它顶成白色，看不出是「青」还是「品红」
        const ec = [color[0] * 0.62, color[1] * 0.62, color[2] * 0.62];
        const d = DIM;
        const b = new RS.GeoBuilder();

        b.add(RS.Geometry.box(d.baseW, d.baseH, d.baseD),
            translate(x, d.baseH / 2, 0), { color: stoneLit });
        b.add(RS.Geometry.box(d.bodyW, d.bodyH, d.bodyD),
            translate(x, d.baseH + d.bodyH / 2, 0), { color: stone });
        // 内凹面：往前凸 0.1 米，避免与碑身共面闪烁
        b.add(RS.Geometry.box(d.bodyW - 0.8, d.bodyH - 0.7, 0.1),
            translate(x, d.baseH + d.bodyH / 2, d.bodyD / 2 + 0.04), { color: [0.19, 0.22, 0.33] });
        // 两道横向刻痕，让碑面不至于是一块纯黑洞
        for (let i = 0; i < 2; i++) {
            b.add(RS.Geometry.box(d.bodyW - 1.4, 0.05, 0.06),
                translate(x, d.baseH + 1.5 + i * 2.0, d.bodyD / 2 + 0.1),
                { color: [0.30, 0.34, 0.50] });
        }

        const sideX = (d.bodyW - 0.8) / 2;
        const cy = d.baseH + d.bodyH / 2;
        b.add(RS.Geometry.box(0.12, d.bodyH - 0.7, 0.14),
            translate(x - sideX, cy, d.bodyD / 2 + 0.1), { color: ec, emissive: 1 });
        b.add(RS.Geometry.box(0.12, d.bodyH - 0.7, 0.14),
            translate(x + sideX, cy, d.bodyD / 2 + 0.1), { color: ec, emissive: 1 });
        b.add(RS.Geometry.box(d.bodyW + 0.1, 0.13, d.bodyD + 0.12),
            translate(x, d.baseH + d.bodyH + 0.05, 0), { color: ec, emissive: 1 });
        b.add(RS.Geometry.box(d.bodyW + 0.1, 0.13, d.bodyD + 0.12),
            translate(x, d.baseH + 0.06, 0), { color: ec, emissive: 1 });

        // 碑前不放地面标记：底座本身已经足够指示位置，再加一片彩色圆盘只会抢戏

        // 通关小星：碑顶横光条上方三颗小金八面体，居中排开。
        // 颜色固定金色，不跟碑走——它表示的是「成绩」，不是这一关的主题色。
        const n = stars || 0;
        for (let i = 0; i < n; i++) {
            const off = (i - (n - 1) / 2) * 0.52;
            b.add(RS.Geometry.octahedron(0.17),
                translate(x + off, d.baseH + d.bodyH + 0.22, 0),
                { color: [0.62, 0.46, 0.10], emissive: 1 });
        }

        return new RS.Mesh(this._gl, b.build());
    };

    /**
     * 悬浮在碑前的标志物，单独一份网格，方便自转。
     * 教学关用球、正式关用星核，形态不同，隔远了也能一眼分清哪座是哪座。
     */
    LevelSelect.prototype._buildIcon = function (color, kind) {
        const b = new RS.GeoBuilder();
        if (kind === "tutorial") {
            b.add(RS.Geometry.sphere(DIM.iconR, 12, 8), mat4(), { color: color, emissive: 1 });
        } else if (kind === "editor") {
            // 编辑器用一个小方块
            b.add(RS.Geometry.box(DIM.iconR * 1.5, DIM.iconR * 1.5, DIM.iconR * 1.5), mat4(),
                { color: color, emissive: 1 });
        } else if (kind === "endless") {
            // 无尽模式用一座小塔：越往上越窄，正好对应「越跑越快」。
            // pyramid 的原点在底面，往下挪半个高度才能和球、八面体共用同一个悬浮中心
            b.add(RS.Geometry.pyramid(DIM.iconR * 1.9, DIM.iconR * 2.1),
                translate(0, -DIM.iconR * 1.05, 0), { color: color, emissive: 1 });
        } else if (kind === "chapter") {
            // 章节门：三层叠起来的石板，读作「里面还有好几层」
            const w = DIM.iconR * 1.5;
            for (let i = 0; i < 3; i++) {
                const k = 1 - i * 0.26;
                b.add(RS.Geometry.box(w * 2 * k, DIM.iconR * 0.34, w * 1.5 * k),
                    translate(0, (i - 1) * DIM.iconR * 0.62, 0), { color: color, emissive: 1 });
            }
        } else if (kind === "boss") {
            // 高难关：尖朝上的锥，和别的关卡摆在一起一眼就能挑出来
            b.add(RS.Geometry.pyramid(DIM.iconR * 1.9, DIM.iconR * 2.1),
                translate(0, -DIM.iconR * 1.05, 0), { color: color, emissive: 1 });
        } else if (kind === "shop") {
            // 商店用一枚竖立的小金币：八面体压扁成薄片，比球更像「可以花的钱」
            b.add(RS.Geometry.octahedron(DIM.iconR * 1.15),
                scale(1.0, 0.62, 0.22), { color: color, emissive: 1 });
        } else {
            b.add(RS.Geometry.octahedron(DIM.iconR), mat4(), { color: color, emissive: 1 });
        }
        return new RS.Mesh(this._gl, b.build());
    };

    /** 浮空石台：一块大石板 + 米制地砖 + 四边发光 + 下方几块悬空碎石。 */
    LevelSelect.prototype._buildPlate = function () {
        const theme = this.theme;
        const edge = [0.42, 0.68, 0.92];
        // 近处的边条会占很大像素，压暗一档免得抢戏
        const edgeDim = [edge[0] * 0.62, edge[1] * 0.62, edge[2] * 0.62];
        const HX = 13.6, HZ = 6;    // 半宽 / 半深：五座碑摆到 ±10.4，台面留到 ±13.6
        const b = new RS.GeoBuilder();
        b.add(RS.Geometry.box(HX * 2, 1.0, HZ * 2), translate(0, -0.5, 0), { color: theme.trackTop });

        // 顶面单独铺一层米制 UV 的薄板：跑道上的 1 米网格靠的是「以米为单位的 UV」，
        // box() 自带的是 0~1，直接贴上去整块地砖只会有 1 条线。
        const gb = new RS.Geometry.Builder();
        gb.quadUv([-HX, 0, HZ], [HX, 0, HZ], [HX, 0, -HZ], [-HX, 0, -HZ],
            [0, 0], [HX * 2, 0], [HX * 2, HZ * 2], [0, HZ * 2]);
        b.add(gb.build(), translate(0, 0.004, 0), { color: theme.trackTop, grid: 1 });

        b.add(RS.Geometry.box(HX * 2, 0.05, 0.14), translate(0, 0.02, HZ - 0.07), { color: edgeDim, emissive: 1 });
        b.add(RS.Geometry.box(HX * 2, 0.05, 0.14), translate(0, 0.02, -HZ + 0.07), { color: edgeDim, emissive: 1 });
        b.add(RS.Geometry.box(0.14, 0.05, HZ * 2), translate(HX - 0.07, 0.02, 0), { color: edgeDim, emissive: 1 });
        b.add(RS.Geometry.box(0.14, 0.05, HZ * 2), translate(-HX + 0.07, 0.02, 0), { color: edgeDim, emissive: 1 });

        // 台下的碎石：给「浮空」一个参照，否则整块石板像贴在幕布上。
        // 最外两块贴着台沿下方，视觉上像是从石台边缘崩落的
        const rub = [
            [-11.0, -2.6, -3.4, 3.4, 1.6, 2.8],
            [9.2, -3.4, 2.2, 2.6, 2.2, 2.0],
            [-2.4, -4.8, 4.6, 1.8, 1.2, 1.6],
            [12.6, -1.8, -5.2, 2.2, 1.4, 2.4],
            [2.6, -6.2, -6.0, 2.8, 1.0, 2.2],
            [-13.2, -2.2, 5.6, 2.0, 1.8, 1.8]
        ];
        for (let i = 0; i < rub.length; i++) {
            const r = rub[i];
            b.add(RS.Geometry.box(r[3], r[4], r[5]),
                mult(translate(r[0], r[1], r[2]), rotate(i * 23, 0, 1, 0)),
                { color: [0.10, 0.11, 0.18] });
        }
        return new RS.Mesh(this._gl, b.build());
    };

    /**
     * 屏幕坐标 → 最近的碑。
     * @param {RS.Camera} camera 已经 compute 过的相机
     * @param {number} ndcX -1~1
     * @param {number} ndcY -1~1
     * @returns {number} 命中项下标，没命中返回 -1
     */
    LevelSelect.prototype.pick = function (camera, ndcX, ndcY) {
        const a = unproject(camera.invViewProj, ndcX, ndcY, -1, this._a);
        const b = unproject(camera.invViewProj, ndcX, ndcY, 1, this._b);
        let dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
        const len = Math.hypot(dx, dy, dz) || 1;
        dx /= len; dy /= len; dz /= len;

        let best = -1, bestT = Infinity;
        const r = this.cfg.hitRadius;
        for (let i = 0; i < this.entries.length; i++) {
            const c = this.entries[i].center;
            const t = raySphere(a[0], a[1], a[2], dx, dy, dz, c[0], c[1], c[2], r);
            if (t > 0 && t < bestT) { bestT = t; best = i; }
        }
        return best;
    };

    /** 把场景推进动态绘制列表。未悬停的碑压暗，鼠标指到哪座哪座亮。 */
    LevelSelect.prototype.collectDrawItems = function (dyn, time) {
        dyn.push({ mesh: this.plateMesh, model: mat4(), pulse: 0, castShadow: false });
        for (let i = 0; i < this.entries.length; i++) {
            const e = this.entries[i];
            const hot = i === this.hover ? this.cfg.hoverPulse : this.cfg.dimPulse;
            dyn.push({ mesh: e.mesh, model: mat4(), pulse: hot, castShadow: false });

            // 图标必须落在「眼点 → 碑面中心」这条射线上。原因是透视：图标在碑面前 1 米
            // 左右，相机又在 19 米外，只要图标和碑面中心的横坐标不同，投影就会朝画面外侧
            // 偏——五座碑里最外侧那两座偏了将近半米，腿一拍就能看出「没摆在中间」。
            // 摆到射线上以后，图标的投影位置恒等于碑面中心的投影位置，机位怎么横移都居中。
            // 面中心取碑身中点 3.0 米高、内凹面正面 0.46 米深。
            const fy = DIM.baseH + DIM.bodyH / 2;
            const fz = DIM.bodyD / 2 + 0.06;
            const eye = this._eye || this.cfg.eye;
            let dx = eye[0] - e.x, dy = eye[1] - fy, dz = eye[2] - fz;
            const len = Math.hypot(dx, dy, dz) || 1;
            const bob = Math.sin(time * 1.6 + i * 2.1) * 0.12;
            // 上下浮动只加在世界 y 上，不沿射线走：横向投影不动，上下摆幅也不被距离吃掉
            const T = translate(e.x + dx / len * DIM.iconGap,
                fy + dy / len * DIM.iconGap + bob,
                fz + dz / len * DIM.iconGap);
            const R = mult(rotate(time * 42 + i * 30, 0, 1, 0), rotate(18, 1, 0, 0));
            dyn.push({ mesh: e.icon, model: mult(T, R), pulse: hot + 0.15, castShadow: false });
        }
    };

    /** 选关镜头：在基准位附近做小幅横移，画面不至于死板。 */
    LevelSelect.prototype.placeCamera = function (camera, time) {
        const c = this.cfg;
        const s = Math.sin(time * c.swaySpeed);
        const eye = [c.eye[0] + s * c.swayAmp, c.eye[1] + s * 0.3, c.eye[2] - Math.abs(s) * 0.6];
        camera.place(eye, c.target, 0);
        // 图标要沿「眼点 → 碑面」的射线摆，所以得留下本帧真实眼点：
        // 横移每帧都在动，用 c.eye 那个常量算出来的图标会跟着一起晃
        this._eye = eye;
    };

    // ---------------- 名牌 ----------------
    // 碑上要写「教学关」「正式关」，但几何拼不出汉字，贴图文字又得再开一套采样器。
    // 这里改成每帧把碑顶的世界坐标投影到屏幕，用绝对定位的 div 贴上去，文字永远清晰。

    function cssColor(c) {
        return "rgb(" + Math.round(c[0] * 255) + ","
            + Math.round(c[1] * 255) + ","
            + Math.round(c[2] * 255) + ")";
    }

    LevelSelect.prototype._ensureLabels = function () {
        if (this._labels) return;
        const box = document.getElementById("select-labels");
        this._labels = [];
        for (let i = 0; i < this.entries.length; i++) {
            const e = this.entries[i];
            const el = document.createElement("div");
            el.className = "sel-label";
            const name = document.createElement("b");
            name.textContent = e.label;
            const note = document.createElement("span");
            note.textContent = e.note;
            el.appendChild(name);
            el.appendChild(note);
            el.style.color = cssColor(e.color);
            box.appendChild(el);
            this._labels.push(el);
        }
    };

    /** 每帧更新：位置跟碑顶走，悬停的那座加 .hot。 */
    LevelSelect.prototype.updateLabels = function (camera, cssW, cssH) {
        this._ensureLabels();
        const m = camera.viewProj;
        for (let i = 0; i < this.entries.length; i++) {
            const el = this._labels[i];
            const p = this.entries[i].labelPos;
            const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
            const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
            const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
            if (w <= 0.001) { el.style.display = "none"; continue; }
            el.style.display = "";
            el.style.left = ((x / w) * 0.5 + 0.5) * cssW + "px";
            el.style.top = (1 - ((y / w) * 0.5 + 0.5)) * cssH + "px";
            el.classList.toggle("hot", i === this.hover);
        }
    };

    LevelSelect.prototype.hideLabels = function () {
        if (!this._labels) return;
        for (let i = 0; i < this._labels.length; i++) this._labels[i].style.display = "none";
    };

    RS.LevelSelect = LevelSelect;

})(window.RS = window.RS || {});
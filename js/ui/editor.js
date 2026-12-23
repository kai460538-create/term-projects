// editor.js —— 关卡编辑器
//
// 编辑单元是「图案」而不是单个障碍物：一关就是一条图案序列。
// 这样既够用（图案本身已经有十几种造型），又不会退化成自由摆放，
// 玩家随便摆一定会摆出物理上走不过去的关卡。
//
// 一块界面两个入口：选关页那座金碑，和暂停菜单里的「编辑关卡」。
// 左侧是序列，右侧是属性或图案库，中间露出来的画面是**整关**的三维预览：
// 只烘三段的话，镜头看向前十几米就会撞上「路断在半空」，
// 所以预览按整关烘，当前编辑的那一段在地面上铺一圈发光描边。

(function (RS) {
    "use strict";

    /** 图案库分组。新增图案时只改这里，右侧面板会自动多出一项。 */
    const CATALOG = [
        { group: "直道与地形", ids: ["straight", "straight_long", "narrow", "hole"] },
        { group: "静态障碍", ids: ["gate_side", "pillar_gate", "cone_run"] },
        { group: "动态障碍", ids: ["lift_row", "pendulum_hall", "gate_slide", "roller_run", "dash_lane",
            "slam_row", "spinner_gate", "force_gate"] },
        { group: "特殊地形", ids: ["phantom_walk", "slide_path", "jump_gap", "boost_run"] },
        { group: "转向", ids: ["turn_left", "turn_right"] },
        { group: "收尾", ids: ["finish"] }
    ];

    /** 主题色可选值。和两关固定色一致，外加一个金色，方便区分自制关。 */
    const EDGE_PRESETS = [
        [0.30, 0.90, 1.00],
        [1.00, 0.32, 0.78],
        [1.00, 0.74, 0.30],
        [0.62, 1.00, 0.55]
    ];

    /**
     * 外观：自制关卡也用「五章各一套氛围 + 旁生结构」，和无尽模式是同一个规矩——
     * 一套贯穿整关，不按区段换。区别只在这里不抽签：外观由玩家在面板上点，
     * 同一份关卡反复试玩时天光不该每次都变。
     */
    const STYLES = ["main1", "main2", "main3", "main4", "main5"];
    const DEFAULT_STYLE = "main1";
    const STYLE_NAMES = { main1: "一章", main2: "二章", main3: "三章", main4: "四章", main5: "五章" };

    /** 预览窗口的上限：整关都烘。只有超过这么多段才退回「选中段前后各 8 段」。 */
    const FULL_MAX = 40;
    const WINDOW = 8;

    const STORE_KEY = "rs.custom.level";


    function el(tag, cls, text) {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined) e.textContent = text;
        return e;
    }

    /**
     * @param {Object} hooks { exit(), play(levelDef) } —— 由 main 提供，编辑器不自己切状态
     */
    function Editor(gl, theme, hooks) {
        this._gl = gl;
        this.theme = theme;
        this.hooks = hooks || {};
        this.level = null;
        this.sel = 0;
        this.mode = "props";        // props | library
        this.track = null;
        this.mesh = null;
        this.obstacles = null;
        this.root = document.getElementById("editor");
        this.dom = {};
        this._buildDom();
    }

    // ---------------- DOM ----------------
    Editor.prototype._buildDom = function () {
        const root = this.root;
        root.innerHTML = "";
        const self = this;

        // 顶栏
        const bar = el("div", "ed-bar");
        bar.appendChild(el("span", "t", "关卡编辑器"));
        this.dom.sub = el("span", "s", "");
        bar.appendChild(this.dom.sub);
        const acts = el("div", "acts");
        [
            { k: "play", t: "试玩", cls: "primary" },
            { k: "save", t: "保存" },
            { k: "import", t: "导入 JSON" },
            { k: "export", t: "导出 JSON" },
            { k: "exit", t: "返回选关" }
        ].forEach(function (a) {
            const b = el("button", a.cls || "", a.t);
            b.dataset.act = a.k;
            acts.appendChild(b);
        });
        bar.appendChild(acts);
        bar.addEventListener("click", function (e) {
            const act = e.target.dataset && e.target.dataset.act;
            if (act) self._bar(act);
        });
        root.appendChild(bar);

        // 左栏：序列
        const left = el("aside", "ed-pane ed-left");
        const lh = el("div", "ed-h");
        lh.appendChild(el("b", "", "图案序列"));
        this.dom.count = el("span", "", "");
        lh.appendChild(this.dom.count);
        left.appendChild(lh);
        this.dom.list = el("ol", "ed-list");
        left.appendChild(this.dom.list);
        left.appendChild(el("div", "ed-tip", "Alt + ← / → 切换图案　·　Esc 返回选关"));

        const lf = el("div", "ed-f");
        const addBtn = el("button", "", "+ 添加图案");
        addBtn.dataset.act = "add";
        const clearBtn = el("button", "danger", "清空");
        clearBtn.dataset.act = "clear";
        lf.appendChild(addBtn);
        lf.appendChild(clearBtn);
        lf.addEventListener("click", function (e) {
            const act = e.target.dataset && e.target.dataset.act;
            if (act === "add") { self.mode = "library"; self._renderRight(); }
            else if (act === "clear") { self.level.patterns = []; self.sel = 0; self._refresh(); }
        });
        left.appendChild(lf);
        root.appendChild(left);

        // 右栏：属性 / 图案库
        const right = el("aside", "ed-pane ed-right");
        this.dom.right = right;
        root.appendChild(right);
    };

    // ---------------- 数据 ----------------
    Editor.prototype._blank = function () {
        return {
            id: "custom",
            name: "自制关卡",
            edgeColor: EDGE_PRESETS[2].slice(),
            style: DEFAULT_STYLE,
            patterns: [
                { id: "straight_long" }, { id: "straight" },
                { id: "pillar_gate" }, { id: "straight" },
                { id: "finish" }
            ]
        };
    };

    /** 打开编辑器；没有存档就用一份能直接试玩的样板关卡。 */
    Editor.prototype.open = function (level) {
        this.level = level || this.load() || this._blank();
        // 存档里可能是老结构（没有 style），补一个默认章，_styleDef 就不会取空
        if (!this.level.style) this.level.style = DEFAULT_STYLE;
        this.sel = 0;
        this.mode = "props";
        // 下次 placeCamera 直接落位：刚进来不该从上一关的机位滑过来
        this._camT = 0;
        this._eye = null;
        this._look = null;
        this._camSnap = true;
        this.root.classList.add("on");
        this._refresh();
    };

    Editor.prototype.close = function () {
        this.root.classList.remove("on");
        this._disposePreview();
    };

    Editor.prototype.load = function () {
        try {
            const raw = localStorage.getItem(STORE_KEY);
            if (!raw) return null;
            const lv = JSON.parse(raw);
            if (!lv || !Array.isArray(lv.patterns) || !lv.patterns.length) return null;
            // 存档里的图案 id 可能因为改名而不存在，逐条过滤，避免整关打不开
            lv.patterns = lv.patterns.filter(function (p) { return RS.Patterns.has(p.id); });
            // 旧存档没有 style 字段（这一版才加）：给个默认章，
            // 不能让「以前存过的关」因为多了一个字段就打不开
            lv.style = STYLES.indexOf(lv.style) >= 0 ? lv.style : DEFAULT_STYLE;
            return lv.patterns.length ? lv : null;
        } catch (e) {
            return null;
        }
    };

    Editor.prototype.save = function () {
        try {
            localStorage.setItem(STORE_KEY, JSON.stringify(this.level));
            this._toast("已保存到本机");
            return true;
        } catch (e) {
            this._toast("保存失败：" + (e && e.message ? e.message : e));
            return false;
        }
    };

    // ---------------- 右侧面板 ----------------
    Editor.prototype._renderRight = function () {
        const box = this.dom.right;
        box.innerHTML = "";
        const self = this;

        if (this.mode === "library") {
            const h = el("div", "ed-h");
            h.appendChild(el("b", "", "图案库"));
            h.appendChild(el("span", "", "插入到选中项之后"));
            box.appendChild(h);
            const body = el("div", "ed-body");
            const back = el("button", "", "← 返回属性");
            back.addEventListener("click", function () { self.mode = "props"; self._renderRight(); });
            body.appendChild(back);

            CATALOG.forEach(function (cat) {
                body.appendChild(el("div", "ed-group", cat.group));
                const wrap = el("div", "ed-lib");
                cat.ids.forEach(function (id) {
                    if (!RS.Patterns.has(id)) return;
                    const pat = RS.Patterns.get(id);
                    const b = el("button", "");
                    b.appendChild(document.createTextNode(pat.name));
                    const len = el("span", "len", pat.length + " m");
                    b.appendChild(len);
                    b.addEventListener("click", function () { self._addPattern(id); });
                    wrap.appendChild(b);
                });
                body.appendChild(wrap);
            });
            box.appendChild(body);
            return;
        }

        if (this.mode === "import") {
            const h0 = el("div", "ed-h");
            h0.appendChild(el("b", "", "导入 JSON"));
            h0.appendChild(el("span", "", "粘贴或选文件"));
            box.appendChild(h0);

            const ib = el("div", "ed-body");

            const ta = el("textarea", "ed-json");
            ta.placeholder = "把导出的 JSON 粘到这里";
            ta.spellcheck = false;
            ib.appendChild(ta);

            const row = el("div", "ed-row");
            const okBtn = el("button", "primary", "导入");
            const fileBtn = el("button", "", "选择文件…");
            const cancelBtn = el("button", "", "取消");
            row.appendChild(okBtn);
            row.appendChild(fileBtn);
            row.appendChild(cancelBtn);
            ib.appendChild(row);

            // 真·文件选择：<input type="file"> 在 file:// 下也能用，
            // 不依赖服务器，答辩现场直接双击 index.html 打开也能导入
            const picker = el("input");
            picker.type = "file";
            picker.accept = ".json,application/json";
            picker.style.display = "none";
            ib.appendChild(picker);

            okBtn.addEventListener("click", function () { self._applyJson(ta.value); });
            cancelBtn.addEventListener("click", function () {
                self.mode = "props";
                self._renderRight();
            });
            fileBtn.addEventListener("click", function () { picker.click(); });
            picker.addEventListener("change", function () {
                const f = picker.files && picker.files[0];
                if (!f) return;
                const fr = new FileReader();
                fr.onload = function () {
                    ta.value = String(fr.result);
                    self._applyJson(ta.value);
                };
                fr.onerror = function () { self._toast("读文件失败"); };
                fr.readAsText(f);
            });

            box.appendChild(ib);
            // 面板刚插进 DOM 才有焦点可言，放到下一轮任务里抢
            setTimeout(function () { ta.focus(); }, 0);
            return;
        }

        const h = el("div", "ed-h");
        h.appendChild(el("b", "", "关卡属性"));
        box.appendChild(h);
        const body = el("div", "ed-body");

        // 名称
        const r1 = el("div", "ed-row");
        r1.appendChild(el("label", "", "名称"));
        const nameIn = el("input");
        nameIn.type = "text";
        nameIn.value = this.level.name || "";
        nameIn.maxLength = 12;
        nameIn.addEventListener("input", function () {
            self.level.name = nameIn.value;
            self._syncBar();
        });
        r1.appendChild(nameIn);
        body.appendChild(r1);

        // 主题色
        const r2 = el("div", "ed-row");
        r2.appendChild(el("label", "", "光边"));
        const sw = el("div", "ed-swatches");
        EDGE_PRESETS.forEach(function (c, i) {
            const chip = el("i");
            chip.style.background = "rgb(" + Math.round(c[0] * 255) + ","
                + Math.round(c[1] * 255) + "," + Math.round(c[2] * 255) + ")";
            const on = self.level.edgeColor && Math.abs(self.level.edgeColor[0] - c[0]) < 0.01
                && Math.abs(self.level.edgeColor[1] - c[1]) < 0.01;
            if (on) chip.className = "on";
            chip.addEventListener("click", function () {
                self.level.edgeColor = c.slice();
                self._renderRight();
                self._rebuildPreview();
            });
            sw.appendChild(chip);
        });
        r2.appendChild(sw);
        body.appendChild(r2);

        // 光边在这儿的真实效力得写清楚：装备了光边皮肤时以皮肤为准（和正式关一个规矩），
        // 只有装备「原色」时这四个色块才生效。不写的话，玩家选了金色进关是紫的，
        // 只会以为是 bug
        const note = el("div", "ed-tip", "光边跟皮肤走；选「原色」时才用这里的颜色。");
        note.style.padding = "0 0 2px";
        body.appendChild(note);

        // 外观：五章各一套「氛围 + 旁生结构」，点一下预览里立刻换；
        // 试玩和进关用的是同一套（toLevel 会把这一章的 atmo / decor 一起带给玩法层）
        const r3 = el("div", "ed-row");
        r3.appendChild(el("label", "", "外观"));
        const styles = el("div", "ed-styles");
        const cur = this.level.style || DEFAULT_STYLE;
        STYLES.forEach(function (id) {
            const st = RS.Levels[id];
            if (!st) return;
            const btn = el("button", id === cur ? "on" : "");
            btn.title = st.name + (st.subtitle ? " · " + st.subtitle : "");
            const dot = el("i");
            const c = st.edgeColor || [0.5, 0.5, 0.5];
            dot.style.background = "rgb(" + Math.round(Math.min(1, c[0]) * 255) + ","
                + Math.round(Math.min(1, c[1]) * 255) + ","
                + Math.round(Math.min(1, c[2]) * 255) + ")";
            btn.appendChild(dot);
            btn.appendChild(document.createTextNode(STYLE_NAMES[id] || id));
            btn.addEventListener("click", function () {
                self.level.style = id;
                // 属性面板要重画（选中的那颗换环），预览要重烘（天光 + 旁生 + 描边颜色）
                self._renderRight();
                self._rebuildPreview();
            });
            styles.appendChild(btn);
        });
        r3.appendChild(styles);
        body.appendChild(r3);

        // 统计
        let total = 0, turns = 0;
        this.level.patterns.forEach(function (p) {
            const pat = RS.Patterns.get(p.id);
            total += pat.length;
            if (pat.turn) turns += 1;
        });
        const stat = el("div", "ed-stat");
        stat.innerHTML =
            "图案 <b>" + this.level.patterns.length + "</b> 段<br>" +
            "总长 <b>" + total + "</b> 米<br>" +
            "转向 <b>" + turns + "</b> 处";
        body.appendChild(stat);

        if (!this.level.patterns.length) {
            body.appendChild(el("div", "ed-stat", "序列为空，从左侧添加图案。"));
        }
        box.appendChild(body);
    };

    // ---------------- 左侧序列 ----------------
    Editor.prototype._renderList = function () {
        const list = this.dom.list;
        list.innerHTML = "";
        const self = this;
        const arr = this.level.patterns;

        if (!arr.length) {
            const li = el("li", "", "");
            li.style.cursor = "default";
            li.appendChild(el("span", "nm", "（空序列）"));
            list.appendChild(li);
            return;
        }

        arr.forEach(function (p, i) {
            const pat = RS.Patterns.has(p.id) ? RS.Patterns.get(p.id) : { name: p.id, length: 0 };
            const li = el("li", i === self.sel ? "on" : "");
            li.appendChild(el("span", "idx", String(i + 1)));
            li.appendChild(el("span", "nm", pat.name));
            li.appendChild(el("span", "len", pat.length + "m"));

            const ops = el("div", "ops");
            const up = el("button", "", "↑");
            up.title = "上移";
            up.addEventListener("click", function (e) { e.stopPropagation(); self._move(i, -1); });
            const dn = el("button", "", "↓");
            dn.title = "下移";
            dn.addEventListener("click", function (e) { e.stopPropagation(); self._move(i, 1); });
            const rm = el("button", "danger", "✕");
            rm.title = "删除";
            rm.addEventListener("click", function (e) { e.stopPropagation(); self._remove(i); });
            ops.appendChild(up);
            ops.appendChild(dn);
            ops.appendChild(rm);
            li.appendChild(ops);

            li.addEventListener("click", function () { self._select(i); });
            list.appendChild(li);
        });

        // 选中项滚进视野，长关序列才不用手动翻
        const on = list.querySelector("li.on");
        if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
    };

    // ---------------- 操作 ----------------
    Editor.prototype._select = function (i) {
        this.sel = i;
        this._renderList();
        this._rebuildPreview();
    };

    Editor.prototype._addPattern = function (id) {
        const at = Math.min(this.sel + 1, this.level.patterns.length);
        this.level.patterns.splice(at, 0, { id: id });
        this.sel = at;
        this.mode = "props";
        this._refresh();
        this._toast("已插入「" + RS.Patterns.get(id).name + "」");
    };

    Editor.prototype._move = function (i, d) {
        const arr = this.level.patterns;
        const j = i + d;
        if (j < 0 || j >= arr.length) return;
        const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
        this.sel = j;
        this._refresh();
    };

    Editor.prototype._remove = function (i) {
        this.level.patterns.splice(i, 1);
        this.sel = Math.max(0, Math.min(this.sel, this.level.patterns.length - 1));
        this._refresh();
    };

    Editor.prototype._bar = function (act) {
        if (act === "save") {
            this.save();
        } else if (act === "exit") {
            this.close();
            if (this.hooks.exit) this.hooks.exit();
        } else if (act === "play") {
            if (this.hooks.play) this.hooks.play(this.toLevel());
        } else if (act === "export") {
            this._export();
        } else if (act === "import") {
            this.mode = "import";
            this._renderRight();
        }
    };

    /**
     * 交给 Track.build 的关卡对象。终点缺失时自动补一段，否则跑不到结算。
     *
     * atmo / decor 从这一关的「外观」里取：玩法层本来就吃 def.atmo 和 def.decor，
     * 所以自制关也能带着自己那一章的天光和旁生结构进关，不用给玩法层加分支。
     */
    Editor.prototype.toLevel = function () {
        const pats = this.level.patterns.slice();
        if (!pats.length || pats[pats.length - 1].id !== "finish") pats.push({ id: "finish" });
        const st = this._styleDef();
        return {
            id: "custom",
            name: this.level.name || "自制关卡",
            subtitle: "自制 · " + pats.length + " 段",
            edgeColor: this.level.edgeColor,
            style: this.level.style || DEFAULT_STYLE,
            atmo: st ? st.atmo : null,
            decor: st ? st.decor : null,
            patterns: pats
        };
    };

    Editor.prototype._export = function () {
        const lv = this.toLevel();
        // 导出的只是关卡数据：atmo / decor 是按 style 去五章里取的，
        // 带出去等于把几千字符的贴图参数塞进玩家手改的 JSON 里
        delete lv.atmo;
        delete lv.decor;
        const txt = JSON.stringify(lv, null, 2);
        const blob = new Blob([txt], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = (this.level.name || "custom") + ".json";
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
        this._toast("已导出 JSON");
    };

    /**
     * 从文本装载一份关卡。只认 { name, edgeColor, patterns:[{id, params}] } 这一种形状，
     * 其余字段一律忽略。图案 id 不认识的逐条丢掉、不算整份失败——
     * 手改 JSON 时留了个旧名字，也还能把剩下的段救回来。
     */
    Editor.prototype._applyJson = function (text) {
        let raw;
        try {
            raw = JSON.parse(text);
        } catch (e) {
            this._toast("JSON 解析失败：" + (e && e.message ? e.message : e));
            return false;
        }
        if (!raw || !Array.isArray(raw.patterns)) {
            this._toast("缺少 patterns 数组");
            return false;
        }

        const keep = [];
        let dropped = 0;
        raw.patterns.forEach(function (p) {
            if (!p || typeof p.id !== "string" || !RS.Patterns.has(p.id)) { dropped += 1; return; }
            keep.push(p.params ? { id: p.id, params: p.params } : { id: p.id });
        });
        if (!keep.length) {
            this._toast("没有可用的图案");
            return false;
        }

        const col = raw.edgeColor;
        const colOk = Array.isArray(col) && col.length === 3
            && col.every(function (v) { return typeof v === "number" && isFinite(v); });

        this.level = {
            id: "custom",
            name: (typeof raw.name === "string" && raw.name) ? raw.name : "自制关卡",
            edgeColor: colOk ? col.slice() : EDGE_PRESETS[2].slice(),
            style: STYLES.indexOf(raw.style) >= 0 ? raw.style : DEFAULT_STYLE,
            patterns: keep
        };
        this.sel = 0;
        this.mode = "props";
        this._refresh();
        this._toast(dropped
            ? "导入 " + keep.length + " 段，丢弃 " + dropped + " 段未知图案"
            : "导入 " + keep.length + " 段");
        return true;
    };

    Editor.prototype._syncBar = function () {
        const n = this.level.patterns.length;
        let total = 0;
        this.level.patterns.forEach(function (p) {
            total += RS.Patterns.has(p.id) ? RS.Patterns.get(p.id).length : 0;
        });
        this.dom.sub.textContent = (this.level.name || "未命名") + "　·　" + n + " 段　·　" + total + " 米";
        this.dom.count.textContent = n + " / " + total + "m";
    };

    Editor.prototype._toast = function (msg) {
        const t = el("div", "", msg);
        t.style.cssText = "position:absolute;left:50%;bottom:60px;transform:translateX(-50%);"
            + "padding:7px 16px;border-radius:3px;background:rgba(10,14,28,.92);"
            + "border:1px solid rgba(120,150,190,.3);color:#e8eefc;letter-spacing:.08em;"
            + "pointer-events:none;transition:opacity .3s;z-index:5";
        this.root.appendChild(t);
        setTimeout(function () { t.style.opacity = "0"; }, 900);
        setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 1250);
    };

    // ---------------- 预览 ----------------
    Editor.prototype._disposePreview = function () {
        if (this.mesh) { this.mesh.dispose(); this.mesh = null; }
        if (this.decorMesh) { this.decorMesh.dispose(); this.decorMesh = null; }
        if (this.markerMesh) { this.markerMesh.dispose(); this.markerMesh = null; }
        if (this.obstacles) { this.obstacles.dispose(); this.obstacles = null; }
        this.track = null;
    };

    /** 这一关用哪一套外观（五章之一）。存档里的 style 坏了就回默认章。 */
    Editor.prototype._styleDef = function () {
        return RS.Levels[this.level && this.level.style] || RS.Levels[DEFAULT_STYLE] || null;
    };

    /**
     * 把外观的天光落到渲染器上。
     * 氛围是全局状态，离开编辑器时由 unloadLevel 收掉（它本来就 applyAtmosphere(null)），
     * 所以这里只管「进来时换上去」，不用负责还原。
     */
    Editor.prototype._applyStyle = function () {
        const st = this._styleDef();
        if (st && st.atmo && this.hooks.atmo) this.hooks.atmo(st.atmo);
    };

    /**
     * 烘预览。
     *
     * 上一版只烘「前一段 + 当前段 + 后一段」（约 50 米），而镜头看向前十几米，
     * 于是画面里必然出现「路延伸到一半就断在半空」，后半截图案压根不存在。
     * 现在整关都烘：图案和段是严格 1:1 的（track.js 里 segments.push({index})），
     * 所以第 i 段就是第 i 个图案，取景和描边都能直接按下标对上。
     * 实测整关烘焙 20 段也只有 4 毫秒左右，点列表重建不会卡；
     * 只有超过 FULL_MAX 段的巨型自制关才退回窗口，防止一次重建几百毫秒。
     */
    Editor.prototype._rebuildPreview = function () {
        this._applyStyle();
        this._disposePreview();
        const arr = this.level.patterns;
        if (!arr.length) {
            this.previewBase = 0;
            this.previewIndex = 0;
            return;
        }

        const i = Math.max(0, Math.min(this.sel, arr.length - 1));
        const from = arr.length > FULL_MAX ? Math.max(0, i - WINDOW) : 0;
        const to = arr.length > FULL_MAX ? Math.min(arr.length - 1, i + WINDOW) : arr.length - 1;

        // 逐条保位：认不出的图案补一段直道，不能 filter 掉——
        // 少一条，后面所有下标就整体错位，描边会圈到隔壁那段上
        const seq = [];
        for (let k = from; k <= to; k++) {
            const p = arr[k];
            seq.push(p && RS.Patterns.has(p.id) ? p : { id: "straight" });
        }

        const def = {
            name: this.level.name,
            edgeColor: this.level.edgeColor,
            patterns: seq
        };
        this.track = RS.Track.build(def, this.theme);
        this.mesh = new RS.Mesh(this._gl, this.track.mesh);
        this.obstacles = new RS.Obstacles(this._gl, this.track, this.theme,
            this.level.edgeColor || this.theme.edgeColor);
        this.track.dynamicSolids = this.obstacles.solids;
        this.obstacles.update(0);
        this.track.updateDynamic(0);

        // 当前图案在预览序列里的下标：整关烘时 from 是 0，窗口模式下前面有几段就偏几段
        this.previewIndex = i - from;
        this.previewBase = this.track.segments[this.previewIndex]
            ? this.track.segments[this.previewIndex].startDist : 0;

        this._rebuildDecor();
        this._rebuildMarker();
    };

    /** 旁生结构：借这一关外观所属那一章的，整关烘一份，和跑道分开一份网格。 */
    Editor.prototype._rebuildDecor = function () {
        const st = this._styleDef();
        if (!this.track || !st || !st.decor) return;
        const g = RS.Decor.build(this.track, st.decor);
        if (g) this.decorMesh = new RS.Mesh(this._gl, g);
    };

    /**
     * 选中那一段的发光描边：两条侧边 + 入口 / 出口横杠，贴地 2 厘米。
     *
     * 为什么不给整段换颜色而是画框：路面是玩家买的材质（一份贴图、一次 draw），
     * 没法单独染某一段；框是另烘的一小份几何，改段就重烘一次，几微秒的事。
     * 颜色固定用界面强调的青（= 左侧选中行的那一圈青），而不是关卡光边色——
     * 光边色本来就已经铺在路沿上，再用它画框，框和路沿同色同粗细，
     * 一眼看过去只会以为「边上亮了一点」。青框和任何一关的天光都不撞，
     * 又和列表里那行选中态是同一个色，两处一眼能对上。
     */
    Editor.prototype._rebuildMarker = function () {
        if (this.markerMesh) { this.markerMesh.dispose(); this.markerMesh = null; }
        if (!this.track) return;
        const seg = this.track.segments[this.previewIndex];
        if (!seg) return;

        // 框往外挪 0.3 米：路沿那条发光边本来就是关卡光边色，
        // 紧贴着它画框，两根亮线会糊成一根，读不出「框」
        const half = (seg.width || 4) * 0.5 + 0.30;
        const len = seg.length;
        // 底色压暗一档再交给 emissive：亮青直接加自发光会被顶成白色，
        // 顶面还要再吃一遍主光，白得更彻底——压到 0.66 才是屏幕上那个青
        const col = [0.12, 0.66, 0.82];
        const y = 0.015;
        const b = new RS.GeoBuilder();
        const M = seg.entry;
        // 两条侧边：沿段长铺到底（±3 厘米多伸一点，接缝处才不露缝）
        [-half, half].forEach(function (x) {
            b.add(RS.Geometry.box(0.07, 0.04, len + 0.06),
                mult(M, translate(x, y, -len / 2)), { color: col, emissive: true });
        });
        // 入口 / 出口横杠
        [0.03, len - 0.03].forEach(function (s) {
            b.add(RS.Geometry.box(half * 2, 0.04, 0.07),
                mult(M, translate(0, y, -s)), { color: col, emissive: true });
        });
        this.markerMesh = new RS.Mesh(this._gl, b.build());
    };

    /**
     * 编辑器态的摄像机：斜后方俯瞰当前图案。
     * 后退 11 米、抬 8.5 米、看前 13 米——原来是 15 / 13.5 / 10，站得太远太高，
     * 一段 20 米的图案在一千多像素宽的视口里只占一百多像素，看不出里面有什么。
     */
    Editor.prototype._camPose = function () {
        if (!this.track) return { eye: [0, 9, 14], look: [0, 0, -6] };
        const d = this.previewBase;
        // positionAt 把坐标写进第三个参数、返回命中的段，别把它当坐标用
        const a = new Float32Array(3);
        const b = new Float32Array(3);
        this.track.positionAt(d, 0, a);
        this.track.positionAt(Math.min(d + 3, this.track.totalLength), 0, b);
        let fx = b[0] - a[0], fz = b[2] - a[2];
        const len = Math.hypot(fx, fz) || 1;
        fx /= len; fz /= len;
        return {
            eye: [a[0] - fx * 11, a[1] + 8.5, a[2] - fz * 11],
            look: [a[0] + fx * 13, a[1] + 0.4, a[2] + fz * 13]
        };
    };

    /**
     * 点左侧（含图案库里点「添加」）之后镜头滑过去，而不是瞬移。
     * 时间常数约 0.09 秒，走完大约 0.3 秒：连点几下也跟得上，不会甩。
     * 跨度超过 120 米直接落位——那不是「附近看看」，是「跳到关尾」，
     * 让镜头飞六七百米只会让人晕。
     */
    Editor.prototype.placeCamera = function (camera) {
        const want = this._camPose();
        const now = performance.now();
        const dt = this._camT ? Math.min(0.05, (now - this._camT) / 1000) : 0;
        this._camT = now;

        let snap = !this._eye || !this._look || this._camSnap;
        if (!snap) {
            const dx = want.eye[0] - this._eye[0];
            const dy = want.eye[1] - this._eye[1];
            const dz = want.eye[2] - this._eye[2];
            if (Math.hypot(dx, dy, dz) > 120) snap = true;
        }

        if (snap) {
            this._eye = want.eye.slice();
            this._look = want.look.slice();
            this._camSnap = false;
        } else {
            const k = 1 - Math.exp(-dt * 11);
            for (let i = 0; i < 3; i++) {
                this._eye[i] += (want.eye[i] - this._eye[i]) * k;
                this._look[i] += (want.look[i] - this._look[i]) * k;
            }
        }
        camera.place(this._eye, this._look, 0);
    };

    Editor.prototype.update = function (time) {
        if (this.obstacles) this.obstacles.update(time);
        if (this.track) this.track.updateDynamic(time);
    };

    Editor.prototype.collectDrawItems = function (dyn) {
        if (this.mesh) dyn.push({ mesh: this.mesh, model: mat4(), castShadow: false });
        if (this.decorMesh) dyn.push({ mesh: this.decorMesh, model: mat4(), castShadow: false, isDecor: true });
        if (this.obstacles) this.obstacles.collectDrawItems(dyn);
        if (this.markerMesh) dyn.push({ mesh: this.markerMesh, model: mat4(), castShadow: false });
    };

    Editor.prototype._refresh = function () {
        this._renderList();
        this._renderRight();
        this._syncBar();
        this._rebuildPreview();
    };

    RS.Editor = Editor;

})(window.RS = window.RS || {});
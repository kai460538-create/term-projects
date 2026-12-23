// shop-ui.js —— 商店的界面层
//
// 布局是「中间留给三维展台」：左边一列分类，右边一列商品卡，底部一条详情。
// 所以两侧面板都固定在边上，宽度写死，中间那 40% 永远不被 DOM 挡住。
//
// 界面不直接改渲染状态，全部通过 host 回调：
//   host.onPreview(kind, id)  切换展台上那颗球
//   host.onEquip(kind, id)    真正装备（会写存档）
//   host.onClose()            返回选关
// 这样把「买什么」和「怎么显示」拆开，将来加新分类只需要加一行 CATS。

(function (RS) {
    "use strict";

    const CATS = [
        { key: "ball", name: "球皮肤", soon: false },
        { key: "trail", name: "滚动特效", soon: false },
        { key: "edge", name: "光边", soon: false },
        { key: "track", name: "跑道材质", soon: false }
    ];

    const RARITY = ["普通", "稀有", "传说"];

    function ShopUi(host) {
        this.host = host;
        this.root = null;
        this.cat = "ball";
        this.sel = 0;
    }

    ShopUi.prototype._build = function () {
        const root = document.createElement("div");
        root.id = "shop";

        root.innerHTML =
            '<div class="shop-bar">' +
            '<button class="bar-back" id="shop-back">← 返回</button>' +
            '<span class="t">星币商店</span>' +
            '<span class="bal">持有 <b id="shop-coins">0</b></span>' +
            '<button class="bar-grant" id="shop-grant">补给 +500</button>' +
            '<span class="hintk">← → 切换　·　Enter 购买 / 装备　·　Esc 返回</span>' +
            '</div>' +
            '<div class="shop-side">' +
            '<div class="shop-cats" id="shop-cats"></div>' +
            '</div>' +
            // 详情单独摆在左下角：它和分类不在同一栏，浮在画面之上
            '<div class="shop-detail" id="shop-detail"></div>' +
            '<div class="shop-grid" id="shop-grid"></div>';

        document.getElementById("app").appendChild(root);
        this.root = root;
        this.coinsEl = root.querySelector("#shop-coins");
        this.catsEl = root.querySelector("#shop-cats");
        this.gridEl = root.querySelector("#shop-grid");
        this.detailEl = root.querySelector("#shop-detail");

        const self = this;
        for (let i = 0; i < CATS.length; i++) {
            const c = CATS[i];
            const btn = document.createElement("button");
            btn.className = "shop-cat" + (c.key === this.cat ? " on" : "");
            btn.textContent = c.name;
            if (c.soon) btn.classList.add("soon");
            btn.addEventListener("click", function () {
                self.cat = c.key;
                self.sel = 0;
                self.refresh();
                self.host.onPreview(c.key, RS.Skins[c.key][0].id);
            });
            this.catsEl.appendChild(btn);
        }

        // 鼠标党用的两个入口：返回主页、演示补给
        root.querySelector("#shop-back").addEventListener("click", function () {
            self.host.onClose();
        });
        root.querySelector("#shop-grant").addEventListener("click", function () {
            self.host.onGrant();
        });
    };

    ShopUi.prototype.open = function () {
        if (!this.root) this._build();
        this.cat = "ball";
        // 选中「当前装备的那件」，玩家一进来光标就落在正在用的商品上
        const eq = RS.Profile.equipped(this.cat);
        const list = RS.Skins[this.cat];
        this.sel = 0;
        for (let i = 0; i < list.length; i++) if (list[i].id === eq) this.sel = i;
        // ?skin=xxx 直接把光标落在那件商品上，方便一次性截某张皮肤的商店图
        const want = new URLSearchParams(location.search).get("skin");
        if (want) {
            for (let i = 0; i < list.length; i++) if (list[i].id === want) this.sel = i;
        }
        this.root.classList.add("on");
        this.refresh();
        this.host.onPreview(this.cat, this.current().id);
    };

    ShopUi.prototype.close = function () {
        if (this.root) this.root.classList.remove("on");
    };

    /** 当前选中项。 */
    /**
     * 卡片左侧的小缩略图。跑道材质没有颜色可画，直接把贴图本身缩小贴上去，
     * 否则三件商品的缩略图只是三段渐变，看不出材质差别。
     */
    ShopUi.prototype.thumbStyle = function (kind, item) {
        if (kind === "track") {
            const cv = RS.Skins.drawTrack(item.id);
            if (cv) {
                // 只画一次，缓存起来：每次重绘都重画一遍 512×512 太浪费
                if (!item._thumb) {
                    const small = RS.Textures.canvas(96, 96);
                    small.getContext("2d").drawImage(cv, 0, 0, 96, 96);
                    item._thumb = small.toDataURL("image/png");
                }
                return "background-image:url(" + item._thumb + ");background-size:cover";
            }
        }
        return "background:" + item.css;
    };

    ShopUi.prototype.current = function () {
        const list = RS.Skins[this.cat];
        return list[RS.clamp(this.sel, 0, list.length - 1)];
    };

    ShopUi.prototype.move = function (d) {
        const n = RS.Skins[this.cat].length;
        this.sel = (this.sel + d + n) % n;
        this.refresh();
        this.host.onPreview(this.cat, this.current().id);
    };

    ShopUi.prototype.nextCat = function () {
        let i = 0;
        for (let k = 0; k < CATS.length; k++) if (CATS[k].key === this.cat) i = k;
        const next = CATS[(i + 1) % CATS.length];
        this.cat = next.key;
        this.sel = 0;
        this.refresh();
        this.host.onPreview(this.cat, this.current().id);
    };

    /**
     * 回车：没买就先买（买得起的话），买了就装备。
     * 购买后自动装备——商店里少一次点击，玩家马上能在展台上看到效果。
     */
    ShopUi.prototype.activate = function () {
        const kind = this.cat;
        const cat = this._catDef();
        if (cat.soon) return;
        const item = this.current();
        if (!RS.Profile.isOwned(kind, item.id)) {
            const r = RS.Profile.buy(kind, item.id, item.price);
            if (!r.ok) {
                this._flashDetail(r.reason === "poor" ? "星币不足" : "已经拥有");
                return;
            }
            this.host.onPaid();
        }
        if (RS.Profile.equip(kind, item.id)) {
            this.host.onEquip(kind, item.id);
        }
        this.refresh();
    };

    ShopUi.prototype._catDef = function () {
        for (let i = 0; i < CATS.length; i++) if (CATS[i].key === this.cat) return CATS[i];
        return CATS[0];
    };

    ShopUi.prototype._flashDetail = function (text) {
        if (!this.root) return;
        this.detailEl.classList.add("warn");
        const el = this.detailEl.querySelector(".d-warn");
        if (el) el.textContent = text;
        const self = this;
        setTimeout(function () { self.detailEl.classList.remove("warn"); }, 900);
    };

    /** 重画余额、分类高亮、卡片、详情。 */
    ShopUi.prototype.refresh = function () {
        if (!this.root) return;
        this.coinsEl.textContent = String(RS.Profile.coins());

        const cats = this.catsEl.querySelectorAll(".shop-cat");
        for (let i = 0; i < cats.length; i++) {
            cats[i].classList.toggle("on", CATS[i].key === this.cat);
        }

        const kind = this.cat;
        const cat = this._catDef();
        const list = RS.Skins[kind];
        const owned = RS.Profile.isOwned.bind(RS.Profile);
        const eq = RS.Profile.equipped(kind);

        this.gridEl.innerHTML = "";
        const self = this;
        for (let i = 0; i < list.length; i++) {
            const item = list[i];
            const has = owned(kind, item.id);
            const on = eq === item.id;

            const card = document.createElement("button");
            card.className = "shop-card"
                + (i === this.sel ? " sel" : "")
                + (on ? " eq" : "")
                + (has ? " has" : " lock")
                + (cat.soon ? " soon" : "");
            card.innerHTML =
                '<i class="thumb" style="' + self.thumbStyle(kind, item) + '"></i>' +
                '<span class="nm">' + item.name + '</span>' +
                '<span class="tag">' + (on ? "使用中" : has ? "已拥有" : item.price) + '</span>';
            (function (idx) {
                card.addEventListener("click", function () {
                    self.sel = idx;
                    self.refresh();
                    self.host.onPreview(self.cat, item.id);
                });
            })(i);
            this.gridEl.appendChild(card);
        }

        const item = this.current();
        const has = owned(kind, item.id);
        const on = eq === item.id;
        let act, actLabel;
        if (cat.soon) {
            act = "soon";
            actLabel = "下一批开放";
        } else if (on) {
            act = "on";
            actLabel = "使用中";
        } else if (has) {
            act = "equip";
            actLabel = "装备";
        } else {
            const poor = RS.Profile.coins() < item.price;
            act = poor ? "poor" : "buy";
            actLabel = poor ? "星币不足 · " + item.price : "购买 · " + item.price;
        }

        this.detailEl.innerHTML =
            '<div class="d-name">' + item.name +
            '<span class="rar r' + (item.rarity || 0) + '">' + RARITY[item.rarity || 0] + '</span></div>' +
            '<div class="d-desc">' + item.desc + '</div>' +
            '<div class="d-warn"></div>' +
            '<button class="d-act ' + act + '"' + (act === "on" || act === "poor" || act === "soon" ? " disabled" : "") +
            '>' + actLabel + '</button>';

        const btn = this.detailEl.querySelector(".d-act");
        if (btn && !btn.disabled) {
            btn.addEventListener("click", function () { self.activate(); });
        }
    };

    RS.ShopUi = ShopUi;

})(window.RS = window.RS || {});
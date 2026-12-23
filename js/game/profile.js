// profile.js —— 玩家存档
//
// 只存「跨局」的东西：星币余额、已购商品、当前装备、每关通关次数。
// 单局状态（分数、失误、里程）一律放在 app 里，不落盘——否则刷新页面会把
// 一局没跑完的进度也带回来。
//
// 存档只有一个键，带版本号。本项目不背历史包袱：版本不符就整档重置，
// 比写一堆迁移代码更划算，也不会因为半旧半新的字段把游戏读崩。

(function (RS) {
    "use strict";

    const KEY = "rs.profile";
    const VERSION = 1;

    /** 每个分类都至少有一件免费品，否则「已装备」会指向一个不存在的商品。 */
    function defaults() {
        return {
            v: VERSION,
            coins: 0,
            // 已购商品按分类存 id 数组。默认品一开始就在背包里。
            owned: {
                ball: ["plain"],
                trail: ["none"],
                edge: ["default"],
                track: ["default"]
            },
            equipped: {
                ball: "plain",
                trail: "none",
                edge: "default",
                track: "default"
            },
            // 关卡 id → 通关次数。首次通关奖励只发一次，靠它判断
            clears: {}
        };
    }

    const KINDS = ["ball", "trail", "edge", "track"];

    function Profile() {
        this.data = defaults();
        this.load();
    }

    Profile.prototype.load = function () {
        let raw = null;
        try { raw = localStorage.getItem(KEY); } catch (e) { raw = null; }
        if (!raw) return;
        let obj = null;
        try { obj = JSON.parse(raw); } catch (e) { obj = null; }
        if (!obj || obj.v !== VERSION) return;

        const d = defaults();
        if (typeof obj.coins === "number" && isFinite(obj.coins)) {
            d.coins = Math.max(0, Math.round(obj.coins));
        }
        for (let i = 0; i < KINDS.length; i++) {
            const k = KINDS[i];
            const owned = obj.owned && obj.owned[k];
            if (Array.isArray(owned)) {
                for (let j = 0; j < owned.length; j++) {
                    if (typeof owned[j] === "string" && d.owned[k].indexOf(owned[j]) < 0) {
                        d.owned[k].push(owned[j]);
                    }
                }
            }
            const eq = obj.equipped && obj.equipped[k];
            if (typeof eq === "string" && d.owned[k].indexOf(eq) >= 0) d.equipped[k] = eq;
        }
        if (obj.clears && typeof obj.clears === "object") {
            for (const id in obj.clears) {
                if (Object.prototype.hasOwnProperty.call(obj.clears, id)) {
                    const n = parseInt(obj.clears[id], 10);
                    if (n > 0) d.clears[id] = n;
                }
            }
        }
        this.data = d;
    };

    Profile.prototype.save = function () {
        // 隐私模式下 localStorage 会抛异常，写不进去就算了，本局照样能玩
        try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch (e) { /* 忽略 */ }
    };

    Profile.prototype.reset = function () {
        this.data = defaults();
        this.save();
    };

    // ---------------- 星币 ----------------

    Profile.prototype.coins = function () {
        return this.data.coins;
    };

    Profile.prototype.addCoins = function (n) {
        const add = Math.max(0, Math.round(n || 0));
        this.data.coins += add;
        this.save();
        return this.data.coins;
    };

    // ---------------- 商品 ----------------

    Profile.prototype.isOwned = function (kind, id) {
        const arr = this.data.owned[kind];
        return !!arr && arr.indexOf(id) >= 0;
    };

    Profile.prototype.equipped = function (kind) {
        return this.data.equipped[kind];
    };

    /**
     * 购买。不负责扣款前的确认弹窗，只做原子判断：
     * 已拥有、余额不足都直接拒绝，避免重复扣费。
     * @returns {{ok:boolean, reason?:string, coins?:number}}
     */
    Profile.prototype.buy = function (kind, id, price) {
        if (!this.data.owned[kind]) return { ok: false, reason: "kind" };
        if (this.isOwned(kind, id)) return { ok: false, reason: "owned" };
        const p = Math.max(0, Math.round(price || 0));
        if (this.data.coins < p) return { ok: false, reason: "poor" };
        this.data.coins -= p;
        this.data.owned[kind].push(id);
        this.save();
        return { ok: true, coins: this.data.coins };
    };

    /** 装备必须已拥有；否则拒绝，避免存档里出现买不起却能穿的组合。 */
    Profile.prototype.equip = function (kind, id) {
        if (!this.isOwned(kind, id)) return false;
        this.data.equipped[kind] = id;
        this.save();
        return true;
    };

    /**
     * 单纯扣款（复活这类一次性消耗用，不产生已购条目）。
     * 和 buy 一样是原子判断：余额不足就一分不扣，避免出现负余额。
     * @returns {boolean} 是否扣款成功
     */
    Profile.prototype.spend = function (n) {
        const p = Math.max(0, Math.round(n || 0));
        if (this.data.coins < p) return false;
        this.data.coins -= p;
        this.save();
        return true;
    };

    // ---------------- 通关记录 ----------------

    /**
     * 记一次通关。
     * @returns {boolean} 是否是这一关的第一次通关（首次奖励只发一次）
     */
    Profile.prototype.recordClear = function (levelId) {
        if (!levelId) return false;
        const first = !this.data.clears[levelId];
        this.data.clears[levelId] = (this.data.clears[levelId] || 0) + 1;
        this.save();
        return first;
    };

    Profile.prototype.clearCount = function (levelId) {
        return this.data.clears[levelId] || 0;
    };

    RS.Profile = new Profile();

})(window.RS = window.RS || {});
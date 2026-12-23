// state-machine.js —— 显式状态机
//
// 为什么值得单独写一层：
// 这个游戏至少有「选关 / 游玩 / 暂停 / 死亡演出 / 结算」五种状态，
// 如果只用 if 判断，很容易出现「躺在地上还能按 A/D」「结算界面还能点跑道」这类串台，
// 而且每加一个状态都要回头改所有分支。
// 这里把「每个状态允许接受什么输入」写进状态本身，输入分发先查状态再分发。

(function (RS) {
    "use strict";

    function StateMachine(host) {
        this.host = host;
        this.states = {};
        this.currentId = null;
        this.current = null;
    }

    StateMachine.prototype.register = function (id, def) {
        this.states[id] = def;
        return this;
    };

    StateMachine.prototype.change = function (id, payload) {
        const next = this.states[id];
        if (!next) throw new Error("未注册的状态: " + id);
        if (this.current && this.current.exit) this.current.exit(this.host);
        this.currentId = id;
        this.current = next;
        if (next.enter) next.enter(this.host, payload || {});
    };

    StateMachine.prototype.update = function (dt) {
        if (this.current && this.current.update) this.current.update(this.host, dt);
    };

    /**
     * @param {string} action  语义化动作名，如 "left" / "right" / "pause" / "confirm"
     * @returns {boolean} 是否被当前状态消费
     */
    StateMachine.prototype.handle = function (action, value) {
        const st = this.current;
        if (!st) return false;
        const allowed = st.actions;
        if (allowed && allowed.indexOf(action) === -1) return false;
        if (st.onInput) st.onInput(this.host, action, value);
        return true;
    };

    StateMachine.prototype.is = function (id) {
        return this.currentId === id;
    };

    RS.StateMachine = StateMachine;

})(window.RS = window.RS || {});
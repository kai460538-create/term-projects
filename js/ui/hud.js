// hud.js —— HTML overlay 界面
//
// 游戏内的 HUD 全部用 DOM 实现（说明书必做项 1 也明确要求 overlay），
// 好处是文字永远清晰、不占 WebGL 的绘制预算，改样式也不用碰着色器。

(function (RS) {
    "use strict";

    function Hud() {
        this.root = document.getElementById("hud");
        this.levelName = document.getElementById("hud-level");
        this.progressFill = document.getElementById("hud-progress-fill");
        this.progressText = document.getElementById("hud-progress-text");
        this.scoreEl = document.getElementById("hud-score");
        this.deathEl = document.getElementById("hud-death");
        this.overlay = document.getElementById("overlay");
        this.overlayBody = document.getElementById("overlay-body");
        this.overlayActions = document.getElementById("overlay-actions");
        this.flashEl = document.getElementById("flash");
        this.coachEl = document.getElementById("coach");
        this._flash = 0;
        this._coachT = 0;
    }

    Hud.prototype.setVisible = function (v) {
        this.root.style.opacity = v ? "1" : "0";
        // 阶段提示是独立于 #hud 的浮层，隐藏 HUD 时要一起收掉，否则会留在选关画面上
        if (!v) this.clearCoach();
    };

    Hud.prototype.setLevel = function (name) {
        this.levelName.textContent = name;
    };

    Hud.prototype.setProgress = function (p) {
        const pct = Math.round(p * 100);
        this.progressFill.style.width = pct + "%";
        this.progressText.textContent = pct + "%";
    };

    /**
     * 进度条 + 自定义读数。无尽模式没有终点，条按固定刻度走、文字直接写米数，
     * 所以不能复用 setProgress 的百分比文案。
     */
    Hud.prototype.setProgressRaw = function (ratio, text) {
        this.progressFill.style.width = Math.round(RS.clamp(ratio, 0, 1) * 100) + "%";
        this.progressText.textContent = text;
    };

    /** 本局拾取到的星币。跨局的余额不放在 HUD 上，结算面板里再给。 */
    Hud.prototype.setCoins = function (n) {
        this.scoreEl.textContent = String(n);
    };

    Hud.prototype.setDeaths = function (d) {
        this.deathEl.textContent = String(d);
    };

    /** 无敌模式的角标，只用来提示当前状态。 */
    Hud.prototype.setGod = function (on) {
        const el = document.getElementById("hud-god");
        if (el) el.style.opacity = on ? "1" : "0";
    };

    /** 静音角标，跟无敌角标同一套显示方式。 */
    Hud.prototype.setSound = function (muted) {
        const el = document.getElementById("hud-sound");
        if (el) el.style.opacity = muted ? "1" : "0";
    };

    /** 音乐关掉的角标。和「静音」分开写：两件事是两个键。 */
    Hud.prototype.setMusic = function (off) {
        const el = document.getElementById("hud-music");
        if (el) el.style.opacity = off ? "1" : "0";
    };

    /** 撞击时的一次白闪。强度 0~1，逐帧衰减。 */
    Hud.prototype.flash = function (strength) {
        this._flash = Math.max(this._flash, strength);
    };

    /**
     * 阶段提示（教学关用）：屏幕上方浮一条胶囊文字，seconds 秒后自己淡掉。
     * 计时放在 update 里逐帧扣，而不是 setTimeout——暂停、快进调试时不会错位。
     */
    Hud.prototype.setCoach = function (text, seconds) {
        if (!this.coachEl) return;
        this.coachEl.textContent = text;
        this.coachEl.classList.add("on");
        this._coachT = seconds || 3.4;
    };

    Hud.prototype.clearCoach = function () {
        if (!this.coachEl) return;
        this._coachT = 0;
        this.coachEl.classList.remove("on");
    };

    Hud.prototype.update = function (dt) {
        if (this._coachT > 0) {
            this._coachT -= dt;
            // 最后半秒先撤掉 on，让 CSS 的 0.28 秒淡出跑完再归零
            if (this._coachT <= 0.5) this.coachEl.classList.remove("on");
            if (this._coachT < 0) this._coachT = 0;
        }
        if (this._flash > 0.001) {
            this._flash = Math.max(0, this._flash - dt * 5.0);
            this.flashEl.style.opacity = String(this._flash * 0.55);
        } else if (this.flashEl.style.opacity !== "0") {
            this.flashEl.style.opacity = "0";
        }
    };

    /**
     * 显示遮罩。
     * @param {string} title
     * @param {string} body  允许少量 HTML（用 <b> 强调数值）
     * @param {Array} actions  [{label, action, primary}]
     */
    Hud.prototype.showOverlay = function (title, body, actions) {
        if (title) {
            this.overlayBody.innerHTML =
                '<h1>' + title + '</h1>' + (body ? '<p>' + body + '</p>' : "");
        } else {
            this.overlayBody.innerHTML = body || "";
        }
        this.overlayActions.innerHTML = "";
        (actions || []).forEach(function (a) {
            const btn = document.createElement("button");
            btn.textContent = a.label;
            if (a.primary) btn.className = "primary";
            btn.addEventListener("click", function () { a.onClick(); });
            document.getElementById("overlay-actions").appendChild(btn);
        });
        this.overlay.classList.add("visible");
    };

    Hud.prototype.hideOverlay = function () {
        this.overlay.classList.remove("visible");
    };

    /** 底部那行操作提示。选关态和游玩态内容不同，避免把「A/D 移动」留在选关画面上。 */
    Hud.prototype.setHint = function (text) {
        const el = document.getElementById("hint");
        if (el) el.textContent = text;
    };

    RS.Hud = Hud;

})(window.RS = window.RS || {});
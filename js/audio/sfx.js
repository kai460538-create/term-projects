/**
 * 程序合成音效。
 *
 * 整个项目不加载任何音频文件：这些都是几十毫秒的短音，用振荡器加噪声当场算，
 * 比拉一份资源还省事，也不影响「几何与光照全手写」这条主线。
 *
 * 浏览器不允许在用户手势之前启动音频，所以构造函数只备好参数，
 * 真正的 AudioContext 由 ensure() 在第一次按键 / 点击时创建。
 */
(function () {
    "use strict";
    const RS = window.RS = window.RS || {};

    /** 1 秒白噪声，所有噪声类音效共用，不用每次发声都重新填一遍缓冲。 */
    function makeNoise(ctx) {
        const n = Math.floor(ctx.sampleRate * 1.0);
        const buf = ctx.createBuffer(1, n, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < n; i++) data[i] = Math.random() * 2 - 1;
        return buf;
    }

    /**
     * 节流和连击计时用墙钟，不用 AudioContext.currentTime。
     * 上下文被系统挂起（切后台、换音频设备）时 currentTime 是停住的，
     * 拿它做间隔判断会让之后所有音效都被"间隔不足"挡掉，直到上下文恢复。
     */
    function nowSec() {
        return (window.performance && window.performance.now
            ? window.performance.now()
            : Date.now()) / 1000;
    }

    function Sfx(opts) {
        opts = opts || {};
        this.volume = opts.volume == null ? 0.45 : opts.volume;
        this.muted = false;
        this.ctx = null;
        this.master = null;
        this.noiseBuf = null;

        // 连续吃星核时音阶一级级往上爬，隔 1 秒没吃就回到起点
        this.streak = 0;
        this.streakAt = 0;

        // 同一音效的最小间隔：加速带那种持续触发区会每帧都通知，靠这个压成一串
        this.lastAt = {};
    }

    /** 创建（或恢复）音频上下文。必须在用户手势的调用栈里执行。 */
    Sfx.prototype.ensure = function () {
        if (this.ctx) {
            if (this.ctx.state === "suspended") this.ctx.resume();
            return this.ctx;
        }
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;

        const ctx = new AC();
        // 正常浏览器里，在手势的调用栈里 new 出来的上下文直接就是 running；
        // 但页面失焦、或是自动化环境里创建出来的可能落在 suspended，
        // 这里补一次 resume，省得玩家按第一下没声音、按第二下才响
        if (ctx.state === "suspended") ctx.resume();

        const master = ctx.createGain();
        master.gain.value = this.muted ? 0 : this.volume;
        master.connect(ctx.destination);

        this.ctx = ctx;
        this.master = master;
        this.noiseBuf = makeNoise(ctx);
        return ctx;
    };

    Sfx.prototype.setMuted = function (m) {
        this.muted = !!m;
        if (!this.ctx) return this.muted;
        // 用短时间常数平滑，直接赋值会在切换那一帧听到「咔」的爆音
        this.master.gain.setTargetAtTime(
            this.muted ? 0 : this.volume, this.ctx.currentTime, 0.015);
        return this.muted;
    };

    Sfx.prototype.toggleMute = function () {
        return this.setMuted(!this.muted);
    };

    /** 同一音效在 gap 秒内只响一次。 */
    Sfx.prototype._gate = function (name, gap) {
        const t = nowSec();
        const last = this.lastAt[name];
        if (last != null && t - last < gap) return false;
        this.lastAt[name] = t;
        return true;
    };

    /**
     * 一个带包络的振荡器。
     * f1 与 f0 不同就走指数扫频，相同（或省略）就是定频。
     */
    Sfx.prototype._tone = function (type, f0, f1, dur, peak, delay) {
        if (!this.ctx) return;
        const ctx = this.ctx;
        const t0 = ctx.currentTime + (delay || 0);

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(f0, t0);
        if (f1 && f1 !== f0) {
            osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + dur);
        }

        // 起音与收尾都用指数包络：线性包络在短音上听起来像开关灯
        const attack = Math.min(0.012, dur * 0.25);
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(peak, t0 + attack);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

        osc.connect(gain);
        gain.connect(this.master);
        osc.start(t0);
        osc.stop(t0 + dur + 0.02);
    };

    /** 一段带通扫频的噪声，用来做撞击和加速的气流声。 */
    Sfx.prototype._noise = function (dur, peak, f0, f1, q, delay) {
        if (!this.ctx) return;
        const ctx = this.ctx;
        const t0 = ctx.currentTime + (delay || 0);

        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;

        const filter = ctx.createBiquadFilter();
        filter.type = "bandpass";
        filter.Q.value = q || 1.2;
        filter.frequency.setValueAtTime(f0, t0);
        if (f1 && f1 !== f0) {
            filter.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t0 + dur);
        }

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(peak, t0 + Math.min(0.015, dur * 0.3));
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

        src.connect(filter);
        filter.connect(gain);
        gain.connect(this.master);
        src.start(t0);
        src.stop(t0 + dur + 0.02);
    };

    /** 吃到星核：音高按连击数一级级往上跳，连吃三颗就是一个上行小琶音。 */
    Sfx.prototype.collect = function () {
        if (!this.ctx || !this._gate("collect", 0.035)) return;
        const now = nowSec();
        this.streak = now - this.streakAt < 1.0 ? Math.min(this.streak + 1, 11) : 0;
        this.streakAt = now;

        const f = 880 * Math.pow(2, this.streak / 12);
        this._tone("triangle", f, f * 1.5, 0.14, 0.20);
        this._tone("sine", f * 2, f * 2, 0.07, 0.06, 0.01);
    };

    /** 弹跃板起跳：低频往上甩，跟球被抛起来的那一下对得上。 */
    Sfx.prototype.jump = function () {
        if (!this.ctx || !this._gate("jump", 0.08)) return;
        this._tone("sine", 240, 720, 0.20, 0.24);
        this._tone("triangle", 480, 1000, 0.11, 0.07, 0.02);
    };

    /** 踩上加速带：一段上扬的气流，配一点锯齿保证能听出来是「加速」不是「跳跃」。 */
    Sfx.prototype.boost = function () {
        if (!this.ctx || !this._gate("boost", 0.28)) return;
        this._noise(0.34, 0.13, 500, 2600, 0.9);
        this._tone("sawtooth", 180, 520, 0.26, 0.09);
    };

    /** 撞障碍：噪声爆点 + 低频闷响，尾巴给一个短促的高频「碎」。 */
    Sfx.prototype.crash = function () {
        if (!this.ctx) return;
        this._noise(0.22, 0.32, 1800, 200, 0.6);
        this._tone("sine", 120, 42, 0.30, 0.32);
        this._tone("square", 600, 90, 0.09, 0.08, 0.01);
    };

    /** 掉落：一路往下滑，比撞击安静，听感上「远了」。 */
    Sfx.prototype.fall = function () {
        if (!this.ctx) return;
        this._tone("sine", 520, 70, 0.70, 0.18);
        this._tone("triangle", 260, 40, 0.70, 0.09, 0.02);
    };

    /** 过关：三个音的上行，最后一颗拖长。 */
    Sfx.prototype.finish = function () {
        if (!this.ctx) return;
        const notes = [523.25, 659.25, 783.99, 1046.5];
        for (let i = 0; i < notes.length; i++) {
            this._tone("triangle", notes[i], notes[i], 0.20, 0.16, i * 0.09);
        }
        this._tone("sine", 1046.5, 1046.5, 0.55, 0.08, 0.36);
    };

    /** 通过存档点：两声很轻的上行，比吃星核低一档，不抢收集物的存在感。 */
    Sfx.prototype.checkpoint = function () {
        if (!this.ctx || !this._gate("checkpoint", 0.5)) return;
        this._tone("sine", 660, 660, 0.12, 0.10);
        this._tone("sine", 990, 990, 0.18, 0.08, 0.10);
    };

    /** 界面提示：kind = "hover" | "pick" | "back"。 */
    Sfx.prototype.ui = function (kind) {
        if (!this.ctx) return;
        if (kind === "hover") this._tone("sine", 1320, 1320, 0.05, 0.035);
        else if (kind === "pick") this._tone("square", 660, 990, 0.10, 0.06);
        else this._tone("sine", 520, 380, 0.10, 0.05);
    };

    RS.Sfx = Sfx;
})();
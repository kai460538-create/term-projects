/**
 * 程序合成背景音乐。
 *
 * 和 sfx.js 同一条思路：不加载任何音频文件，所有音符用振荡器当场算出来。
 * 复用 sfx 建好的 AudioContext（一个页面开两个上下文会互相抢音频设备），
 * 但走自己的一条总线——M 只管音效，N 只管音乐，互不牵连。
 *
 * 三条底线：
 *   1. 排音只看 AudioContext 的时间轴，不看 rAF。掉帧、切后台、无头浏览器
 *      的 0.2 倍速都不会把拍子拖乱（这一点 rAF 做不到，之前踩过）。
 *   2. 换场景不做「停掉再起」：旧曲淡出 0.32 秒，新曲从第一小节淡入 0.9 秒。
 *      场景本来就在换，曲子跟着换开头听感更自然，也不会留静音缝。
 *   3. 每小节的和弦、琶音、点缀音全部由 preset 参数决定，不掷骰子——
 *      同一份 preset 每次听都是同一首，出问题能复现。
 *
 * 声部只有五个：pad 铺底 / bass 低音 / pluck 琶音 / bell 点缀 / perc 打击。
 * 五章的差别靠 preset 里的调式、速度和各声部配比拉出来，不靠换乐器。
 */
(function () {
    "use strict";
    const RS = window.RS = window.RS || {};

    /** 一小节的格数：4/4 拍，十六分音符一格。 */
    const STEPS_PER_BAR = 16;
    const MUTE_KEY = "rs.music.muted";
    const PREFS_KEY = "rs.music.prefs";

    /** MIDI 编号转频率。 */
    function mtof(m) {
        return 440 * Math.pow(2, (m - 69) / 12);
    }

    /**
     * 音阶级数转半音。级数可以越界（7 就是主音的高八度），
     * 和弦的 0/2/4 级就是靠这个一直往上叠。
     */
    function semi(scale, deg) {
        const n = scale.length;
        const oct = Math.floor(deg / n);
        const k = ((deg % n) + n) % n;
        return oct * 12 + scale[k];
    }

    /** 一段白噪声，打击声共用，不用每次发声都填一遍缓冲。 */
    function makeNoise(ctx) {
        const n = Math.floor(ctx.sampleRate * 0.5);
        const buf = ctx.createBuffer(1, n, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < n; i++) data[i] = Math.random() * 2 - 1;
        return buf;
    }

    function loadPrefs() {
        try {
            const raw = localStorage.getItem(PREFS_KEY);
            if (raw) return JSON.parse(raw) || {};
        } catch (e) { /* 隐私模式读不到，用默认值 */ }
        return {};
    }

    function savePrefs(obj) {
        try { localStorage.setItem(PREFS_KEY, JSON.stringify(obj)); } catch (e) { /* 写不进去就算了 */ }
    }

    function Music() {
        const prefs = loadPrefs();
        this.ctx = null;
        this.offline = false;

        this.volume = prefs.volume == null ? 0.34 : prefs.volume;
        this.muted = prefs.muted === true || localStorage.getItem(MUTE_KEY) === "1";

        this.out = null;      // 总音量 + 静音
        this.duck = null;     // 暂停、浮层时压低
        this.filter = null;   // 压低时同时闷掉高频
        this.bus = null;      // 场景淡入淡出
        this.delay = null;
        this.delayIn = null;
        this.delayWet = null;
        this.noiseBuf = null;

        this.preset = null;
        this.presetId = null;
        this.step = 0;
        this.nextTime = 0;
        this.dimmed = false;
        // 速度偏移：无尽模式靠它「越跑越快」。谱面本身不动，只是每秒排更多格
        this.bpmAdd = 0;

        this._want = null;    // 还没拿到上下文时先记下想放哪一首
        this._timer = null;
        this._swapTimer = null;
        this.live = 0;        // 正在发声的振荡器数，用来验证不长泄漏
    }

    // ---------------- 装配 ----------------

    /**
     * 挂到一个 AudioContext 上。正常流程由 main.js 在第一次按键/点击时
     * 用 sfx.ensure() 拿到的上下文调进来；render() 里用离线上下文调。
     */
    Music.prototype.attach = function (ctx, offline) {
        if (!ctx) return false;
        if (this.ctx === ctx) {
            if (ctx.state === "suspended") ctx.resume();
            return true;
        }
        this._bind(ctx, offline);
        if (!offline) {
            // 和 sfx 一样：上下文有可能是挂起状态起来的，补一次唤醒
            if (ctx.state === "suspended") ctx.resume();
            this._startTimer();
            if (this._want) {
                const want = this._want;
                this._want = null;
                this._swap(want);
            }
        }
        return true;
    };

    Music.prototype._bind = function (ctx, offline) {
        this.ctx = ctx;
        this.offline = !!offline;

        this.out = ctx.createGain();
        this.out.gain.value = this.muted ? 0 : this.volume;

        this.duck = ctx.createGain();
        this.duck.gain.value = 1;

        this.filter = ctx.createBiquadFilter();
        this.filter.type = "lowpass";
        this.filter.frequency.value = 18000;
        this.filter.Q.value = 0.4;

        this.bus = ctx.createGain();
        this.bus.gain.value = 0;

        this.bus.connect(this.filter);
        this.filter.connect(this.duck);
        this.duck.connect(this.out);
        this.out.connect(ctx.destination);

        // 反馈延迟：琶音和点缀音共用一条，量由各自的 send 控制。
        // 延迟时间取附点八分（3/16 拍），换曲时按新的 bpm 重算。
        this.delayIn = ctx.createGain();
        this.delay = ctx.createDelay(1.5);
        this.delayWet = ctx.createGain();
        const fb = ctx.createGain();
        fb.gain.value = 0.32;
        this.delay.delayTime.value = 0.28;
        this.delayWet.gain.value = 0.55;
        this.delayIn.connect(this.delay);
        this.delay.connect(fb);
        fb.connect(this.delay);
        this.delay.connect(this.delayWet);
        this.delayWet.connect(this.bus);

        this.noiseBuf = makeNoise(ctx);
    };

    /** 换曲子：旧曲淡出 → 换 preset、从第一小节重来 → 淡入。 */
    Music.prototype.play = function (id) {
        id = id || "home";
        if (this.presetId === id && this.preset) return;
        if (!this.ctx) { this._want = id; return; }
        this._swap(id);
    };

    Music.prototype._swap = function (id) {
        if (!this.ctx) return;
        const preset = RS.MusicPresets[id] || RS.MusicPresets.home;
        if (!preset) return;

        const self = this;
        const now = this.ctx.currentTime;
        const g = this.bus.gain;
        g.cancelScheduledValues(now);
        g.setValueAtTime(Math.max(0.0001, g.value), now);
        g.exponentialRampToValueAtTime(0.0001, now + 0.32);

        clearTimeout(this._swapTimer);
        this._swapTimer = setTimeout(function () {
            if (!self.ctx) return;
            self.presetId = preset.id;
            self.preset = preset;
            self.step = 0;
            // 换曲即回到谱面速度：新场景不该继承上一局的加速
            self.bpmAdd = 0;
            self.nextTime = self.ctx.currentTime + 0.05;
            // 附点八分的延迟跟着新速度走，不然慢曲子里回声会拖成一团
            self.delay.delayTime.setTargetAtTime((60 / self._bpm()) * 0.75, self.ctx.currentTime, 0.1);

            const t2 = self.ctx.currentTime;
            const g2 = self.bus.gain;
            g2.cancelScheduledValues(t2);
            g2.setValueAtTime(0.0001, t2);
            g2.exponentialRampToValueAtTime(self._busTarget(), t2 + 0.9);
        }, 340);
    };

    Music.prototype._busTarget = function () {
        return this.preset && this.preset.gain != null ? this.preset.gain : 0.9;
    };

    /** 当前实际速度 = 谱面速度 + 偏移。 */
    Music.prototype._bpm = function () {
        const base = this.preset ? this.preset.bpm : 100;
        return Math.max(40, Math.min(220, base + this.bpmAdd));
    };

    /**
     * 改速度偏移（无尽模式每 60 米 +2，封顶 +20）。
     * 只改“往后排”的格子，已经在响的音符不重算，所以不会听见跳变。
     */
    Music.prototype.setBpmAdd = function (v) {
        v = v || 0;
        v = Math.max(-40, Math.min(60, v));
        if (Math.abs(v - this.bpmAdd) < 0.001) return;
        this.bpmAdd = v;
        if (this.ctx && this.preset) {
            // 延迟时间跟着新速度走，不然提速后回声会糊在一起
            this.delay.delayTime.setTargetAtTime(
                (60 / this._bpm()) * 0.75, this.ctx.currentTime, 0.2);
        }
    };

    // ---------------- 状态 ----------------

    /** 浮层、暂停时把音乐压下去并闷掉高频，别跟界面抢注意力。 */
    Music.prototype.dim = function (on) {
        this.dimmed = !!on;
        if (!this.ctx) return;
        const t = this.ctx.currentTime;
        this.duck.gain.setTargetAtTime(on ? 0.34 : 1, t, 0.12);
        this.filter.frequency.setTargetAtTime(on ? 950 : 18000, t, 0.12);
    };

    Music.prototype.setMuted = function (m) {
        this.muted = !!m;
        if (this.ctx) {
            this.out.gain.setTargetAtTime(
                this.muted ? 0 : this.volume, this.ctx.currentTime, 0.02);
        }
        const prefs = loadPrefs();
        prefs.muted = this.muted;
        savePrefs(prefs);
        try { localStorage.setItem(MUTE_KEY, this.muted ? "1" : "0"); } catch (e) { /* 忽略 */ }
        return this.muted;
    };

    Music.prototype.toggleMute = function () {
        return this.setMuted(!this.muted);
    };

    /** 调试/验证用：一屏看完当前状态。 */
    Music.prototype.state = function () {
        return {
            id: this.presetId,
            want: this._want,
            bpm: this.preset ? +this._bpm().toFixed(1) : 0,
            bpmAdd: this.bpmAdd,
            step: this.step,
            bus: this.ctx ? +this.bus.gain.value.toFixed(3) : 0,
            out: this.ctx ? +this.out.gain.value.toFixed(3) : 0,
            duck: this.ctx ? +this.duck.gain.value.toFixed(3) : 0,
            dim: this.dimmed,
            muted: this.muted,
            live: this.live,
            ctx: this.ctx ? this.ctx.state : "none",
            t: this.ctx ? +this.ctx.currentTime.toFixed(2) : 0
        };
    };

    // ---------------- 排音 ----------------

    Music.prototype._startTimer = function () {
        const self = this;
        clearInterval(this._timer);
        this._timer = setInterval(function () { self._tick(); }, 25);
    };

    Music.prototype._tick = function () {
        const ctx = this.ctx;
        if (!ctx || !this.preset || this.offline) return;
        if (ctx.state === "suspended") return;

        // 刚从挂起里回来时 currentTime 可能领先很多，别一口气补几十小节
        if (this.nextTime < ctx.currentTime - 0.2) this.nextTime = ctx.currentTime + 0.02;

        const look = 0.18;
        let guard = 0;
        while (this.nextTime < ctx.currentTime + look && guard++ < 64) {
            this._step(this.step, this.nextTime);
            this.step++;
            this.nextTime += 60 / this._bpm() / 4;
        }
    };

    /**
     * 排第 i 格（i 从 0 起，每小节 16 格），绝对时间 t。
     * 这里不读 currentTime，离线渲染时才能一次性把整首排完。
     */
    Music.prototype._step = function (i, t) {
        const p = this.preset;
        if (!p) return;

        const bar = Math.floor(i / STEPS_PER_BAR);
        const s = i % STEPS_PER_BAR;
        const beat = 60 / this._bpm();
        const barLen = beat * 4;

        const prog = p.prog || [0];
        const deg = prog[bar % prog.length];
        const chord = [deg, deg + 2, deg + 4];
        const note = function (d, oct) {
            return p.root + semi(p.scale, d) + 12 * (oct || 0);
        };

        // pad：每小节头起一片，撑到小节末再收。两个略微失谐的锯齿叠一起才有厚度
        if (s === 0 && p.pad) {
            const pd = p.pad;
            const peak = pd.level / chord.length / 2;
            for (let c = 0; c < chord.length; c++) {
                const midi = note(chord[c], pd.oct || 0);
                this._tone({ type: "sawtooth", midi: midi, t: t, peak: peak, detune: -6,
                    attack: pd.attack, hold: barLen * 0.85, release: pd.release, cutoff: pd.cutoff });
                this._tone({ type: "sawtooth", midi: midi, t: t, peak: peak, detune: 7,
                    attack: pd.attack, hold: barLen * 0.85, release: pd.release, cutoff: pd.cutoff });
            }
            // 低八度垫一根正弦，让铺底有底
            this._tone({ type: "sine", midi: note(deg, (pd.oct || 0) - 1), t: t,
                peak: pd.level * 0.32, attack: pd.attack * 1.2,
                hold: barLen * 0.9, release: pd.release });
        }

        // bass：只在 preset 给的格子上出声，音程按和弦内的级数走
        if (p.bass && p.bass.level > 0) {
            for (let k = 0; k < p.bass.steps.length; k++) {
                const st = p.bass.steps[k];
                if (st[0] !== s) continue;
                this._tone({ type: "triangle", midi: note(deg + st[1], p.bass.oct || 0), t: t,
                    peak: p.bass.level, attack: 0.012, release: p.bass.decay });
            }
        }

        // pluck：十六分网格上的短音，音高在三和弦里轮着走
        if (p.pluck && p.pluck.level > 0 && p.pluck.pattern.charAt(s) === "x") {
            const idx = (bar * 3 + s) % chord.length;
            const lift = (s % 8 === 0) ? 1 : 0;   // 每半小节抬一个八度，句子才有起伏
            this._tone({ type: "triangle", midi: note(chord[idx], (p.pluck.oct || 0) + lift), t: t,
                peak: p.pluck.level, attack: 0.004, release: p.pluck.decay, send: p.pluck.send });
        }

        // bell：隔几小节在最高声部点一记，给长段铺底一个「换气」的点
        if (p.bell && p.bell.level > 0 && s === 0 && bar % (p.bell.every || 4) === 0) {
            const idx = (bar / (p.bell.every || 4)) % chord.length;
            this._tone({ type: "sine", midi: note(chord[chord.length - 1 - (idx | 0)], p.bell.oct || 3),
                t: t, peak: p.bell.level, attack: 0.01, release: p.bell.release, send: p.bell.send });
        }

        // perc：底鼓落在 1、3 拍，踩镲落反拍
        if (p.perc) {
            if (p.perc.kick > 0 && (s === 0 || s === 8)) this._kick(t, p.perc.kick);
            if (p.perc.hat > 0 && s % 2 === 1) this._hat(t, p.perc.hat);
        }
    };

    // ---------------- 发声 ----------------

    /**
     * 一个带包络的振荡器。
     * attack 起音时长（锯齿/正弦太陡会「咔」）、hold 保持、release 收尾。
     * cutoff 给一阶低通，pad 靠它压掉锯齿的毛刺；send 是往延迟送的量。
     */
    Music.prototype._tone = function (o) {
        const ctx = this.ctx;
        if (!ctx) return;
        const t = o.t;
        const atk = o.attack == null ? 0.01 : o.attack;
        const hold = o.hold == null ? 0 : o.hold;
        const rel = o.release == null ? 0.3 : o.release;
        const peak = Math.max(0.0002, o.peak == null ? 0.1 : o.peak);
        const end = t + atk + hold + rel;

        const osc = ctx.createOscillator();
        osc.type = o.type || "sine";
        osc.frequency.setValueAtTime(mtof(o.midi), t);
        if (o.detune) osc.detune.setValueAtTime(o.detune, t);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(peak, t + atk);
        if (hold > 0) gain.gain.setValueAtTime(peak, t + atk + hold);
        gain.gain.exponentialRampToValueAtTime(0.0001, end);

        let tail = gain;
        if (o.cutoff) {
            const f = ctx.createBiquadFilter();
            f.type = "lowpass";
            f.frequency.setValueAtTime(o.cutoff, t);
            f.Q.value = 0.6;
            gain.connect(f);
            tail = f;
        }
        osc.connect(gain);
        tail.connect(this.bus);

        if (o.send) {
            const s = ctx.createGain();
            s.gain.value = o.send;
            tail.connect(s);
            s.connect(this.delayIn);
        }

        osc.start(t);
        osc.stop(end + 0.06);
        this._track(osc);
    };

    /** 底鼓：正弦从 115 Hz 落到 44 Hz，落点那一下的冲击全靠这条扫频。 */
    Music.prototype._kick = function (t, peak) {
        const ctx = this.ctx;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(115, t);
        osc.frequency.exponentialRampToValueAtTime(44, t + 0.11);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(peak, t + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
        osc.connect(gain);
        gain.connect(this.bus);
        osc.start(t);
        osc.stop(t + 0.26);
        this._track(osc);
    };

    /** 踩镲：一小段高通噪声，别做太长，长了会盖住琶音。 */
    Music.prototype._hat = function (t, peak) {
        const ctx = this.ctx;
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const f = ctx.createBiquadFilter();
        f.type = "highpass";
        f.frequency.value = 7000;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(peak, t + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
        src.connect(f);
        f.connect(gain);
        gain.connect(this.bus);
        src.start(t);
        src.stop(t + 0.08);
        this._track(src);
    };

    /** 记一下这个源还在响，用来验证长跑不长泄漏。 */
    Music.prototype._track = function (node) {
        const self = this;
        this.live++;
        node.onended = function () { self.live--; };
    };

    // ---------------- 离线渲染（试听用） ----------------

    /**
     * 把一首曲子离线渲染出来，不走扬声器。
     * 试听文件就是这么来的：参数改了先渲染一段 wav 听，比进关卡跑一遍快得多。
     * bpmAdd 用来试听「无尽跑了一阵之后」的速度。
     */
    Music.prototype.render = function (id, seconds, sr, bpmAdd) {
        const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        if (!OAC) return Promise.reject(new Error("浏览器没有 OfflineAudioContext"));
        sr = sr || 22050;
        const preset = RS.MusicPresets[id] || RS.MusicPresets.home;

        const oac = new OAC(1, Math.ceil(seconds * sr), sr);
        const m = new Music();
        m.muted = false;
        m._bind(oac, true);
        m.out.gain.value = m.volume;
        m.presetId = preset.id;
        m.preset = preset;
        m.bpmAdd = bpmAdd || 0;
        m.bus.gain.value = m._busTarget();
        m.delay.delayTime.value = (60 / m._bpm()) * 0.75;

        const stepDur = 60 / m._bpm() / 4;
        let t = 0.05, i = 0;
        while (t < seconds) {
            m._step(i, t);
            i++;
            t += stepDur;
        }
        return oac.startRendering();
    };

    /** 渲染并转成 base64 wav，存在 window.__wavB64，返回长度（分段取用）。 */
    Music.prototype.renderToB64 = function (id, seconds, sr, bpmAdd) {
        return this.render(id, seconds, sr, bpmAdd).then(function (buf) {
            window.__wavB64 = Music.wavBase64(buf);
            return window.__wavB64.length;
        });
    };

    /** AudioBuffer → 16 位 PCM 的 wav，base64。 */
    Music.wavBase64 = function (buffer) {
        const ch = buffer.numberOfChannels;
        const n = buffer.length;
        const chan = [];
        for (let c = 0; c < ch; c++) chan.push(buffer.getChannelData(c));

        const bytes = 44 + n * ch * 2;
        const dv = new DataView(new ArrayBuffer(bytes));
        const str = function (o, s) {
            for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i));
        };
        str(0, "RIFF");
        dv.setUint32(4, bytes - 8, true);
        str(8, "WAVE");
        str(12, "fmt ");
        dv.setUint32(16, 16, true);
        dv.setUint16(20, 1, true);
        dv.setUint16(22, ch, true);
        dv.setUint32(24, buffer.sampleRate, true);
        dv.setUint32(28, buffer.sampleRate * ch * 2, true);
        dv.setUint16(32, ch * 2, true);
        dv.setUint16(34, 16, true);
        str(36, "data");
        dv.setUint32(40, n * ch * 2, true);

        let o = 44;
        for (let i = 0; i < n; i++) {
            for (let c = 0; c < ch; c++) {
                let v = chan[c][i];
                v = v < -1 ? -1 : (v > 1 ? 1 : v);
                dv.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
                o += 2;
            }
        }

        const u8 = new Uint8Array(dv.buffer);
        let s = "";
        const CHUNK = 0x8000;
        for (let i = 0; i < u8.length; i += CHUNK) {
            s += String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK));
        }
        return btoa(s);
    };

    RS.Music = Music;
})();

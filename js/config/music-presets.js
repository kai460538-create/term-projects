/**
 * 背景音乐的「曲谱」。
 *
 * 一首曲子 = 一份参数：调式、主音、速度、和弦走向，以及各声部开到多大。
 * 引擎（js/audio/music.js）只认这些字段，不自己编曲，所以要换曲子只改这里。
 *
 * 记法约定：
 *   root   主音的 MIDI 编号（60 = 中央 C）。48 是 C3，50 是 D3。
 *   scale  一个八度内的半音表，从主音算起。0 2 3 5 7 9 10 是多利亚。
 *   prog   每小节用音阶里的第几级做和弦根音，按小节轮换。
 *   pattern 十六分音符一格，一小节 16 格。"x" 就是这一格弹一个音。
 *
 * 音色只用振荡器和噪声，所以「乐器」实际是波形 + 包络 + 低通 + 延迟的量。
 * pad 是长的、puck 是短的、bell 是稀疏的、perc 是打在拍点上的。
 */
(function () {
    "use strict";
    const RS = window.RS = window.RS || {};

    RS.MusicPresets = {
        /* ---------------- 主页：最空的一首，只有铺底和偶尔一记点缀 ----------------
         * 选关页没有球在跑，鼓一响就变成「等你操作」的催促感，所以整首没有打击。
         * 速度定在 72，比心跳略慢，站着挑关卡时不会烦。 */
        home: {
            id: "home",
            name: "静海",
            bpm: 72,
            root: 50,                       // D3
            scale: [0, 2, 3, 5, 7, 9, 10],  // 多利亚：小三度 + 大六度，暗但不苦
            prog: [0, 5, 3, 4],
            // 整体电平：各声部的 level 只管配比，响度统一在这里提。
            // 5.5 是拿离线渲染量出来的——峰值落在 -8 dBFS 上下，离削波还有 8 dB 余量
            gain: 5.5,
            pad: { level: 0.15, oct: 0, cutoff: 1150, attack: 1.4, release: 2.4 },
            bass: { level: 0.0, oct: -1, steps: [[0, 0]], decay: 0.5 },
            pluck: { level: 0.055, oct: 2, decay: 0.55, send: 0.38, pattern: "x.......x......." },
            bell: { level: 0.085, oct: 4, every: 3, release: 3.0, send: 0.55 },
            perc: { kick: 0, hat: 0 }
        },

        /* ---------------- 教学关：有拍子，但仍然轻 ----------------
         * I–V–vi–IV，最不容易难听的一组走向；鼓只留每小节的 1、3 拍，
         * 让玩家把注意力放在「左右」上，而不是跟着节奏紧张。 */
        tutorial: {
            id: "tutorial",
            name: "启程",
            bpm: 96,
            root: 48,                       // C3
            scale: [0, 2, 4, 5, 7, 9, 11],  // 大调
            prog: [0, 4, 5, 3],
            gain: 5.5,
            pad: { level: 0.12, oct: 0, cutoff: 1600, attack: 0.7, release: 1.2 },
            bass: { level: 0.10, oct: -1, steps: [[0, 0], [8, 4]], decay: 0.42 },
            pluck: { level: 0.07, oct: 1, decay: 0.30, send: 0.26, pattern: "x..x..x.x..x..x." },
            bell: { level: 0.045, oct: 3, every: 4, release: 2.0, send: 0.45 },
            perc: { kick: 0.16, hat: 0.022 }
        },

        /* ---------------- 第一章：品红护墙 ----------------
         * 小调里最「正」的一条走向，速度比教学关快一档，鼓补到四拍都在，
         * 但踩镲留得轻——这一章玩家还在学看弯，不该被节奏推着跑。 */
        main1: {
            id: "main1",
            name: "残垣",
            bpm: 112,
            root: 45,                       // A2
            scale: [0, 2, 3, 5, 7, 8, 10],  // 自然小调
            prog: [0, 3, 4, 3],
            gain: 5.0,
            pad: { level: 0.14, oct: 0, cutoff: 1300, attack: 0.5, release: 1.0 },
            bass: { level: 0.12, oct: -1, steps: [[0, 0], [8, 4]], decay: 0.38 },
            pluck: { level: 0.075, oct: 1, decay: 0.26, send: 0.30, pattern: "x..x..x.x..x..x." },
            bell: { level: 0.05, oct: 3, every: 4, release: 1.8, send: 0.45 },
            perc: { kick: 0.15, hat: 0.020 }
        },

        /* ---------------- 第二章：悬浮残块 ----------------
         * 这一章地板会走、会亮，听觉上也别给实心的东西：鼓压到最轻，
         * 延迟开大，琶音稀疏地飘，像声音也被留在原地等一拍才跟上。 */
        main2: {
            id: "main2",
            name: "浮影",
            bpm: 118,
            root: 42,                       // F#2
            scale: [0, 2, 3, 5, 7, 8, 10],  // 自然小调
            prog: [0, 5, 3, 4],
            gain: 5.0,
            pad: { level: 0.15, oct: 0, cutoff: 950, attack: 0.9, release: 1.6 },
            bass: { level: 0.10, oct: -1, steps: [[0, 0], [10, 4]], decay: 0.55 },
            pluck: { level: 0.085, oct: 2, decay: 0.42, send: 0.58, pattern: "x.....x...x....." },
            bell: { level: 0.06, oct: 3, every: 6, release: 2.6, send: 0.60 },
            perc: { kick: 0.10, hat: 0.028 }
        },

        /* ---------------- 第三章：双侧光轨 ----------------
         * 一整条弯道接弯道，节奏就写得密：十六分铺满，抬八度落在半小节上，
         * 让「一直在转」这件事有个均匀的推力。 */
        main3: {
            id: "main3",
            name: "长轨",
            bpm: 124,
            root: 43,                       // G2
            scale: [0, 2, 3, 5, 7, 9, 10],  // 多利亚：和主页同调式，但快得多
            prog: [0, 4, 3, 5],
            gain: 5.0,
            pad: { level: 0.12, oct: 0, cutoff: 1500, attack: 0.35, release: 0.8 },
            bass: { level: 0.12, oct: -1, steps: [[0, 0], [6, 4], [12, 2]], decay: 0.26 },
            pluck: { level: 0.065, oct: 1, decay: 0.20, send: 0.24, pattern: "x.x.x.x.x.x.x.x." },
            bell: { level: 0.04, oct: 3, every: 8, release: 1.4, send: 0.40 },
            perc: { kick: 0.13, hat: 0.026 }
        },

        /* ---------------- 第四章：深渊巨柱 ----------------
         * 弗里吉亚的二级是半音，一进去就有「压着」的感觉，正好配这一章
         * 落锤、巨柱往下的重量。速度提上来，琶音却退回稀疏，鼓扮演重物落地。 */
        main4: {
            id: "main4",
            name: "深柱",
            bpm: 130,
            root: 40,                       // E2
            scale: [0, 1, 3, 5, 7, 8, 10],  // 弗里吉亚
            prog: [0, 1, 0, 5],
            gain: 4.5,
            pad: { level: 0.16, oct: 0, cutoff: 820, attack: 0.6, release: 1.4 },
            bass: { level: 0.14, oct: -1, steps: [[0, 0], [8, 0]], decay: 0.62 },
            pluck: { level: 0.07, oct: 1, decay: 0.30, send: 0.34, pattern: "x.......x...x..." },
            bell: { level: 0.045, oct: 3, every: 4, release: 2.2, send: 0.50 },
            perc: { kick: 0.20, hat: 0.014 }
        },

        /* ---------------- 第五章：断裂碑林 ----------------
         * 最高难度，给最快的速度（138）和唯一用和声小调的一首：第七级升高半音，
         * 导音一直想往上解决，听感就是「还没完」。鼓最重，踩镲十六分全给。 */
        main5: {
            id: "main5",
            name: "断碑",
            bpm: 138,
            root: 38,                       // D2
            scale: [0, 2, 3, 5, 7, 8, 11],  // 和声小调
            prog: [0, 5, 3, 4],
            gain: 4.6,
            pad: { level: 0.13, oct: 0, cutoff: 1700, attack: 0.25, release: 0.7 },
            bass: { level: 0.13, oct: -1, steps: [[0, 0], [4, 0], [8, 0], [12, 0]], decay: 0.22 },
            pluck: { level: 0.07, oct: 1, decay: 0.16, send: 0.22, pattern: "x.xx.xx.x.xx.xx." },
            bell: { level: 0.05, oct: 3, every: 4, release: 1.6, send: 0.46 },
            perc: { kick: 0.19, hat: 0.030 }
        },

        /* ---------------- 无尽：会加速的那首 ----------------
         * 基础 120，引擎按里程往上提（每 60 米 +2，封顶 +20），
         * 所以谱面要写成「不快也不慢」的样子，加速之后才不挤成一团。 */
        endless: {
            id: "endless",
            name: "远径",
            bpm: 120,
            root: 45,                       // A2
            scale: [0, 2, 3, 5, 7, 8, 10],  // 自然小调
            prog: [0, 4, 5, 3],
            gain: 5.0,
            pad: { level: 0.13, oct: 0, cutoff: 1400, attack: 0.4, release: 0.9 },
            bass: { level: 0.12, oct: -1, steps: [[0, 0], [8, 0]], decay: 0.30 },
            pluck: { level: 0.07, oct: 1, decay: 0.24, send: 0.30, pattern: "x..x..x.x.x.x.x." },
            bell: { level: 0.045, oct: 3, every: 6, release: 1.8, send: 0.48 },
            perc: { kick: 0.15, hat: 0.024 }
        },

        /* ---------------- 商店：慢下来的那一版 ----------------
         * 和教学关同一套调式与走向，速度降到 84，打击全撤。
         * 商店要听很久（挑商品、比价格），有鼓会变成催人走。 */
        shop: {
            id: "shop",
            name: "陈列",
            bpm: 84,
            root: 48,                       // C3
            scale: [0, 2, 4, 5, 7, 9, 11],  // 大调
            prog: [0, 4, 5, 3],
            gain: 5.5,
            pad: { level: 0.14, oct: 0, cutoff: 1100, attack: 1.2, release: 2.0 },
            bass: { level: 0.08, oct: -1, steps: [[0, 0]], decay: 0.6 },
            pluck: { level: 0.06, oct: 2, decay: 0.45, send: 0.42, pattern: "x.......x......." },
            bell: { level: 0.06, oct: 4, every: 3, release: 2.6, send: 0.55 },
            perc: { kick: 0, hat: 0 }
        }
    };
})();

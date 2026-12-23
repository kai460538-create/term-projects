// levels.js —— 关卡数据
//
// 关卡就是「图案 id 的序列」。真正的关卡编排在后期用编辑器产出，
// 这里先手写一条节奏合理的序列，保证第一周就能跑完整流程。
//
// 节奏规则（写进代码注释，改关卡时对着看）：
//   1. 每 6~8 秒一个事件，事件之间留 2~3 秒纯跑道喘息；
//   2. 刚转过弯的 3 米内不放障碍（相机还在转，玩家看不见）；
//   3. 同一时刻最多一个动态障碍起作用；
//   4. 检查点只会落在 checkpointSafe 的段边界上（由 track.js 自动插入）。
//
// 正式关分成五章，每章只靠一类机制做主角，玩家读的信息不一样：
//   一章看障碍位置、二章看地板亮灭、三章看弯什么时候来、四章看障碍相位，
//   五章把四种交替塞进一条路、取消长直道喘息。

(function (RS) {
    "use strict";

    function seq(ids) {
        return ids.map(function (id) {
            if (typeof id === "string") return { id: id };
            return id;
        });
    }

    const tutorial = {
        id: "tutorial",
        name: "启程",
        subtitle: "一条道，四种走法",
        edgeColor: [0.30, 0.90, 1.00],
        // 教学关也要有自己的天光：基准氛围是「选关页的夜空」，直接拿来跑教学关
        // 会显得路是浮在一张空白背景板上。这里给一层极淡的冷雾 + 一条压得很低的地平线，
        // 远景先褪掉、脚下有一条边，路才立得住。
        atmo: {
            fog: [0.052, 0.070, 0.098], fogDensity: 0.0134,
            ambient: [0.26, 0.32, 0.44], lightColor: [0.98, 1.00, 1.06],
            skyTint: [0.74, 0.90, 1.04], horizon: [0.12, 0.40, 0.54], horizonPow: 6.4
        },
        // 旁生：甲板边沿的残垣护墙。教学关这一份刻意调「静」：矮（0.7~1.4 米）、缺口长、
        // 残墩只冒到 3.2 米、发光边压暗，读起来像一条还在的旧石栏，不抢路面注意力。
        decor: { kind: "parapet", step: 2.8, inner: 4.10,
                 wMin: 0.90, wMax: 1.45, hMin: 0.60, hMax: 1.15,
                 pierP: 0.12, pierMin: 1.6, pierMax: 2.6,
                 runMin: 14, runMax: 30, gapMin: 14, gapMax: 28, looseP: 0.30,
                 tone: 0.40, glow: [0.10, 0.36, 0.50], seed: 20001 },
        patterns: seq([
            "straight_long",
            "straight",
            "narrow",
            "straight",
            "gate_side",
            "straight",
            "hole",
            "straight",
            "turn_right",
            "straight_long",
            "jump_gap",
            "cone_run",
            "straight",
            "lift_row",
            { id: "finish" }
        ])
    };

    // ---------------- 正式关 · 五章 ----------------

    /** 一章：只用基础障碍，正式版教学。 */
    const main1 = {
        id: "main1",
        name: "遗迹入口",
        subtitle: "提示到此为止",
        chapter: "第一章",
        edgeColor: [1.00, 0.32, 0.78],
        // 一章的边条是品红，雾就往品红偏一点：进关第一眼看到的是一段「偏暖的遗迹」，
        // 而不是默认夜空。浓度比二章略低，因为一章的路最宽、看得最远。
        atmo: {
            fog: [0.080, 0.042, 0.070], fogDensity: 0.0140,
            ambient: [0.30, 0.24, 0.36], lightColor: [1.06, 0.98, 1.04],
            skyTint: [1.00, 0.86, 0.99], horizon: [0.34, 0.08, 0.24], horizonPow: 6.8
        },
        // 旁生：同一道护墙，参数换成「厚、高、断得狠」——墙比教学关厚一倍、高到 2.6 米，
        // 缺口更长更零碎，残墩冒到 6 米（不进画面中心的视线高度以下，只把两侧压住），
        // 发光边换品红
        decor: { kind: "parapet", step: 2.8, inner: 4.10,
                 wMin: 1.05, wMax: 1.65, hMin: 0.85, hMax: 1.75,
                 pierP: 0.16, pierMin: 2.2, pierMax: 3.8,
                 runMin: 16, runMax: 44, gapMin: 10, gapMax: 24, looseP: 0.40,
                 tone: 0.46, glow: [0.86, 0.22, 0.58], seed: 20011 },
        patterns: seq([
            "straight", "straight_long", "narrow", "straight",
            "gate_side", "straight", "hole", "straight",
            "jump_gap", "straight", "boost_run", "straight",
            "turn_right", "straight", "pillar_gate", "straight",
            "lift_row", "straight", "cone_run", "turn_left",
            "straight_long", "gate_side", "straight", "pendulum_hall",
            "straight", "narrow", "straight", "hole",
            "turn_right", "straight", "boost_run", "straight",
            "jump_gap", "straight", { id: "finish" }
        ])
    };

    /** 二章：地形当主角，动态障碍只作点缀。 */
    const main2 = {
        id: "main2",
        name: "悬浮回廊",
        subtitle: "踩上去之前，它可能已经走了",
        chapter: "第二章",
        // 深蓝：这一章原来和教学关是同一个亮青（[0.30,0.90,1.00]），选关页上两座碑的边条
        // 一模一样。发光边在着色器里走 base×1.7+0.1，绿、蓝通道一过 0.52 就被截到 1，
        // 色相直接被吃掉——所以「挪一点绿」是看不出差别的，只能压通道把亮度本身拉开。
        // 压成深蓝以后冷感还在（这章整身建在冰上），和教学关的亮青一眼分得开。
        edgeColor: [0.14, 0.32, 1.00],
        // 速度曲线：一章 9.0→10.0 是基准，往后每章起点 +0.1、终速再抬一点，五章收在 9.5→11.5
        baseSpeed: 9.1,
        speedGain: 1.2,
        // 氛围：青灰薄雾 + 能看得很远。地形关最怕的就是看不远——
        // 幻影地板要提前看见才敢踩，所以雾浓度比其他章都低。
        atmo: {
            fog: [0.035, 0.075, 0.105], fogDensity: 0.0125,
            ambient: [0.27, 0.35, 0.43], lightColor: [0.98, 1.02, 1.05],
            skyTint: [0.80, 0.97, 1.05], horizon: [0.05, 0.20, 0.26], horizonPow: 5.0,
            flight: { lift: 1.5, time: 1.5 }
        },
        // 旁生：跑道下缘垂挂的碎石。这一章的路本来是「悬」的，得让它看出来
        decor: { kind: "debris", step: 13, seed: 20021 },
        patterns: seq([
            "straight", "phantom_bridge", "straight", "hole_narrow",
            "straight", "slide_bridge", "turn_left", "straight",
            "narrow", "phantom_bridge", "turn_right", "straight",
            "gate_side", "slide_bridge", "straight", "hole_narrow",
            "turn_left", "straight", "phantom_walk", "lift_row",
            "straight", "slide_bridge", "turn_right", "straight_long",
            "narrow", "phantom_bridge", "turn_left", "straight",
            "hole_narrow", "straight", "jump_gap", "straight",
            "boost_run", "straight", "straight_long",
            { id: "finish", params: { color: [0.18, 0.56, 0.74] } }
        ])
    };

    /** 三章：弯道密度翻倍，加速带摆在弯前。 */
    const main3 = {
        id: "main3",
        name: "星轨环道",
        subtitle: "弯道接弯道",
        chapter: "第三章",
        edgeColor: [1.00, 0.74, 0.30],
        baseSpeed: 9.2,
        speedGain: 1.4,
        // 氛围：暖金。这一章全速进弯，雾要薄、光要亮，远处的弯才看得见。
        atmo: {
            fog: [0.085, 0.062, 0.040], fogDensity: 0.012,
            ambient: [0.40, 0.34, 0.28], lightColor: [1.10, 1.02, 0.88],
            skyTint: [1.06, 0.94, 0.80], horizon: [0.30, 0.17, 0.05], horizonPow: 4.0,
            // 斜着切进来、抬得低一点：金色地平线在画面里扫一下
            flight: { bias: 2.2, lift: 0.85, time: 1.15 }
        },
        // 旁生：两侧 3 米外的平行光轨，拐角接 90° 圆弧。
        // y 压到 −1.05：和甲板同一高度会看成路面上的黄线，落到甲板下方才像「轨道」。
        // 颜色也要暗一档：自发光走 base*1.7+0.1，1.0 的橙会被顶成白黄
        decor: { kind: "rail", offset: 5.0, y: -1.05, width: 0.11, height: 0.09,
                 color: [0.36, 0.22, 0.05], strutEvery: 10 },
        patterns: seq([
            // 热身：一个普通右转先立规矩
            "straight", "turn_right", "straight", "boost_run",
            // 冲刺弯连打（左右各一），中间只留一段直道缓冲
            "turn_boost_left", "straight", "turn_boost_right", "straight",
            // S 弯：两个直角弯背靠背，枢轴之间只有 10 米
            "slalom_boost", "turn_left", "turn_right", "straight",
            "turn_narrow_left", "straight", "turn_narrow_right", "slalom_boost",
            // 夹缝弯 + S 弯
            "straight", "turn_gate_right", "turn_left", "straight",
            "boost_run", "turn_boost_left", "straight", "turn_narrow_right",
            // 再来一个 S 弯，接锥阵
            "straight", "slalom_boost", "turn_right", "turn_left",
            "straight", "turn_gate_left", "straight", "cone_run",
            "turn_boost_right", "straight", "turn_narrow_left", "straight",
            // 收尾：冲刺廊 + 夹缝弯 + 断层弹跃，最后一段长直道冲线
            "dash_lane", "turn_left", "straight", "turn_gate_right",
            "straight", "jump_gap", "turn_right", "straight",
            "boost_run", "turn_left", "straight_long",
            { id: "finish", params: { color: [0.70, 0.40, 0.10] } }
        ])
    };

    /** 四章：动态障碍连打，读的是相位。 */
    const main4 = {
        id: "main4",
        name: "引力深渊",
        subtitle: "落锤有它的节拍",
        chapter: "第四章",
        // 边条发光走 base*1.7+0.1，红通道一高就会被顶到 1、变成和一章一模一样的粉。
        // 压到 0.42 才留得住紫：解出来是 (0.81, 0.44, 1.0)。
        edgeColor: [0.42, 0.20, 0.92],
        baseSpeed: 9.3,
        speedGain: 1.7,
        // 氛围：深紫 + 厚雾。这一章读的是「障碍的相位」，雾压上来就只剩眼前，
        // 玩家必须靠节奏而不是靠看得远。
        atmo: {
            fog: [0.052, 0.032, 0.088], fogDensity: 0.0175,
            ambient: [0.29, 0.25, 0.44], lightColor: [0.96, 0.94, 1.10],
            skyTint: [1.00, 0.84, 1.12], horizon: [0.16, 0.05, 0.28], horizonPow: 5.5,
            // 贴得极低地起来：先看见柱底，再被抬高到正常视角
            flight: { lift: 0.55, time: 1.6 }
        },
        // 旁生：从深渊里立起来的巨柱 + 柱顶射向天空的光柱
        decor: { kind: "portico", every: 48, x: 7.2, bottom: -42.0, shaft: 26.0,
            color: [0.42, 0.24, 1.00], tone: 0.55, seed: 20041 },
        patterns: seq([
            "straight", "pendulum_double", "straight", "slam_corridor",
            "turn_right", "spinner_pair", "straight", "field_narrow",
            "straight", "pendulum_double", "slam_corridor", "turn_left",
            "straight", "spinner_pair", "field_narrow", "gate_slide",
            "turn_right", "straight", "pendulum_double", "slam_corridor",
            "turn_left", "spinner_pair", "straight", "field_narrow",
            "straight", "dash_lane", "turn_right", "pendulum_double",
            "field_narrow", "slam_corridor", "turn_left", "spinner_pair",
            "narrow", "pendulum_double", "straight",
            "turn_right", "field_narrow", "slam_corridor", "gate_slide",
            "straight", "straight_long", "straight",
            { id: "finish", params: { color: [0.46, 0.20, 0.92] } }
        ])
    };

    /** 五章：三段混编连招当骨架，中间插单件的「老熟人」，没有一段是纯喘息。 */
    const main5 = {
        id: "main5",
        name: "终焉回廊",
        subtitle: "高难 · 四种机关轮流出场",
        chapter: "第五章",
        hard: true,
        edgeColor: [1.00, 0.26, 0.26],
        // 起点就比一章快 0.5，且到终点还要再涨 2.0：九米宽的路在这个速度下只剩两帧的修正窗口
        baseSpeed: 9.5,
        speedGain: 2.0,
        // 重生点保持 2 段一次：五章的难度来自速度（9.5→11.5）而不是「死一次退回一百米」，
        // 后者只会让人退游戏
        checkpointEvery: 2,
        // 氛围：暗红 + 最厚的雾。走到这里雾已经把来路糊掉了，只剩前面几米。
        atmo: {
            fog: [0.080, 0.028, 0.032], fogDensity: 0.019,
            ambient: [0.36, 0.27, 0.29], lightColor: [1.10, 0.92, 0.90],
            skyTint: [1.10, 0.80, 0.82], horizon: [0.32, 0.05, 0.05], horizonPow: 4.5,
            // 抬得最高、落得最慢：最后一段要有一点仪式感
            flight: { lift: 2.0, time: 1.8 }
        },
        // 旁生：两侧断裂的碑林
        decor: { kind: "steles", step: 14, tone: 0.55, seed: 20051 },
        // 骨架是三种混编连招（甲：升降柱→窄桥→落锤→锥；乙：石门→滚石→滑块；
        // 虚空窄桥：两列反相位幻影板），三段之间用四章学过的组合和经典单件轮着填，
        // 保证「每次刚适应一种节奏就换手」。柱子/落锤类的单件只留必要的一次，不重复堆。
        patterns: seq([
            "straight",
            "gauntlet_a", "turn_right", "void_walk", "gauntlet_b",
            "straight", "narrow", "turn_left",
            "gauntlet_a", "spinner_pair", "turn_right", "void_walk",
            "gauntlet_b", "slam_corridor", "turn_left",
            "straight", "gauntlet_a", "pendulum_double", "turn_right",
            "void_walk", "gauntlet_b", "field_narrow", "turn_left",
            "straight", "gauntlet_a", "jump_gap", "turn_right",
            "void_walk", "gauntlet_b", "boost_run", "turn_left",
            "straight", "gauntlet_a", "phantom_walk", "turn_right",
            "void_walk", "gauntlet_b", "dash_lane", "turn_left",
            "gauntlet_a", "straight_long", "straight",
            { id: "finish", params: { color: [0.62, 0.12, 0.14] } }
        ])
    };

    const chapter = [main1, main2, main3, main4, main5];

    /**
     * 无尽模式的段池：按已生成的里程分三档，越往后抽的图案越硬。
     * 块与块之间会累积朝向，所以转弯段一出现，后面所有块的方向都跟着转——
     * 这是无尽模式必须维护「累积矩阵」而不是「重置朝向」的原因。
     */
    const endlessPool = {
        early: ["straight", "straight", "straight_long", "narrow", "gate_side"],
        mid: ["straight", "narrow", "hole", "cone_run", "gate_side", "pillar_gate", "lift_row"],
        late: ["straight", "narrow", "hole", "cone_run", "pillar_gate", "jump_gap",
            "boost_run", "pendulum_hall", "turn_left", "turn_right", "slam_row", "roller_run",
            "spinner_gate", "force_gate"]
    };

    /** 无尽模式的关卡壳：图案不写死，由 EndlessTrack 边跑边抽。 */
    const endless = {
        id: "endless",
        name: "无尽回廊",
        subtitle: "跑道没有尽头",
        // 紫罗兰：和教学关的青（色相约 190°）、正式关的品红（约 330°）都拉开距离。
        // R 压在 0.34（原来写 0.60）：发光条走的是 base*1.7+0.1，R 和 B 双双顶到 1
        // 就变成品红，紫色根本留不住——这是通道截顶，不是色相问题。
        // 玩家装备了别的光边时这一色自动让位（「原色」= 跟随关卡）。
        edgeColor: [0.34, 0.08, 1.00],
        // 天光：紫罗兰的深空。原来没有 atmo，套的是选关页那块夜空，
        // 跑起来像「路浮在空白板子上」——无尽是最长的一段路，最不能素。
        // 无尽每局从五章里抽一套「章节外观」：只抽氛围 + 旁生结构，
        // 光边和跑道材质仍跟玩家皮肤（否则买的皮肤在无尽里等于失效）。
        // 抽签在 main.js 的 loadLevel 里按每局种子做，抽中的那套整局不变——
        // 跑到一半换天光会让人以为读盘了。
        styles: ["main1", "main2", "main3", "main4", "main5"],
        // 下面这套紫罗兰是抽签抽不到任何章节时的兜底（比如 styles 被清空）
        atmo: {
            fog: [0.074, 0.050, 0.108], fogDensity: 0.0140,
            ambient: [0.36, 0.30, 0.50], lightColor: [1.02, 0.97, 1.10],
            skyTint: [0.96, 0.88, 1.08], horizon: [0.36, 0.11, 0.48], horizonPow: 6.6
        },
        // 旁生：同样用残垣护墙，但参数按「跑不完的路」调过——
        // 无尽没有整条跑道的 totalLength，装饰是**每块各烘一份**（44 米一烘），
        // 所以片头片尾都不能留空：留空就变成每 44 米秃一段的节拍。
        // first 0 + tailPad 0 让墙铺到块边界，断口由相邻两块各自的随机相位产生。
        // 发丝边固定紫白（不跟光边皮肤走）：路沿的颜色已经归玩家了，
        // 墙上的光再跟着变，两条亮线会打架。
        decor: { kind: "parapet", step: 2.8, inner: 4.10,
                 wMin: 1.00, wMax: 1.60, hMin: 0.75, hMax: 1.70,
                 pierP: 0.14, pierMin: 2.0, pierMax: 3.4,
                 runMin: 16, runMax: 40, gapMin: 10, gapMax: 22, looseP: 0.35,
                 tone: 0.52, glow: [0.30, 0.18, 0.50],
                 first: 0, firstJitter: 3, tailPad: 0, seed: 30001 },
        endless: true,
        patterns: []
    };

    RS.Levels = {
        tutorial: tutorial,
        // 第一章同时挂一个 main 别名：老截图脚本与控制台里 ?level=main 还能用
        main: main1,
        main1: main1,
        main2: main2,
        main3: main3,
        main4: main4,
        main5: main5,
        endless: endless,
        chapter: chapter,
        endlessPool: endlessPool,
        list: [tutorial, main1, main2, main3, main4, main5]
    };

})(window.RS = window.RS || {});






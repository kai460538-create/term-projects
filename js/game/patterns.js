// patterns.js —— 图案库
//
// 每个图案只描述「自己长什么样、有什么障碍」，不关心自己被排在第几段。
// 新增图案只要在文件末尾 register 一条，关卡数据里就能直接引用。

(function (RS) {
    "use strict";
    const P = RS.Patterns;

    // ---------- 基础直道 ----------
    P.register({
        id: "straight",
        name: "直道",
        length: 18,
        width: 4,
        turn: 0,
        checkpointSafe: true,
        build: function (ctx, params) {
            ctx.runway(0, -18, 4);
            ctx.pickupLine(0, -3.5, -15, 2.4);
        }
    });

    P.register({
        id: "straight_long",
        name: "长直道",
        length: 24,
        width: 4,
        turn: 0,
        checkpointSafe: true,
        build: function (ctx, params) {
            ctx.runway(0, -24, 4);
            ctx.pickupLine(0, -3, -21, 2.8);
        }
    });

    // ---------- 收窄：三段阶梯式变窄，靠宽度而非障碍制造压力 ----------
    P.register({
        id: "narrow",
        name: "收窄",
        length: 18,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -6, 4);
            ctx.runway(-6, -12, 2.3);
            ctx.runway(-12, -18, 4);
            // 窄道段只有 2.3 米宽，三连的间距要跟着收，否则一吃就出界
            ctx.pickupTriple(0, -9, 0.72);
        }
    });

    // ---------- 单侧封堵：把可通行区域压到一侧 ----------
    P.register({
        id: "gate_side",
        name: "单侧封堵",
        length: 18,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -18, 4);
            ctx.wall(-2, 0.5, -9, 0.5, 1.5);
            if (ctx) ctx.pickupLine(1.25, -4, -14, 3.0);
        }
    });

    // ---------- 双柱夹缝 ----------
    P.register({
        id: "pillar_gate",
        name: "双柱夹缝",
        length: 18,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -18, 4);
            ctx.pillar(-1.15, -9, 0.55, 1.7);
            ctx.pillar(1.15, -9, 0.55, 1.7);
            ctx.pickupLine(0, -4, -14, 2.6);
        }
    });

    // ---------- 缺口：跑道中间挖空，掉落从「意外」变成「设计」 ----------
    P.register({
        id: "hole",
        name: "缺口",
        length: 18,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -4, 4);
            // 中间 6 米只剩左右两条窄道
            const t = ctx.thickness;
            const top = ctx.theme.trackTop;
            ctx.box(-2, -0.7, -t, 0, -4, -10, top, { grid: true });
            ctx.floors.push({ x0: -2, x1: -0.7, z0: -10, z1: -4 });
            ctx.box(0.7, 2, -t, 0, -4, -10, top, { grid: true });
            ctx.floors.push({ x0: 0.7, x1: 2, z0: -10, z1: -4 });
            // 缺口的危险边缘
            ctx.box(-0.72, -0.66, 0, 0.05, -4, -10, [1.0, 0.30, 0.36], { emissive: true });
            ctx.box(0.66, 0.72, 0, 0.05, -4, -10, [1.0, 0.30, 0.36], { emissive: true });
            ctx.runway(-10, -18, 4);
        }
    });

    // ---------- 尖锥阵：左右交替，逼迫连续侧移 ----------
    P.register({
        id: "cone_run",
        name: "尖锥阵",
        length: 18,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -18, 4);
            ctx.cone(-1.1, -5, 0.9, 1.1);
            ctx.cone(1.1, -9.5, 0.9, 1.1);
            ctx.cone(-1.1, -14, 0.9, 1.1);
            ctx.pickupLine(0, -3, -16, 3.2);
        }
    });

    // ---------- 直角弯 ----------
    // 弯道图案只放纯转向，不放带方向性的动态障碍，这样左右镜像时只需要翻几何。
    // length 比跑道本身长 2 米：多出来的部分让球在转角方块里多走一段再用新朝向，
    // 这样球的世界坐标在换段的那一帧是连续的，不会横向「跳」一下。
    function makeTurn(id, name, turn) {
        P.register({
            id: id,
            name: name,
            length: 10,
            width: 4,
            turn: turn,
            checkpointSafe: false,
            build: function (ctx) {
                ctx.runway(0, -8, 4);
            }
        });
    }
    makeTurn("turn_right", "右转", 90);
    makeTurn("turn_left", "左转", -90);

    // ---------- 弯道类（三章专用）----------
    // 直角弯本身不吃操作（球是跟着轨道走的），所以「弯道图案」的差别全在枢轴前那几米：
    // 提速、收窄、还是把半条路封掉。出弯之后的变化交给下一段图案，不在这里硬塞。
    //
    // 镜像：右转的内侧在 +X、外侧在 −X，左转反过来。build 的第二个参数 s 就是这一次的
    // 符号（右转 +1 / 左转 −1），几何里乘一下 s，一份代码就能左右各注册一遍。
    function makeTurnPattern(idR, idL, name, length, build) {
        [[idR, 90, 1], [idL, -90, -1]].forEach(function (v) {
            P.register({
                id: v[0],
                name: name,
                length: length,
                width: 4,
                turn: v[1],
                checkpointSafe: false,
                build: function (ctx) { build(ctx, v[2]); }
            });
        });
    }

    // 冲刺弯：枢轴前 9 米压加速带，13 m/s 进弯；外侧角上立一根尖锥。
    // 提速之后横向修正变难，贴着外沿蹭进弯就正好撞在锥子上——「全速也要站中路」。
    makeTurnPattern("turn_boost_right", "turn_boost_left", "冲刺弯", 14, function (ctx, s) {
        ctx.runway(0, -12, 4);
        ctx.boostPad(-5, 3.2);
        ctx.cone(-s * 1.35, -11.2, 0.9, 1.1);
        ctx.pickupLine(0, -1.8, -3.2, 1.4);
    });

    // 窄弯：进弯前 5 米从 4 米收到 2.4 米，必须在直道上先把球归中，
    // 收窄之后已经没有横向空间去补救了。地面网格在这里会自然变密，视觉上也是「关门」。
    makeTurnPattern("turn_narrow_right", "turn_narrow_left", "窄弯", 12, function (ctx, s) {
        ctx.runway(0, -5, 4);
        ctx.runway(-5, -10, 2.4);
        ctx.pickupLine(0, -6.0, -8.6, 1.3);
    });

    // 夹缝弯：枢轴前 4.2 米横一道矮墙，把内侧半条路封死，只能贴着外侧进弯。
    // 墙走「薄而立」的形（0.5 米厚、1.5 米高）和单侧封堵同一套语汇：
    // 立在路面上有明确高度，远看是一块挡板；压到 0.6 米高反而像路上摆了个箱子的顶面。
    makeTurnPattern("turn_gate_right", "turn_gate_left", "夹缝弯", 14, function (ctx, s) {
        ctx.runway(0, -12, 4);
        const a = s * 0.55, b = s * 2.0;
        ctx.wall(Math.min(a, b), Math.max(a, b), -9.8, 0.5, 1.5);
        ctx.pickupLine(-s * 1.05, -3.6, -7.4, 1.9);
    });

    // 加速绕桩：两条加速带中间夹三个交错尖锥，高速蛇形。
    // 锥子只占 ±1.15（留 2.7 米通道），难度来自速度而不是缝隙本身——
    // 3.5 米的间距在 13 m/s 下只有 0.27 秒的修正窗口。
    P.register({
        id: "slalom_boost",
        name: "加速绕桩",
        length: 22,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -22, 4);
            ctx.boostPad(-4, 3.0);
            ctx.boostPad(-18.5, 3.0);
            ctx.cone(1.15, -8.5, 0.9, 1.1);
            ctx.cone(-1.15, -12.0, 0.9, 1.1);
            ctx.cone(1.15, -15.5, 0.9, 1.1);
            ctx.pickup(0.55, -6.4);
            ctx.pickup(-0.6, -10.2);
            ctx.pickup(0.6, -13.8);
            ctx.pickupTriple(0, -20, 1.1);
        }
    });

    // ---------- 动态障碍 ----------

    // 升降柱阵列：柱子在左右两侧交替升起，中间那条缝始终是通的，
    // 但每根柱子的节奏错开，玩家得自己数拍子。
    P.register({
        id: "lift_row",
        name: "升降柱",
        length: 18,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -18, 4);
            ctx.mover("lift", -1.2, -5, { period: 2.4, phase: 0.00 });
            ctx.mover("lift", 1.2, -9, { period: 2.4, phase: 0.33 });
            ctx.mover("lift", -1.2, -13, { period: 2.4, phase: 0.66 });
            ctx.pickupLine(0, -3, -16, 2.6);
        }
    });

    // 摆锤廊：两根摆锤反相，一根荡到最左时另一根在最右。
    P.register({
        id: "pendulum_hall",
        name: "摆锤",
        length: 20,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -20, 4);
            // 每根摆锤头顶一根横梁，锤子才有「挂在上面」的出处。
            // 梁高 4.2 米，比相机（约 5.6 米）低一点，不会挡住前方的路。
            const beam = function (z) {
                ctx.box(-2.4, 2.4, 4.12, 4.36, z + 0.16, z - 0.16, ctx.theme.obstacle);
                ctx.box(-2.4, -2.12, 3.82, 4.42, z + 0.16, z - 0.16, ctx.theme.obstacle);
                ctx.box(2.12, 2.4, 3.82, 4.42, z + 0.16, z - 0.16, ctx.theme.obstacle);
            };
            beam(-6);
            beam(-14);
            ctx.mover("pendulum", 0, -6, { period: 3.0, amp: 28, phase: 0.00 });
            ctx.mover("pendulum", 0, -14, { period: 3.0, amp: 28, phase: 0.50 });
        }
    });

    // 平移石门：整块墙横着挪，只留一侧的缝，缝会换边。
    P.register({
        id: "gate_slide",
        name: "石门",
        length: 16,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -16, 4);
            ctx.mover("gate", 0, -8, { period: 4.0, amp: 1.45, phase: 0.00 });
            ctx.pickupLine(-1.2, -3, -6, 1.8);
            ctx.pickupLine(1.2, -10, -14, 1.8);
        }
    });

    // 滚石：两颗反相的石头，滚动的方向和它的位移一致。
    P.register({
        id: "roller_run",
        name: "滚石",
        length: 18,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -18, 4);
            ctx.mover("roller", 0, -6, { period: 3.2, amp: 1.40, phase: 0.00 });
            ctx.mover("roller", 0, -12, { period: 3.2, amp: 1.40, phase: 0.50 });
            ctx.pickupLine(0, -3, -16, 3.0);
        }
    });

    // 冲撞滑块：两块滑块错开工位，永远有一块正在换边。
    P.register({
        id: "dash_lane",
        name: "冲撞滑块",
        length: 20,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -20, 4);
            ctx.mover("dash", 0, -6, { period: 3.2, amp: 1.30, phase: 0.00 });
            ctx.mover("dash", 0, -14, { period: 3.2, amp: 1.30, phase: 0.44 });
            ctx.pickupLine(0, -2, -5, 2.6);
            ctx.pickupLine(0, -16, -19, 2.6);
        }
    });

    // 落锤走廊：左右各一台落锤，相位错开半个周期，
    // 所以同一时刻总有一台是抬着的——但中间这条 1.3 米宽的缝才是真正的安全通道，
    // 两台都落下来时也夹不到它。收集物就摆在这条缝上，告诉玩家走中线。
    P.register({
        id: "slam_row",
        name: "落锤",
        length: 20,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -20, 4);
            ctx.mover("slam", -1.35, -7, { period: 2.8, phase: 0.00 });
            ctx.mover("slam", 1.35, -7, { period: 2.8, phase: 0.50 });
            ctx.mover("slam", -1.35, -15, { period: 2.8, phase: 0.50 });
            ctx.mover("slam", 1.35, -15, { period: 2.8, phase: 0.00 });
            ctx.pickupLine(0, -3, -19, 2.6);
        }
    });

    // 旋转横杆：杆绕跑道中央的竖轴一直转，转到与跑道垂直的那一瞬间封死全宽。
    // 和前一批障碍的节奏刚好相反——它们要「等」，这个要「冲」。
    // 收集物在杆前杆后各摆一列，冲过去的时候正好连成一条线，也顺带标出了安全方向。
    P.register({
        id: "spinner_gate",
        name: "旋转横杆",
        length: 18,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -18, 4);
            ctx.mover("spinner", 0, -9, { period: 2.4 });
            ctx.pickupLine(0, -2.5, -6.5, 2.0);
            ctx.pickupLine(0, -11.5, -16, 2.0);
        }
    });

    // 力场幕：两扇各封半条跑道，相位差半个周期 —— 永远有一侧是开着的，
    // 玩家看到哪边亮着就往另一边靠，不用停下来等。周期 2.8 秒，单扇亮 0.95 秒、
    // 过渡 0.22 秒、空窗 1.4 秒，两扇的「实际挡路」区间刻意不相接（见 obstacles.js 的注释）。
    P.register({
        id: "force_gate",
        name: "力场幕",
        length: 18,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -18, 4);
            ctx.mover("field", -1.05, -9, { period: 2.8, phase: 0.42 });
            ctx.mover("field", 1.05, -9, { period: 2.8, phase: 0.92 });
            ctx.pickupLine(0, -3, -7, 2.0);
            ctx.pickupLine(0, -11, -15.5, 2.0);
        }
    });

    // ---------- 四章专用：障碍组合 ----------
    // 四章的机制身份是「读相位」。所以这四段不是把动态障碍排得更密，
    // 而是每一种都和一件静态的东西扣在一起：静的东西定死你站哪条线，动的东西定死你什么时候过。
    // 只有「动」的时候，玩家可以靠一直贴中线混过去；加了「静」之后混不过去了。

    // 双摆双拍：两座摆锤同周期、相位差 0.42（约 1.1 秒，第二拍听得出来），中间夹一对石柱。
    // 柱子把路收到 1.2 米、逼你归中；而摆锤在摆到正中那一下正好压到球的高度。
    // 于是「归中」和「等摆锤荡开」必须同时做到——两件事都要卡在同一拍上。
    P.register({
        id: "pendulum_double",
        name: "双摆双拍",
        length: 24,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -24, 4);
            ctx.mover("pendulum", 0, -7, { period: 2.6, amp: 30, phase: 0.00 });
            ctx.mover("pendulum", 0, -17, { period: 2.6, amp: 30, phase: 0.42 });
            ctx.pillar(-1.15, -12, 0.55, 1.7);
            ctx.pillar(1.15, -12, 0.55, 1.7);
            ctx.pickupLine(0, -2.5, -5.0, 1.6);
            ctx.pickup(0, -12, 0.55);
            ctx.pickupLine(0, -19.5, -22, 1.6);
        }
    });

    // 连拍闸：三排落锤，每排左右各一台、错开四分之一周期，正中那一条永远砸不到。
    // 可每两排之间都立了一颗尖锥，正好堵在中间那条缝上——「一直走中线」这个万能解被废掉，
    // 只能一拍拍地算着从锤子边上错过去。锥子离最近的锤子 3 米，不会和锤子叠在一起。
    //
    // 两条约束必须能同时满足，否则这个图案在几何上就是「无解、只能拼手速」：
    //   落锤锚点 1.50、锤子判定半宽 0.70、球半径 0.40 → 中间可站 ±0.40；
    //   锥子底边 0.78 打在 ±0.62 上，内沿在 ±0.23 → 想绕过它，球心要到 ∓0.17。
    // 0.17 < 0.40，所以「错开的那一步」本身就在闸门窗口里面，不需要在 3 米内再抢回中线。
    // 早先锚点 ±1.35（窗口只有 ±0.25）而锥子底边 0.9（逼你到 ∓0.30），
    // 要求的偏移比窗口还大，实测就是「怎么走都很极限」。
    P.register({
        id: "slam_corridor",
        name: "连拍闸",
        length: 22,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -22, 4);
            const rows = [[-5, 0.00], [-11, 0.33], [-17, 0.66]];
            for (let i = 0; i < rows.length; i++) {
                ctx.mover("slam", -1.50, rows[i][0], { period: 2.6, phase: rows[i][1] });
                ctx.mover("slam", 1.50, rows[i][0], { period: 2.6, phase: rows[i][1] + 0.25 });
            }
            ctx.cone(-0.62, -8, 0.78, 1.1);
            ctx.cone(0.62, -14, 0.78, 1.1);
            ctx.pickupLine(0, -2.5, -3.4, 1.6);
            // 金币摆在这条赛线上：锥子在哪边，就从另一边错过去
            ctx.pickup(0.35, -8);
            ctx.pickup(-0.35, -14);
            ctx.pickupTriple(0, -20, 1.0);
        }
    });

    // 双旋刃：两根横杆同周期、同相位，间隔 10 米。
    // 这里刻意没有做成「等窗口」：球是匀速的（9→12 m/s，只随里程微涨），玩家改不了到达时刻，
    // 窗口在不在纯粹看设计者给的相位，运气成分太大。所以两段各垫一块弹跃板——
    // 起跳 1.78 米，从杆的正上方过去，什么相位都过得去。
    // 杆心离起跳面固定 3.55 米：滞空段（0.83 ~ 6.2 米）正好把杆扫出的那条弦（1.21 ~ 5.89 米）包住，
    // 两头各留 0.3 米余量——摆得太近会被杆的来端扫到，摆得太远又会落在杆尾上。
    // 两块板的间距按「最快 12 m/s 时滞空 8.5 米」留：落到地上 1.7 米后才踩到第二块，
    // 不会出现「球还在空中、已经把第二块板错过」的情况（五章全程更快，这个余量就是给它的）。
    P.register({
        id: "spinner_pair",
        name: "双旋刃",
        length: 24,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -24, 4);
            ctx.jumpPad(-2.2);
            ctx.mover("spinner", 0, -6.3, { period: 2.6 });
            ctx.jumpPad(-12.2);
            ctx.mover("spinner", 0, -16.3, { period: 2.6 });
            // 收集物顺着两条抛物线摆：起跳后 1.7 米、落地前各一颗，中间那一组嵌在两杆之间
            ctx.pickup(0, -3.9, 1.15);
            ctx.pickupTriple(0, -9.0, 1.0, 1.2);
            ctx.pickup(0, -13.9, 1.15);
            ctx.pickupLine(0, -19, -22.5, 1.6);
        }
    });

    // 窄场扰动：两扇互补的力场幕夹一段 3.2 米的窄场。
    // 力场幕本身永远留半边，难点全在中间那段窄场：横移余量从 1.2 米掉到 0.8 米，
    // 而两排之间隔了 1.4 秒（半个周期），到第二排要换到另一边——
    // 换边必须在窄场里提前换完，矮栏亮起来再动就来不及了。
    P.register({
        id: "field_narrow",
        name: "窄场扰动",
        length: 24,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -9, 4);
            ctx.runway(-9, -16, 3.2);
            ctx.runway(-16, -24, 4);
            ctx.mover("field", -1.05, -5, { period: 2.8, phase: 0.42 });
            ctx.mover("field", 1.05, -5, { period: 2.8, phase: 0.92 });
            ctx.mover("field", -1.05, -20, { period: 2.8, phase: 0.42 });
            ctx.mover("field", 1.05, -20, { period: 2.8, phase: 0.92 });
            ctx.pickupLine(0, -2.5, -4, 1.6);
            ctx.pickupLine(0, -10, -15, 1.8);
            ctx.pickupLine(0, -21.5, -23, 1.6);
        }
    });

    // ---------- 五章专用：混编连招 ----------
    // 五章不新造障碍，只把已经学会的东西按最短的间距重新串一遍——"四种死法轮着来"。
    // 硬约束：同一段里两件障碍之间至少留 4 米，且任何单独一件都还留着可站区间，
    // 所以难的是连招的节奏，不是无路可走。

    // 连招·甲：升降柱（逼你踩中线）→ 2.6 米窄桥 → 落锤对（中线又变安全）→ 一颗锥。
    // 四种压力的「答案」互相打架：柱子和落锤要站中间，窄桥要贴中线进、出桥后才能放，
    // 锥子又逼你立刻横移。28 米里换四次手，读的是「什么时候该回到哪条线」。
    P.register({
        id: "gauntlet_a",
        name: "连招·甲",
        length: 28,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -11, 4);
            ctx.mover("lift", -1.2, -5, { period: 2.2, phase: 0.00 });
            ctx.mover("lift", 1.2, -5, { period: 2.2, phase: 0.50 });
            ctx.pickupLine(0, -2.5, -4, 1.4);
            ctx.runway(-11, -16, 2.6);
            ctx.pickup(0, -13);
            ctx.runway(-16, -28, 4);
            ctx.mover("slam", -1.35, -20, { period: 2.4, phase: 0.00 });
            ctx.mover("slam", 1.35, -20, { period: 2.4, phase: 0.50 });
            ctx.cone(1.05, -25, 0.9, 1.1);
            ctx.pickup(-0.7, -18.4);
            ctx.pickup(0, -22.6);
            ctx.pickup(-0.65, -26.6);
        }
    });

    // 连招·乙：平移石门 → 滚石 → 冲撞滑块。三段都是「横向的位移」，
    // 但速度感完全不同：石门是缓慢的正弦、滚石是来回滚、滑块是「停一下再猛冲」。
    // 同样 7 米一换手，逼玩家在三种不同的时间尺度之间切换预判。
    P.register({
        id: "gauntlet_b",
        name: "连招·乙",
        length: 28,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -28, 4);
            ctx.mover("gate", 0, -5, { period: 3.4, amp: 1.35 });
            ctx.mover("roller", 0, -12, { period: 2.8, amp: 1.55, phase: 0.25 });
            ctx.mover("dash", 0, -20, { period: 3.0, amp: 1.45, phase: 0.60 });
            ctx.pickup(0.95, -2.6);
            ctx.pickup(-0.95, -8.6);
            ctx.pickup(0.95, -16.6);
            ctx.pickupTriple(0, -24.5, 0.9);
        }
    });

    // 虚空窄桥：整段路直接抽掉，只剩一列光板一左一右摆着往前铺，
    // 板子两侧都是空的——「路」本身就是那条游动的光带。
    //
    // 这里原本做成「每行一块板、按波前错相位下沉」，实测只留下 6% 的进关时机能走完
    // （逐时刻模拟：9 行 × 0.198 秒/行 ≈ 一次完整周期，亮窗根本盖不住整段穿越），
    // 也就是「撞大运才过得去」。所以下沉撤掉，压力全交给宽度和摆幅：
    // 这一段的气质是「在虚空上一路游过去」，不是「等窗口」。
    //
    // 但摆幅 0.95、行距 2.1、中段收窄到 1.4 的那一版，横移余量只剩 0.05 秒：
    // 横移速度 7 m/s，挪 0.95 米要 0.136 秒，而板距只给 0.19~0.22 秒，
    // 连续 9 次判定里晚一拍就掉——实测「太容易掉」。现在的取值把窗口拉开三倍：
    // 行距 3.0、摆幅 0.62（横移 0.089 秒，余量 0.18 秒）、板宽 2.3（中段 1.9）。
    //
    // 6 块 × 3 米正好铺满两段跑道之间的 18 米（-4 ~ -22），首尾严丝合缝地接上：
    // 板子一旦压在跑道顶面上，两块的顶面就共面，远处看那块重叠区会一明一暗地闪。
    // 所以这里一块都不许压过去，也不许互相搭接——宁可让接缝是一条线，不要一块共面的重叠区。
    P.register({
        id: "void_walk",
        name: "虚空窄桥",
        length: 26,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            const STEP = 3.0;
            const CYCLE = [0, 1, 0, -1];
            ctx.runway(0, -4, 4);
            ctx.runway(-22, -26, 4);
            for (let i = 0; i < 6; i++) {
                // 第一块的中心在 -5.5，正好从跑道的断口 -4 铺起，最后一块到 -22 收尾
                const z = -4 - (i + 0.5) * STEP;
                const x = CYCLE[i % 4] * 0.62;
                // 中段三块仍然收窄一档（1.9）：桥在中间「朽」一点，但不再是最难的一块
                const w = (i >= 2 && i <= 4) ? 1.9 : 2.3;
                // amp 0 = 原地不动的浮板，但沿用移动地板的网格（带发光边、悬在虚空上）
                ctx.slideTile(x, z, w, STEP, { amp: 0, period: 2.0, phase: 0 });
                if (i % 2 === 1) ctx.pickup(x, z);
            }
            ctx.pickupTriple(0, -23.5, 0.8);
        }
    });

    // ---------- 地形类 ----------

    // 幻影地板：中间 2 米是真地板，任何时候都在；两侧各一条 2 米宽的翼板周期性下沉。
    // 翼板是可选路线，上面挂了收集物——踩错时机是自己选的，不是被迫的。
    // 下沉前 0.35 秒顶面会先暗下去，这就是提示。
    P.register({
        id: "phantom_walk",
        name: "幻影地板",
        length: 20,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -4, 4);
            ctx.runway(-4, -16, 2);
            ctx.runway(-16, -20, 4);
            // 周期 3.2 / 占空比 0.64：亮 2.05 秒、暗 1.15 秒。
            // 球跑完 12 米翼板要 1.25 秒——比亮的窗口短，所以「看它亮着再上」一定过得去，
            // 踩空只发生在自己抢了暗的那半边。周期再短下去（上一版 2.6/0.58，亮 1.5 秒）
            // 窗口就只比通过时间多 0.25 秒，读不出时机，纯看运气。
            for (let i = 0; i < 6; i++) {
                const z = -5 - i * 2;
                ctx.phantomTile(-2, z, 2, 2, { period: 3.2, phase: 0.00, duty: 0.64 });
                ctx.phantomTile(2, z, 2, 2, { period: 3.2, phase: 0.50, duty: 0.64 });
            }
            ctx.pickupLine(-2, -5, -15, 2.0);
            ctx.pickupLine(2, -5, -15, 2.0);
        }
    });

    // 移动地板：中间 8 米没有路，只有一块地板在来回平移。
    // 站上去会被它带着横向挪，过去之后要自己把方向修回来。
    //
    // 尺寸有一条硬约束（漂移浮桥同用）：板宽的一半 + 摆幅 ≤ 2.0（走廊半宽）。
    // 超了板就会探出跑道轮廓，两端接缝处一半在地板上、一半在虚空里，
    // 看起来就像「浮板插进了地板里」。上一版 3.0 宽摆 1.2（合 2.7）就是这个问题。
    // 现在 2.6 宽摆 0.7（合 2.0）：摆到极值正好和跑道边缘齐平，轮廓接得上；
    // 板中间永远有 1.2 米可以站（2.6 − 2×0.7），比球径 0.8 宽出一截。
    P.register({
        id: "slide_path",
        name: "移动地板",
        length: 20,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -6, 4);
            ctx.runway(-14, -20, 4);
            ctx.slideTile(0, -10, 2.6, 8.0, { amp: 0.7, period: 3.8, phase: 0.0 });
            ctx.pickup(0, -6.5);
            ctx.pickup(0, -13.5);
        }
    });

    // 断桥浮影：整段路被拆成「残存的桥台 + 幻影补上的跨度」。
    // 左右两列的相位差半个周期、占空比 0.66 —— 合起来永远至少有一列是亮的，
    // 所以「踩空」只会发生在玩家自己站错边，而不是系统不给路；0.34 的重叠区
    // 就是留给横移的容错。整条链再按累计里程往前错相位，读起来是一条往前扫的光带。
    // 和幻影地板（二章另一处）的区别：那边的翼板是可选路线，这里不踩就没路。
    //
    // 周期 3.6 / 0.66（上一版 2.0 / 0.62）：亮 2.38 秒、暗 1.22 秒，暗下去前 0.47 秒
    // 开始变暗——球速 9.6 米/秒时这 0.47 秒能跑 4.5 米，也就是「前面那一整段先暗给你看」。
    //
    // 这一版把桥台正中的实心石柱拆了。上一版每座桥台正中立一根半径 0.45 的柱子，
    // 桥台可站宽度只剩 −0.6..2；左列幻影板亮起来时，要站上去得把球心挤进 −0.6..−0.4
    // 那 0.2 米里——等于逼玩家在「哪边亮」和「柱子在中间」之间二选一，选哪边都是撞。
    // 现在柱子改成桥台外沿的断栏柱（|x| = 2.15，在走廊 ±2.0 之外，不登记碰撞）：
    // 桥台上左右都通，幻影板亮哪边都接得上，「怎么走」重新回到读灯光上。
    //
    // 跨度也从「每 2 米换一次左右」改成「一整段跨度一个相位」：
    // 24 米里左右换边的次数从 6 次降到 3 次，每次换边有 1.15 秒的重叠窗口，
    // 而不是每 0.2 秒被要求横移一次（球 7 米/秒的横移速度还差一点跟不上）。
    P.register({
        id: "phantom_bridge",
        name: "断桥浮影",
        length: 24,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            const period = 3.6, duty = 0.66;
            ctx.runway(0, -3, 4);
            // 三段幻影跨度：每段 4 米长，左右各一整块 2×4，整段同一个相位
            const spans = [[-3, -7], [-9, -13], [-15, -19]];
            for (let k = 0; k < spans.length; k++) {
                const z0 = spans[k][0], z1 = spans[k][1];
                const zc = (z0 + z1) / 2;
                // 相位从图案入口算绝对里程：整条链的光带是连续的，不会每段重新起步
                const ph = ((-zc) / 9.0) / period;
                const span = Math.abs(z1 - z0);
                ctx.phantomTile(-1, zc, 2, span, { period: period, phase: ph, duty: duty });
                ctx.phantomTile(1, zc, 2, span, { period: period, phase: ph + 0.5, duty: duty });
            }
            // 三块残存桥面：暗色石面、不打发光边，和「幻影光板」一眼区分开
            const piers = [[-7, -9], [-13, -15], [-19, -21]];
            for (let i = 0; i < piers.length; i++) {
                const z0 = piers[i][0], z1 = piers[i][1], zc = (z0 + z1) / 2;
                ctx.box(-2, 2, -ctx.thickness, 0, z0, z1, [0.145, 0.165, 0.245], { grid: true });
                ctx.floors.push({ x0: -2, x1: 2, z0: z1, z1: z0 });
                // 断栏柱：一高一矮、前后错开，读作「这座桥以前有过栏杆」。
                // 颜色压到桥台之下（0.115 级）：柱子比桥台亮的话，视线会先被柱子抓走，
                // 读成「桥上立了两根柱子」；比桥台暗才是「栏杆的残根埋在断面里」。
                ctx.post(-2.15, zc + 0.55, 0.14, 1.85, [0.115, 0.130, 0.195]);
                ctx.post(2.15, zc - 0.55, 0.14, 1.25, [0.105, 0.118, 0.180]);
            }
            ctx.runway(-21, -24, 4);
            // 收集物只摆在桥台上：桥台永远不会消失，所以吃到它是「站对了位置」，
            // 而不是把玩家往一列可能变暗的幻影板上引
            ctx.pickup(0, -7.6);
            ctx.pickup(0, -8.4);
            ctx.pickup(0, -13.6);
            ctx.pickup(0, -14.4);
            ctx.pickup(0, -19.6);
            ctx.pickup(0, -20.4);
            ctx.pickup(0, -22.5);
        }
    });

    // 漂移浮桥：两块 7 米长的浮板首尾相接，相位差半周期——一块往左漂、另一块往右漂。
    // 站在接缝附近，脚下的地板会把你往一侧带，得自己把方向修回来。
    // 板宽 2.6、摆 0.7（合 2.0 = 走廊半宽，见 slide_path 上面的说明）：
    // 摆到极值正好和跑道两边齐平，两块板在接缝处始终叠着 1.2 米以上的安全区。
    // 周期 4.0：一块板 2 秒漂过去、2 秒漂回来，比球跑完 7 米（0.73 秒）慢得多，
    // 所以玩家看到的是「脚下的板在缓缓往旁边让」，不是被甩出去。
    P.register({
        id: "slide_bridge",
        name: "漂移浮桥",
        length: 24,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -5, 4);
            ctx.slideTile(0, -8.5, 2.6, 7.0, { amp: 0.7, period: 4.0, phase: 0.0 });
            ctx.slideTile(0, -15.5, 2.6, 7.0, { amp: 0.7, period: 4.0, phase: 0.5 });
            ctx.runway(-19, -24, 4);
            // 两块板各摆一列，接缝横着摆一组星核：敢在接缝上横移才拿得全
            ctx.pickupLine(0, -6.5, -11, 1.8);
            ctx.pickupTriple(0, -12, 0.85);
            ctx.pickupLine(0, -13.5, -18, 1.8);
        }
    });

    // 断口窄桥：整段收窄到 2.6 米，前后两处「半塌」——前一处右半边塌掉，
    // 后一处左半边塌掉，中间留 2 米好路。窄处单侧通道只有 1.3 米，
    // 所以这关读的不是反应而是「提前站到对的那半边」。
    P.register({
        id: "hole_narrow",
        name: "断口窄桥",
        length: 20,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            const t = ctx.thickness, top = ctx.theme.trackTop;
            const hw = 1.3;
            ctx.runway(0, -3, 4);
            // 窄桥的三截：右塌 / 好路 / 左塌
            const segs = [[-3, -6], [-10, -12], [-16, -17]];
            for (let i = 0; i < segs.length; i++) {
                ctx.box(-hw, hw, -t, 0, segs[i][0], segs[i][1], top, { grid: true });
                ctx.floors.push({ x0: -hw, x1: hw, z0: segs[i][1], z1: segs[i][0] });
                ctx.box(-hw + 0.10, -hw + 0.19, 0, 0.05, segs[i][0], segs[i][1],
                    ctx.edgeColor, { emissive: true });
                ctx.box(hw - 0.19, hw - 0.10, 0, 0.05, segs[i][0], segs[i][1],
                    ctx.edgeColor, { emissive: true });
            }
            // 右塌：只剩左半条；左塌：只剩右半条。塌口边缘刷成危险色
            ctx.box(-hw, 0, -t, 0, -6, -10, top, { grid: true });
            ctx.floors.push({ x0: -hw, x1: 0, z0: -10, z1: -6 });
            ctx.box(0, hw, -t, 0, -12, -16, top, { grid: true });
            ctx.floors.push({ x0: 0, x1: hw, z0: -16, z1: -12 });
            ctx.box(-0.10, -0.02, 0, 0.05, -6, -10, [1.0, 0.30, 0.36], { emissive: true });
            ctx.box(0.02, 0.10, 0, 0.05, -12, -16, [1.0, 0.30, 0.36], { emissive: true });
            ctx.runway(-17, -20, 4);
            ctx.pickupLine(-0.62, -4, -9, 2.0);
            ctx.pickupTriple(0, -11, 0.55);
            ctx.pickupLine(0.62, -13, -16, 2.0);
        }
    });

    // ---------- 增益类 ----------
    // 断层弹跃：板子把球抛过一道 4 米的断层。落点是算出来的，不是碰运气：
    // 起跳初速 √(2gh)、滞空 2v/g、速度固定，落点就在断层另一侧 1.4 米处。
    P.register({
        id: "jump_gap",
        name: "断层弹跃",
        length: 18,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -6, 4);
            ctx.jumpPad(-4);
            ctx.runway(-10, -18, 4);
            // 三颗收集物悬在抛物线本身的高度上，跟着跳跃轨迹吃到；
            // 弧顶横着摆一组星核，敢在空中微调才拿得全
            ctx.pickup(0, -5.6, 1.20);
            ctx.pickupTriple(0, -7.3, 0.8, 1.95);
            ctx.pickup(0, -9.0, 1.85);
            ctx.pickupLine(0, -12, -16, 2.0);
        }
    });

    // 加速带：压过去提速 45%，冲刺完再回到原速。
    P.register({
        id: "boost_run",
        name: "加速带",
        length: 18,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx) {
            ctx.runway(0, -18, 4);
            ctx.boostPad(-9, 3.6);
            ctx.pickupLine(0, -3, -6, 1.6);
            // 加速带正中摆一组星核：全速冲过去刚好一串吃完
            ctx.pickupTriple(0, -9, 1.2);
            ctx.pickupLine(0, -12, -16, 1.6);
        }
    });

    // ---------- 终点 ----------
    P.register({
        id: "finish",
        name: "终点",
        length: 20,
        width: 4,
        turn: 0,
        checkpointSafe: false,
        build: function (ctx, params) {
            ctx.runway(0, -20, 4);
            // 一道发光门框，跨在跑道上方。门框往后留出十几米缓冲区：
            // 通关瞬间相机还挂在球后面，门框离镜头太近会糊满整个画面。
            // 颜色可以由关卡用 { id:"finish", params:{ color:[...] } } 覆盖，
            // 五章靠这道门收尾时也是各走各的色（第一章留默认青绿）。
            const c = (params && params.color) || [0.32, 0.74, 0.58];
            ctx.box(-2.2, -1.86, 0, 3.2, -6.18, -5.84, c, { emissive: true });
            ctx.box(1.86, 2.2, 0, 3.2, -6.18, -5.84, c, { emissive: true });
            ctx.box(-2.2, 2.2, 3.04, 3.34, -6.18, -5.84, c, { emissive: true });
            ctx.pickupLine(0, -2, -5, 1.6);
        }
    });

})(window.RS = window.RS || {});
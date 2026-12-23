// decor.js —— 跑道以外的「旁生结构」
//
// 为什么需要这一层：五章不能靠跑道底色区分。跑道顶面已经归玩家买的材质、
// 边条归玩家买的光边，这两样只要一换，关卡自己的颜色就没了。
// 能动的是「跑道以外的一切」——所以每章长一样自己的东西：
//
//   二章 悬浮回廊：跑道下缘垂挂的碎石（路是吊着的，不是飘着的）
//   三章 星轨环道：两侧 3 米外的平行光轨，拐角接圆弧
//   四章 引力深渊：每 60 米一道巨柱门（柱从很深的虚空里立起来，顶上横梁压过来）
//   五章 终焉回廊：两侧断裂的碑林（歪的、缺的、半截埋进虚空里的）
//   一章 遗迹入口：甲板边沿的残垣护墙，成段存活、成段塌掉，偶有残墩
//   教学关 启程　：同一道护墙，但更矮、更静、缺口更长——要安静，玩家在看路
//
// 前三章是「一种结构等距重复」，后四格都在想办法拆掉那种模具感：
// 残片场靠随机步长 + 左右不对称 + 三种体量混抽；护墙靠「连续体量 + 长短不一的缺口」。
//
// 全部烘成一份静态网格，一次 draw call；不登记 solids —— 它们在跑道外，
// 撞不到，也不该撞到。

(function (RS) {
    "use strict";

    // 岩石基色。注意这不是「越亮越好看」：侧面（法线朝水平）只有环境光，
    // 顶点色压到 0.1 那种深灰渲出来就是纯黑剪影，石头分不出是石头还是噪点；
    // 反过来一整面 0.5 的大石板又会在画面里抢戏。所以亮度按「体量」给：
    // 远处的小碎石亮一些，贴脸的大碑暗一些（每个 kind 用 tone 乘一遍）。
    const STONE = [0.520, 0.540, 0.640];
    const STONE_DARK = [0.380, 0.400, 0.480];
    const STONE_LIGHT = [0.680, 0.700, 0.800];

    function palette(tone) {
        const k = tone === undefined ? 1 : tone;
        return {
            body: [STONE[0] * k, STONE[1] * k, STONE[2] * k],
            dark: [STONE_DARK[0] * k, STONE_DARK[1] * k, STONE_DARK[2] * k],
            light: [STONE_LIGHT[0] * k, STONE_LIGHT[1] * k, STONE_LIGHT[2] * k]
        };
    }

    /** 段上某点（局部 x 为横向、s 为沿路里程）的世界坐标。所有旋转都绕 Y，y 单独给。 */
    function wp(seg, x, s, y) {
        const m = seg.entry;
        return [
            m[0] * x + m[8] * (-s) + m[12],
            y,
            m[2] * x + m[10] * (-s) + m[14]
        ];
    }

    /**
     * 段上某点的局部坐标系（-Z 为前进方向、+X 为右手方向）。
     *
     * 注意这里**不能再转一次 heading**：seg.entry 已经把局部坐标摆到这一段的方向上了，
     * 再乘一个 rotate(−heading) 会把三角形转回去，等于在转过弯的段上让局部 x 轴回到世界 x 轴。
     * 后果不是「歪一点」而是「整根柱子挪到路中间」——四章的巨柱就是在这一行上出过问题：
     * 柱子的横向偏移被转成了沿路方向的偏移，7.2 米的柱距变成沿路前后 7.2 米，
     * 于是柱子正好立在路面正中。
     */
    function frame(seg, s, x, y) {
        return mult(seg.entry, translate(x, y, -s));
    }

    function box(b, m, w, h, d, x, y, z, color, emissive) {
        b.add(RS.Geometry.box(w, h, d), mult(m, translate(x, y, z)),
            { color: color, emissive: !!emissive });
    }

    /**
     * 沿一串世界坐标点铺一条方管。
     * 相邻两点各放一段长方体、两端各多伸 1.5 厘米，拐折处就不会露缝。
     * 圆弧也用这个走——15° 一段，看起来已经够圆了。
     */
    function tube(b, pts, w, h, color, emissive) {
        for (let i = 0; i + 1 < pts.length; i++) {
            const a = pts[i], c = pts[i + 1];
            const dx = c[0] - a[0], dz = c[2] - a[2];
            const len = Math.hypot(dx, dz);
            if (len < 1e-4) continue;
            const hdg = Math.atan2(dx, -dz) * 180 / Math.PI;
            const M = mult(translate((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2),
                rotate(-hdg, 0, 1, 0));
            b.add(RS.Geometry.box(w, h, len + 0.03), M, { color: color, emissive: !!emissive });
        }
    }

    /**
     * 沿路取站位。转弯段整体跳过：拐角方块附近两侧都是补块的边，
     * 柱子或碎石压上去会和转角光边打架。
     */
    function stations(track, step, first, cb) {
        let idx = 0;
        for (let i = 0; i < track.segments.length; i++) {
            const seg = track.segments[i];
            if (seg.turn) continue;
            for (let s = first; s < seg.length; s += step) cb(seg, s, idx++);
        }
    }

    /**
     * 沿累计里程等距取站位。
     * 不能按「每段各自从头数」：正式关一段只有 16~24 米，step 给到 48 的话
     * 一段里一个站位都落不下，整章就一个装饰都没有。
     */
    function everyMeters(track, step, first, cb) {
        const total = track.totalLength;
        for (let d = first; d < total - 12; d += step) {
            const seg = track.segmentAt(d);
            if (seg.turn) continue;
            cb(seg, d - seg.startDist);
        }
    }

    /**
     * 跑道中线的采样点（每 1.5 米一个，只取 x/z）。
     * 旁生结构的避让一律按「到最近一条中线的距离」算：只看自己所在那一段的横向偏移
     * 是不够的——拐角会把下一段路拽到柱子、碎石底下去，于是出现一根巨柱立在路面里、
     * 一块碎石嵌进甲板。这不是「穿模」的渲染问题，是摆位没考虑相邻段。
     */
    function centerline(track) {
        if (track._decoMid) return track._decoMid;
        const pts = [];
        const out = [0, 0, 0];
        if (!(track.totalLength > 1)) {
            track._decoMid = pts;
            return pts;
        }
        for (let d = 0; d < track.totalLength; d += 1.5) {
            track.positionAt(d, 0, out);
            pts.push(out[0], out[2]);
        }
        track._decoMid = pts;
        return pts;
    }

    /**
     * 世界点 (x,z) 离最近跑道中线不小于 clear 米时才是「安全在路外」。
     * clear 由每种结构的最大外廓决定：路面半宽 2.0 + 自身半对角 + 一点余量。
     */
    function clearOf(track, x, z, clear) {
        const pts = centerline(track);
        const c2 = clear * clear;
        for (let i = 0; i < pts.length; i += 2) {
            const dx = x - pts[i], dz = z - pts[i + 1];
            if (dx * dx + dz * dz < c2) return false;
        }
        return true;
    }

    // ---------------- 二章：悬浮的断裂残块 ----------------
    // 前一版是「从甲板底下垂挂的碎石」。问题是视野：跟随相机永远在甲板上方，
    // 只有跑道爬坡、能看见远处甲板底面的时候，挂在下面的东西才露出来——平段上
    // 整章等于没有装饰。所以改成把残块撒在「甲板两侧、和路面大致同高」的虚空里：
    // 断成几段的回廊浮在半空，跟着一起漂。视觉上还顺手交代了「路是浮着的」。
    // 残块自身带一圈很细的冷光切边，避免它们退回成一堆黑块。
    function debris(b, track, o, rnd) {
        const step = o.step || 13;
        const gap = o.gap === undefined ? 5.2 : o.gap;
        const spread = o.spread === undefined ? 4.6 : o.spread;
        const p = palette(o.tone === undefined ? 0.58 : o.tone);
        const cutCol = [0.10, 0.36, 0.46];

        everyMeters(track, step, 6, function (seg, s) {
            for (let side = -1; side <= 1; side += 2) {
                const n = rnd() < 0.24 ? 2 : 1;
                for (let k = 0; k < n; k++) {
                    const x = side * (gap + rnd() * spread);
                    const y = -2.60 + rnd() * 3.20;
                    const s2 = s + (rnd() - 0.5) * 7.0;
                    if (s2 < 0.5 || s2 > seg.length - 0.5) continue;
                    // 残块最宽 2.15、还会绕三轴翻转（半对角约 1.5）：留 4.0 才肯定压不到路面
                    const wpos = wp(seg, x, s2, y);
                    if (!clearOf(track, wpos[0], wpos[2], 4.0)) continue;

                    // 三轴都歪一点：残块应该是「翻着浮」的，不是摆整齐的
                    let m = frame(seg, s2, x, y);
                    m = mult(m, mult(rotate((rnd() - 0.5) * 110, 0, 1, 0),
                        mult(rotate((rnd() - 0.5) * 44, 0, 0, 1),
                            rotate((rnd() - 0.5) * 36, 1, 0, 0))));

                    // 主体：大多是一块薄板，偶尔是一段厚墙
                    const tall = rnd() < 0.24;
                    const w = 0.80 + rnd() * 1.35;
                    const d = 0.80 + rnd() * 1.15;
                    const h = tall ? 0.70 + rnd() * 0.80 : 0.18 + rnd() * 0.24;
                    box(b, m, w, h, d, 0, 0, 0, p.body);
                    // 顶面一道细光缝：和跑道顶面的网格灯线一个语汇，
                    // 从跟随视角（俯视）才看得见，所以不能贴在板底
                    box(b, m, w * 0.80, 0.05, d * 0.09, 0, h / 2 + 0.02, (rnd() - 0.5) * d * 0.5,
                        cutCol, true);
                    // 撕裂的下层：错开、歪一点，把「一整块」打断成「两层断片」
                    if (rnd() < 0.55) {
                        box(b, mult(m, mult(translate((rnd() - 0.5) * w * 0.3,
                                -h * 0.5 - 0.14 - rnd() * 0.3, (rnd() - 0.5) * d * 0.3),
                                rotate((rnd() - 0.5) * 30, 0, 1, 0))),
                            w * (0.40 + rnd() * 0.34), 0.16 + rnd() * 0.12, d * (0.40 + rnd() * 0.34),
                            0, 0, 0, p.dark);
                    }
                }
            }
        });
    }

    // ---------------- 三章：两侧平行光轨 ----------------
    function rail(b, track, o, rnd) {
        const R = o.offset || 5.0;
        const y = o.y === undefined ? -0.26 : o.y;
        const w = o.width || 0.14;
        const h = o.height || 0.11;
        const col = o.color || [1.00, 0.66, 0.22];

        for (let i = 0; i < track.segments.length; i++) {
            const seg = track.segments[i];
            for (let side = -1; side <= 1; side += 2) {
                const x = side * R;
                // 一条从段首到枢轴的直线，转弯段再接 90° 圆弧
                const pts = [wp(seg, x, 0, y), wp(seg, x, seg.length, y)];

                if (seg.turn) {
                    // 圆弧半径 = 光轨到中线的距离：只要 m 平面上是 5 米，
                    // 那么绕枢轴转 90° 的轨迹就是半径 5 米的四分之一圆，
                    // 正好落在「下一段同侧光轨」的起点上（拐角外侧，压不到路面）。
                    const t = seg.turn > 0 ? 1 : -1;
                    const N = 6;
                    for (let k = 1; k <= N; k++) {
                        const a = Math.PI / 2 * k / N;
                        const px = side * R * Math.cos(a);
                        const pz = -seg.length + t * side * R * Math.sin(a);
                        pts.push(wp(seg, px, -pz, y));
                    }
                }
                tube(b, pts, w, h, col, true);

                // 斜撑：把光轨和跑道外侧连起来，每隔一段一根，像吊桥的横撑
                const strut = o.strutEvery || 10;
                const last = seg.turn ? seg.length - 2 : seg.length;
                for (let s = 4; s < last; s += strut) {
                    tube(b, [
                        wp(seg, side * 2.05, s, -0.10),
                        wp(seg, x, s, y - 0.02)
                    ], 0.09, 0.09, palette(0.55).dark, false);
                }
            }
        }
    }

    // ---------------- 四章：深渊巨柱 ----------------
    // 这一版是第四稿。前三稿都栽在柱头形态上：
    //  · 柱顶横梁（第一稿）：横梁正好压在视野上缘，只剩一条黑线，像电线；
    //  · 水平柱顶落在甲板高度（第二、三稿）：相机在甲板上方俯视，5 米见方的
    //    亮顶面会露出大片「桌面」，巨柱读成路边的灰桌子；
    //  · 柱子一直立到 +7 米（第三稿）：柱身贴着脸变成两堵黑墙，压抑且挡画面。
    // 定稿：柱身只到甲板下方，柱头换成四坡尖顶（没有水平大面，全是斜面），
    // 顶点刚好探出甲板一点，再从尖顶升起紫光柱——斜面受光各不相同，才像「碑尖」。
    function portico(b, track, o, rnd) {
        const every = o.every || 48;
        const px = o.x || 7.2;
        const apex = o.apex === undefined ? 0.45 : o.apex;
        const capH = o.capH === undefined ? 1.9 : o.capH;
        const bottom = o.bottom === undefined ? -42.0 : o.bottom;
        const shaft = o.shaft === undefined ? 26.0 : o.shaft;
        const col = o.color || [0.42, 0.24, 1.00];
        const p = palette(o.tone === undefined ? 0.55 : o.tone);
        const capBase = apex - capH;
        const h = capBase - bottom;

        everyMeters(track, every, every * 0.5, function (seg, s) {
            // 柱身 3.8 见方、柱头 4.8 见方：两侧中任意一侧离中线不足 5.2 米，
            // 这一整道门就跳过——少一道门看不出来，少一根柱子在路中间一眼就看见。
            const wl = wp(seg, -px, s, 0), wr = wp(seg, px, s, 0);
            if (!clearOf(track, wl[0], wl[2], 5.2)) return;
            if (!clearOf(track, wr[0], wr[2], 5.2)) return;
            const m = frame(seg, s, 0, 0);
            for (let side = -1; side <= 1; side += 2) {
                const x = side * px;
                // 柱身：3.8 米见方，从很深的虚空里立上来
                box(b, m, 3.8, h, 3.8, x, bottom + h / 2, 0, p.body);
                // 柱头：四坡尖顶，底面比柱身宽一圈，压出「柱头」
                b.add(RS.Geometry.pyramid(4.8, capH), mult(m, translate(x, capBase, 0)),
                    { color: p.dark });
                // 光柱：从尖顶一路上升，穿出画面，把「深渊」拔高
                box(b, m, 0.30, shaft, 0.30, x, apex + shaft / 2, 0, col, true);
                // 光柱根部的晶体，让光束有个「源头」
                b.add(RS.Geometry.octahedron(0.45),
                    mult(m, translate(x, apex + 0.15, 0)), { color: col, emissive: 1 });
            }
        });
    }

    // ---------------- 五章：断裂碑林 ----------------
    // 两块不等高的石板并排，读起来是「断掉的碑」，不是「一块立着的砖」。
    // 大面积极少见过亮：tone 压到 0.42，否则一整面 0.5 的石墙会在画面里抢戏。
    function steles(b, track, o, rnd) {
        const step = o.step || 16;
        const p = palette(o.tone === undefined ? 0.55 : o.tone);
        everyMeters(track, step, 6, function (seg, s) {
            for (let side = -1; side <= 1; side += 2) {
                if (rnd() < 0.35) continue;
                const x = side * (4.2 + rnd() * 4.6);
                // 碑宽最多 1.6、还会歪 60°：留 3.8 米才保证碑角探不进路面
                const wpos = wp(seg, x, s, 0);
                if (!clearOf(track, wpos[0], wpos[2], 3.8)) continue;
                const m = mult(frame(seg, s, x, 0),
                    mult(rotate((rnd() - 0.5) * 60, 0, 1, 0),
                        rotate((rnd() - 0.5) * 11, 0, 0, 1)));
                const w = 1.10 + rnd() * 0.50;
                const t = 0.34 + rnd() * 0.12;
                const h = 1.60 + rnd() * 3.20;

                // 主碑：底部埋进虚空 1.6 米，露出来的是断口以下那截
                box(b, m, w * 0.58, h, t, -w * 0.21, h / 2 - 1.6, 0, p.body);
                // 次碑：矮一截、错开，两个高度差就是「断」
                box(b, m, w * 0.44, h * 0.70, t * 0.94,
                    w * 0.27, h * 0.35 - 1.6, 0.02, p.dark);
                // 裂纹：两道暗红自发光的缝，正反面各一条，从哪边过都看得见
                box(b, m, 0.05, h * 0.52, 0.05, -w * 0.12, h * 0.46 - 1.5, -t / 2 - 0.02,
                    [0.62, 0.12, 0.14], true);
                box(b, m, 0.05, h * 0.44, 0.05, w * 0.20, h * 0.40 - 1.5, t / 2 + 0.02,
                    [0.62, 0.12, 0.14], true);
            }
        });
    }


    // ---------------- 教学关 / 一章：残垣护墙 ----------------
    // 这一格换过四版。前两版是「两侧成排的导航灯」「每 44 米一道残破石门」，被否的理由是
    // 规律排版；第三版是「细残柱 + 亮顶面」，被否的理由是柱身太细、顶面像一张桌子。
    //
    // 第四版换掉的不是参数而是「看的东西」：不再让玩家去数第几根柱子，而是在路两侧铺一道
    // 连续的护墙——只剩半截的甲板边沿。读的是「这一段还活着、那一段塌了」，不是「一个物件重复 N 次」。
    //   1. 墙内沿贴着甲板边（2.1 米），看起来是本关甲板自己的石栏，不是凭空立的路边柱；
    //   2. 成段存活、成段消失：存活段 14~40 米、缺口 7~22 米，两侧各自独立抽，永远不会对齐；
    //   3. 墙块逐块变高变厚（0.8~1.7 米，一章到 2.6 米），偶尔冒一根「残墩」高出一截
    //      （带亮边切口的断面），竖向节奏全靠它，但它出现的位置由随机步长决定，数不出周期；
    //   4. 缺口里偶尔留一块孤零零的断块，把「塌了」这件事交代清楚。
    // 顶面一律给一层极薄的自发光条：跟随视角是俯视，侧面只有环境光会压成黑剪影，
    // 没有这条亮边，墙就退成一排看不出厚度的黑条。
    function wallBlock(b, track, seg, side, s, o, p, glow, rnd) {
        const w = o.wMin + rnd() * (o.wMax - o.wMin);
        const pier = rnd() < (o.pierP === undefined ? 0.16 : o.pierP);
        const hMin = o.hMin, hMax = o.hMax;
        const h = pier
            ? (o.pierMin === undefined ? 2.4 : o.pierMin) + rnd() * ((o.pierMax === undefined ? 4.2 : o.pierMax) - (o.pierMin === undefined ? 2.4 : o.pierMin))
            : hMin + rnd() * (hMax - hMin);
        const len = (o.step || 2.8) + 0.12;           // 多伸 12 厘米，相邻两块之间不露缝
        // 整块必须完整待在段内。商店的展台把这段几何当成「一片」循环播放，
        // 只要有墙块跨过片头或片尾，回绕那一下就会凭空闪一块出来。
        if (s < len * 0.5 || s > seg.length - len * 0.5) return;
        const inner = o.inner === undefined ? 4.10 : o.inner;
        const x = side * (inner + w / 2 + (pier ? 0.10 : rnd() * 0.18));

        // 内沿两端都采样：拐角处另一段的路会把甲板挪到墙底下，这两点里任意一个进路就整块不摆
        for (let k = -1; k <= 1; k += 2) {
            const q = wp(seg, side * inner, s + k * len / 2, 0);
            if (!clearOf(track, q[0], q[2], 2.02)) return;
        }

        // 轻微歪一点：四面墙砖全对齐会像一堵新砌的墙
        const m = mult(frame(seg, s, x, 0),
            rotate((rnd() - 0.5) * 3.5, 0, 1, 0));
        // 底边埋进甲板 0.25 米，避免顶光在墙脚漏一条缝
        const cy = h / 2 - 0.25;
        box(b, m, w, h, len, 0, cy, 0, pier ? p.light : p.body);
        // 外侧再落一级更矮的台阶：「一级台 + 断掉的下一级」比单块方盒像塌下来的结构，
        // 而且两级的高度差会把侧影拆出一个折角，远看不是一排等高的砖
        const h2 = h * (0.34 + rnd() * 0.22);
        const w2 = w * (0.70 + rnd() * 0.40);
        box(b, m, w2, h2, len * 1.02,
            side * (w / 2 + w2 / 2 - 0.05), h2 / 2 - 0.30, 0, p.dark);
        // 内沿亮线：贴着朝路那一面的上缘（0.055 米宽，俯视只剩一根发丝，
        // 平视时是一条亮边）。**不做亮顶面**——顶面是俯视里最大的一块，
        // 一上自发光就变成一排发亮的桌子，第三版就是死在这里。
        box(b, m, 0.055, 0.17, len * 0.99, -side * (w / 2 - 0.03), h - 0.24, 0, glow, true);
    }

    function parapet(b, track, o, rnd) {
        const total = track.totalLength;
        if (!(total > 1)) return;
        const step = o.step || 2.8;
        const runMin = o.runMin === undefined ? 14 : o.runMin;
        const runMax = o.runMax === undefined ? 40 : o.runMax;
        const gapMin = o.gapMin === undefined ? 7 : o.gapMin;
        const gapMax = o.gapMax === undefined ? 22 : o.gapMax;
        const looseP = o.looseP === undefined ? 0.35 : o.looseP;   // 缺口里留一块孤块的额外概率
        const p = palette(o.tone === undefined ? 0.70 : o.tone);
        const glow = o.glow || [0.18, 0.56, 0.72];

        // 两侧各走一条独立的「存活段 / 缺口」链：交错起来才不会被看成两道对齐的栏杆
        for (let k = 0; k < 2; k++) {
            const side = k ? 1 : -1;
            // 片头留多长、片尾收多少。关卡里用默认值（8~22 米起手、10 米收口），
            // 无尽模式每一块的装饰都是独立烘的：片头片尾都留空的话，每 44 米就会秃一段，
            // 46 公里跑下来就是一个规整的节拍。所以无尽传 first/tailPad = 0，
            // 让墙一直铺到块的边界上，由相邻两块钱各自随机的相位去制造断口。
            const tail = o.tailPad === undefined ? 10 : o.tailPad;
            let d = o.first === undefined
                ? 8 + rnd() * 14
                : o.first + rnd() * (o.firstJitter === undefined ? 10 : o.firstJitter);
            let guard = 0;
            while (d < total - tail - 2 && guard++ < 4000) {
                const end = Math.min(d + runMin + rnd() * (runMax - runMin), total - tail);
                for (let dd = d; dd < end; dd += step) {
                    const seg = track.segmentAt(dd);
                    if (!seg || seg.turn) continue;          // 转弯段整段跳过
                    const s = dd - seg.startDist;
                    if (s < 0.5 || s > seg.length - 0.5) continue;
                    wallBlock(b, track, seg, side, s, o, p, glow, rnd);
                }
                // 缺口：偶尔在缺口里留一块孤块，交代「塌下来的那一截」
                const gn = gapMin + rnd() * (gapMax - gapMin);
                if (rnd() < looseP) {
                    const seg = track.segmentAt(end + gn * 0.5);
                    if (seg && !seg.turn) {
                        const s = end + gn * 0.5 - seg.startDist;
                        if (s > 0.5 && s < seg.length - 0.5) {
                            wallBlock(b, track, seg, side, s, o, p, glow, rnd);
                        }
                    }
                }
                d = end + gn;
            }
        }
    }

    const KINDS = {
        debris: debris,
        rail: rail,
        portico: portico,
        steles: steles,
        parapet: parapet
    };

    RS.Decor = {
        // 调试用：外加两个内部函数，方便在控制台核对某个坐标到底压在路面上没有
        _clearOf: clearOf,
        _centerline: centerline,
        /**
         * @param {object} track  已构建的 Track
         * @param {object} spec   关卡数据里的 decor 字段 { kind, ... }
         * @returns {object|null} GeoBuilder 烘好的顶点数据；没东西可长就返回 null
         */
        build: function (track, spec) {
            if (!spec || !KINDS[spec.kind]) return null;
            const b = new RS.GeoBuilder();
            const rnd = RS.makeRandom(spec.seed || 20261215);
            KINDS[spec.kind](b, track, spec, rnd);
            return b.vertexCount ? b.build() : null;
        }
    };

})(window.RS = window.RS || {});


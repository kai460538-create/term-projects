// skins.js —— 商店里卖的东西
//
// 一类皮肤 = 一张程序化贴图 或 一组颜色，全部在运行时生成，不依赖外部资源。
// 球皮、跑道材质是「贴图型」，光边是「颜色型」，拖尾是「参数型」。
// 三者的数据结构刻意保持同形（id / name / desc / price / rarity），
// 商店与存档只认这套字段，加新商品不用改商店的代码。
//
// 改皮肤只需要在这里加一条，并在 draw 里把图样画出来。

(function (RS) {
    "use strict";

    /** 球皮贴图的尺寸。2 的幂，才能开 mipmap 与横向 REPEAT。 */
    const BALL_W = 512, BALL_H = 256;

    const BALL_LIST = [
        {
            id: "plain", name: "原石", price: 0, rarity: 0,
            desc: "青白色的哑光球面，像刚从岩层里取出来的。",
            css: "radial-gradient(circle at 34% 28%, #eaf9ff, #9fdcff 45%, #3f8fd0)",
            draw: function (ctx, w, h) {
                // 球在屏幕上只有五十来像素，渐变要拉得很平才不像「一半亮一半暗」，
                // 所以这里只做很轻的上下压暗，原来那条明显的高光带反而成了缺点
                const g = ctx.createLinearGradient(0, 0, 0, h);
                g.addColorStop(0.00, "#d2eeff");
                g.addColorStop(0.35, "#a2dcff");
                g.addColorStop(0.62, "#7cc6f4");
                g.addColorStop(1.00, "#4b8dc4");
                ctx.fillStyle = g;
                ctx.fillRect(0, 0, w, h);
            }
        },
        {
            id: "aurora", name: "极光", price: 120, rarity: 1,
            desc: "两道青绿光带斜绕球身，滚起来前后分明。",
            css: "radial-gradient(circle at 34% 28%, #b8fff0, #1f7a86 45%, #0b1f3a)",
            draw: function (ctx, w, h) {
                const g = ctx.createLinearGradient(0, 0, 0, h);
                g.addColorStop(0, "#0e2748");
                g.addColorStop(0.5, "#17456f");
                g.addColorStop(1, "#0c2038");
                ctx.fillStyle = g;
                ctx.fillRect(0, 0, w, h);

                // 球在屏幕上只有五十像素，纹理特征必须做得很大才活得下来：
                // 光带高度取 0.10h（约 26 纹理像素），落到屏幕上还有 4~5 像素
                const bands = [
                    { v: 0.36, hh: 0.105, c: "#68f5d2" },
                    { v: 0.63, hh: 0.070, c: "#8feaff" }
                ];
                for (let i = 0; i < bands.length; i++) {
                    const b = bands[i];
                    const y = b.v * h, hh = b.hh * h * 0.5;
                    const bg = ctx.createLinearGradient(0, y - hh, 0, y + hh);
                    bg.addColorStop(0, "rgba(104,245,210,0)");
                    bg.addColorStop(0.5, b.c);
                    bg.addColorStop(1, "rgba(104,245,210,0)");
                    ctx.fillStyle = bg;
                    ctx.fillRect(0, y - hh, w, hh * 2);
                    // 带心再压一条更亮的细线，光带才有"发光"的感觉
                    ctx.fillStyle = "rgba(255,255,255,.55)";
                    ctx.fillRect(0, y - 2, w, 4);
                }
            }
        },
        {
            id: "starfield", name: "星野", price: 180, rarity: 1,
            desc: "球面压着一片暗下去的夜空，星点随滚动缓慢偏移。",
            css: "radial-gradient(circle at 34% 28%, #b9a8ff, #3a2a76 45%, #0a0820)",
            draw: function (ctx, w, h) {
                const g = ctx.createLinearGradient(0, 0, 0, h);
                g.addColorStop(0, "#161236");
                g.addColorStop(0.5, "#292255");
                g.addColorStop(1, "#12102e");
                ctx.fillStyle = g;
                ctx.fillRect(0, 0, w, h);

                const rand = RS.makeRandom(4913);
                // 星云：几团很大的雾，尺寸按 0.2w 起，缩到屏幕上仍是一块可见的色斑
                for (let i = 0; i < 6; i++) {
                    const cx = rand() * w;
                    const cy = (0.20 + rand() * 0.60) * h;
                    const r = (0.16 + rand() * 0.16) * w;
                    const ng = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
                    const hue = i % 2 ? "150,120,255" : "90,140,230";
                    ng.addColorStop(0, "rgba(" + hue + ",.34)");
                    ng.addColorStop(1, "rgba(" + hue + ",0)");
                    ctx.fillStyle = ng;
                    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
                }
                // 星点：直径 5~11 像素。再小就只剩 mipmap 的一团灰
                for (let i = 0; i < 110; i++) {
                    const x = rand() * w;
                    const y = rand() * h;
                    const r = 2.5 + rand() * 3.0;
                    const a = 0.55 + rand() * 0.45;
                    ctx.beginPath();
                    ctx.arc(x, y, r, 0, Math.PI * 2);
                    ctx.fillStyle = "rgba(" + (215 + Math.floor(rand() * 40)) + ","
                        + (230 + Math.floor(rand() * 25)) + ",255," + a.toFixed(3) + ")";
                    ctx.fill();
                }
                // 七八颗亮星带十字光芒，给整颗球一个视觉重心
                for (let i = 0; i < 8; i++) {
                    const x = rand() * w, y = (0.24 + rand() * 0.52) * h;
                    ctx.beginPath();
                    ctx.arc(x, y, 4.5, 0, Math.PI * 2);
                    ctx.fillStyle = "rgba(255,255,255,.98)";
                    ctx.fill();
                    ctx.fillStyle = "rgba(200,235,255,.5)";
                    ctx.fillRect(x - 17, y - 1.5, 34, 3);
                    ctx.fillRect(x - 1.5, y - 17, 3, 34);
                }
            }
        },
        {
            id: "checker", name: "棋盘", price: 100, rarity: 0,
            desc: "黑白格密密排开，滚过去一格接一格。",
            css: "repeating-conic-gradient(#e8fbff 0% 25%, #16324f 0% 50%) 0 0/18px 18px",
            draw: function (ctx, w, h) {
                // 6×3 而不是 8×4：格子再小的话，球上只剩一片灰白的方格噪点，
                // 看不出是棋盘。屏幕上大概能分辨出 3 圈格子，正好
                const cols = 6, rows = 3;
                const cw = w / cols, ch = h / rows;
                for (let j = 0; j < rows; j++) {
                    for (let i = 0; i < cols; i++) {
                        ctx.fillStyle = (i + j) % 2 ? "#123048" : "#eafcff";
                        ctx.fillRect(i * cw, j * ch, cw + 0.5, ch + 0.5);
                    }
                }
                // 近两极的那一圈压暗，免得球顶出现一块死白
                const vg = ctx.createLinearGradient(0, 0, 0, h);
                vg.addColorStop(0, "rgba(8,16,32,.55)");
                vg.addColorStop(0.22, "rgba(8,16,32,0)");
                vg.addColorStop(0.78, "rgba(8,16,32,0)");
                vg.addColorStop(1, "rgba(8,16,32,.55)");
                ctx.fillStyle = vg;
                ctx.fillRect(0, 0, w, h);
            }
        },
        {
            id: "marble", name: "云石", price: 140, rarity: 1,
            desc: "灰白大理石，纹路像切开的岩层。",
            css: "radial-gradient(circle at 34% 28%, #ffffff, #cfd9ea 45%, #7b8aa5)",
            draw: function (ctx, w, h) {
                // 底色压到中灰：贴图会在着色器里乘一次光照（球顶接近 1.35 倍），
                // 纯白或接近白的大理石在游戏里会直接过曝成一团白
                ctx.fillStyle = "#93a3bd";
                ctx.fillRect(0, 0, w, h);
                const g = ctx.createLinearGradient(0, 0, 0, h);
                g.addColorStop(0, "rgba(255,255,255,.42)");
                g.addColorStop(0.5, "rgba(180,196,222,.12)");
                g.addColorStop(1, "rgba(96,112,142,.58)");
                ctx.fillStyle = g;
                ctx.fillRect(0, 0, w, h);

                const rand = RS.makeRandom(2871);
                // 脉络：一条主线带几条分叉，用二次贝塞尔连出来。
                // 线宽 4~11 像素是「屏幕上还能看出是一条线」的下限
                for (let k = 0; k < 6; k++) {
                    ctx.beginPath();
                    let x = rand() * w;
                    let y = -4;
                    ctx.moveTo(x, y);
                    while (y < h + 4) {
                        const nx = x + (rand() - 0.5) * w * 0.16;
                        const ny = y + h * (0.10 + rand() * 0.14);
                        ctx.quadraticCurveTo(x + (rand() - 0.5) * w * 0.10, (y + ny) / 2, nx, ny);
                        x = nx; y = ny;
                    }
                    ctx.strokeStyle = "rgba(96,110,138," + (0.20 + rand() * 0.28).toFixed(3) + ")";
                    ctx.lineWidth = 4 + rand() * 7;
                    ctx.lineCap = "round";
                    ctx.stroke();
                }
                // 细碎的斑点，把大面积平色打散
                for (let i = 0; i < 160; i++) {
                    ctx.fillStyle = "rgba(255,255,255," + (0.12 + rand() * 0.22).toFixed(3) + ")";
                    ctx.beginPath();
                    ctx.arc(rand() * w, rand() * h, 1.8 + rand() * 3.2, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
        },
        {
            id: "ember", name: "熔核", price: 260, rarity: 2,
            desc: "岩壳裂着几道口子，底下是没冷透的橙光。",
            css: "radial-gradient(circle at 34% 28%, #ffb066, #b33f1e 45%, #23100f)",
            draw: function (ctx, w, h) {
                const g = ctx.createLinearGradient(0, 0, 0, h);
                g.addColorStop(0, "#452822");
                g.addColorStop(0.5, "#5c3024");
                g.addColorStop(1, "#37201b");
                ctx.fillStyle = g;
                ctx.fillRect(0, 0, w, h);

                const rand = RS.makeRandom(777);
                // 裂纹用折线：先画一层粗的暗红当「余温」，再压一层亮的橙，
                // 最后一条极细的白心。三层叠起来才有"缝里透光"的层次，
                // 单画一条细橙线在五十像素的球上是看不见的。
                // 条数控制在 4 条：再多，柔光叠在一起会把整颗球洗成浅灰，看不出是岩壳
                const paths = [];
                for (let k = 0; k < 4; k++) {
                    const pts = [];
                    let x = rand() * w, y = rand() * h;
                    const dir = rand() * Math.PI * 2;
                    for (let s = 0; s < 8; s++) {
                        pts.push([x, y]);
                        x += Math.cos(dir + (rand() - 0.5) * 1.3) * w * 0.075;
                        y += Math.sin(dir + (rand() - 0.5) * 1.3) * h * 0.13;
                    }
                    paths.push(pts);
                }
                function stroke(pts, color, width, blur) {
                    ctx.beginPath();
                    ctx.moveTo(pts[0][0], pts[0][1]);
                    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
                    ctx.strokeStyle = color;
                    ctx.lineWidth = width;
                    ctx.lineJoin = "round";
                    ctx.lineCap = "round";
                    ctx.shadowColor = blur;
                    ctx.shadowBlur = blur ? 10 : 0;
                    ctx.stroke();
                }
                for (let i = 0; i < paths.length; i++) stroke(paths[i], "rgba(105,30,10,.95)", 20, null);
                for (let i = 0; i < paths.length; i++) stroke(paths[i], "#ff6a1e", 7, "#ff8a2a");
                for (let i = 0; i < paths.length; i++) stroke(paths[i], "rgba(255,226,170,.95)", 2.4, null);
                ctx.shadowBlur = 0;

                // 整体压暗一档：岩壳的主调必须是暗的，亮的地方只有裂缝
                ctx.fillStyle = "rgba(14,8,6,.18)";
                ctx.fillRect(0, 0, w, h);

                // 极地压暗，避免两极的裂纹糊成一团
                const vg = ctx.createLinearGradient(0, 0, 0, h);
                vg.addColorStop(0, "rgba(20,10,8,.70)");
                vg.addColorStop(0.18, "rgba(20,10,8,0)");
                vg.addColorStop(0.82, "rgba(20,10,8,0)");
                vg.addColorStop(1, "rgba(20,10,8,.70)");
                ctx.fillStyle = vg;
                ctx.fillRect(0, 0, w, h);
            }
        },
        {
            id: "prism", name: "棱镜", price: 300, rarity: 2,
            desc: "七色的经线，停在哪个角度就是哪种颜色。",
            css: "conic-gradient(#ff5f6d, #ffc371, #6df7a0, #4ee1ff, #8a6bff, #ff5f6d)",
            draw: function (ctx, w, h) {
                // 每条经线一个色相：绕球一圈就是一道完整色环，转动时颜色在球面上滚动
                const stops = [
                    [0.00, [255, 95, 109]],
                    [0.17, [255, 195, 113]],
                    [0.34, [109, 247, 160]],
                    [0.50, [78, 225, 255]],
                    [0.67, [138, 107, 255]],
                    [0.84, [236, 118, 255]],
                    [1.00, [255, 95, 109]]
                ];
                const g = ctx.createLinearGradient(0, 0, w, 0);
                for (let i = 0; i < stops.length; i++) {
                    const c = stops[i][1];
                    g.addColorStop(stops[i][0], "rgb(" + c[0] + "," + c[1] + "," + c[2] + ")");
                }
                ctx.fillStyle = g;
                ctx.fillRect(0, 0, w, h);

                // 纵向压暗，像从两极受光不足；否则整颗球会亮得没有体积
                const vg = ctx.createLinearGradient(0, 0, 0, h);
                vg.addColorStop(0, "rgba(10,12,30,.80)");
                vg.addColorStop(0.3, "rgba(10,12,30,0)");
                vg.addColorStop(0.7, "rgba(10,12,30,0)");
                vg.addColorStop(1, "rgba(10,12,30,.80)");
                ctx.fillStyle = vg;
                ctx.fillRect(0, 0, w, h);

                // 几道白色经线，把"这是球面"的提示做足
                ctx.strokeStyle = "rgba(255,255,255,.22)";
                ctx.lineWidth = 2;
                for (let i = 0; i < 6; i++) {
                    ctx.beginPath();
                    ctx.moveTo(i / 6 * w, 0);
                    ctx.lineTo(i / 6 * w, h);
                    ctx.stroke();
                }
            }
        }
    ];

    // ---------------- 滚动特效 ----------------
    // 拖尾由粒子系统发射，这一层只描述「长什么样」：颜色、大小、寿命、发射密度。

    const TRAIL_LIST = [
        {
            id: "none", name: "无", price: 0, rarity: 0,
            desc: "身后什么都不留。",
            css: "linear-gradient(#0b1120, #0b1120)",
            radius: 0, life: 0, rate: 0, color: [0, 0, 0], glow: 0
        },
        {
            id: "cyan", name: "尾迹", price: 80, rarity: 0,
            desc: "淡青色的光粒，贴着地面滑过。",
            css: "linear-gradient(90deg, rgba(78,225,255,0), #4ee1ff)",
            radius: 0.13, life: 0.42, rate: 46, color: [0.30, 0.88, 1.0], glow: 0.55
        },
        {
            id: "spark", name: "火花", price: 140, rarity: 1,
            desc: "金色火星，甩出去会往下坠。",
            css: "linear-gradient(90deg, rgba(255,190,80,0), #ffbe50)",
            radius: 0.10, life: 0.55, rate: 40, color: [1.0, 0.74, 0.30], glow: 0.75, gravity: 4.0
        },
        {
            id: "star", name: "星尘", price: 180, rarity: 1,
            desc: "冷白星屑，停在原处慢慢散开。",
            css: "linear-gradient(90deg, rgba(220,240,255,0), #dcefff)",
            radius: 0.16, life: 0.85, rate: 26, color: [0.86, 0.94, 1.0], glow: 0.35
        }
    ];

    // ---------------- 光边 ----------------
    // 只作用于无尽模式与自制关：主线两关的颜色是关卡辨识度的一部分，不参与换装。

    const EDGE_LIST = [
        {
            id: "default", name: "原色", price: 0, rarity: 0,
            desc: "用关卡本来的边色。",
            css: "linear-gradient(90deg, #4ee1ff, #ff52c7)",
            color: null
        },
        {
            id: "gold", name: "流金", price: 60, rarity: 0,
            desc: "暖金色，夜里最亮的一条线。",
            css: "linear-gradient(90deg, #ffcf5c, #ff9d2e)",
            color: [1.00, 0.72, 0.26]
        },
        {
            id: "mint", name: "薄荷", price: 60, rarity: 0,
            desc: "很淡的薄荷绿，贴着边缘不刺眼。",
            css: "linear-gradient(90deg, #7cf6c8, #3fd0a0)",
            color: [0.36, 0.92, 0.72]
        },
        {
            id: "ice", name: "冰棱", price: 90, rarity: 1,
            desc: "近乎白的冷蓝，薄薄一层亮。",
            css: "linear-gradient(90deg, #d8f2ff, #8cc6f0)",
            color: [0.62, 0.86, 1.00]
        },
        {
            id: "crimson", name: "绛红", price: 90, rarity: 1,
            desc: "暗红，像烧过头的铁。",
            css: "linear-gradient(90deg, #ff5a6e, #c01f45)",
            color: [1.00, 0.26, 0.34]
        },
        {
            id: "violet", name: "幽紫", price: 120, rarity: 2,
            desc: "紫罗兰，比深夜亮一点。",
            css: "linear-gradient(90deg, #a97bff, #6a2ce0)",
            color: [0.66, 0.44, 1.00]
        }
    ];

    // ---------------- 跑道材质 ----------------
    // 贴图沿跑道顶面的米制 UV 重复，一张 512×512 的图铺一块 2 米见方的板
    // （渲染时 textureScale 传 0.5），砖缝正好压在顶点网格的线上。
    // 图里连颜色一起画好：跑道贴的是 mode=1（直接替换顶点色），
    // 这样冰面就是冰白、熔岩就是黑石，不会被石板的深蓝底色污染。

    const TRACK_PX = 512;

    /** 冰面：冷白偏蓝的厚冰，里面是三层粗细不同的裂纹。 */
    function drawIce(ctx, S) {
        const g = ctx.createLinearGradient(0, 0, S, S);
        // 整个冰面压在「深蓝石板再亮一档」的范围里，太亮会把网格线和发光边条吃掉，
        // 也会让浅色的球（原石、云石）在冰面上直接消失
        g.addColorStop(0.00, "#6b93ad");
        g.addColorStop(0.50, "#527f9b");
        g.addColorStop(1.00, "#416f88");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, S, S);

        const rand = RS.makeRandom(7717);
        const stroke = [
            ["rgba(30,74,108,.55)", 7.0, 10],
            ["rgba(42,96,132,.38)", 3.0, 26],
            ["rgba(150,206,236,.22)", 1.4, 44]
        ];
        for (let l = 0; l < stroke.length; l++) {
            ctx.strokeStyle = stroke[l][0];
            ctx.lineWidth = stroke[l][1];
            for (let i = 0; i < stroke[l][2]; i++) {
                let x = rand() * S, y = rand() * S;
                ctx.beginPath();
                ctx.moveTo(x, y);
                const seg = 2 + Math.floor(rand() * 3);
                for (let k = 0; k < seg; k++) {
                    x += (rand() - 0.5) * S * 0.40;
                    y += (rand() - 0.5) * S * 0.40;
                    ctx.lineTo(x, y);
                }
                ctx.stroke();
            }
        }

        // 板缝压在 1 米边界上，正好和顶面的网格线重合
        ctx.strokeStyle = "rgba(26,60,90,.72)";
        ctx.lineWidth = 3;
        ctx.strokeRect(1.5, 1.5, S - 3, S - 3);

        for (let i = 0; i < 90; i++) {
            ctx.fillStyle = "rgba(255,255,255," + (0.10 + rand() * 0.30).toFixed(3) + ")";
            ctx.beginPath();
            ctx.arc(rand() * S, rand() * S, 1 + rand() * 3.5, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    /** 熔岩：接近黑的玄武岩，岩浆从石缝里透出来。 */
    function drawLava(ctx, S) {
        ctx.fillStyle = "#1b1718";
        ctx.fillRect(0, 0, S, S);

        // 碎石的明度全部压在 0.06~0.26，且 r/g/b 基本相等：
        // 只要红通道再高一点，一条几米宽的路在屏幕上就会变成一块木地板。
        const rand = RS.makeRandom(3311);
        for (let i = 0; i < 54; i++) {
            const cx = rand() * S, cy = rand() * S;
            const r = 16 + rand() * 52;
            const pts = 4 + Math.floor(rand() * 3);
            ctx.beginPath();
            for (let k = 0; k < pts; k++) {
                const a = k / pts * Math.PI * 2;
                const rr = r * (0.55 + rand() * 0.62);
                const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
                if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            }
            ctx.closePath();
            const v = Math.round((0.06 + rand() * 0.20) * 255);
            ctx.fillStyle = "rgba(" + v + "," + v + "," + Math.round(v * 1.04) + ",0.95)";
            ctx.fill();
        }

        // 岩浆：一道从板中间穿过去的裂缝。橙色的覆盖面积必须很小——每 2 米重复一次，
        // 稍微画密一点，整条路就会被平均成一整片橙褐色。
        const rand2 = RS.makeRandom(9021);
        ctx.save();
        ctx.shadowColor = "rgba(255,92,14,.9)";
        ctx.shadowBlur = 5;
        ctx.strokeStyle = "rgba(255,152,52,.95)";
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        let x = 0.30 * S, y = 0;
        ctx.moveTo(x, y);
        for (let k = 0; k < 5; k++) {
            x += (rand2() - 0.5) * S * 0.26;
            y += S * 0.22;
            ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();

        // 四边的缝：一线细光，靠 REPEAT 拼成连续的缝网
        ctx.save();
        ctx.strokeStyle = "rgba(255,116,34,.40)";
        ctx.shadowColor = "rgba(255,76,10,.55)";
        ctx.shadowBlur = 3;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(0.6, 0.6, S - 1.2, S - 1.2);
        ctx.restore();
    }

    const TRACK_LIST = [
        {
            id: "default", name: "石板", price: 0, rarity: 0,
            desc: "深蓝石板，网格线分格。",
            css: "linear-gradient(#353d5e, #1c2238)",
            draw: null
        },
        {
            id: "ice", name: "冰面", price: 200, rarity: 1,
            desc: "厚冰，冷白，裂缝沉在底下。",
            css: "linear-gradient(135deg, #bfe9ff, #7fb8dd 60%, #4d7fa5)",
            draw: "ice"
        },
        {
            id: "lava", name: "熔岩", price: 200, rarity: 1,
            desc: "冷却的玄武岩，砖缝里还透着热。",
            css: "linear-gradient(135deg, #3a2320, #7a2f18 60%, #2a1613)",
            draw: "lava"
        }
    ];

    // ---------------- 索引 ----------------

    function index(list) {
        const map = {};
        for (let i = 0; i < list.length; i++) map[list[i].id] = list[i];
        return map;
    }

    const ballMap = index(BALL_LIST);
    const trailMap = index(TRAIL_LIST);
    const edgeMap = index(EDGE_LIST);
    const trackMap = index(TRACK_LIST);

    const Skins = {
        ball: BALL_LIST,
        trail: TRAIL_LIST,
        edge: EDGE_LIST,
        track: TRACK_LIST,

        get: function (kind, id) {
            const map = kind === "ball" ? ballMap
                : kind === "trail" ? trailMap
                    : kind === "edge" ? edgeMap : trackMap;
            return map[id] || null;
        },

        /** 按 id 取球皮，找不到就退回默认皮肤，避免存档里有旧商品时崩掉。 */
        getBall: function (id) {
            return ballMap[id] || ballMap.plain;
        },

        /**
         * 把一张球皮画到画布上。
         * @returns {HTMLCanvasElement}
         */
        drawBall: function (skin) {
            const cv = RS.Textures.canvas(BALL_W, BALL_H);
            const ctx = cv.getContext("2d");
            ctx.save();
            skin.draw(ctx, BALL_W, BALL_H);
            ctx.restore();
            return cv;
        },

        /**
         * 跑道材质的贴图。默认石板返回 null——没有贴图就继续用顶点色，
         * 这样「不装材质」和原来完全一样，不会平白多一次采样。
         */
        drawTrack: function (id) {
            const def = trackMap[id];
            if (!def || !def.draw) return null;
            const cv = RS.Textures.canvas(TRACK_PX, TRACK_PX);
            const ctx = cv.getContext("2d");
            if (def.draw === "ice") drawIce(ctx, TRACK_PX);
            else if (def.draw === "lava") drawLava(ctx, TRACK_PX);
            return cv;
        }
    };

    RS.Skins = Skins;

})(window.RS = window.RS || {});
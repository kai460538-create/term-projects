// shop.js —— 商店：一段无限延伸的跑道
//
// 这一版不再是「台座上摆一颗球」，而是把游戏里的画面直接搬进商店：
// 球在跑道上滚动，跑道向后流动，发光边条一路铺到雾里。
//
// 这么改是因为四类商品只有在这一种画面里才能同时试出来：
//   球皮肤   → 跑道上那颗球
//   滚动特效 → 球后面的拖尾
//   光边     → 跑道两侧的光条
//   跑道材质 → 跑道顶面的贴图
// 而且「滚动时的样子」才是玩家真正会看到的球，静止悬浮的球看不出贴图转动时的效果。
//
// 流动靠的是整条跑道沿 +Z 平移再回绕：几何长度是回绕周期的整数倍，
// 贴图与网格的周期（2 米 / 1 米）也都能整除这个周期，所以接缝看不出来。

(function (RS) {
    "use strict";

    const HALF = 2.0;          // 跑道半宽（全宽 4 米，和关卡一致）
    const THICK = 0.7;         // 跑道厚度
    const PERIOD = 16;         // 回绕周期：贴图 2 米、网格 1 米都能整除
    const Z_NEAR = 24;         // 近端一直伸到相机背后
    const LENGTH = 96;         // 总长，96 = 16 × 6
    const Z_FAR = Z_NEAR - LENGTH;

    // 旁生结构：整段展台直接搬教学关那份「残垣护墙」。
    // 节奏必须和跑道对齐——跑道按 16 米回绕、速度 5.5 m/s，装饰就取 96 米（= 6 × 16）
    // 一片、同速 5.5 m/s 往后流。为什么不是 16 米一片：96 米的视野里会重复六次，
    // 那正好是「等距一排」的模具感，护墙靠的正是长短不一的缺口。
    // 96 米是 16 的整数倍，所以两个节拍永远同相、不会越走越错。
    // 接缝不可见靠的是护墙自己的规矩：片头 8 米、片尾 12 米本来就不摆墙块，
    // 回绕发生在缺口里，没有东西需要对上。
    const DECOR_LEN = LENGTH;
    const DECOR_COPIES = 2;

    /**
     * 一条只有中线的假跑道，专给 RS.Decor.build 用。
     *
     * Decor 内部靠 everyMeters / centerline 取站位，要 totalLength、segmentAt、positionAt
     * 三样；商店里没有 Track（跑道是一份手搓的静止网格），所以在这造一条 96 米的直线。
     * 局部 −Z 是前进方向，和关卡完全一致，装饰就能直接对到展台的跑道坐标系上。
     */
    function straightTrack(length) {
        const entry = mat4();
        const seg = {
            entry: entry, length: length, startDist: 0, turn: 0,
            turnRad: 0, width: HALF * 2, heading: 0
        };
        return {
            totalLength: length,
            segments: [seg],
            segmentAt: function () { return seg; },
            positionAt: function (d, x, out) {
                out[0] = x || 0;
                out[1] = 0;
                out[2] = -d;
                return out;
            }
        };
    }

    /** 单四边形几何，UV 显式给（顶面要用「米」做 UV，网格线才是真实尺度）。 */
    function quadGeo(a, b, c, d, ua, ub, uc, ud) {
        const bld = new RS.Geometry.Builder();
        bld.quadUv(a, b, c, d, ua, ub, uc, ud);
        return bld.build();
    }

    /**
     * 一段静止的跑道：顶面 + 两侧墙 + 两条发光边条。
     * 边条的颜色写在顶点里，所以换光边就是整份网格重建——
     * 只在选中商品时发生一次，不是每帧。
     */
    function buildTrack(gl, theme, edgeColor) {
        // 发光走 base*1.7+0.1，三通道都高会被顶成纯白，压到 0.62 才留得住颜色
        const glow = [edgeColor[0] * 0.62, edgeColor[1] * 0.62, edgeColor[2] * 0.62];
        const b = new RS.GeoBuilder();
        const M = mat4();

        // 顶面：UV 用米，与关卡里那段 runway 的 UV 一致，
        // 所以商店看到的网格密度、贴图比例就是关卡里的样子
        b.add(quadGeo(
            [-HALF, 0, Z_NEAR], [HALF, 0, Z_NEAR], [HALF, 0, Z_FAR], [-HALF, 0, Z_FAR],
            [-HALF, -Z_NEAR], [HALF, -Z_NEAR], [HALF, -Z_FAR], [-HALF, -Z_FAR]
        ), M, { color: theme.trackTop, grid: 1 });

        // 两侧墙：给浮空跑道一点厚度，否则从低角度看就是一张纸
        b.add(quadGeo(
            [-HALF, -THICK, Z_NEAR], [-HALF, 0, Z_NEAR], [-HALF, 0, Z_FAR], [-HALF, -THICK, Z_FAR],
            [0, 0], [1, 0], [1, 1], [0, 1]
        ), M, { color: theme.trackSide });
        b.add(quadGeo(
            [HALF, -THICK, Z_NEAR], [HALF, -THICK, Z_FAR], [HALF, 0, Z_FAR], [HALF, 0, Z_NEAR],
            [0, 0], [0, 1], [1, 1], [1, 0]
        ), M, { color: theme.trackSide });

        // 两条发光边条，位置与关卡 runway 一致（内缩 0.10，宽 0.09）
        const ew = 0.09, inset = 0.10;
        for (let s = -1; s <= 1; s += 2) {
            const x0 = s > 0 ? HALF - inset - ew : -HALF + inset;
            const x1 = x0 + ew;
            b.add(quadGeo(
                [x0, 0.05, Z_NEAR], [x1, 0.05, Z_NEAR], [x1, 0.05, Z_FAR], [x0, 0.05, Z_FAR],
                [0, 0], [1, 0], [1, 1], [0, 1]
            ), M, { color: glow, emissive: 1 });
        }

        return new RS.Mesh(gl, b.build());
    }

    function Shop(gl, theme) {
        this.gl = gl;
        this.theme = theme;
        this.cfg = RS.Config.shop;
        this.track = buildTrack(gl, theme, this.cfg.edgeColor);
        // 展台的旁生结构：一份静态网格烘一次，之后靠两个模型矩阵跟着跑道一起流。
        // 用教学关的 spec 原文（不改一份参数副本），关卡那边调了护墙，店里跟着变。
        const geo = RS.Decor.build(straightTrack(DECOR_LEN), RS.Levels.tutorial.decor);
        this.decor = geo ? new RS.Mesh(gl, geo) : null;
        // 预建矩阵：每帧只改 z（mat4 的第 14 位），不重新构造
        this.decorModels = [];
        for (let i = 0; i < DECOR_COPIES; i++) this.decorModels.push(mat4());
    }

    /** 跑道此刻的流动距离。取模到 PERIOD，几何长度是它的整数倍，所以接缝不可见。 */
    Shop.prototype.scroll = function (time) {
        return (time * this.cfg.scrollSpeed) % PERIOD;
    };

    /**
     * 装饰此刻的流动距离。
     * 速度与跑道完全相同（这样装饰和地面的网格线永远咬在一起，不会相对滑），
     * 只是回绕取 96 米：装饰片的长度本身就是回绕长度。
     */
    Shop.prototype.decorScroll = function (time) {
        return (time * this.cfg.scrollSpeed) % DECOR_LEN;
    };

    /**
     * 球此刻的位置：沿跑道中线左右轻轻摆动。
     *
     * 摆动不是为了好看——装上拖尾之后，一条一直走直线的球拉出来的尾巴
     * 会叠成一根竖在屏幕中央的柱子，左右摆才看得出「这是一条甩在后面的尾迹」。
     */
    Shop.prototype.ballAt = function (time) {
        const c = this.cfg;
        const sway = Math.sin(time * c.swaySpeed) * c.swayAmp;
        const bob = Math.sin(time * c.swaySpeed * 2.1) * 0.02;
        return [sway, c.ballR * c.ballScale + bob, c.ballZ];
    };

    /**
     * 把跑道与球推进绘制列表。
     *
     * @param {Array}  dyn       渲染器的动态绘制项
     * @param {number} time      全局时间（秒）
     * @param {RS.Mesh} ballMesh 和关卡里同一份球网格
     * @param {WebGLTexture} tex 当前预览的皮肤贴图
     * @param {WebGLTexture} trackTex 当前预览的跑道材质（默认石板时为空）
     */
    Shop.prototype.collectDrawItems = function (dyn, time, ballMesh, tex, trackTex) {
        const c = this.cfg;
        const off = this.scroll(time);

        dyn.push({
            mesh: this.track, model: translate(0, 0, off),
            pulse: 0, castShadow: false,
            texture: trackTex || undefined,
            // 与关卡里跑道材质同一套参数：一张图 2 米见方，且只染朝上的面
            textureScale: 0.5,
            textureTopOnly: true
        });

        // 旁生结构：两片首尾相接，随跑道同速往 +Z 退。
        // 几何的近端在 z=0、远端在 z=−96，所以模型矩阵的 z 就是「这一片近端在哪」。
        if (this.decor) {
            const offD = this.decorScroll(time);
            for (let i = 0; i < DECOR_COPIES; i++) {
                const m = this.decorModels[i];
                m[14] = Z_NEAR + offD - i * DECOR_LEN;
                dyn.push({ mesh: this.decor, model: m, pulse: 0, castShadow: false });
            }
        }

        if (ballMesh) {
            const p = this.ballAt(time);
            const T = translate(p[0], p[1], p[2]);
            // 绕 X 轴滚：前进方向是 -Z，球体对应的滚动轴就是 X。
            // 角速度按「不打滑」算出来太快（8/0.4 = 20 rad/s，皮肤会糊成一团），
            // 这里乘一个 rollK，看起来仍然是实心球在地上滚，又能看清贴图在转。
            // 符号必须和关卡里一致（ball.js 是 rollAngle -= v*dt/r）：跑道朝 +Z 流 = 球在朝 -Z 跑，
            // 取正号的话球是往后倒着滚的。
            const roll = -time * c.scrollSpeed / c.ballR * c.rollK * 180 / Math.PI;
            const R = rotate(roll % 360, 1, 0, 0);
            const S = scale(c.ballScale, c.ballScale, c.ballScale);
            dyn.push({
                mesh: ballMesh, model: mult(mult(T, R), S),
                pulse: 0, castShadow: true, texture: tex
            });
        }
    };

    /** 换边条颜色，用来预览「光边」这件商品。 */
    Shop.prototype.setEdge = function (color) {
        const base = RS.Config.shop;
        this.cfg = Object.assign({}, base, { edgeColor: color || base.edgeColor });
        if (this.track) this.track.dispose();
        this.track = buildTrack(this.gl, this.theme, this.cfg.edgeColor);
    };

    /** 镜头：贴近游戏内的跟随视角，缓慢横移。 */
    Shop.prototype.placeCamera = function (camera, time) {
        const c = this.cfg;
        const s = Math.sin(time * c.swaySpeed * 0.42);
        camera.place(
            [c.eye[0] + s * c.swayAmp * 0.35, c.eye[1] + s * 0.12, c.eye[2]],
            c.target,
            0
        );
    };

    RS.Shop = Shop;

})(window.RS = window.RS || {});
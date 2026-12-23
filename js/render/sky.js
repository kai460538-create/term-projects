// sky.js —— 程序化星空贴图
//
// 不用外部图片：在离屏 canvas 上直接画一张等距柱状投影的星空，
// 再上传成 2D 纹理给天空着色器采样。
// 好处是完全自包含（file:// 双击也能跑），而且以后换主题只改这个文件。

(function (RS) {
    "use strict";

    const W = 2048;
    const H = 1024;

    function hex(r, g, b) {
        return "rgb(" + Math.round(r * 255) + "," + Math.round(g * 255) + "," + Math.round(b * 255) + ")";
    }

    /** 生成星空 canvas。seed 固定，保证每次刷新星空一致。 */
    function paintCanvas(seed) {
        const canvas = document.createElement("canvas");
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext("2d");
        const rand = RS.makeRandom(seed || 20261211);

        // 底色：从赤道到两极略暗，避免整体一片死黑
        const grad = ctx.createLinearGradient(0, 0, 0, H);
        grad.addColorStop(0.0, "#04040c");
        grad.addColorStop(0.35, "#0a0a1e");
        grad.addColorStop(0.5, "#0d0d24");
        grad.addColorStop(0.65, "#0a0a1e");
        grad.addColorStop(1.0, "#04040c");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);

        // 星云：低透明度的径向渐变，给纯色天空一点结构。
        // u 方向是循环的（贴图左右边缘要接上），所以同一团云要在 x−W、x、x+W 各画一次。
        // 只画一次的话，靠近右边界的云会被画布裁掉一块，贴到天球上就是一条竖的直接缝——
        // 第三条云中心 0.88W、半径 0.16W，右缘本来就会越界到 1.04W。
        const nebulae = [
            { x: 0.22, y: 0.38, r: 0.20, c: [0.28, 0.18, 0.55], a: 0.30 },
            { x: 0.68, y: 0.55, r: 0.26, c: [0.12, 0.30, 0.55], a: 0.26 },
            { x: 0.88, y: 0.30, r: 0.16, c: [0.40, 0.16, 0.45], a: 0.22 }
        ];
        nebulae.forEach(function (n) {
            const cy = n.y * H;
            const rad = n.r * W;
            for (let k = -1; k <= 1; k++) {
                const cx = n.x * W + k * W;
                if (cx + rad < 0 || cx - rad > W) continue;
                const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
                g.addColorStop(0.0, "rgba(" + Math.round(n.c[0] * 255) + "," +
                    Math.round(n.c[1] * 255) + "," + Math.round(n.c[2] * 255) + "," + n.a + ")");
                g.addColorStop(1.0, "rgba(0,0,0,0)");
                ctx.fillStyle = g;
                ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
            }
        });

        // 星点：密度在赤道附近略高，两极留白，看起来更像真实天球
        const count = 2600;
        for (let i = 0; i < count; i++) {
            const x = rand() * W;
            const y = rand() * H;
            // 两极压缩：靠近上下边缘时降低出现概率
            const polar = Math.abs(y / H - 0.5) * 2;
            if (rand() < polar * 0.55) continue;

            const size = 0.4 + rand() * rand() * 1.8;
            const bright = 0.35 + rand() * 0.65;
            const tintB = 0.85 + rand() * 0.15;
            const tintR = 0.75 + rand() * 0.25;
            ctx.fillStyle = "rgba(" + Math.round(255 * tintR) + "," +
                Math.round(255 * (0.85 + rand() * 0.15)) + "," +
                Math.round(255 * tintB) + "," + bright.toFixed(3) + ")";

            // 左右各画一次，保证 u 方向无缝
            ctx.fillRect(x, y, size, size);
            ctx.fillRect(x - W, y, size, size);
        }

        // 少量亮星带十字光晕
        for (let i = 0; i < 28; i++) {
            const x = rand() * W;
            const y = H * (0.18 + rand() * 0.64);
            const len = 5 + rand() * 12;
            const g = ctx.createRadialGradient(x, y, 0, x, y, len);
            g.addColorStop(0, "rgba(220,235,255,0.95)");
            g.addColorStop(0.25, "rgba(150,190,255,0.35)");
            g.addColorStop(1, "rgba(0,0,0,0)");
            ctx.fillStyle = g;
            ctx.fillRect(x - len, y - len, len * 2, len * 2);

            ctx.strokeStyle = "rgba(190,215,255,0.22)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x - len * 0.9, y);
            ctx.lineTo(x + len * 0.9, y);
            ctx.moveTo(x, y - len * 0.9);
            ctx.lineTo(x, y + len * 0.9);
            ctx.stroke();
        }

        return canvas;
    }

    /** 生成并上传天空纹理。返回 WebGLTexture。 */
    function createSkyTexture(gl, seed) {
        const canvas = paintCanvas(seed);
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        // 翻转 Y，让 canvas 顶部对应天顶（v=1）
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.generateMipmap(gl.TEXTURE_2D);
        return texture;
    }

    RS.Sky = { createSkyTexture: createSkyTexture };

})(window.RS = window.RS || {});
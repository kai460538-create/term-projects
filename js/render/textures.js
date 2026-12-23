// textures.js —— 运行时生成的纹理
//
// 项目不引入任何图片文件，所有贴图都在 canvas 2D 上画出来再上传成 GL 纹理。
// 好处有三：打包只有一个文件夹；换皮肤只是换一段绘制函数；mipmap 由浏览器
// 直接生成，不需要自己写降采样。
//
// 约定：贴图的宽高都取 2 的幂，这样 WebGL1 下也能用 REPEAT 环绕与 mipmap。

(function (RS) {
    "use strict";

    const Tex = {};

    /** 一张离屏画布。 */
    Tex.canvas = function (w, h) {
        const cv = document.createElement("canvas");
        cv.width = w;
        cv.height = h;
        return cv;
    };

    /**
     * canvas → GL 纹理。
     * @param {WebGLRenderingContext} gl
     * @param {HTMLCanvasElement} cv
     * @param {object} [opts] { wrapS, wrapT, mipmap }
     */
    Tex.fromCanvas = function (gl, cv, opts) {
        opts = opts || {};
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        // canvas 的第一行对应 v = 0，正好是球体的北极：贴图不用上下翻转
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, opts.wrapS || gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, opts.wrapT || gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        if (opts.mipmap === false) {
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        } else {
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
            gl.generateMipmap(gl.TEXTURE_2D);
        }
        gl.bindTexture(gl.TEXTURE_2D, null);
        return tex;
    };

    /** 1x1 纯色纹理。不采样贴图的材质也绑它，避免采样未绑定纹理时的黑边。 */
    Tex.solid = function (gl, r, g, b) {
        const cv = Tex.canvas(1, 1);
        const ctx = cv.getContext("2d");
        ctx.fillStyle = "rgb(" + r + "," + g + "," + b + ")";
        ctx.fillRect(0, 0, 1, 1);
        return Tex.fromCanvas(gl, cv);
    };

    /** 把 [0~1] 的三元色写成 css 字符串，alpha 可选。 */
    Tex.rgba = function (c, a) {
        const r = Math.round(RS.clamp(c[0], 0, 1) * 255);
        const g = Math.round(RS.clamp(c[1], 0, 1) * 255);
        const b = Math.round(RS.clamp(c[2], 0, 1) * 255);
        if (a === undefined) return "rgb(" + r + "," + g + "," + b + ")";
        return "rgba(" + r + "," + g + "," + b + "," + a + ")";
    };

    RS.Textures = Tex;

})(window.RS = window.RS || {});
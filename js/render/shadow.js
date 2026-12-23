// shadow.js —— 跟随球的移动阴影相机
//
// 为什么不沿用「按整个场景包围盒算正交范围」的做法：
// 本项目的跑道有 800 米长，1024 的阴影贴图铺满这个范围后每纹素超过 0.7 米，
// 球在地上的影子会糊成一团甚至完全消失。
// 所以正交范围固定在球周围约 18 米，每帧重建光源视图矩阵——这也是 AP3 之外的新知识点
// （教材 Ch8「阴影贴图进阶」）。

(function (RS) {
    "use strict";

    function ShadowMap(gl, size, radius) {
        this.gl = gl;
        this.size = size;
        this.radius = radius;
        this.target = RS.GL.createShadowTarget(gl, size);
        this.lightMat = mat4();
        this.lightView = mat4();
        this.lightProj = mat4();
    }

    /**
     * 以 focus 点为中心重建光源矩阵。
     * @param {Float32Array|number[]} focus 关注的焦点（球的位置）
     * @param {number[]} lightDir 指向光源的方向（已归一化）
     */
    ShadowMap.prototype.update = function (focus, lightDir) {
        // 光源放在焦点沿光线方向的反侧，距离取正交范围的两倍，保证近远截面够用
        const dist = this.radius * 3.0;
        const eye = new Float32Array([
            focus[0] + lightDir[0] * dist,
            focus[1] + lightDir[1] * dist,
            focus[2] + lightDir[2] * dist
        ]);
        const up = Math.abs(lightDir[1]) > 0.95
            ? new Float32Array([0, 0, 1])
            : new Float32Array([0, 1, 0]);
        this.lightView = lookAt(eye, focus, up);
        this.lightProj = ortho(
            -this.radius, this.radius,
            -this.radius, this.radius,
            0.1, dist * 2.0
        );
        this.lightMat = mult(this.lightProj, this.lightView);
        return this.lightMat;
    };

    /** 绑定阴影帧缓冲并清空深度。 */
    ShadowMap.prototype.begin = function () {
        const gl = this.gl;
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.target.framebuffer);
        gl.viewport(0, 0, this.size, this.size);
        gl.clear(gl.DEPTH_BUFFER_BIT);
    };

    ShadowMap.prototype.end = function () {
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    };

    RS.ShadowMap = ShadowMap;

})(window.RS = window.RS || {});
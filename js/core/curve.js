// curve.js —— 三次 Bézier 与缓动
//
// 相机从选关碑「飞进」关卡用到的就是这里的曲线。
// 为什么不直接用线性插值：直线插值会让相机贴着平台边缘擦过去，
// 抬高一档、绕一下再落到位，观感才像镜头推入而不是瞬移。

(function (RS) {
    "use strict";

    /**
     * 三次 Bézier 取点。
     * @param {ArrayLike<number>} p0 起点
     * @param {ArrayLike<number>} p1 控制点 1
     * @param {ArrayLike<number>} p2 控制点 2
     * @param {ArrayLike<number>} p3 终点
     * @param {number} t 0~1
     * @param {Float32Array} [out] 复用的输出缓冲
     */
    function cubicBezier3(p0, p1, p2, p3, t, out) {
        const u = 1 - t;
        const a = u * u * u;
        const b = 3 * u * u * t;
        const c = 3 * u * t * t;
        const d = t * t * t;
        out = out || new Float32Array(3);
        out[0] = a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0];
        out[1] = a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1];
        out[2] = a * p0[2] + b * p1[2] + c * p2[2] + d * p3[2];
        return out;
    }

    /** 两端慢、中间快的缓动，镜头推进用这个最自然。 */
    function easeInOutCubic(t) {
        return t < 0.5
            ? 4 * t * t * t
            : 1 - Math.pow(-2 * t + 2, 3) / 2;
    }

    RS.cubicBezier3 = cubicBezier3;
    RS.easeInOutCubic = easeInOutCubic;

})(window.RS = window.RS || {});
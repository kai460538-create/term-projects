// ns.js —— 全局命名空间与通用小工具
//
// 为什么不用 ES Module：
// 本项目和 AP3 一样，需要在 file:// 下双击 index.html 就能跑。
// 浏览器的模块加载在 file:// 下会被 CORS 拦截，所以统一用「经典脚本 + 命名空间」。
// 约定：每个文件都是立即执行函数，只往 RS 上挂一个对象，不污染全局。

(function (RS) {
    "use strict";

    RS.clamp = function (x, lo, hi) {
        return x < lo ? lo : (x > hi ? hi : x);
    };

    RS.lerp = function (a, b, t) {
        return a + (b - a) * t;
    };

    /**
     * 帧率无关的指数平滑。
     * 直接用 p += (target - p) * 0.1 的结果会随帧率变化：60 帧和 30 帧下相机速度差一倍。
     * 这里用 1 - e^(-k·dt)，dt 变化时衰减速度一致。
     */
    RS.damp = function (current, target, k, dt) {
        return current + (target - current) * (1 - Math.exp(-k * dt));
    };

    /** 三个分量版本的 damp，用于相机位置。 */
    RS.dampVec3 = function (out, target, k, dt) {
        const a = 1 - Math.exp(-k * dt);
        out[0] += (target[0] - out[0]) * a;
        out[1] += (target[1] - out[1]) * a;
        out[2] += (target[2] - out[2]) * a;
        return out;
    };

    /**
     * 线性同余伪随机。
     * 关卡里的「装饰性随机」（星尘抖动、碎片初速度）必须可复现，
     * 否则每次重开画面都不一样，演示时会显得不稳定。
     */
    RS.makeRandom = function (seed) {
        let state = (seed | 0) || 1;
        return function () {
            state = (state * 1664525 + 1013904223) | 0;
            return ((state >>> 8) & 0xffffff) / 0x1000000;
        };
    };

})(window.RS = window.RS || {});
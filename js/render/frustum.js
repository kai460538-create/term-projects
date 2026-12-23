// frustum.js —— 视锥裁剪
//
// 从 viewProj 矩阵里直接抽出 6 个裁剪平面（Gribb–Hartmann 方法），
// 再用「变换到世界的 AABB」逐平面做 p-vertex 测试。每个物体 6 次点积就能判掉，
// 比把顶点送进管线再被剔除便宜得多——被剔除的物体连 uniform 都不用传。
//
// 为什么只对「块级」有意义：正式关整条跑道烘成一个 mesh，它永远有一部分在画面里，
// 裁不动；无尽模式的跑道是 44 米一块，身后那一块和拐到侧面去的块可以被整个丢掉。
//
// 提取原理：视锥 = 6 个半空间的交集，每个半空间在裁剪空间里是一条简单不等式
//   −w ≤ x ≤ w,  −w ≤ y ≤ w,  −w ≤ z ≤ w
// 把 x/y/z/w 换成「viewProj 的行向量 · 顶点」再移项，就得到 6 个世界空间平面。

(function (RS) {
    "use strict";

    const _min = new Float32Array(3);
    const _max = new Float32Array(3);

    function setPlane(p, i, a, b, c, d) {
        const len = Math.sqrt(a * a + b * b + c * c) || 1;
        const o = i * 4;
        p[o] = a / len;
        p[o + 1] = b / len;
        p[o + 2] = c / len;
        p[o + 3] = d / len;
    }

    function Frustum() {
        this.p = new Float32Array(24);
    }

    Frustum.prototype.fromViewProj = function (m) {
        const p = this.p;
        // 列主序：row_i 的分量是 (m[i], m[4+i], m[8+i], m[12+i])
        setPlane(p, 0, m[3] + m[0], m[7] + m[4], m[11] + m[8], m[15] + m[12]);   // 左
        setPlane(p, 1, m[3] - m[0], m[7] - m[4], m[11] - m[8], m[15] - m[12]);   // 右
        setPlane(p, 2, m[3] + m[1], m[7] + m[5], m[11] + m[9], m[15] + m[13]);   // 下
        setPlane(p, 3, m[3] - m[1], m[7] - m[5], m[11] - m[9], m[15] - m[13]);   // 上
        setPlane(p, 4, m[3] + m[2], m[7] + m[6], m[11] + m[10], m[15] + m[14]);  // 近
        setPlane(p, 5, m[3] - m[2], m[7] - m[6], m[11] - m[10], m[15] - m[14]);  // 远
        return this;
    };

    /**
     * 局部 AABB 经过 model 变换后，是否与视锥相交。
     * @param {{x0,x1,y0,y1,z0,z1}} box 模型空间包围盒
     * @param {number[]} m 4×4 模型矩阵
     * @returns {boolean} true 表示可能可见（保守结果，不会误剔）
     */
    Frustum.prototype.testAabb = function (box, m) {
        // 8 个角点变换到世界，取新的包围盒。
        // 只支持「旋转 + 平移 + 等比缩放」这类仿射变换，本项目没有斜切，够用。
        let minX = Infinity, minY = Infinity, minZ = Infinity;
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        for (let i = 0; i < 8; i++) {
            const x = (i & 1) ? box.x1 : box.x0;
            const y = (i & 2) ? box.y1 : box.y0;
            const z = (i & 4) ? box.z1 : box.z0;
            const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
            const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
            const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
            if (wx < minX) minX = wx;
            if (wx > maxX) maxX = wx;
            if (wy < minY) minY = wy;
            if (wy > maxY) maxY = wy;
            if (wz < minZ) minZ = wz;
            if (wz > maxZ) maxZ = wz;
        }
        _min[0] = minX; _min[1] = minY; _min[2] = minZ;
        _max[0] = maxX; _max[1] = maxY; _max[2] = maxZ;
        return this.testWorldAabb(_min, _max);
    };

    /** 世界空间 AABB 与视锥的关系。 */
    Frustum.prototype.testWorldAabb = function (min, max) {
        const p = this.p;
        for (let i = 0; i < 6; i++) {
            const o = i * 4;
            const a = p[o], b = p[o + 1], c = p[o + 2], d = p[o + 3];
            // p-vertex：沿平面法线最远的那个角点，只要它都在平面外侧，整个盒子就在外侧
            const x = a > 0 ? max[0] : min[0];
            const y = b > 0 ? max[1] : min[1];
            const z = c > 0 ? max[2] : min[2];
            if (a * x + b * y + c * z + d < 0) return false;
        }
        return true;
    };

    RS.Frustum = Frustum;

})(window.RS = window.RS || {});
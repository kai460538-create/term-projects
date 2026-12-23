// geo-builder.js —— 几何合并器
//
// 关卡里所有「静态」的东西（跑道、石柱、边缘发光条）在这一层被合并成一份顶点数据，
// 最终只产生一次 draw call。这是本项目的性能基石：
// 90 秒的关卡约 800 米、四十多个图案，如果每段单独绘制会有一百多次 draw call，
// JS 侧传矩阵和 uniform 的开销足以吃掉一半帧率。

(function (RS) {
    "use strict";

    /** 列主序 mat4 变换点。 */
    function transformPoint(m, x, y, z, out) {
        out[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
        out[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
        out[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        return out;
    }

    function GeoBuilder() {
        this.positions = [];
        this.normals = [];
        this.uvs = [];
        this.colors = [];
        this.emissive = [];
        this.grid = [];
        this.indices = [];
        this.vertexCount = 0;
    }

    /**
     * 追加一个几何体。
     * @param {object} geo   {positions, normals, uvs, indices}
     * @param {Float32Array} matrix 列主序 mat4，把 geo 从局部空间搬到目标空间
     * @param {object} opts  {color:[r,g,b], emissive:0|1, grid:0|1}
     */
    GeoBuilder.prototype.add = function (geo, matrix, opts) {
        opts = opts || {};
        const color = opts.color || [1, 1, 1];
        const emissive = opts.emissive ? 1 : 0;
        const grid = opts.grid ? 1 : 0;

        const nm = normalMatrix(matrix);
        const base = this.vertexCount;
        const p = geo.positions, n = geo.normals, uv = geo.uvs;
        const count = p.length / 3;
        const tmp = [0, 0, 0];

        for (let i = 0; i < count; i++) {
            transformPoint(matrix, p[i * 3], p[i * 3 + 1], p[i * 3 + 2], tmp);
            this.positions.push(tmp[0], tmp[1], tmp[2]);

            const nx = n[i * 3], ny = n[i * 3 + 1], nz = n[i * 3 + 2];
            let tx = nm[0] * nx + nm[3] * ny + nm[6] * nz;
            let ty = nm[1] * nx + nm[4] * ny + nm[7] * nz;
            let tz = nm[2] * nx + nm[5] * ny + nm[8] * nz;
            const len = Math.hypot(tx, ty, tz) || 1;
            this.normals.push(tx / len, ty / len, tz / len);

            this.uvs.push(uv[i * 2], uv[i * 2 + 1]);
            this.colors.push(color[0], color[1], color[2]);
            this.emissive.push(emissive);
            this.grid.push(grid);
        }

        const idx = geo.indices;
        for (let i = 0; i < idx.length; i++) this.indices.push(base + idx[i]);
        this.vertexCount += count;
        return this;
    };

    /** 便捷方法：在给定矩阵处放一个轴对齐长方体。 */
    GeoBuilder.prototype.addBox = function (w, h, d, matrix, opts) {
        return this.add(RS.Geometry.box(w, h, d), matrix, opts);
    };

    /**
     * 合并一份已经构建好的顶点数据，整体乘一个世界矩阵。
     * 图案先在各自局部空间里搭好（顶点色已经写进去），再由这里搬到世界空间，
     * 这样图案定义完全不用关心自己会被摆到关卡的第几段、朝哪个方向。
     */
    GeoBuilder.prototype.merge = function (built, matrix) {
        const nm = normalMatrix(matrix);
        const base = this.vertexCount;
        const cnt = built.vertexCount;
        const tmp = [0, 0, 0];
        const p = built.positions, n = built.normals;
        for (let i = 0; i < cnt; i++) {
            transformPoint(matrix, p[i * 3], p[i * 3 + 1], p[i * 3 + 2], tmp);
            this.positions.push(tmp[0], tmp[1], tmp[2]);

            const nx = n[i * 3], ny = n[i * 3 + 1], nz = n[i * 3 + 2];
            const tx = nm[0] * nx + nm[3] * ny + nm[6] * nz;
            const ty = nm[1] * nx + nm[4] * ny + nm[7] * nz;
            const tz = nm[2] * nx + nm[5] * ny + nm[8] * nz;
            const len = Math.hypot(tx, ty, tz) || 1;
            this.normals.push(tx / len, ty / len, tz / len);

            this.uvs.push(built.uvs[i * 2], built.uvs[i * 2 + 1]);
            this.colors.push(built.colors[i * 3], built.colors[i * 3 + 1], built.colors[i * 3 + 2]);
            this.emissive.push(built.emissive[i]);
            this.grid.push(built.grid[i]);
        }
        for (let i = 0; i < built.indices.length; i++) this.indices.push(base + built.indices[i]);
        this.vertexCount += cnt;
        return this;
    };

    GeoBuilder.prototype.build = function () {
        const use32 = this.vertexCount > 65535;
        return {
            positions: new Float32Array(this.positions),
            normals: new Float32Array(this.normals),
            uvs: new Float32Array(this.uvs),
            colors: new Float32Array(this.colors),
            emissive: new Float32Array(this.emissive),
            grid: new Float32Array(this.grid),
            indices: use32 ? new Uint32Array(this.indices) : new Uint16Array(this.indices),
            vertexCount: this.vertexCount
        };
    };

    RS.GeoBuilder = GeoBuilder;

})(window.RS = window.RS || {});
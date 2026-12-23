// geometry.js —— 程序化几何体
//
// 全部采用「平面法线」（每个三角形三个顶点共用面法线），
// 这样低面数的模型会有明显的折面，正好配合深空遗迹的硬边风格；
// 也给球体提供了转动时的明暗变化，否则光滑球的滚动是看不出来的。

(function (RS) {
    "use strict";

    const Geo = {};

    /** 内部累加器：把三角形一块块塞进去，最后统一转成 TypedArray。 */
    function Builder() {
        this.positions = [];
        this.normals = [];
        this.uvs = [];
        this.indices = [];
    }

    Builder.prototype.vertex = function (px, py, pz, nx, ny, nz, u, v) {
        this.positions.push(px, py, pz);
        this.normals.push(nx, ny, nz);
        this.uvs.push(u, v);
        return this.positions.length / 3 - 1;
    };

    Builder.prototype.tri = function (a, b, c) {
        this.indices.push(a, b, c);
    };

    /** 四边形：按 a→b→c→d 的环绕顺序，自动从 (b-a)×(d-a) 求面法线。 */
    Builder.prototype.quad = function (a, b, c, d, uvScale) {
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len; ny /= len; nz /= len;

        const s = uvScale || 1;
        const i0 = this.vertex(a[0], a[1], a[2], nx, ny, nz, 0, 0);
        const i1 = this.vertex(b[0], b[1], b[2], nx, ny, nz, s, 0);
        const i2 = this.vertex(c[0], c[1], c[2], nx, ny, nz, s, s);
        const i3 = this.vertex(d[0], d[1], d[2], nx, ny, nz, 0, s);
        this.tri(i0, i1, i2);
        this.tri(i0, i2, i3);
    };

    /** 四边形，但 UV 由外部显式给出（跑道顶面需要以「米」为单位才能画网格）。 */
    Builder.prototype.quadUv = function (a, b, c, d, ua, ub, uc, ud) {
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len; ny /= len; nz /= len;

        const i0 = this.vertex(a[0], a[1], a[2], nx, ny, nz, ua[0], ua[1]);
        const i1 = this.vertex(b[0], b[1], b[2], nx, ny, nz, ub[0], ub[1]);
        const i2 = this.vertex(c[0], c[1], c[2], nx, ny, nz, uc[0], uc[1]);
        const i3 = this.vertex(d[0], d[1], d[2], nx, ny, nz, ud[0], ud[1]);
        this.tri(i0, i1, i2);
        this.tri(i0, i2, i3);
    };

    Builder.prototype.build = function () {
        return {
            positions: new Float32Array(this.positions),
            normals: new Float32Array(this.normals),
            uvs: new Float32Array(this.uvs),
            indices: new Uint16Array(this.indices)
        };
    };

    Geo.Builder = Builder;

    /**
     * 轴对齐长方体，几何中心在原点。
     * 面向外，六面各用一组独立的顶点（保证平直法线）。
     */
    Geo.box = function (w, h, d) {
        const x = w / 2, y = h / 2, z = d / 2;
        const b = new Builder();
        // +X
        b.quad([x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z], 1);
        // -X
        b.quad([-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z], 1);
        // +Y
        b.quad([-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z], 1);
        // -Y
        b.quad([-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z], 1);
        // +Z
        b.quad([-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z], 1);
        // -Z
        b.quad([x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z], 1);
        return b.build();
    };

    /**
     * 球形（经纬网格 + 平面法线）。
     * segU 越大越圆，10×8 已经足够看出是球，同时保留折面。
     *
     * UV 按等距柱状投影铺：(i/su, j/sv)，v=0 在北极、v=1 在南极，
     * 球的皮肤贴图就是按这个方向画的。每列在 su 处回到 u=1，
     * 与 u=0 同位不同值——配合纹理的 REPEAT 环绕，接缝正好无缝。
     */
    Geo.sphere = function (radius, segU, segV) {
        const b = new Builder();
        const su = segU || 12, sv = segV || 8;
        const pts = [];
        const uvs = [];
        for (let j = 0; j <= sv; j++) {
            const phi = Math.PI * j / sv;
            const row = [];
            const urow = [];
            for (let i = 0; i <= su; i++) {
                const theta = Math.PI * 2 * i / su;
                row.push([
                    radius * Math.sin(phi) * Math.cos(theta),
                    radius * Math.cos(phi),
                    radius * Math.sin(phi) * Math.sin(theta)
                ]);
                urow.push([i / su, j / sv]);
            }
            pts.push(row);
            uvs.push(urow);
        }
        for (let j = 0; j < sv; j++) {
            for (let i = 0; i < su; i++) {
                const a = pts[j][i], bb = pts[j][i + 1], c = pts[j + 1][i + 1], d = pts[j + 1][i];
                const ua = uvs[j][i], ub = uvs[j][i + 1], uc = uvs[j + 1][i + 1], ud = uvs[j + 1][i];
                // 极点处的退化三角形直接跳过
                if (j === 0) {
                    b.triFace(a, c, d, radius, [ua, uc, ud], true);
                } else if (j === sv - 1) {
                    b.triFace(a, bb, c, radius, [ua, ub, uc], true);
                } else {
                    b.triFace(a, bb, c, radius, [ua, ub, uc], true);
                    b.triFace(a, c, d, radius, [ua, uc, ud], true);
                }
            }
        }
        return b.build();
    };

    /**
     * 以球心为原点，用三角形的三个点求面法线；degen 时退回顶点方向，避免 NaN。
     * uv3 可选：三个顶点各自的 [u, v]。不传就沿用占位值，供不需要贴图的几何使用。
     * smooth 可选：法线改用「顶点自身方向」（球心在原点）。平面法线会让球体每个
     * 格子有各自固定的亮度，小球在关卡里只有五十像素时看不出来，
     * 一旦放大到商店展台（直径一百多像素）就成了一张棋盘。
     */
    Builder.prototype.triFace = function (a, b, c, radius, uv3, smooth) {
        const t0 = uv3 ? uv3[0] : [0, 0];
        const t1 = uv3 ? uv3[1] : [1, 0];
        const t2 = uv3 ? uv3[2] : [1, 1];

        if (smooth) {
            const la = Math.hypot(a[0], a[1], a[2]) || 1;
            const lb = Math.hypot(b[0], b[1], b[2]) || 1;
            const lc = Math.hypot(c[0], c[1], c[2]) || 1;
            const s0 = this.vertex(a[0], a[1], a[2], a[0] / la, a[1] / la, a[2] / la, t0[0], t0[1]);
            const s1 = this.vertex(b[0], b[1], b[2], b[0] / lb, b[1] / lb, b[2] / lb, t1[0], t1[1]);
            const s2 = this.vertex(c[0], c[1], c[2], c[0] / lc, c[1] / lc, c[2] / lc, t2[0], t2[1]);
            this.tri(s0, s1, s2);
            return;
        }

        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        let len = Math.hypot(nx, ny, nz);
        if (len < 1e-9) {
            nx = (a[0] + b[0] + c[0]) / 3;
            ny = (a[1] + b[1] + c[1]) / 3;
            nz = (a[2] + b[2] + c[2]) / 3;
            len = Math.hypot(nx, ny, nz) || 1;
        }
        nx /= len; ny /= len; nz /= len;
        const i0 = this.vertex(a[0], a[1], a[2], nx, ny, nz, t0[0], t0[1]);
        const i1 = this.vertex(b[0], b[1], b[2], nx, ny, nz, t1[0], t1[1]);
        const i2 = this.vertex(c[0], c[1], c[2], nx, ny, nz, t2[0], t2[1]);
        this.tri(i0, i1, i2);
    };

    /** 正八面体，用于收集物（星辰碎片）。 */
    Geo.octahedron = function (radius) {
        const r = radius;
        const top = [0, r, 0], bottom = [0, -r, 0];
        const px = [r, 0, 0], nx = [-r, 0, 0], pz = [0, 0, r], nz = [0, 0, -r];
        const b = new Builder();
        b.triFace(top, px, pz, r);
        b.triFace(top, pz, nx, r);
        b.triFace(top, nx, nz, r);
        b.triFace(top, nz, px, r);
        b.triFace(bottom, pz, px, r);
        b.triFace(bottom, nx, pz, r);
        b.triFace(bottom, nz, nx, r);
        b.triFace(bottom, px, nz, r);
        return b.build();
    };

    /** 圆柱：侧面 + 上下盖，用于石柱类障碍。 */
    Geo.cylinder = function (radius, height, segments) {
        const seg = segments || 10;
        const b = new Builder();
        const hy = height / 2;
        for (let i = 0; i < seg; i++) {
            const t0 = Math.PI * 2 * i / seg;
            const t1 = Math.PI * 2 * (i + 1) / seg;
            const x0 = Math.cos(t0) * radius, z0 = Math.sin(t0) * radius;
            const x1 = Math.cos(t1) * radius, z1 = Math.sin(t1) * radius;
            b.quad([x0, -hy, z0], [x1, -hy, z1], [x1, hy, z1], [x0, hy, z0], 1);
            b.triFace([0, hy, 0], [x0, hy, z0], [x1, hy, z1], 1);
            b.triFace([0, -hy, 0], [x1, -hy, z1], [x0, -hy, z0], 1);
        }
        return b.build();
    };

    /** 四棱锥（尖锥障碍）。底面在 y=0，尖端在 y=h。 */
    Geo.pyramid = function (base, height) {
        const h = base / 2;
        const b = new Builder();
        const apex = [0, height, 0];
        const c0 = [-h, 0, h], c1 = [h, 0, h], c2 = [h, 0, -h], c3 = [-h, 0, -h];
        b.triFace(apex, c0, c1, 1);
        b.triFace(apex, c1, c2, 1);
        b.triFace(apex, c2, c3, 1);
        b.triFace(apex, c3, c0, 1);
        b.quad(c3, c2, c1, c0, 1);
        return b.build();
    };

    RS.Geometry = Geo;

})(window.RS = window.RS || {});
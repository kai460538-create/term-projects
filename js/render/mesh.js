// mesh.js —— 顶点缓冲的封装
//
// 属性槽固定为六个：位置、法线、UV、顶点色、自发光标记、网格标记。
// 顶点色 + 标记这套做法让「跑道、障碍、发光条」共用同一个着色器和同一次绘制，
// 不需要为每种材质单独建程序。

(function (RS) {
    "use strict";

    const ATTRS = ["aPosition", "aNormal", "aUv", "aColor", "aEmissive", "aGrid"];

    /** 顶点位置的包围盒。视锥裁剪要靠它判断「这一坨几何在不在画面里」。 */
    function boundsOf(pos) {
        let x0 = Infinity, y0 = Infinity, z0 = Infinity;
        let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
        for (let i = 0; i < pos.length; i += 3) {
            const x = pos[i], y = pos[i + 1], z = pos[i + 2];
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
            if (z < z0) z0 = z;
            if (z > z1) z1 = z;
        }
        return { x0: x0, x1: x1, y0: y0, y1: y1, z0: z0, z1: z1 };
    }

    function Mesh(gl, data) {
        this.gl = gl;
        this.vertexCount = data.vertexCount;
        this.indexCount = data.indices.length;
        this.bounds = boundsOf(data.positions);
        this.use32 = data.indices instanceof Uint32Array;
        this.indexType = this.use32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;

        if (this.use32 && !gl.getExtension("OES_element_index_uint") && !gl.UNSIGNED_INT) {
            throw new Error("顶点数超过 65535，但当前上下文不支持 32 位索引");
        }

        this.buffers = [
            RS.GL.createBuffer(gl, data.positions),
            RS.GL.createBuffer(gl, data.normals),
            RS.GL.createBuffer(gl, data.uvs),
            RS.GL.createBuffer(gl, data.colors),
            RS.GL.createBuffer(gl, data.emissive),
            RS.GL.createBuffer(gl, data.grid)
        ];
        this.sizes = [3, 3, 2, 3, 1, 1];
        this.indexBuffer = RS.GL.createBuffer(gl, data.indices, gl.ELEMENT_ARRAY_BUFFER);
    }

    /**
     * 用新几何覆盖已有缓冲。
     * 无尽模式的块是循环复用的：槽位数固定，回收的槽换上新几何时复用同一批 VBO，
     * 避免每 40 米就 createBuffer/deleteBuffer 一轮。
     * 顶点数必须超过 65535 才需要换索引类型，这里顺带兜住。
     */
    Mesh.prototype.upload = function (data) {
        const gl = this.gl;
        const arrays = [data.positions, data.normals, data.uvs, data.colors, data.emissive, data.grid];
        for (let i = 0; i < arrays.length; i++) {
            gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[i]);
            gl.bufferData(gl.ARRAY_BUFFER, arrays[i], gl.STATIC_DRAW);
        }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);

        this.vertexCount = data.vertexCount;
        this.indexCount = data.indices.length;
        this.bounds = boundsOf(data.positions);
        this.use32 = data.indices instanceof Uint32Array;
        this.indexType = this.use32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    };

    /** 按着色器的属性位置绑定 VBO。传 null 表示该程序不需要这个属性。 */
    Mesh.prototype.bind = function (attribLocations) {
        const gl = this.gl;
        for (let i = 0; i < ATTRS.length; i++) {
            const loc = attribLocations[ATTRS[i]];
            if (loc === undefined || loc < 0) continue;
            gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[i]);
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, this.sizes[i], gl.FLOAT, false, 0, 0);
        }
    };

    Mesh.prototype.draw = function (attribLocations) {
        const gl = this.gl;
        this.bind(attribLocations);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
        gl.drawElements(gl.TRIANGLES, this.indexCount, this.indexType, 0);
    };

    Mesh.prototype.dispose = function () {
        const gl = this.gl;
        this.buffers.forEach(function (b) { gl.deleteBuffer(b); });
        gl.deleteBuffer(this.indexBuffer);
    };

    RS.Mesh = Mesh;
    RS.MESH_ATTRS = ATTRS;

})(window.RS = window.RS || {});
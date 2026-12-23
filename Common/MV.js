// MV.js — 教材 Angel & Shreiner《Interactive Computer Graphics 8th ed.》配套工具库的精简实现
// 说明：本文件为自实现的教材兼容版本，API 与教材 Common/MV.js 保持一致：
//   矩阵为列主序 Float32Array(16)，rotate 的角度采用“角度制”（与教材一致，勿再转弧度）。
// 提供：vec3 / vec4 / mat4 构造，translate / rotate / scale / mult 基本变换，
//       perspective / ortho 投影，lookAt 观察矩阵，normalize / cross / dot 等向量运算。
// 本项目中“手动矩阵构造”（月球轨道面倾角）一节正是基于本文件的基本变换手工组合而成。

"use strict";

// ---------- 向量 ----------
function vec3(x, y, z) { return new Float32Array([x, y, z]); }
function vec4(x, y, z, w) { return new Float32Array([x, y, z, w]); }
function dot(u, v) { return u[0] * v[0] + u[1] * v[1] + u[2] * v[2]; }
function cross(u, v) {
    return new Float32Array([
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0]
    ]);
}
function subtract(u, v) { return new Float32Array([u[0] - v[0], u[1] - v[1], u[2] - v[2]]); }
function add(u, v) { return new Float32Array([u[0] + v[0], u[1] + v[1], u[2] + v[2]]); }
function scalarmult(s, v) { return new Float32Array([s * v[0], s * v[1], s * v[2]]); }
function normalize(v) {
    const len = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
    if (len < 1e-12) return new Float32Array([0, 0, 0]);
    return new Float32Array([v[0] / len, v[1] / len, v[2] / len]);
}
function length(v) { return Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); }

// ---------- 矩阵（列主序，Float32Array(16)）----------
function mat4() { return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); }

// 乘法：result = A * B（A、B 均为列主序）
function mult(A, B) {
    const r = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
        for (let rw = 0; rw < 4; rw++) {
            let s = 0;
            for (let k = 0; k < 4; k++) s += A[k * 4 + rw] * B[c * 4 + k];
            r[c * 4 + rw] = s;
        }
    }
    return r;
}

// 平移矩阵
function translate(x, y, z) {
    if (ArrayBuffer.isView(x)) { y = x[1]; z = x[2]; x = x[0]; }
    const m = mat4();
    m[12] = x; m[13] = y; m[14] = z;
    return m;
}

// 缩放矩阵
function scale(x, y, z) {
    if (ArrayBuffer.isView(x)) { y = x[1]; z = x[2]; x = x[0]; }
    const m = mat4();
    m[0] = x; m[5] = y; m[10] = z;
    return m;
}

// 绕任意过原点轴旋转的矩阵；angle 为“角度制”（教材约定，勿传弧度）
function rotate(angle, x, y, z) {
    if (ArrayBuffer.isView(x)) { y = x[1]; z = x[2]; x = x[0]; }
    const a = angle * Math.PI / 180.0;
    const c = Math.cos(a), s = Math.sin(a);
    const len = Math.sqrt(x * x + y * y + z * z);
    if (len < 1e-12) return mat4();
    x /= len; y /= len; z /= len;
    const m = mat4();
    m[0] = x * x * (1 - c) + c;       m[1] = x * y * (1 - c) + z * s;   m[2] = x * z * (1 - c) - y * s;
    m[4] = x * y * (1 - c) - z * s;   m[5] = y * y * (1 - c) + c;       m[6] = y * z * (1 - c) + x * s;
    m[8] = x * z * (1 - c) + y * s;   m[9] = y * z * (1 - c) - x * s;   m[10] = z * z * (1 - c) + c;
    return m;
}

// 观察矩阵：眼点 eye，注视目标 at，上方向 up
// 列主序存储：col0=(u0,v0,n0) col1=(u1,v1,n1) col2=(u2,v2,n2)，
// 即第 c 列是基向量 (u,v,n) 的第 c 个分量，平移列 = (-u·eye, -v·eye, -n·eye)。
function lookAt(eye, at, up) {
    const n = normalize(subtract(eye, at));   // 向后（backward）
    const u = normalize(cross(up, n));        // 向右（right）
    const v = cross(n, u);                    // 向上（up）
    const m = mat4();
    m[0] = u[0]; m[1] = v[0]; m[2] = n[0]; m[3] = 0;
    m[4] = u[1]; m[5] = v[1]; m[6] = n[1]; m[7] = 0;
    m[8] = u[2]; m[9] = v[2]; m[10] = n[2]; m[11] = 0;
    m[12] = -dot(u, eye); m[13] = -dot(v, eye); m[14] = -dot(n, eye); m[15] = 1;
    return m;
}

// 透视投影：fovy 为垂直视角（角度制），aspect 宽高比，near / far 近远截面
function perspective(fovy, aspect, near, far) {
    const f = 1.0 / Math.tan(fovy * Math.PI / 360.0);
    const nf = 1.0 / (near - far);
    const m = new Float32Array(16);
    m[0] = f / aspect; m[5] = f; m[10] = (far + near) * nf; m[11] = -1;
    m[14] = 2 * far * near * nf;
    return m;
}

// 正交投影
function ortho(left, right, bottom, top, near, far) {
    const m = mat4();
    m[0] = 2 / (right - left); m[5] = 2 / (top - bottom); m[10] = -2 / (far - near);
    m[12] = -(right + left) / (right - left);
    m[13] = -(top + bottom) / (top - bottom);
    m[14] = -(far + near) / (far - near);
    return m;
}

// ============================================================
// AP3 扩展（教材库本身不含以下函数，为光照/阴影/拾取所需补充）
// 约定：mat3 为列主序 Float32Array(9)，第 c 列占 [c*3 .. c*3+2]。
// ============================================================

// 单位 mat3
function mat3() { return new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]); }

// 取 mat4 左上 3×3（用于构造法线矩阵的输入）
function mat4ToMat3(m) {
    const r = new Float32Array(9);
    for (let c = 0; c < 3; c++)
        for (let row = 0; row < 3; row++)
            r[c * 3 + row] = m[c * 4 + row];
    return r;
}

// mat3 转置
function transpose3(a) {
    const r = new Float32Array(9);
    for (let c = 0; c < 3; c++)
        for (let row = 0; row < 3; row++)
            r[c * 3 + row] = a[row * 3 + c];
    return r;
}

// mat3 求逆（伴随矩阵法）；奇异时返回单位阵并告警
function inverse3(a) {
    const m = (row, c) => a[c * 3 + row];
    const a00 = m(0, 0), a01 = m(0, 1), a02 = m(0, 2);
    const a10 = m(1, 0), a11 = m(1, 1), a12 = m(1, 2);
    const a20 = m(2, 0), a21 = m(2, 1), a22 = m(2, 2);
    const b01 = a22 * a11 - a12 * a21;
    const b11 = -a22 * a10 + a12 * a20;
    const b21 = a21 * a10 - a11 * a20;
    let det = a00 * b01 + a01 * b11 + a02 * b21;
    if (Math.abs(det) < 1e-12) {
        console.warn("inverse3: 矩阵奇异，返回单位阵");
        return mat3();
    }
    det = 1.0 / det;
    const r = new Float32Array(9);
    r[0] = b01 * det;
    r[1] = (-a22 * a01 + a02 * a21) * det;
    r[2] = (a12 * a01 - a02 * a11) * det;
    r[3] = b11 * det;
    r[4] = (a22 * a00 - a02 * a20) * det;
    r[5] = (-a12 * a00 + a02 * a10) * det;
    r[6] = b21 * det;
    r[7] = (-a21 * a00 + a01 * a20) * det;
    r[8] = (a11 * a00 - a01 * a10) * det;
    return r;
}

// 法线矩阵 = (M 左上 3×3)^(-1) 的转置。非等比缩放下必须用它，
// 直接拿模型矩阵变换法线会被拉斜、光照出错。（教材 Ch6 法线变换推导）
function normalMatrix(m4) {
    return transpose3(inverse3(mat4ToMat3(m4)));
}

// mat4 求逆（列主序）。用于把屏幕坐标反投影成射线、以及视图矩阵求逆。
function invert4(m) {
    const a = (row, c) => m[c * 4 + row];
    const a00 = a(0, 0), a01 = a(0, 1), a02 = a(0, 2), a03 = a(0, 3);
    const a10 = a(1, 0), a11 = a(1, 1), a12 = a(1, 2), a13 = a(1, 3);
    const a20 = a(2, 0), a21 = a(2, 1), a22 = a(2, 2), a23 = a(2, 3);
    const a30 = a(3, 0), a31 = a(3, 1), a32 = a(3, 2), a33 = a(3, 3);

    const b00 = a00 * a11 - a01 * a10;
    const b01 = a00 * a12 - a02 * a10;
    const b02 = a00 * a13 - a03 * a10;
    const b03 = a01 * a12 - a02 * a11;
    const b04 = a01 * a13 - a03 * a11;
    const b05 = a02 * a13 - a03 * a12;
    const b06 = a20 * a31 - a21 * a30;
    const b07 = a20 * a32 - a22 * a30;
    const b08 = a20 * a33 - a23 * a30;
    const b09 = a21 * a32 - a22 * a31;
    const b10 = a21 * a33 - a23 * a31;
    const b11 = a22 * a33 - a23 * a32;

    let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (Math.abs(det) < 1e-12) {
        console.warn("invert4: 矩阵奇异，返回单位阵");
        return mat4();
    }
    det = 1.0 / det;

    const o = new Float32Array(16);
    const set = (row, c, v) => { o[c * 4 + row] = v; };
    set(0, 0, (a11 * b11 - a12 * b10 + a13 * b09) * det);
    set(0, 1, (a02 * b10 - a01 * b11 - a03 * b09) * det);
    set(0, 2, (a31 * b05 - a32 * b04 + a33 * b03) * det);
    set(0, 3, (a22 * b04 - a21 * b05 - a23 * b03) * det);
    set(1, 0, (a12 * b08 - a10 * b11 - a13 * b07) * det);
    set(1, 1, (a00 * b11 - a02 * b08 + a03 * b07) * det);
    set(1, 2, (a32 * b02 - a30 * b05 - a33 * b01) * det);
    set(1, 3, (a20 * b05 - a22 * b02 + a23 * b01) * det);
    set(2, 0, (a10 * b10 - a11 * b08 + a13 * b06) * det);
    set(2, 1, (a01 * b08 - a00 * b10 - a03 * b06) * det);
    set(2, 2, (a30 * b04 - a31 * b02 + a33 * b00) * det);
    set(2, 3, (a21 * b02 - a20 * b04 - a23 * b00) * det);
    set(3, 0, (a11 * b07 - a10 * b09 - a12 * b06) * det);
    set(3, 1, (a00 * b09 - a01 * b07 + a02 * b06) * det);
    set(3, 2, (a31 * b01 - a30 * b03 - a32 * b00) * det);
    set(3, 3, (a20 * b03 - a21 * b01 + a22 * b00) * det);
    return o;
}

// mat4 转置（billboard / 法线矩阵调试时用）
function transpose4(m) {
    const r = new Float32Array(16);
    for (let c = 0; c < 4; c++)
        for (let row = 0; row < 4; row++)
            r[c * 4 + row] = m[row * 4 + c];
    return r;
}

// 数值工具：限制到区间
function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }

// shaders.js —— 全部 GLSL 源码
//
// 统一用 GLSL ES 1.00 编写（attribute / varying / texture2D / gl_FragColor），
// 这样同一套代码在 WebGL1 与 WebGL2 上下文里都能运行，不依赖上下文版本。

(function (RS) {
    "use strict";

    // ---------------- 主着色器 ----------------
    // 一个着色器覆盖「跑道 / 障碍 / 发光条 / 球 / 收集物」，
    // 差异全部由顶点属性（顶点色、自发光标记、网格标记）与逐物体 uniform 表达。

    const mainVert = `
attribute vec3 aPosition;
attribute vec3 aNormal;
attribute vec2 aUv;
attribute vec3 aColor;
attribute float aEmissive;
attribute float aGrid;

uniform mat4 uModel;
uniform mat4 uView;
uniform mat4 uProj;
uniform mat3 uNormalMat;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vUv;
varying vec3 vColor;
varying float vEmissive;
varying float vGrid;

void main() {
    vec4 wp = uModel * vec4(aPosition, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(uNormalMat * aNormal);
    vUv = aUv;
    vColor = aColor;
    vEmissive = aEmissive;
    vGrid = aGrid;
    gl_Position = uProj * uView * wp;
}
`;

    const mainFrag = `
precision mediump float;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vUv;
varying vec3 vColor;
varying float vEmissive;
varying float vGrid;

uniform vec3 uEye;
uniform vec3 uLightDir;
uniform vec3 uLightColor;
uniform vec3 uAmbient;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uRimStrength;
uniform mat4 uLightMat;
uniform sampler2D uShadowMap;
uniform float uShadowTexel;
uniform float uShadowEnabled;
uniform float uPulse;

// 球皮肤贴图。跑道与障碍不采样纹理，uUseTex = 0 时恒绑定 1x1 白图，
// 采样结果乘 0 权重，等价于直接用顶点色——省得为「有没有贴图」再开一套程序。
uniform sampler2D uTex;
uniform float uUseTex;
// 贴图在 UV 上的缩放。跑道顶面的 UV 是米制，1 代表「一张图铺 1 米」；
// 跑道材质传 0.5，一张图正好铺一块 2 米见方的板，砖缝和主网格线就对上了。
uniform float uTexScale;
// 只给朝上的面采样贴图。跑道是一个整 mesh，顶面、侧墙、底面共用一套 UV，
// 不给个开关的话，冰面/熔岩会顺着侧墙爬下去，把跑道的厚度糊掉。
uniform float uTexTopOnly;

// 3x3 PCF。范围越大越软，但 9 次采样已是移动端可接受的上限。
float shadowAt(vec3 wp, vec3 n) {
    if (uShadowEnabled < 0.5) return 1.0;
    vec4 lp = uLightMat * vec4(wp + n * 0.03, 1.0);
    vec3 p = lp.xyz / lp.w * 0.5 + 0.5;
    if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
    float bias = 0.0016;
    float s = 0.0;
    for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
            float d = texture2D(uShadowMap, p.xy + vec2(float(x), float(y)) * uShadowTexel).r;
            s += (p.z - bias > d) ? 0.0 : 1.0;
        }
    }
    return s / 9.0;
}

// 以「米」为单位的 UV 画 1 米网格线。跑道顶面的 UV 就是局部 x/z，所以网格是真实尺度的。
float gridMask(vec2 uv) {
    vec2 g = abs(fract(uv) - 0.5);
    vec2 d = 0.5 - g;
    float dist = min(d.x, d.y);
    return 1.0 - smoothstep(0.015, 0.045, dist);
}

void main() {
    vec3 N = normalize(vNormal);
    vec3 L = normalize(uLightDir);
    vec3 V = normalize(uEye - vWorldPos);

    float ndl = max(dot(N, L), 0.0);
    float sh = shadowAt(vWorldPos, N);
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 42.0) * 0.35;

    float topMask = mix(1.0, step(0.55, N.y), uTexTopOnly);
    // 自发光面（跑道边条、地块边框、跳板外沿）不吃贴图：它们也是朝上的面，
    // 不排除的话冰面/熔岩会把边条染成一截浅蓝，玩家换光边看起来「没反应」。
    float texMask = uUseTex * topMask * (1.0 - vEmissive);
    vec3 base = mix(vColor, texture2D(uTex, vUv * uTexScale).rgb, texMask);
    vec3 col = base * (uAmbient + uLightColor * ndl * sh) + uLightColor * spec * sh;

    // 边缘光：低多边形模型在深色背景里靠这一层把轮廓浮出来。
    // 用 base 而不是顶点色：贴图材质的轮廓光要跟着贴图走，
    // 否则深色的球（熔核、星野）会被一层固定的淡蓝光染成灰青色。
    float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    col += base * rim * uRimStrength;

    // 网格线：亮一档，与跑道底色拉开对比；远处淡出避免摩尔纹
    float dist = length(uEye - vWorldPos);
    float g = gridMask(vUv) * vGrid;
    float fade = 1.0 - smoothstep(14.0, 46.0, dist);
    col = mix(col, col * 1.45 + vec3(0.05, 0.13, 0.19), g * fade * 0.9);

    // 自发光：uPulse 由动态障碍逐帧传入，形成与运动同周期的呼吸
    col = mix(col, base * (1.7 + uPulse) + vec3(0.10), vEmissive);

    // 指数平方雾
    float f = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
    col = mix(col, uFogColor, clamp(f, 0.0, 1.0));

    gl_FragColor = vec4(col, 1.0);
}
`;

    // ---------------- 阴影深度 pass ----------------
    const depthVert = `
attribute vec3 aPosition;
uniform mat4 uModel;
uniform mat4 uLightMat;
void main() {
    gl_Position = uLightMat * uModel * vec4(aPosition, 1.0);
}
`;

    const depthFrag = `
precision mediump float;
void main() {
    gl_FragColor = vec4(1.0);
}
`;

    // ---------------- 天空 ----------------
    // 用一个覆盖全屏的三角形，从屏幕坐标反投影出视线方向，再按等距柱状投影采样星空贴图。
    // 好处是不需要立方体贴图，天空贴图是一张普通 2D 纹理，程序化生成即可。

    const skyVert = `
attribute vec2 aPos;
varying vec2 vNdc;
void main() {
    vNdc = aPos;
    gl_Position = vec4(aPos, 0.9999, 1.0);
}
`;

    const skyFrag = `
precision mediump float;
varying vec2 vNdc;

uniform mat4 uInvViewProj;
uniform vec3 uEye;
uniform sampler2D uSky;
uniform float uTime;
// 每关一份：整张星空的色调，以及贴着地平线的一圈「霾」。
// 只靠雾色区分五关太弱（雾只压在远处的几何上，天空还是一样的紫黑），
// 所以天空本身也要换色：星轨环道是暖金、引力深渊是深紫、终焉回廊是暗红。
uniform vec3 uSkyTint;
uniform vec3 uSkyHorizon;
uniform float uHorizonPow;

void main() {
    vec4 p = uInvViewProj * vec4(vNdc, 1.0, 1.0);
    vec3 dir = normalize(p.xyz / p.w - uEye);

    float u = atan(dir.z, dir.x) / 6.2831853 + 0.5 + uTime * 0.0015;
    float v = asin(clamp(dir.y, -1.0, 1.0)) / 3.14159265 + 0.5;
    vec3 c = texture2D(uSky, vec2(u, v)).rgb * uSkyTint;

    // 地平线霾：以 |dir.y| 为衰减，指数越高这条带越窄
    c += uSkyHorizon * pow(1.0 - abs(dir.y), uHorizonPow);

    // 让地平线附近略暗，纵深感更强
    c *= mix(0.75, 1.0, smoothstep(-0.15, 0.55, dir.y));
    gl_FragColor = vec4(c, 1.0);
}
`;

    RS.Shaders = {
        mainVert: mainVert,
        mainFrag: mainFrag,
        depthVert: depthVert,
        depthFrag: depthFrag,
        skyVert: skyVert,
        skyFrag: skyFrag
    };

})(window.RS = window.RS || {});
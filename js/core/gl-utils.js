// gl-utils.js —— WebGL 资源创建与状态查询
// 只做「把 WebGL 的样板代码封装成函数」这一件事，不含任何游戏或渲染逻辑。

(function (RS) {
    "use strict";

    const GL = {};

    /** 创建上下文。优先 WebGL2，失败回退 WebGL1（着色器统一写成 GLSL ES 1.00，两边都能跑）。 */
    GL.createContext = function (canvas) {
        const opts = {
            antialias: true,
            alpha: false,
            depth: true,
            stencil: false,
            premultipliedAlpha: false,
            powerPreference: "high-performance"
        };
        const gl = canvas.getContext("webgl2", opts) || canvas.getContext("webgl", opts);
        if (!gl) throw new Error("浏览器不支持 WebGL");
        return gl;
    };

    GL.compileShader = function (gl, type, source, label) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            const log = gl.getShaderInfoLog(shader);
            gl.deleteShader(shader);
            throw new Error("着色器编译失败 [" + label + "]\n" + log);
        }
        return shader;
    };

    GL.createProgram = function (gl, vsSource, fsSource, label) {
        const vs = GL.compileShader(gl, gl.VERTEX_SHADER, vsSource, label + ".vert");
        const fs = GL.compileShader(gl, gl.FRAGMENT_SHADER, fsSource, label + ".frag");
        const program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            const log = gl.getProgramInfoLog(program);
            gl.deleteProgram(program);
            throw new Error("程序链接失败 [" + label + "]\n" + log);
        }
        return program;
    };

    /**
     * 把着色器的 uniform / attribute 位置一次性查出来存成表。
     * 每帧对每个物体调 getUniformLocation 是常见的性能坑，这里只在创建时查一次。
     */
    GL.buildProgram = function (gl, vsSource, fsSource, label, attributeNames, uniformNames) {
        const program = GL.createProgram(gl, vsSource, fsSource, label);
        const attrib = {};
        const uniform = {};
        (attributeNames || []).forEach(function (name) {
            attrib[name] = gl.getAttribLocation(program, name);
        });
        (uniformNames || []).forEach(function (name) {
            uniform[name] = gl.getUniformLocation(program, name);
        });
        return { program: program, attrib: attrib, uniform: uniform };
    };

    /** 创建静态顶点缓冲（每个属性一个 VBO 的「分离式」布局，便于按需增删属性）。 */
    GL.createBuffer = function (gl, data, target) {
        const buffer = gl.createBuffer();
        gl.bindBuffer(target || gl.ARRAY_BUFFER, buffer);
        gl.bufferData(target || gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        return buffer;
    };

    /**
     * 创建深度纹理。WebGL1 与 WebGL2 对「内部格式 / 类型」的合法组合要求不同，
     * 而且不同 GPU 驱动支持的面也不完全一致，所以这里逐个试，谁完整就用谁。
     */
    GL.createShadowTarget = function (gl, size) {
        const isWebGL2 = typeof WebGL2RenderingContext !== "undefined"
            && gl instanceof WebGL2RenderingContext;

        const candidates = isWebGL2 ? [
            { internal: gl.DEPTH_COMPONENT24, format: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_INT },
            { internal: gl.DEPTH_COMPONENT16, format: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_SHORT },
            { internal: gl.DEPTH_COMPONENT, format: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_SHORT }
        ] : [
            { internal: gl.DEPTH_COMPONENT, format: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_SHORT },
            { internal: gl.DEPTH_COMPONENT, format: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_INT }
        ];

        const tried = [];
        for (let i = 0; i < candidates.length; i++) {
            const c = candidates[i];
            const texture = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, texture);
            let uploadOk = true;
            try {
                gl.texImage2D(gl.TEXTURE_2D, 0, c.internal, size, size, 0, c.format, c.type, null);
            } catch (e) {
                uploadOk = false;
            }
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

            if (uploadOk) {
                const framebuffer = gl.createFramebuffer();
                gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
                gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
                const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                gl.bindTexture(gl.TEXTURE_2D, null);
                if (status === gl.FRAMEBUFFER_COMPLETE) {
                    return { framebuffer: framebuffer, texture: texture, format: c };
                }
                tried.push("0x" + status.toString(16));
                gl.deleteFramebuffer(framebuffer);
            } else {
                tried.push("texImage2D 抛错");
                gl.bindTexture(gl.TEXTURE_2D, null);
            }
            gl.deleteTexture(texture);
        }
        throw new Error("无法创建可用的阴影帧缓冲，已尝试: " + tried.join(" / "));
    };

    /** 把 canvas 尺寸对齐到设备像素比，返回 CSS 像素下的宽高（HUD 与拾取都用 CSS 像素）。 */
    GL.resizeCanvas = function (gl, canvas, maxPixelRatio) {
        const dpr = Math.min(window.devicePixelRatio || 1, maxPixelRatio || 1);
        const cssW = Math.max(1, Math.round(canvas.clientWidth));
        const cssH = Math.max(1, Math.round(canvas.clientHeight));
        const w = Math.round(cssW * dpr);
        const h = Math.round(cssH * dpr);
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
        }
        gl.viewport(0, 0, w, h);
        return { width: cssW, height: cssH, dpr: dpr };
    };

    RS.GL = GL;

})(window.RS = window.RS || {});
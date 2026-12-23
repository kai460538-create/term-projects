// renderer.js —— 两遍渲染的编排
//
// 第一遍：以球为中心的阴影 pass，只画「会投影」的动态物体（球、障碍、碎片）。
//          跑道不投影——浮空跑道把影子投到虚空里没有意义，只会白白增加 draw call。
// 第二遍：天空（关闭深度测试与写入）→ 静态合并网格 → 动态物体。
//
// 渲染器不认识「球」「图案」这些概念，它只接受一串 draw item：
//   { mesh, model, pulse, castShadow }
// 这样玩法层换代时渲染层不用动。

(function (RS) {
    "use strict";

    // cfg.sky 缺失时的兜底：不改色、不加霾，等价于改动前的天空
    const defaultSky = { tint: [1, 1, 1], horizon: [0, 0, 0], horizonPow: 6.0 };

    function Renderer(gl, config) {
        this.gl = gl;
        this.cfg = config;

        this.main = RS.GL.buildProgram(gl, RS.Shaders.mainVert, RS.Shaders.mainFrag, "main",
            RS.MESH_ATTRS,
            ["uModel", "uView", "uProj", "uNormalMat", "uEye", "uLightDir", "uLightColor",
                "uAmbient", "uFogColor", "uFogDensity", "uRimStrength", "uLightMat",
                "uShadowMap", "uShadowTexel", "uShadowEnabled", "uPulse", "uTex", "uUseTex", "uTexScale",
                "uTexTopOnly"]);

        this.depth = RS.GL.buildProgram(gl, RS.Shaders.depthVert, RS.Shaders.depthFrag, "depth",
            ["aPosition"], ["uModel", "uLightMat"]);

        this.sky = RS.GL.buildProgram(gl, RS.Shaders.skyVert, RS.Shaders.skyFrag, "sky",
            ["aPos"], ["uInvViewProj", "uEye", "uSky", "uTime",
                "uSkyTint", "uSkyHorizon", "uHorizonPow"]);

        this.shadow = new RS.ShadowMap(gl, config.shadowSize, config.shadowRadius);
        this.skyTexture = RS.Sky.createSkyTexture(gl);

        // 不采样贴图的材质也绑定这张 1x1 白图：着色器里是无条件 texture2D 再按
        // uUseTex 混合，采样未绑定纹理会在部分驱动上给出黑边
        this.whiteTexture = RS.Textures.solid(gl, 255, 255, 255);

        // 覆盖全屏的大三角形：比两个三角形的四边形少一次光栅化边界，且没有对角线接缝
        this.fullscreen = RS.GL.createBuffer(gl, new Float32Array([-1, -1, 3, -1, -1, 3]));

        this.lightDir = normalize(new Float32Array(config.lightDir));
        // 天空色调的缓存数组：每帧从 cfg.sky 抄一遍，避免每帧 new 两个 Float32Array
        this.skyTint = new Float32Array(3);
        this.skyHorizon = new Float32Array(3);
        this.itemsDrawn = 0;
        this.itemsCulled = 0;
        this.frustum = new RS.Frustum();
        this.cullEnabled = config.cull !== false;
    }

    /** 阴影 pass。只画 castShadow 的物体。 */
    Renderer.prototype.renderShadowPass = function (casters, focus, lightMat) {
        const gl = this.gl;
        this.shadow.begin();
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.disable(gl.BLEND);

        gl.useProgram(this.depth.program);
        const aPos = this.depth.attrib.aPosition;
        gl.uniformMatrix4fv(this.depth.uniform.uLightMat, false, lightMat);

        for (let i = 0; i < casters.length; i++) {
            const item = casters[i];
            if (item.attribOnly || !item.castShadow) continue;
            gl.uniformMatrix4fv(this.depth.uniform.uModel, false, item.model);
            item.mesh.bind({ aPosition: aPos });
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, item.mesh.indexBuffer);
            gl.drawElements(gl.TRIANGLES, item.mesh.indexCount, item.mesh.indexType, 0);
        }
        this.shadow.end();
    };

    /**
     * 主 pass。
     * @param {object} frame  { camera, staticItems:[], dynamicItems:[], time, shadowEnabled, cssW, cssH }
     */
    Renderer.prototype.renderMainPass = function (frame) {
        const gl = this.gl;
        const cfg = this.cfg;
        const cam = frame.camera;

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.clearColor(cfg.fogColor[0], cfg.fogColor[1], cfg.fogColor[2], 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

        // ---- 天空 ----
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.useProgram(this.sky.program);
        gl.uniformMatrix4fv(this.sky.uniform.uInvViewProj, false, cam.invViewProj);
        gl.uniform3fv(this.sky.uniform.uEye, cam.eye);
        gl.uniform1f(this.sky.uniform.uTime, frame.time);
        // 天空的三项都从 cfg.sky 逐帧读：切关卡时只要改配置，不用重建程序
        const sky = cfg.sky || defaultSky;
        this.skyTint[0] = sky.tint[0]; this.skyTint[1] = sky.tint[1]; this.skyTint[2] = sky.tint[2];
        this.skyHorizon[0] = sky.horizon[0]; this.skyHorizon[1] = sky.horizon[1]; this.skyHorizon[2] = sky.horizon[2];
        gl.uniform3fv(this.sky.uniform.uSkyTint, this.skyTint);
        gl.uniform3fv(this.sky.uniform.uSkyHorizon, this.skyHorizon);
        gl.uniform1f(this.sky.uniform.uHorizonPow, sky.horizonPow);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.skyTexture);
        gl.uniform1i(this.sky.uniform.uSky, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.fullscreen);
        gl.enableVertexAttribArray(this.sky.attrib.aPos);
        gl.vertexAttribPointer(this.sky.attrib.aPos, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        // ---- 几何 ----
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(true);
        // 关闭背面剔除：本项目大量使用薄板与单面片（跑道、发光条、缺口边缘），
        // 一旦某个面的绕序写反就会凭空缺一块，排查成本远高于省下的那点填充率。
        gl.disable(gl.CULL_FACE);

        const u = this.main.uniform;
        gl.useProgram(this.main.program);
        gl.uniformMatrix4fv(u.uView, false, cam.view);
        gl.uniformMatrix4fv(u.uProj, false, cam.proj);
        gl.uniform3fv(u.uEye, cam.eye);
        gl.uniform3fv(u.uLightDir, this.lightDir);
        gl.uniform3fv(u.uLightColor, new Float32Array(cfg.lightColor));
        gl.uniform3fv(u.uAmbient, new Float32Array(cfg.ambient));
        gl.uniform3fv(u.uFogColor, new Float32Array(cfg.fogColor));
        gl.uniform1f(u.uFogDensity, cfg.fogDensity);
        gl.uniform1f(u.uRimStrength, cfg.rimStrength);
        gl.uniformMatrix4fv(u.uLightMat, false, this.shadow.lightMat);
        gl.uniform1f(u.uShadowTexel, 1.0 / this.shadow.size);
        gl.uniform1f(u.uShadowEnabled, frame.shadowEnabled ? 1.0 : 0.0);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.shadow.target.texture);
        gl.uniform1i(u.uShadowMap, 0);

        // 贴图固定走 1 号纹理单元：0 号被阴影贴图长期占着，
        // 换到 1 号就不用在每个 drawItem 里反复切换单元的绑定关系
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.whiteTexture);
        gl.uniform1i(u.uTex, 1);
        gl.uniform1f(u.uUseTex, 0.0);
        gl.uniform1f(u.uTexScale, 1.0);
        gl.uniform1f(u.uTexTopOnly, 0.0);

        this.itemsDrawn = 0;
        this.itemsCulled = 0;
        // 裁剪平面只和相机有关，一帧算一次。用 viewProj 抽平面比逐顶点判 w 便宜得多：
        // 被剔掉的物体连 uniform 上传和 drawElements 都省了。
        this.frustum.fromViewProj(cam.viewProj);
        const lists = [frame.staticItems, frame.dynamicItems];
        for (let li = 0; li < lists.length; li++) {
            const list = lists[li];
            if (!list) continue;
            for (let i = 0; i < list.length; i++) {
                if (!this.visible(list[i])) { this.itemsCulled++; continue; }
                this.drawItem(list[i]);
            }
        }
    };

    /**
     * 视锥测试。
     * 没有包围盒的 mesh（理论上不存在）一律当可见——宁可多画一个也不要在画面里挖洞。
     */
    Renderer.prototype.visible = function (item) {
        if (!this.cullEnabled) return true;
        const b = item.mesh.bounds;
        if (!b) return true;
        return this.frustum.testAabb(b, item.model);
    };

    Renderer.prototype.drawItem = function (item) {
        const gl = this.gl;
        const u = this.main.uniform;
        gl.uniformMatrix4fv(u.uModel, false, item.model);
        gl.uniformMatrix3fv(u.uNormalMat, false, normalMatrix(item.model));
        gl.uniform1f(u.uPulse, item.pulse || 0);

        // 只有带 texture 的绘制项才真正采样贴图（球、跑道材质、商店展台）
        if (item.texture) {
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, item.texture);
            gl.uniform1f(u.uUseTex, 1.0);
            gl.uniform1f(u.uTexScale, item.textureScale || 1.0);
            gl.uniform1f(u.uTexTopOnly, item.textureTopOnly ? 1.0 : 0.0);
        } else {
            gl.uniform1f(u.uUseTex, 0.0);
            gl.uniform1f(u.uTexScale, 1.0);
            gl.uniform1f(u.uTexTopOnly, 0.0);
        }

        item.mesh.draw(this.main.attrib);
        this.itemsDrawn++;
    };

    Renderer.prototype.beginFrame = function (frame) {
        const m = this.shadow.update(frame.shadowFocus, this.lightDir);
        return m;
    };

    RS.Renderer = Renderer;

})(window.RS = window.RS || {});
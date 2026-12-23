// camera.js —— 第三人称跟随相机
//
// 朝向用「航向角」表示：forward = (sin h, 0, -cos h)，h 单位是弧度。
// 图案转弯时航向角做最短路径插值，避免 350° → 10° 时镜头绕一大圈。

(function (RS) {
    "use strict";

    function angleLerp(a, b, t) {
        let d = b - a;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        return a + d * t;
    }

    function Camera(config) {
        this.cfg = config;
        this.eye = new Float32Array([0, 6, 8]);
        this.target = new Float32Array([0, 0, 0]);
        this.heading = 0;
        this.view = mat4();
        this.proj = mat4();
        this.viewProj = mat4();
        this.invViewProj = mat4();
        this.forward = new Float32Array([0, 0, -1]);
        this._desiredEye = new Float32Array(3);
        this._desiredTarget = new Float32Array(3);
    }

    Camera.prototype.forwardFromHeading = function (h) {
        return [Math.sin(h), 0, -Math.cos(h)];
    };

    /** 立即把相机摆到跟随位置（关卡开始、检查点重生时必须用这个，不能平滑）。 */
    Camera.prototype.snapTo = function (pos, heading) {
        this.heading = heading;
        const f = this.forwardFromHeading(heading);
        const cfg = this.cfg;
        const height = cfg.distance * Math.tan(cfg.pitch * Math.PI / 180);
        this.eye[0] = pos[0] - f[0] * cfg.distance;
        this.eye[1] = pos[1] + height;
        this.eye[2] = pos[2] - f[2] * cfg.distance;
        this.target[0] = pos[0] + f[0] * cfg.lookAhead;
        this.target[1] = pos[1] + 0.6;
        this.target[2] = pos[2] + f[2] * cfg.lookAhead;
    };

    /** 直接摆到指定眼点与注视点（选关场景这类脚本化镜头用，不做平滑）。 */
    Camera.prototype.place = function (eye, target, heading) {
        this.eye[0] = eye[0];
        this.eye[1] = eye[1];
        this.eye[2] = eye[2];
        this.target[0] = target[0];
        this.target[1] = target[1];
        this.target[2] = target[2];
        if (heading !== undefined) this.heading = heading;
    };

    /** 平滑跟随。dt 已在主循环里钳位，这里不再处理。 */
    Camera.prototype.follow = function (pos, heading, dt) {
        const cfg = this.cfg;
        const t = 1 - Math.exp(-cfg.yawK * dt);
        this.heading = angleLerp(this.heading, heading, t);
        const f = this.forwardFromHeading(this.heading);
        const height = cfg.distance * Math.tan(cfg.pitch * Math.PI / 180);

        this._desiredEye[0] = pos[0] - f[0] * cfg.distance;
        this._desiredEye[1] = pos[1] + height;
        this._desiredEye[2] = pos[2] - f[2] * cfg.distance;

        this._desiredTarget[0] = pos[0] + f[0] * cfg.lookAhead;
        this._desiredTarget[1] = pos[1] + 0.6;
        this._desiredTarget[2] = pos[2] + f[2] * cfg.lookAhead;

        // 用同一套指数平滑，位置和注视点分开调可以做出「镜头稍稍滞后」的手感
        RS.dampVec3(this.eye, this._desiredEye, cfg.followK, dt);
        RS.dampVec3(this.target, this._desiredTarget, cfg.followK * 0.85, dt);
    };

    /** 每帧根据画布尺寸重算矩阵。 */
    Camera.prototype.compute = function (cssW, cssH) {
        const cfg = this.cfg;
        const aspect = cssW / Math.max(1, cssH);
        this.proj = perspective(cfg.fov, aspect, cfg.near, cfg.far);
        this.view = lookAt(this.eye, this.target, new Float32Array([0, 1, 0]));
        this.viewProj = mult(this.proj, this.view);
        this.invViewProj = invert4(this.viewProj);
        const f = this.forwardFromHeading(this.heading);
        this.forward[0] = f[0];
        this.forward[1] = f[1];
        this.forward[2] = f[2];
    };

    RS.Camera = Camera;

})(window.RS = window.RS || {});
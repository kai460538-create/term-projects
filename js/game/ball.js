// ball.js —— 球的运动状态
//
// 位置只用三个数表示：累计距离 dist、横向偏移 x、高度 y。
// 世界坐标每帧由 Track.positionAt(dist, x) 反解。
// 这么做的好处：过弯时不需要处理「球突然拐了个方向」，重生时清三个数就够。

(function (RS) {
    "use strict";

    function Ball(track, cfg) {
        this.track = track;
        this.cfg = cfg;
        this.radius = cfg.ballRadius;
        this.pos = new Float32Array([0, cfg.ballRadius, 0]);
        this.prevPos = new Float32Array([0, cfg.ballRadius, 0]);
        // 踩到触发区时的外部通知（"boost" / "jump"），音效和特效挂在这里，
        // 球本身不关心是谁在听
        this.onZone = null;
        this.reset(0, 0);
    }

    Ball.prototype.reset = function (dist, x) {
        this.dist = dist || 0;
        this.x = x || 0;
        this.y = this.radius;
        this.vy = 0;
        this.grounded = true;
        this.boostT = 0;
        this.rollAngle = 0;
        this.alive = true;
        this.falling = false;
        this.heading = this.track.segmentAt(this.dist).heading;
        this.syncWorld();
    };

    /** 由 (dist, x, y) 反解世界坐标。 */
    Ball.prototype.syncWorld = function () {
        this.prevPos[0] = this.pos[0];
        this.prevPos[1] = this.pos[1];
        this.prevPos[2] = this.pos[2];
        const seg = this.track.positionAt(this.dist, this.x, this.pos);
        this.pos[1] = this.y;
        // 朝向也走同一个「拐角提前转」的插值：相机跟着 heading 转，
        // 如果这里用段边界上的阶跃，画面会在过弯那一帧猛地拧一下。
        this.heading = this.track.headingAt ? this.track.headingAt(this.dist) : seg.heading;
    };

    /** 当前速度：基础速度 + 随进度缓慢增加的一点点（不靠提速制造难度）。 */
    Ball.prototype.speed = function () {
        const cfg = this.cfg;
        // 无尽模式的总长是无穷，拿它当分母会算出 0；改用 700 米作为「跑满提速」的尺子
        const span = isFinite(this.track.totalLength) ? this.track.totalLength : 700;
        const p = Math.min(1, this.dist / Math.max(1, span));
        const base = cfg.baseSpeed + cfg.speedGain * p;
        return this.boostT > 0 ? base * cfg.boostScale : base;
    };

    /**
     * 推进一帧。
     * @param {number} dt   已钳位的帧间隔
     * @param {number} input  -1 / 0 / 1
     * @returns {null|{type:'fall'|'crash', normal?:number[]}}
     */
    Ball.prototype.update = function (dt, input) {
        if (!this.alive) return null;
        const cfg = this.cfg;

        if (this.boostT > 0) this.boostT = Math.max(0, this.boostT - dt);

        if (this.falling) {
            // 掉落时不再前进，垂直下落
            this.vy -= cfg.gravity * dt;
            this.y += this.vy * dt;
            this.syncWorld();
            if (this.y < -14) return { type: "fall-lost" };
            return null;
        }

        // 横向
        this.x += input * cfg.lateralSpeed * dt;
        this.x = RS.clamp(this.x, -8, 8);

        // 触发区按「这一帧走过的线段」判定，所以先记下动之前的位置
        const fromX = this.pos[0], fromZ = this.pos[2];

        // 前进
        const v = this.speed();
        this.dist += v * dt;
        this.rollAngle -= (v * dt) / this.radius;

        // 垂直：弹跃板上天之后受重力，落地才重新贴地
        if (this.grounded) {
            this.y = this.radius;
        } else {
            this.vy -= cfg.gravity * dt;
            this.y += this.vy * dt;
        }
        this.syncWorld();

        // 站在移动地板上：被地板一起带走。位移来自 Track 每帧算好的增量，
        // 所以这里只做「跟着挪」，不需要知道地板是怎么动的。
        if (this.grounded) {
            const push = this.track.slidePush(this.pos[0], this.pos[2]);
            if (push) {
                this.x = RS.clamp(this.x + push, -8, 8);
                this.syncWorld();
            }
        }

        if (!this.grounded && this.y <= this.radius && this.vy <= 0) {
            if (this.track.isOnFloor(this.pos[0], this.pos[2])) {
                this.y = this.radius;
                this.vy = 0;
                this.grounded = true;
                this.syncWorld();
            }
        }

        // 踩空判定：只有站在地上却脚下没板才算掉；空中越过缺口是允许的
        if (this.grounded && !this.track.isOnFloor(this.pos[0], this.pos[2])) {
            this.falling = true;
            this.vy = 0;
            return { type: "fall" };
        }
        if (!this.grounded && this.y < -1.0) {
            this.falling = true;
            return { type: "fall" };
        }

        // 地面触发区：加速带只是改速度，弹跃板把球抛起来
        const zone = this.track.zoneAt(this.pos[0], this.pos[2], fromX, fromZ);
        if (zone) {
            if (zone.kind === "boost") {
                // 加速带是持续区域，站在上面每帧都会被判定一次。
                // 只在「由没加速变成加速」的那一帧通知外部，否则音效会连成电流声。
                const already = this.boostT > 0;
                this.boostT = cfg.boostHold;
                if (!already && this.onZone) this.onZone("boost");
            } else if (zone.kind === "jump" && this.grounded) {
                this.grounded = false;
                // 反解初速：想跳 h 米高，需要的初速是 √(2gh)，滞空时间自然是 2v/g
                this.vy = Math.sqrt(2 * cfg.gravity * cfg.jumpHeight);
                if (this.onZone) this.onZone("jump");
            }
        }

        // 撞障碍：静态盒整关不变，动态盒每帧重算（升降柱、摆锤那些）
        let hit = RS.Collision.findHit(this.track.solids,
            this.pos[0], this.pos[1], this.pos[2], this.radius);
        if (!hit && this.track.dynamicSolids && this.track.dynamicSolids.length) {
            hit = RS.Collision.findHit(this.track.dynamicSolids,
                this.pos[0], this.pos[1], this.pos[2], this.radius);
        }
        if (hit) {
            this.alive = false;
            return { type: "crash", normal: hit.normal };
        }

        return null;
    };

    /** 收集判定：返回本帧吃到的收集物下标列表。 */
    Ball.prototype.collect = function () {
        const list = this.track.pickups;
        const got = [];
        for (let i = 0; i < list.length; i++) {
            const p = list[i];
            if (p.taken) continue;
            const dx = p.x - this.pos[0];
            const dy = p.y - this.pos[1];
            const dz = p.z - this.pos[2];
            if (dx * dx + dy * dy + dz * dz < 1.1 * 1.1) {
                p.taken = true;
                got.push(i);
            }
        }
        return got;
    };

    Ball.prototype.progress = function () {
        return RS.clamp(this.dist / Math.max(1, this.track.totalLength), 0, 1);
    };

    RS.Ball = Ball;

})(window.RS = window.RS || {});
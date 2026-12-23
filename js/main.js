// main.js —— 启动、主循环、状态装配
//
// 这一层只做「把各模块接起来」：不写渲染细节，也不写玩法公式。
// 想让游戏跑起来改这里；想让画面变样改 config；想加图案改 patterns。

(function (RS) {
    "use strict";

    const cfg = RS.Config;
    const theme = cfg.theme;
    const canvas = document.getElementById("gl");
    const hud = new RS.Hud();
    // 底部那条快捷键提示不属于 #hud（选关、游玩各有各的文案），
    // 进商店时得单独收起来，否则会从左侧面板底下露出来
    const hintEl = document.getElementById("hint");

    // 局内那条快捷键提示。复活浮层要临时换成「Enter 复活 / Esc 放弃」，
    // 走的时候得原样贴回来，所以文案提成常量只留一份
    const HINT_PLAY = "A / D 或 ← → 移动　·　R 重新开始　·　Esc 暂停　·　G 无敌　·　M 音效　·　N 音乐";

    let gl, renderer, camera, effects, levelSelect, editor, shop, shopUi, sfx, music;
    let ballMesh, pickupMesh, ballTexture, ballSkinId;

    // ---------------- 氛围 ----------------
    // 五章各覆盖一份渲染氛围（雾色/雾浓度/环境光/天际色调），
    // 基准值在这里存一份快照，退出关卡或进教学关、无尽模式时按它还原。
    const baseAtmo = {
        fog: cfg.render.fogColor.slice(),
        fogDensity: cfg.render.fogDensity,
        ambient: cfg.render.ambient.slice(),
        lightColor: cfg.render.lightColor.slice(),
        rimStrength: cfg.render.rimStrength,
        skyTint: cfg.render.sky.tint.slice(),
        horizon: cfg.render.sky.horizon.slice(),
        horizonPow: cfg.render.sky.horizonPow
    };

    /**
     * 施加一份氛围。level.atmo 只写自己要改的字段，没写的回落到基准值——
     * 否则进第二章之后再去教学关，会带着第二章的青雾跑。
     */
    function applyAtmosphere(a) {
        const r = cfg.render;
        r.fogColor = (a && a.fog ? a.fog : baseAtmo.fog).slice();
        r.fogDensity = (a && a.fogDensity !== undefined) ? a.fogDensity : baseAtmo.fogDensity;
        r.ambient = (a && a.ambient ? a.ambient : baseAtmo.ambient).slice();
        r.lightColor = (a && a.lightColor ? a.lightColor : baseAtmo.lightColor).slice();
        r.rimStrength = (a && a.rimStrength !== undefined) ? a.rimStrength : baseAtmo.rimStrength;
        r.sky.tint = (a && a.skyTint ? a.skyTint : baseAtmo.skyTint).slice();
        r.sky.horizon = (a && a.horizon ? a.horizon : baseAtmo.horizon).slice();
        r.sky.horizonPow = (a && a.horizonPow !== undefined) ? a.horizonPow : baseAtmo.horizonPow;
    }

    // ---------------- 应用状态 ----------------
    const app = {
        track: null,
        trackMesh: null,
        ball: null,
        level: null,
        staticItems: [],
        dynamicItems: [],
        casters: [],
        coinsRun: 0,          // 本局拾取到的星币
        trailAcc: 0,          // 拖尾发射的小数累积，攒够一颗才发
        trackTex: null,       // 跑道材质的贴图（默认石板时为 null）
        trackTexId: "",       // 当前材质的 id，避免重复重建同一张图
        lastReward: null,     // 结算明细，结算面板与商店共用
        abandon: false,       // 本局是从暂停菜单主动结算的（不给通关奖励）
        deaths: 0,
        time: 0,
        hazT: 0,              // 障碍时钟：里程 / 参考速度，见 stepPlaying
        hazRef: 9,            // 障碍时钟的参考速度（关卡起步速度），装关时覆盖
        elapsed: 0,
        dyingTimer: 0,
        dyingKind: null,
        reviveCount: 0,       // 本局已经复活过几次（价格按它向上走）
        reviveLeft: 0,        // 复活浮层的剩余倒计时
        invuln: 0,            // 复活后的无敌剩余秒数，只挡「撞击」，不挡踩空
        ballVisible: true,
        god: false,
        frozen: false,
        edgeColor: theme.edgeColor,
        decorMesh: null,      // 本章的旁生结构（碎石/光轨/巨柱/碑林），一份静态网格
        flight: null,
        chapterOpen: false,   // 选关页当前停在「正式关五章」那一层
        input: { left: false, right: false },
        _camPos: new Float32Array(3)
    };

    // ---------------- 工具 ----------------
    const BEST_KEY = "rs.endless.best";

    /** 无尽模式最高里程：读一次，顺便把这次的成绩写回去。 */
    function readBest(dist) {
        let best = 0;
        try { best = parseInt(localStorage.getItem(BEST_KEY) || "0", 10) || 0; } catch (e) { best = 0; }
        if (dist > best) {
            best = dist;
            try { localStorage.setItem(BEST_KEY, String(best)); } catch (e) { /* 隐私模式下写不进去，忽略 */ }
        }
        return best;
    }

    function makeMesh(fill) {
        const b = new RS.GeoBuilder();
        fill(b);
        return new RS.Mesh(gl, b.build());
    }

    /**
     * 给球换上某张皮肤。
     *
     * 球是低多边形（18×12 段），UV 按等距柱状投影铺在顶点上，
     * 所以皮肤贴图就是一张 512×256 的「展开球面」——换装等于换图，
     * 几何本身不重建段数，只重建一次顶点（段数变化时才需要）。
     */
    const BALL_SEG_U = 18, BALL_SEG_V = 12;

    function applyBallSkin(id) {
        const skin = RS.Skins.getBall(id);
        ballSkinId = skin.id;
        if (ballMesh) ballMesh.dispose();
        ballMesh = makeMesh(function (b) {
            b.add(RS.Geometry.sphere(cfg.game.ballRadius, BALL_SEG_U, BALL_SEG_V), mat4(),
                { color: theme.ball });
        });
        if (ballTexture) gl.deleteTexture(ballTexture);
        ballTexture = RS.Textures.fromCanvas(gl, RS.Skins.drawBall(skin));
    }

    /**
     * 换拖尾。粒子网格的颜色是烘在顶点上的，所以这里要重建一份——
     * 一件商品一个网格，切来切去也不会泄漏：旧网格在 setTrail 里被替换掉。
     */
    function applyTrail(id) {
        if (!effects) return;
        effects.setTrail(RS.Skins.get("trail", id));
        app.trailAcc = 0;
    }

    /** 光边的预览色：原色（color 为 null）就用商店自己的金色。 */
    function edgePreviewColor(id) {
        const def = RS.Skins.get("edge", id);
        return (def && def.color) ? def.color : cfg.shop.edgeColor;
    }

    /**
     * 跑道材质。整条跑道是一个 mesh（无尽模式是每块一个），换材质就是换这一张贴图。
     * 贴图沿用跑道顶面的米制 UV，所以一张 512×512 正好是「1 米见方」的一块砖，
     * 砖缝天然落在网格线上。
     */
    function applyTrack(id) {
        const def = RS.Skins.get("track", id);
        const key = def ? def.id : "default";
        if (app.trackTexId === key) {
            for (let i = 0; i < app.staticItems.length; i++) {
                if (app.staticItems[i].isDecor) continue;
                app.staticItems[i].texture = app.trackTex || undefined;
                app.staticItems[i].textureScale = 0.5;
                app.staticItems[i].textureTopOnly = true;
            }
            return;
        }
        if (app.trackTex) {
            gl.deleteTexture(app.trackTex);
            app.trackTex = null;
        }
        const cv = RS.Skins.drawTrack(key);
        // wrapT 必须显式给 REPEAT：Tex.fromCanvas 的默认值是 CLAMP_TO_EDGE（适合球皮那种
        // 不重复的 UV），而跑道顶面的 UV 是米制（0~878 米），一 clamp 就只剩起点那两米
        // 是真贴图、其余全是边缘色——看起来像「贴图只生效了一段」，还会周期性地飘过去。
        if (cv) app.trackTex = RS.Textures.fromCanvas(gl, cv, { wrapT: gl.REPEAT });
        app.trackTexId = key;
        for (let i = 0; i < app.staticItems.length; i++) {
            if (app.staticItems[i].isDecor) continue;
            app.staticItems[i].texture = app.trackTex || undefined;
            app.staticItems[i].textureScale = 0.5;
            app.staticItems[i].textureTopOnly = true;
        }
    }

    function lastCheckpoint(d) {
        const cps = app.track.checkpoints;
        let best = { dist: 0, x: 0 };
        for (let i = 0; i < cps.length; i++) {
            if (cps[i].dist <= d + 0.01) best = cps[i];
        }
        return best;
    }

    // ---------------- 关卡装载 ----------------
    /**
     * 地块网格（幻影地板 / 移动地板共用）。
     * 按 (宽 × 深) 各烘一份，而不是拿一个单位方块去缩放——缩放会把边框厚度一起放大，
     * 8 米长的那块地板边框就会变成两条半米宽的光带。这里的几何以顶面为 y=0、往下长。
     */
    const tileMeshes = {};

    function disposeTileMeshes() {
        for (const k in tileMeshes) tileMeshes[k].dispose();
        for (const k in tileMeshes) delete tileMeshes[k];
    }

    function getTileMesh(w, d, edgeColor) {
        const key = w.toFixed(2) + "x" + d.toFixed(2);
        if (tileMeshes[key]) return tileMeshes[key];
        const t = 0.5;      // 地块厚度
        const e = 0.07;     // 发光边框宽度（米），与地块大小无关
        // 边框颜色压到 0.55：不压的话 emissive 会把它顶成白色，看不出是品红
        const ec2 = [edgeColor[0] * 0.55, edgeColor[1] * 0.55, edgeColor[2] * 0.55];
        const mesh = makeMesh(function (b) {
            b.add(RS.Geometry.box(w, t, d), translate(0, -t / 2, 0), { color: theme.trackTop });
            // 板沿：顶面下面压一层更暗、略大一圈的加厚边。浮板在接缝处横向对不齐时会露出
            // 1.4 米左右的台阶，没有厚度的那一侧读成「穿模/贴纸」，有这个暗边才读成「接口」。
            b.add(RS.Geometry.box(w + 0.08, 0.18, d + 0.08), translate(0, -0.12, 0),
                { color: theme.trackSide });
            b.add(RS.Geometry.box(w, 0.04, e), translate(0, 0.02, d / 2 - e / 2), { color: ec2, emissive: 1 });
            b.add(RS.Geometry.box(w, 0.04, e), translate(0, 0.02, -d / 2 + e / 2), { color: ec2, emissive: 1 });
            b.add(RS.Geometry.box(e, 0.04, d - 2 * e), translate(w / 2 - e / 2, 0.02, 0), { color: ec2, emissive: 1 });
            b.add(RS.Geometry.box(e, 0.04, d - 2 * e), translate(-w / 2 + e / 2, 0.02, 0), { color: ec2, emissive: 1 });
        });
        tileMeshes[key] = mesh;
        return mesh;
    }

    /**
     * 这一关用的球速配置。
     * cfg.game 是全局对象，直接改会漏到下一关，所以只在关卡自己声明了
     * baseSpeed / speedGain 时才拷一份出来覆盖——五章的速度曲线就是这么分层的。
     */
    function levelGameCfg(def) {
        const g = cfg.game;
        if (!def || (def.baseSpeed === undefined && def.speedGain === undefined)) return g;
        const o = Object.assign({}, g);
        if (def.baseSpeed !== undefined) o.baseSpeed = def.baseSpeed;
        if (def.speedGain !== undefined) o.speedGain = def.speedGain;
        return o;
    }

    // ---------------- 进关大标题 ----------------
    const titleEl = document.getElementById("level-title");
    const titleCh = document.getElementById("lt-chapter");
    const titleName = document.getElementById("lt-name");
    const titleSub = document.getElementById("lt-sub");
    let titleTimer = 0;

    /**
     * 进关时闪一次标题。只从「选关 / 章节页 / 直接开跑」进来才调用；
     * 重开（R、暂停里重开、结算页再来一次）不弹——玩家刚看过，再弹一次纯挡视线。
     */
    function showLevelTitle(def) {
        if (!titleEl || !def) return;
        titleCh.textContent = def.chapter || "";
        titleCh.style.display = def.chapter ? "" : "none";
        titleName.textContent = def.name || "";
        titleSub.textContent = def.subtitle || "";
        app.titleLevelId = def.id;
        // 先摘掉再挂上：同一帧里连续进两关时，浏览器不会重放 transition
        titleEl.classList.remove("on");
        void titleEl.offsetWidth;
        titleEl.classList.add("on");
        if (titleTimer) clearTimeout(titleTimer);
        titleTimer = setTimeout(function () {
            titleEl.classList.remove("on");
            titleTimer = 0;
        }, 3400);
    }

    /** 立刻收掉标题（暂停、死亡、进结算都走这里）。 */
    function hideLevelTitle() {
        if (titleTimer) { clearTimeout(titleTimer); titleTimer = 0; }
        if (titleEl) titleEl.classList.remove("on");
    }

    /**
     * 声音的总闸：浏览器要求 AudioContext 必须在用户手势里创建，
     * 所以第一次点击或按键时把音效和音乐一起唤醒，之后只是把挂起的上下文恢复。
     */
    function ensureAudio() {
        if (!sfx) return;
        const ctx = sfx.ensure();
        if (music && ctx) music.attach(ctx);
    }

    /**
     * 这一关配哪一首。
     * 五章、教学关、无尽、商店各有一份谱子（js/config/music-presets.js）；
     * 自己做的关卡没有名字，就落到 home 那首，别静音着跑。
     */
    function musicIdFor(def) {
        const id = def && def.id;
        if (id && RS.MusicPresets[id]) return id;
        if (def && (def.endless || def.chapter)) return "tutorial";
        return "home";
    }

    function startLevel(def) {
        // 这一帧还在「局内」（playing/paused/result）说明是重开或再来一次；
        // 但「下一关」虽然也从 result 进来，关变了，标题该弹。
        const inGame = sm.currentId === "playing" || sm.currentId === "paused" ||
            sm.currentId === "result";
        loadLevel(def);
        camera.snapTo(app.ball.pos, app.ball.heading);
        sm.change("playing");
        if (!inGame || app.titleLevelId !== def.id) showLevelTitle(def);
    }

    /**
     * 无尽这一局穿哪一套「章节外观」——返回的是一个带 atmo / decor 的关卡对象。
     *
     * 抽的只有氛围和旁生结构：光边、跑道材质仍然跟玩家皮肤走，
     * 否则花钱买的东西一进无尽就被章节默认色盖掉了。
     * ?style=main3 可强钉一套，截图和排查时不用去猜种子抽到了谁。
     */
    function endlessStyleOf(def, seed) {
        const want = new URLSearchParams(location.search).get("style");
        if (want && RS.Levels[want] && RS.Levels[want].atmo) return RS.Levels[want];
        const ids = def.styles || [];
        if (!ids.length) return def;
        // seed 是有符号 32 位（Date.now() 异或随机数的结果），取模前先取绝对值
        return RS.Levels[ids[Math.abs(seed | 0) % ids.length]] || def;
    }

    /**
     * 无尽用的旁生结构：借章节那一套，但按「44 米一块各烘一份」重调片头片尾。
     *
     * 章节版参数是给一整条跑道留的（片头 10 米起来、片尾 10 米收干净），
     * 拆成块之后每块都秃掉二十来米，跑起来就是「每隔 44 米断一次」的节拍。
     * 护墙这种情况最明显，所以 first / tailPad 归零、只留一点点随机。
     * 种子按局重算：外观同一套，墙型和碎块位置也不必每局一样。
     */
    function endlessDecorOf(spec, seed) {
        if (!spec) return null;
        const d = Object.assign({}, spec);
        if (d.kind === "parapet") {
            d.first = 0;
            d.firstJitter = 3;
            d.tailPad = 0;
        }
        d.seed = ((d.seed || 1) * 31 + Math.abs(seed | 0)) % 2147483647;
        return d;
    }

    /**
     * 只装载关卡数据与网格，不动状态机、不动相机。
     * 从选关飞入时要先装好场景再让镜头沿曲线落位，所以这两件事必须拆开。
     */
    function loadLevel(def) {
        app.level = def;
        // 换曲放在这里，而不是放在 startLevel 里。
        // 进关有四条路：选关点碑后飞入（enterLevel）、?level= 直连、重开、结算页「下一关」。
        // 后三条都走 startLevel，只有飞入那条不走——曲子曾经因此一直停在主页那首。
        // loadLevel 是四条路唯一的共同入口，写在这儿才不会漏。
        if (music) {
            music.setBpmAdd(0);
            music.play(musicIdFor(def));
        }
        // 每局一颗新种子（只有无尽真的用得上，正式关不读它，但算一次没有代价）。
        // 无尽是「一块 + 随机 90° 转弯」累出来的，种子写死等于每局跑同一条路；
        // 自交/掉头的护栏全是几何判定（occ 占用格网、航向扇面），不依赖种子，
        // 换个种子照样不会绕回来。?seed= 钉住种子，方便复现某一次的具体路形。
        const seedArg = parseInt(new URLSearchParams(location.search).get("seed") || "0", 10);
        const runSeed = (seedArg > 0) ? seedArg
            : ((Date.now() ^ ((Math.random() * 0x7fffffff) | 0)) | 0);
        // 无尽的外观这一局就定下来：一次只用一种氛围 + 一种旁生结构，
        // 跑到一半换天光会像读盘，玩家刚认下来的「这是哪儿」也会丢
        const style = def.endless ? endlessStyleOf(def, runSeed) : def;
        if (def.endless) {
            app.seed = runSeed;
        } else {
            app.endlessStyle = null;
        }
        // 章节页的返回键只属于选关态：一装关就得收掉。
        // 不能靠 updateBackBtn 判断——装关时状态机还停在 select，
        // 它会以为「还在章节页里」而把按钮留着，正好压在 HUD 的关卡名上。
        const backEl = document.getElementById("chapter-back");
        if (backEl) {
            backEl.style.opacity = "0";
            backEl.style.pointerEvents = "none";
        }
        // 光边沿用玩家装备的那一件（原色 = 关卡自带的青/品红/紫罗兰）。
        // 主线两关原本锁死在自己那一色上，是怕三关看起来像同一个地方；
        // 但玩家花星币买的光边在主线关不生效，等于四分之一的商品是废的，还是放开更好。
        const edgeSkin = RS.Skins.get("edge", RS.Profile.equipped("edge"));
        app.edgeColor = (edgeSkin && edgeSkin.color)
            ? edgeSkin.color
            : (def.edgeColor || theme.edgeColor);
        // 氛围先于几何：跑道/障碍的颜色都在构建时烘进顶点，但雾、环境光、天空是逐帧 uniform
        applyAtmosphere(style.atmo || def.atmo);
        disposeTileMeshes();
        if (app.trackMesh) {
            app.trackMesh.dispose();
            app.trackMesh = null;
        }
        if (app.obstacles) {
            app.obstacles.dispose();
            app.obstacles = null;
        }
        if (app.decorMesh) {
            app.decorMesh.dispose();
            app.decorMesh = null;
        }
        app.endless = !!def.endless;
        // 障碍时钟的参考速度：取这一关的「起步速度」。动态障碍按里程推进而不是按秒推进，
        // 所以 2.6 秒的周期在这里读作「2.6 × 9.42 ≈ 24.5 米一格」。
        // 参考速度钉在起步速度上，关卡后半段提速时障碍会跟着快 14%，
        // 踩加速带时再快 45%——「世界和球同一个节拍」。
        app.hazRef = def.baseSpeed || cfg.game.baseSpeed;
        app.hazT = 0;
        if (app.endless) {
            // 无尽模式没有「一整条跑道」，跑道由 EndlessTrack 边跑边生成、边回收
            app.track = new RS.EndlessTrack({
                gl: gl,
                theme: theme,
                edgeColor: app.edgeColor,
                pool: RS.Levels.endlessPool,
                chunkLen: cfg.game.endlessChunk,
                ahead: cfg.game.endlessAhead,
                behind: cfg.game.endlessBehind,
                seed: runSeed,
                // 旁生结构来自这一局抽中的那一章；装饰种子也跟着重算，
                // 否则同一套外观每局的墙型一模一样
                decor: endlessDecorOf(style.decor, runSeed)
            });
            // 记下抽到了哪一章：HUD 不显示，但排查「这类看着不对」时要能一眼认出来
            app.endlessStyle = style.id;
            app.trackMesh = null;
            app.staticItems = [];
            app.obstacles = app.track.obstacles;    // 共用一份，卸载时随 track 一起释放
        } else {
            app.track = RS.Track.build(def, theme, app.edgeColor);
            app.trackMesh = new RS.Mesh(gl, app.track.mesh);
            // 生成动画把它从下方抬上来，见 stepBuild
            app.staticItems = [{ mesh: app.trackMesh, model: mat4(), castShadow: false }];
            app.obstacles = new RS.Obstacles(gl, app.track, theme, app.edgeColor);
            app.track.dynamicSolids = app.obstacles.solids;
            app.obstacles.update(0);
            app.track.updateDynamic(0);

            // 旁生结构：单独一份网格（不能并进跑道那份，否则会被跑道材质贴图糊上顶面）
            const deco = def.decor ? RS.Decor.build(app.track, def.decor) : null;
            if (deco) {
                app.decorMesh = new RS.Mesh(gl, deco);
                app.staticItems.push({
                    mesh: app.decorMesh, model: mat4(), castShadow: false, isDecor: true
                });
            }
        }

        app.buildT = 0;
        app.buildLift = 0;
        // 冻结时间轴时（截图/调试）直接当作已铺完，否则 dt=0 会让球永远停在起点
        if (app.frozen) app.buildT = cfg.game.buildTime;

        app.ball = new RS.Ball(app.track, levelGameCfg(def));
        app.ball.onZone = onBallZone;
        app.ball.reset(2, 0);
        app.coinsRun = 0;
        app.lastReward = null;
        app.abandon = false;
        app.deaths = 0;
        app.reviveCount = 0;   // 复活次数按局算，换关/重开都归零
        app.reviveLeft = 0;
        app.invuln = 0;
        app.elapsed = 0;
        app.ballVisible = true;
        app.dyingKind = null;
        effects.clear();

        // 这里不摆相机：直接开跑由 startLevel 负责，飞入则由 makeFlight 从「当前眼点」起算
        coachIdx = 0;
        hud.clearCoach();
        resetCheckpointCursor(0);
        hud.setLevel(def.chapter ? (def.chapter + " · " + def.name) : def.name);
        hud.setCoins(0);
        hud.setDeaths(0);
        hud.setProgress(0);
        hud.hideOverlay();
        hud.setHint(HINT_PLAY);

        // 装备必须在这里挂、而不是在 startLevel 里挂：从选关飞入走的是 enterLevel → loadLevel，
        // 不经过 startLevel，放在那边的话「第一次进关」永远是默认皮肤，按 R 重开才生效。
        // 时间点也要在 staticItems 建好之后，applyTrack 是直接往绘制项上贴 texture 的。
        applyBallSkin(RS.Profile.equipped("ball"));
        applyTrail(RS.Profile.equipped("trail"));
        applyTrack(RS.Profile.equipped("track"));

        console.log("[关卡]", def.name,
            "图案段数", app.track.segments.length,
            "总长", app.endless ? "∞（分块流式生成）" : app.track.totalLength.toFixed(1) + "m",
            "顶点", app.endless ? "分块" + app.track.slots.length + "槽" : app.track.mesh.vertexCount);
    }

    // ---------------- 选关 ----------------
    /** 卸载当前关卡，回到选关场景。入口物是常驻的，不需要重建。 */
    function unloadLevel() {
        if (app.endless && app.track) {
            // 无尽模式的 mesh 槽位与障碍实例都挂在 track 上，一起交给它释放
            app.track.dispose();
        } else {
            if (app.trackMesh) {
                app.trackMesh.dispose();
                app.trackMesh = null;
            }
            if (app.obstacles) {
                app.obstacles.dispose();
                app.obstacles = null;
            }
        }
        app.endless = false;
        app.obstacles = null;
        if (app.decorMesh) {
            app.decorMesh.dispose();
            app.decorMesh = null;
        }
        disposeTileMeshes();
        app.track = null;
        app.ball = null;
        app.level = null;
        app.staticItems = [];
        // 关掉氛围：不去还原的话，从终焉回廊（暗红厚雾）退回选关页，
        // 石碑和星空会继续泡在红雾里
        applyAtmosphere(null);
        app.ballVisible = false;
        app.flight = null;
        effects.clear();
        hud.setVisible(false);
        hud.hideOverlay();
        levelSelect.hover = -1;
        canvas.style.cursor = "default";
        levelSelect.hideLabels();
    }

    /**
     * 镜头飞入。三次 Bézier：起点取当前眼点，终点取「跟随相机在关卡起点」的位置。
     * 两个控制点都留在两端正上方，路径就成了一条「先抬高、再俯冲」的 S 形；
     * 起点那个横向偏移让镜头从所点石碑的方位斜着切进来，而不是直着推进去。
     */
    function makeFlight(entry) {
        const c = cfg.camera;
        const s = cfg.select;
        // 每章可以调飞入的姿态：抬得多高、从侧面切多狠、飞多久。
        // 五章的「不同体验」有一半是进关那两秒给的，光靠地面上的东西来不及。
        const fl = (app.level && app.level.atmo && app.level.atmo.flight) || {};
        const liftH = s.liftHeight * (fl.lift === undefined ? 1 : fl.lift);
        const biasK = fl.bias === undefined ? 1 : fl.bias;
        const start = app.ball.pos;
        const head = app.ball.heading;
        const fx = Math.sin(head), fz = -Math.cos(head);
        const h = c.distance * Math.tan(c.pitch * Math.PI / 180);
        const p3 = [start[0] - fx * c.distance, start[1] + h, start[2] - fz * c.distance];
        const t3 = [start[0] + fx * c.lookAhead, start[1] + 0.6, start[2] + fz * c.lookAhead];
        const e0 = camera.eye, g0 = camera.target;
        const bias = entry ? entry.x * 0.55 * biasK : 0;

        return {
            t: 0,
            duration: s.flightTime * (fl.time === undefined ? 1 : fl.time),
            heading: head,
            p0: [e0[0], e0[1], e0[2]],
            p1: [e0[0] + bias, e0[1] + liftH, e0[2]],
            p2: [p3[0], p3[1] + liftH * 1.1, p3[2]],
            p3: p3,
            q0: [g0[0], g0[1], g0[2]],
            q1: [g0[0] + bias * 0.6, g0[1] + 1.2, g0[2]],
            q2: [t3[0], t3[1] + 1.2, t3[2]],
            q3: t3
        };
    }

    // ---------------- 正式关五章 ----------------

    const HINT_ROOT = "点击石碑进入关卡　·　1 教学关　·　2 正式关　·　3 编辑关卡　·　4 无尽模式　·　5 商店";
    const HINT_CHAPTER = "点击石碑选择章节　·　1~5 直接进入　·　Esc 返回主菜单";

    /** 一关的总长（米），写在碑的名牌上。不引第二份数字，免得改了关卡忘了改文案。 */
    function levelMeters(def) {
        let len = 0;
        for (let i = 0; i < def.patterns.length; i++) {
            len += RS.Patterns.get(def.patterns[i].id).length;
        }
        return Math.round(len);
    }

    /**
     * 五章的碑。和主菜单完全共用一套横向布局（五座、间距 5.2），
     * 只是每座对着 RS.Levels.chapter 里的一关，颜色取各章自己的 edgeColor。
     * 第五章带 hard 标记，标志物换成尖锥，一眼能挑出来。
     */
    function chapterLayout() {
        const list = RS.Levels.chapter;
        const xs = [-10.4, -5.2, 0, 5.2, 10.4];
        return list.map(function (def, i) {
            return {
                key: def.id,
                x: xs[i] === undefined ? 0 : xs[i],
                label: def.name,
                note: (def.chapter || "") + " · " + levelMeters(def) + " 米",
                def: def,
                color: def.edgeColor,
                icon: def.hard ? "boss" : "level"
            };
        });
    }

    /** 「返回主菜单」只在章节页出现，平时藏着。 */
    function updateBackBtn() {
        const el = document.getElementById("chapter-back");
        if (!el) return;
        const on = sm.is("select") && app.chapterOpen;
        el.style.opacity = on ? "1" : "0";
        el.style.pointerEvents = on ? "auto" : "none";
    }

    function openChapter() {
        app.chapterOpen = true;
        levelSelect.setLayout(chapterLayout());
        levelSelect.hideLabels();
        levelSelect.hover = -1;
        hoverHit = -1;
        canvas.style.cursor = "default";
        updateBackBtn();
        hud.setHint(HINT_CHAPTER);
    }

    function closeChapter() {
        app.chapterOpen = false;
        levelSelect.setRoot();
        levelSelect.hideLabels();
        levelSelect.hover = -1;
        hoverHit = -1;
        canvas.style.cursor = "default";
        updateBackBtn();
        hud.setHint(HINT_ROOT);
    }

    /** 当前关是五章里的第几关的下一关；不在章节里就返回 null。 */
    function nextChapterLevel(def) {
        const i = def ? RS.Levels.chapter.indexOf(def) : -1;
        if (i < 0 || i + 1 >= RS.Levels.chapter.length) return null;
        return RS.Levels.chapter[i + 1];
    }

    /** 从选关进入某一关：装场景 → 起飞 → 落位后转 playing。 */
    function enterLevel(entry) {
        if (!entry || app.flight) return;   // 防止连点叠两次飞行
        if (entry.kind === "chapter") { openChapter(); return; }
        if (entry.kind === "editor") { sm.change("editor"); return; }
        if (entry.kind === "shop") { sm.change("shop"); return; }
        loadLevel(entry.def);
        app.flight = makeFlight(entry);
        sm.change("entering");
    }

    function respawn() {
        // 无尽模式没有检查点：跑不动了就结算，成绩就是这一局的里程。
        // 但结算之前先问一句「要不要复活」——一边跑一边录屏演示时，
        // 刚开场的一次手滑直接结束整局是最难受的。
        if (app.endless) {
            if (reviveCost(app.reviveCount) !== null) {
                sm.change("revive");
                return;
            }
            sm.change("result");
            return;
        }
        const cp = lastCheckpoint(app.ball.dist);
        app.ball.reset(cp.dist, cp.x || 0);
        // 重生回到检查点上，游标也要退到这一处：否则重跑这段会一路静默
        resetCheckpointCursor(cp.dist);
        camera.snapTo(app.ball.pos, app.ball.heading);
        effects.clear();
        app.ballVisible = true;
        sm.change("playing");
    }

    // ---------------- 状态机 ----------------
    const sm = new RS.StateMachine(app);

    sm.register("select", {
        actions: [],
        enter: function () {
            unloadLevel();
            // 从五章里的某一关退出来时，选关页应该还停在五章那一层，
            // 而不是把玩家一路弹回主菜单——想换章再按 Esc 上一级。
            if (app.chapterOpen) levelSelect.setLayout(chapterLayout());
            else levelSelect.setRoot();
            updateBackBtn();
            hud.setHint(app.chapterOpen ? HINT_CHAPTER : HINT_ROOT);
            // 选关页是「站着挑关卡」的地方，放最空的那首；从浮层里退回来时要把压低解除
            if (music) { music.play("home"); music.dim(false); }
        },
        update: function () {
            levelSelect.placeCamera(camera, app.time);
            levelSelect.hover = levelSelect.debugHover >= 0
                ? levelSelect.debugHover
                : hoverHit;
        }
    });

    /**
     * 商店：暗场展台 + 商品面板。
     * 场景部分（台座、光环、悬浮的球）由 RS.Shop 负责，界面部分由 RS.ShopUi 负责，
     * 这里只做「进出时的清扫」和「把镜头交给展台」。
     */
    sm.register("shop", {
        actions: ["pause"],
        enter: function () {
            unloadLevel();
            // 展台的氛围层直接用教学关那一份：天色、雾、地平线都一致。
            // 商店不自己长一套颜色——进店看到的天气，就是「启程」那条路的天气。
            // 必须在 unloadLevel 之后调用：那里面会把氛围还原成基准值。
            applyAtmosphere(RS.Levels.tutorial.atmo);
            levelSelect.hideLabels();
            // 提示条写在商店自己的顶栏里，HUD 整块收起来——左下角那条
            // 「Esc 返回」会和左面板的边框撞在一起，看着像没对齐
            hud.setVisible(false);
            hud.clearCoach();
            hintEl.style.opacity = "0";
            // 进店先穿上当前装备，玩家一进来看到的就是自己正在用的那颗
            applyBallSkin(RS.Profile.equipped("ball"));
            // 跑道边条按玩家当前装备的那一件来：不然分类里标着「使用中」，
            // 画面却是商店默认的金色，两处对不上
            shop.setEdge(edgePreviewColor(RS.Profile.equipped("edge")));
            // 商店里球不往前走，拖尾粒子得跟着跑道一起退，才拉得出尾巴。
            // 1.6 倍是为了让尾迹长度接近关卡里球以 9 m/s 跑出来的那一条
            effects.driftZ = cfg.shop.scrollSpeed * 1.6;
            // 商店自己那首慢曲子：和教学关同调，速度降下来、撤掉鼓
            if (music) { music.setBpmAdd(0); music.play("shop"); }
            shopUi.open();
        },
        exit: function () {
            hintEl.style.opacity = "";
            // 预览用的球皮/拖尾/光环都不能留到关卡里：退出时一律按存档重新挂一遍
            applyBallSkin(RS.Profile.equipped("ball"));
            applyTrail(RS.Profile.equipped("trail"));
            shop.setEdge(null);
            effects.driftZ = 0;
            effects.clear();
            shopUi.close();
        },
        update: function (a, dt) {
            shop.placeCamera(camera, app.time);
            // 球在跑道上滚，拖尾从球底后沿着地拉出来。
            // 别贴到地面：y 一低，粒子出生就落在跑道面以下，被路面挡掉一半
            const p = shop.ballAt(app.time);
            const r = cfg.shop.ballR * cfg.shop.ballScale;
            emitTrail(dt, [p[0], p[1] - r * 0.55, p[2] + r * 0.75]);
        },
        onInput: function (a, action) {
            if (action === "pause") sm.change("select");
        }
    });

    /** 镜头飞入中：场景已经装好，只是还没开始推进球。 */
    sm.register("entering", {
        actions: [],
        enter: function () { levelSelect.hideLabels(); },
        update: function (a, dt) {
            // 跑道在镜头飞入的 1.5 秒里升起，进场时已经就位
            stepBuild(dt);
            stepEntering(dt);
        }
    });

    /**
     * 编辑器：左侧序列、右侧属性、中间是当前图案的三维预览。
     * 它不接管主循环，只是把预览的 track 交给 buildDrawItems 画。
     */
    sm.register("editor", {
        actions: [],
        enter: function () {
            unloadLevel();
            hud.setVisible(false);
            hud.setHint("");
            editor.open();
        },
        exit: function () {
            editor.close();
        },
        update: function () {
            editor.update(app.time);
            editor.placeCamera(camera);
        }
    });

    sm.register("playing", {
        actions: ["pause", "restart"],
        enter: function () {
            hud.hideOverlay();
            hud.setVisible(true);
            // 从暂停或结算回来：把压低的那层解除，别让音乐一直是闷的
            if (music) music.dim(false);
        },
        update: function (a, dt) { stepPlaying(dt); },
        onInput: function (a, action) { handleAction(action); },
        // 一离开「局内」就收掉进关标题：3.4 秒内按 Esc 暂停、或开局就摔，
        // 标题不该继续压在暂停层/死亡演出上。回到 playing 不会重新弹（类已摘掉）。
        exit: function () { hideLevelTitle(); }
    });

    sm.register("dying", {
        actions: [],
        enter: function (a, payload) { beginDeath(payload.kind, payload.normal); },
        update: function (a, dt) { stepDying(dt); }
    });

    /**
     * 复活浮层：死亡演出结束后、结算之前的那一问。
     * 面板沿用 hud.showOverlay（和暂停页/结算页同一套外观），多一行倒计时。
     * 倒计时只改 #revive-sec 那几个字符——整块重绘会把按钮重新建一遍，
     * 鼠标正悬在上面会闪一下。
     */
    sm.register("revive", {
        actions: [],
        enter: function () {
            const cost = reviveCost(app.reviveCount);
            app.reviveLeft = cfg.game.reviveCountdown;
            hud.setHint("Enter / 空格 复活　·　Esc 放弃并结算");
            const coins = RS.Profile.coins();
            const poor = cost !== null && coins < cost;
            const head = "跑出 <b>" + Math.round(app.ball.dist) + "</b> 米　·　" +
                "本局星币 <b>+" + app.coinsRun + "</b>";
            const price = cost === null
                ? "复活次数已用完"
                : (poor
                    ? "星币不足（需要 <b>" + cost + "</b>，持有 <b>" + coins + "</b>）"
                    : "花费 <b>" + cost + "</b> 星币（持有 <b>" + coins + "</b>）");
            hud.showOverlay("坠落", head + "<br>" + price + "<br>" +
                (poor || cost === null
                    ? "本局到此结束"
                    : "<b id=\"revive-sec\">" + cfg.game.reviveCountdown + "</b> 秒后自动结算"),
                (poor || cost === null)
                    ? [{ label: "结算", primary: true, onClick: function () { sm.change("result"); } }]
                    : [
                        {
                            label: "复活 −" + cost, primary: true,
                            onClick: function () { doRevive(); }
                        },
                        { label: "放弃并结算", onClick: function () { sm.change("result"); } }
                    ]);
        },
        update: function (a, dt) {
            const cost = reviveCost(app.reviveCount);
            if (cost === null || RS.Profile.coins() < cost) return;
            app.reviveLeft -= dt;
            const sec = Math.max(0, Math.ceil(app.reviveLeft));
            const el = document.getElementById("revive-sec");
            if (el && el.textContent !== String(sec)) el.textContent = String(sec);
            if (app.reviveLeft <= 0) sm.change("result");
        },
        exit: function () { hud.hideOverlay(); hud.setHint(HINT_PLAY); }
    });

    sm.register("paused", {
        actions: ["pause", "restart"],
        enter: function (a) {
            hud.showOverlay("已暂停", "Esc 或空格继续。", [
                { label: "继续", primary: true, onClick: function () { sm.change("playing"); } },
                { label: "重新开始", onClick: function () { startLevel(app.level); } },
                {
                    // 中途退出也要把这一局已经捡到的星币落账，
                    // 否则「暂停→返回选关」就成了一次白跑
                    label: "结算并离开",
                    onClick: function () {
                        app.abandon = true;
                        sm.change("result");
                    }
                }
            ]);
            // 暂停时把音乐压下去并闷掉高频：浮层上的字要看得清，音乐只留个底
            if (music) music.dim(true);
        },
        exit: function () { hud.hideOverlay(); },
        onInput: function (a, action) { handleAction(action); }
    });

    // ---------------- 星币结算 ----------------
    /**
     * 把一局换算成星币。
     *
     * 三段：拾取（原样计入） + 通关奖励（按关卡或长度折算） + 两个乘性加成。
     * 加成只乘「通关奖励」这一项：如果乘在总价上，拾取会跟着一起膨胀，
     * 一条本来 60 币的收集路线会变成 90，商店的定价体系就得重算。
     *
     * @param {boolean} ended true 表示「跑不动了」的结算（无尽模式）
     * @returns {{pickup:number, clear:number, first:number, noDeath:number,
     *            endless:number, total:number}}
     */
    function settleCoins(ended) {
        const eco = cfg.economy;
        const out = { pickup: app.coinsRun, clear: 0, first: 0, noDeath: 0, endless: 0, total: 0 };

        // 中途从暂停菜单退出：只落已捡到的星币（无尽模式再加里程），
        // 通关、首次、无死亡这三项都是「跑完才成立」的条件，不能给
        if (app.abandon) {
            if (ended) out.endless = Math.floor((app.ball ? app.ball.dist : 0) / 100) * eco.endlessPer100;
            out.total = out.pickup + out.endless;
            return out;
        }

        if (ended) {
            // 无尽模式按整百米给：跑 299 米和 200 米拿一样多，
            // 否则最后那几米会变成一种很难受的止损计算
            out.endless = Math.floor((app.ball ? app.ball.dist : 0) / 100) * eco.endlessPer100;
        } else {
            let base = eco.clearReward[app.level && app.level.id];
            if (base === undefined) {
                // 自制关没有预设奖励，按长度折算，保底 10 币
                const len = app.track ? app.track.totalLength : 0;
                base = Math.max(10, Math.round(len / 10) * eco.customPer10m);
            }
            out.clear = base;
            if (app.deaths === 0) out.noDeath = Math.round(base * (eco.noDeathMul - 1));
            if (app.level && RS.Profile.clearCount(app.level.id) === 0) {
                out.first = Math.round(base * (eco.firstClearMul - 1));
            }
        }
        out.total = out.pickup + out.clear + out.first + out.noDeath + out.endless;
        return out;
    }

    /** 结算面板里那串「星币 +23（拾取 8 · 通关 100 · 无死亡 +50）」的明细。 */
    function rewardLine(r) {
        const parts = [];
        if (r.pickup) parts.push("拾取 " + r.pickup);
        if (r.clear) parts.push("通关 " + r.clear);
        if (r.first) parts.push("首次 +" + r.first);
        if (r.noDeath) parts.push("无死亡 +" + r.noDeath);
        if (r.endless) parts.push("里程 " + r.endless);
        return parts.length ? parts.join(" · ") : "没有收入";
    }

    sm.register("result", {
        actions: ["restart"],
        enter: function () {
            // 快进调试时教练提示可能还挂着，结算画面上不该留这条胶囊
            hud.clearCoach();
            // 结算页要读数字，音乐压下去，别和结算音效抢
            if (music) music.dim(true);
            // 同一次结算只入账一次。状态机允许重入同一状态，
            // 而重开一局会在 loadLevel 里把 lastReward 清成 null，
            // 所以这条守卫不会挡住「下一局再结算」
            if (app.lastReward) return;
            const ended = app.endless;
            const reward = settleCoins(ended);
            app.lastReward = reward;
            // 顺序不能反：settleCoins 读的是「还没通关过」的状态，
            // 先记一次通关的话，首次加成永远拿不到。中途退出的不算通关
            if (!ended && !app.abandon && app.level) RS.Profile.recordClear(app.level.id);
            const balance = RS.Profile.addCoins(reward.total);

            if (app.abandon) {
                // 主动收工：没有通关判定，只报成绩和已经拿到手的星币
                const head = ended
                    ? ("跑了 <b>" + Math.round(app.ball ? app.ball.dist : 0) + "</b> 米")
                    : ("进度 <b>" + Math.round(app.ball.progress() * 100) + "%</b>");
                hud.showOverlay("本局结算",
                    head + "　·　失误 <b>" + app.deaths + "</b><br>" +
                    "星币 <b>+" + reward.total + "</b>　（" + rewardLine(reward) + "）<br>" +
                    "当前持有 <b>" + balance + "</b>",
                    // 按键顺序和下面的「本局结束」保持一致：左「再跑一次」、右「返回选关」。
                    // 同一个面板位置在两种结算下干不同的事，手快点到就直接重开一局。
                    [
                        {
                            label: "再跑一次", primary: true,
                            onClick: function () { startLevel(app.level); }
                        },
                        { label: "返回选关", onClick: function () { sm.change("select"); } }
                    ]
                );
                return;
            }

            if (ended) {
                const dist = Math.round(app.ball ? app.ball.dist : 0);
                const best = readBest(dist);
                hud.showOverlay("本局结束",
                    "跑出 <b>" + dist + "</b> 米　·　最佳 <b>" + best + "</b> 米<br>" +
                    "星币 <b>+" + reward.total + "</b>　（" + rewardLine(reward) + "）<br>" +
                    "当前持有 <b>" + balance + "</b>",
                    [
                        {
                            label: "再跑一次", primary: true,
                            onClick: function () { startLevel(app.level); }
                        },
                        { label: "返回选关", onClick: function () { sm.change("select"); } }
                    ]
                );
                return;
            }
            const pct = Math.round(app.ball.progress() * 100);
            sfx.finish();
            const next = nextChapterLevel(app.level);
            const actions = [];
            if (next) {
                // 五关连跑：通关不等回选关，直接进下一章。
                // 记录已经在上面写过了，所以这里不需要再走一次结算
                actions.push({
                    label: "下一关 · " + next.name, primary: true,
                    onClick: function () { startLevel(next); }
                });
                actions.push({ label: "再来一次", onClick: function () { startLevel(app.level); } });
            } else {
                actions.push({
                    label: "再来一次", primary: true,
                    onClick: function () { startLevel(app.level); }
                });
            }
            actions.push({ label: "返回选关", onClick: function () { sm.change("select"); } });

            let chapterLine = "";
            let allClear = false;
            if (RS.Levels.chapter.indexOf(app.level) >= 0) {
                let done = 0;
                for (let i = 0; i < RS.Levels.chapter.length; i++) {
                    if (RS.Profile.clearCount(RS.Levels.chapter[i].id) > 0) done++;
                }
                allClear = done >= RS.Levels.chapter.length;
                // 「1/5」是「五章里已通几章」，不是「这是第几章」，所以要把话说全，
                // 否则从第三章通关出来看到「正式关 1/5」会以为自己是第一章
                chapterLine = "章节已通关 <b>" + done + "/" + RS.Levels.chapter.length + "</b>　·　";
            }
            // 打完第五章（没有下一关了）且五章全通，标题换成一句收尾
            hud.showOverlay(allClear && !next ? "五章全部通关" : "抵达终点",
                "用时 <b>" + app.elapsed.toFixed(1) + "</b> 秒　·　" +
                "失误 <b>" + app.deaths + "</b>　·　" + chapterLine +
                "进度 <b>" + pct + "%</b><br>" +
                "星币 <b>+" + reward.total + "</b>　（" + rewardLine(reward) + "）<br>" +
                "当前持有 <b>" + balance + "</b>",
                actions
            );
        },
        onInput: function (a, action) { handleAction(action); }
    });

    function handleAction(action) {
        if (action === "pause") {
            if (sm.is("playing")) sm.change("paused");
            else if (sm.is("paused")) sm.change("playing");
        } else if (action === "restart") {
            if (app.level) startLevel(app.level);
        }
    }

    // ---------------- 每帧逻辑 ----------------
    /**
     * 关卡生成动画：整条跑道（连同障碍）从虚空中升起，落到标准高度。
     *
     * 为什么不是「从起点逐段铺到终点」：玩家视野被雾限制在 60 米左右，
     * 而一关有 860 米、50 段。要让铺设过程可见，前 60 米就得占去大半时间，
     * 整关铺完要好几秒；按 0.5 秒铺完算，视野内的 3 段只分到 0.03 秒，
     * 等于什么都没有。所以这里改成整条一起升起——脚下那几段看得清清楚楚，
     * 远景本来就在雾里，不影响。
     *
     * @returns {number} 0~1 的进度
     */
    function stepBuild(dt) {
        const T = cfg.game.buildTime;
        app.buildT = Math.min(app.buildT + dt, T);
        const k = T > 0 ? app.buildT / T : 1;
        const out = 1 - Math.pow(1 - k, 3);          // easeOut：起步快、收尾稳
        app.buildLift = -cfg.game.buildLift * (1 - out);
        return k;
    }

    /** 把当前帧所有 draw item 的 model 都当成底稿，生成动画期间整体抬起。 */
    function applyBuildLift(dyn, from) {
        if (!app.buildLift) return;
        const L = translate(0, app.buildLift, 0);
        for (let i = from; i < dyn.length; i++) dyn[i].model = mult(L, dyn[i].model);
    }

    // ---------------- 教学关的阶段提示 ----------------
    /**
     * 教学关只在四个地方讲话：开局讲操作、缺口前讲绕过、弯道前讲转弯、断层前讲跳板。
     * 里程照图案段的起点来定（levels.js 里教学关 hole 在 114 米、turn_right 在 150 米、
     * jump_gap 在 184 米），统一提前十八米——雾把可视距离压在 60 米内，
     * 这个距离正好是玩家能看清前方、又还来得及反应的时候。
     *
     * 注意 jump_gap 的跳板在 184 + 4 = 188 米处，hole 那一段是没有跳板的，
     * 所以跳板的提示必须挂在 166 米，不能挂在缺口前面。
     */
    const COACH_TUTORIAL = [
        { at: 4, text: "← / → 左右移动，球自动前进" },
        { at: 96, text: "中间断开，从左右任一条窄道通过" },
        { at: 132, text: "弯道自动转向，只需控制左右" },
        { at: 166, text: "断口有弹跃板，踩上去会被弹过去" }
    ];
    let coachIdx = 0;

    function stepCoach(dist) {
        const list = app.level && app.level.id === "tutorial" ? COACH_TUTORIAL : null;
        if (!list) return;
        // 进关大标题还挂在屏幕正中时先闭嘴：两条东西都在抢视觉重心，
        // 而且开局这段是直的，晚三秒再讲操作完全来得及（标题一淡出就补上）
        if (titleEl && titleEl.classList.contains("on")) return;
        // 用 while 而不是 if：快进调试时一帧可能跨过好几个触发点，漏掉就再也不出现了
        while (coachIdx < list.length && dist >= list[coachIdx].at) {
            hud.setCoach(list[coachIdx].text, 3.2);
            coachIdx++;
        }
    }

    // ---------------- 存档点反馈 ----------------
    /**
     * 存档点的视觉标志（白线 + 两侧短柱）烘在跑道几何里，见 track.js。
     * 这里只负责「经过时」的一声轻响加一下极短的白闪：
     * 路标本身不动，声音让玩家确认自己已经越过这条重生线。
     */
    let cpIdx = -1;

    function resetCheckpointCursor(dist) {
        cpIdx = -1;
        const cps = app.track.checkpoints;
        if (!cps) return;
        while (cpIdx + 1 < cps.length && dist >= cps[cpIdx + 1].dist) cpIdx++;
    }

    function stepCheckpoint(dist) {
        const cps = app.track.checkpoints;
        if (!cps || !cps.length) return;
        // 同 stepCoach：快进调试时一帧可能跨过好几个检查点，漏播就补不回来了
        while (cpIdx + 1 < cps.length && dist >= cps[cpIdx + 1].dist) {
            cpIdx++;
            hud.flash(0.12);
            sfx.checkpoint();
        }
    }

    /**
     * 拖尾发射。按「每秒多少颗」累积，攒够整颗才发：
     * 如果每帧都按帧长取整，低帧时会变成一帧撒一大把、看着一段一段的。
     */
    function emitTrail(dt, pos) {
        const d = effects.trailDef;
        if (!d || !pos) return;
        app.trailAcc += d.rate * dt;
        let n = Math.floor(app.trailAcc);
        if (n <= 0) return;
        app.trailAcc -= n;
        if (n > 6) n = 6;       // 掉帧后别一口气补太多，否则尾巴会突然鼓一块
        for (let i = 0; i < n; i++) effects.spawnTrail(pos[0], pos[1], pos[2]);
    }

    function stepTrail(dt) {
        if (!app.ball || !app.ball.alive) return;
        emitTrail(dt, app.ball.pos);
    }

    function stepPlaying(dt) {
        // 铺路期间先不推进球：0.5 秒，比一次呼吸还短，但能看清跑道长出来
        if (app.buildT < cfg.game.buildTime) {
            stepBuild(dt);
            return;
        }

        const input = (app.input.right ? 1 : 0) - (app.input.left ? 1 : 0);
        app.elapsed += dt;

        // 动态障碍与动态地形先算位置，再让球判断碰撞与落脚：
        // 用的是同一份状态，不会出现「看见的在左边、撞到的在右边」
        //
        // 时钟用的是「里程 / 参考速度」而不是墙上时间（见 loadLevel 里的 hazRef）：
        // 这样一来同一个图案在同一里程永远呈现同一相位——同一关里连拍闸出现 5 次、
        // 每次球速都不一样，按时间走就能出现 5 种节拍，玩家学不到任何东西，全靠到的时候运气。
        // 按里程走则「一格图案 = 一个固定周期」，跑多快都是同一个节拍；
        // 同时因为障碍周期随球速等比缩短，理论时间窗和穿越时间也保持同一比例
        // （幻影地板那种「亮着就一定够你走完」的保证，到关卡末尾依然成立）。
        // 里程它自己会重置（重生、复活、?at= 传送），相位就跟着落回干净的一遍，不需要额外同步。
        app.hazT = app.ball.dist / app.hazRef;
        if (!app.endless) app.obstacles.update(app.hazT);
        app.track.updateDynamic(app.hazT);
        const ev = app.ball.update(dt, input);
        stepTrail(dt);
        stepCoach(app.ball.dist);
        if (!app.endless) stepCheckpoint(app.ball.dist);

        // 无尽模式：跑过一段就补前方的块、回收身后的块
        if (app.endless) app.track.stream(app.ball.dist);

        // 无尽不停加速，曲子也跟着提：每 60 米 +2 BPM，封顶 +20。
        // 用里程做单位而不是秒，是因为每秒推进的距离本身在变——
        // 按里程算，每 60 米「抬一档」这件事跟球速涨得多快无关，听着才像一段一段往上走。
        if (app.endless && music) {
            music.setBpmAdd(Math.min(20, Math.floor(app.ball.dist / 60) * 2));
        }

        // 无敌：撞障碍直接穿过去，踩空则贴着 y = 半径的高度滑过去。
        // 演示与截图时按 G 打开，不需要操作也能稳定走到任意一段。
        if (ev && app.god) {
            app.ball.alive = true;
            app.ball.falling = false;
            app.ball.vy = 0;
            app.ball.y = app.ball.radius;
            app.ball.syncWorld();
        }

        const got = app.ball.collect();
        if (got.length) {
            for (let i = 0; i < got.length; i++) {
                const pk = app.track.pickups[got[i]];
                app.coinsRun += (pk.value || 1);
                effects.spawnPickup([pk.x, pk.y, pk.z]);
            }
            hud.setCoins(app.coinsRun);
            // 一帧吃到多颗也只发一次声，音阶靠连击自己往上爬
            sfx.collect();
        }

        camera.follow(app.ball.pos, app.ball.heading, dt);
        // 复活后的无敌一秒多：这段时间只挡撞击（见下面的死亡判定）
        if (app.invuln > 0) app.invuln = Math.max(0, app.invuln - dt);
        // 无尽模式没有终点，进度条改成「已跑里程 / 600 米」的刻度，读数直接给米数
        if (app.endless) hud.setProgressRaw(Math.min(1, app.ball.dist / 1000), Math.round(app.ball.dist) + " m");
        else hud.setProgress(app.ball.progress());

        if (ev && !app.god) {
            // 复活后的无敌只挡撞击：踩空是玩家自己走错了边，无敌不该替他兜底
            if (ev.type === "crash" && app.invuln > 0) {
                app.ball.alive = true;
                app.ball.falling = false;
            } else if (ev.type === "crash") {
                sm.change("dying", { kind: "crash", normal: ev.normal });
                return;
            }
            // fall-lost 是「已经掉到雾下面了」的兜底信号，落到这里说明踩空的瞬间漏判了，
            // 按同样的掉落演出收尾，否则球会一直往下掉、关卡永远不结束
            if (ev.type === "fall" || ev.type === "fall-lost") {
                sm.change("dying", { kind: "fall" });
                return;
            }
        }
        if (!app.endless && app.ball.dist >= app.track.totalLength - 0.2) {
            sm.change("result");
        }
    }

    function beginDeath(kind, normal) {
        app.dyingKind = kind;
        app.deaths += 1;
        hud.setDeaths(app.deaths);
        if (kind === "crash") {
            app.dyingTimer = cfg.game.crashKillDelay;
            app.ballVisible = false;
            effects.spawnCrash(app.ball.pos, normal || [0, 1, 0], 0);
            hud.flash(1.0);
            sfx.crash();
        } else {
            app.dyingTimer = cfg.game.fallKillDelay;
            hud.flash(0.30);
            sfx.fall();
        }
    }

    /** 球踩到触发区时回调：这里只负责声音，玩法逻辑仍然写在 ball.update 里。 */
    function onBallZone(kind) {
        if (kind === "jump") sfx.jump();
        else if (kind === "boost") sfx.boost();
    }

    function stepDying(dt) {
        app.dyingTimer -= dt;
        if (app.dyingKind === "fall") {
            app.ball.update(dt, 0);   // 掉落时球继续下坠，球自己会推动 y
            // 相机不跟着球往下跌：否则跑道会在一瞬间整块滑出画面，
            // 观众看到的是「黑屏里有个球」，而不是「球掉进坑里」。
            app._camPos[0] = app.ball.pos[0];
            app._camPos[1] = Math.max(-2.6, app.ball.pos[1] * 0.35);
            app._camPos[2] = app.ball.pos[2];
            camera.follow(app._camPos, app.ball.heading, dt);
        } else {
            camera.follow(app.ball.pos, app.ball.heading, dt);
        }
        if (app.dyingTimer <= 0) respawn();
    }

    // ---------------- 复活（只在无尽模式） ----------------

    /** 第 used 次复活的价格；null 表示次数已用完，这一局只能结算了。 */
    function reviveCost(used) {
        const list = cfg.economy.reviveCost;
        return used < list.length ? list[used] : null;
    }

    /** 这个点是不是落在静态跑道面上。 */
    function onSolidFloor(t, x, z) {
        for (let i = 0; i < t.floors.length; i++) {
            const f = t.floors[i];
            if (x >= f.x0 && x <= f.x1 && z >= f.z0 && z <= f.z1) return true;
        }
        return false;
    }

    /** 这个点在不在幻影板 / 移动板的底面上——这两块此刻可能是空的，不能落上去。 */
    function onDynamicFloor(t, x, z) {
        let i;
        for (i = 0; i < t.phantomFloors.length; i++) {
            const r = t.phantomFloors[i].base;
            if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return true;
        }
        for (i = 0; i < t.slideFloors.length; i++) {
            const r = t.slideFloors[i].base;
            if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return true;
        }
        return false;
    }

    /** 这个点有没有压在障碍上（外扩 pad 米；头顶上的横梁不算）。 */
    function inSolid(t, x, z, pad) {
        for (let i = 0; i < t.solids.length; i++) {
            const s = t.solids[i];
            if (s.y0 > app.ball.radius * 1.6) continue;
            if (x >= s.x0 - pad && x <= s.x1 + pad &&
                z >= s.z0 - pad && z <= s.z1 + pad) return true;
        }
        return false;
    }

    /**
     * 挑一个能落脚的复活点：从死亡点往回退，退回 cfg.game.reviveBack 米起找，
     * 最多退到 reviveBackMax 米，必须落在实心跑道面上，且不在两种动态地板上、
     * 不压在障碍里。
     *
     * 为什么不原地复活：无尽没有检查点，死亡点十有八九就是坑口或障碍正前方，
     * 原地站起来等于连续死两次。也不能学正式关退回「上一个存档点」——无尽压根没有。
     */
    function findReviveDist(dist) {
        const t = app.track;
        const p = [0, 0, 0];
        const d0 = Math.max(0, dist - cfg.game.reviveBack);
        const dEnd = Math.max(0, dist - cfg.game.reviveBackMax);
        for (let d = d0; d >= dEnd; d -= 1) {
            t.positionAt(d, 0, p);
            const x = p[0], z = p[2];
            if (!onSolidFloor(t, x, z)) continue;
            if (onDynamicFloor(t, x, z)) continue;
            if (inSolid(t, x, z, 0.9)) continue;
            return d;
        }
        return dEnd;    // 一段全是坑/全是障碍：退到最远处，听天由命
    }

    /** 花星币复活：扣款、退到安全点、给一小段无敌、镜头接回球上。 */
    function doRevive() {
        const cost = reviveCost(app.reviveCount);
        if (cost === null) return false;
        if (!RS.Profile.spend(cost)) return false;
        app.reviveCount += 1;
        // 本局拾取到的星币不清零：复活是接着这一局跑，不是重开一局
        app.ball.reset(findReviveDist(app.ball.dist), 0);
        app.ballVisible = true;
        app.invuln = cfg.game.reviveInvuln;
        camera.snapTo(app.ball.pos, app.ball.heading);
        effects.clear();
        sm.change("playing");
        return true;
    }

    // ---------------- 镜头飞入 ----------------
    const _eyeTmp = new Float32Array(3);
    const _tgtTmp = new Float32Array(3);

    function stepEntering(dt) {
        const f = app.flight;
        if (!f) { sm.change("playing"); return; }
        f.t += dt;
        const k = Math.min(1, f.t / f.duration);
        const e = RS.easeInOutCubic(k);

        RS.cubicBezier3(f.p0, f.p1, f.p2, f.p3, e, _eyeTmp);
        RS.cubicBezier3(f.q0, f.q1, f.q2, f.q3, e, _tgtTmp);
        camera.place(_eyeTmp, _tgtTmp, f.heading);

        if (k >= 1) {
            app.flight = null;
            sm.change("playing");
            // 从选关飞入的落位瞬间才弹标题：飞行途中弹会被镜头运动切碎
            showLevelTitle(app.level);
        }
    }

    // ---------------- 绘制 ----------------
    /**
     * 幻影地板与移动地板的地块。
     * 关卡和编辑器预览都要画，所以抽出来共用：两个 track 的地块结构完全一样。
     * 「灭」的时候整块沉下去——看得见的和踩得到的永远是同一个状态。
     */
    function pushTileItems(dyn, track, ec) {
        const pf = track.phantomFloors;
        for (let i = 0; i < pf.length; i++) {
            const f = pf[i];
            const cx = (f.base.x0 + f.base.x1) / 2;
            const cz = (f.base.z0 + f.base.z1) / 2;
            const w = f.base.x1 - f.base.x0, d = f.base.z1 - f.base.z0;
            dyn.push({
                mesh: getTileMesh(w, d, ec), model: translate(cx, -0.55 * f.sink, cz),
                pulse: f.up ? 0.15 * (1 - f.warn) : -1.5, castShadow: false
            });
        }
        const sf = track.slideFloors;
        for (let i = 0; i < sf.length; i++) {
            const f = sf[i];
            const cx = (f.base.x0 + f.base.x1) / 2 + f.ax * f.cur;
            const cz = (f.base.z0 + f.base.z1) / 2 + f.az * f.cur;
            const w = f.base.x1 - f.base.x0, d = f.base.z1 - f.base.z0;
            dyn.push({
                mesh: getTileMesh(w, d, ec), model: translate(cx, 0, cz),
                pulse: 0.2, castShadow: false
            });
        }
    }

    function buildDrawItems() {
        const dyn = [];

        // 选关态只画入口物：石台 + 三座碑 + 悬浮标志
        if (sm.is("select")) {
            levelSelect.collectDrawItems(dyn, app.time);
            app.dynamicItems = dyn;
            app.casters = [];
            return;
        }

        // 编辑器态画预览 track，不画球、不画 HUD 相关的东西
        if (sm.is("editor")) {
            editor.collectDrawItems(dyn);
            if (editor.track) {
                pushTileItems(dyn, editor.track,
                    (editor.level && editor.level.edgeColor) || theme.edgeColor);
            }
            app.dynamicItems = dyn;
            app.casters = [];
            return;
        }

        // 商店态画的是一条会流动的跑道和跑在上面那颗球。
        // 球的 mesh 和贴图与关卡里同一份，所以「换装预览」是即时的，不会有两套模型对不上
        if (sm.is("shop")) {
            shop.collectDrawItems(dyn, app.time, ballMesh, ballTexture, app.trackTex);
            // 跑道上的拖尾粒子也要在这里画，否则选了「滚动特效」只看到球在飘
            effects.collectDrawItems(dyn);
            app.dynamicItems = dyn;
            const sc = [];
            for (let i = 0; i < dyn.length; i++) if (dyn[i].castShadow) sc.push(dyn[i]);
            app.casters = sc;
            return;
        }

        const bp = app.ball ? app.ball.pos : [0, 0, 0];

        if (app.endless && app.track) {
            // 无尽模式：每块一个 mesh、一个世界矩阵。块数固定（4 前 + 1 后 + 1 兜底），
            // 回收的块换上新几何继续用，所以这里的绘制项数量不随里程增长。
            const lift = app.buildLift ? translate(0, app.buildLift, 0) : null;
            const cs = app.track.chunks;
            for (let i = 0; i < cs.length; i++) {
                const m = lift ? mult(lift, cs[i].world) : cs[i].world;
                dyn.push({
                    mesh: cs[i].mesh,
                    model: m,
                    pulse: 0,
                    castShadow: false,
                    // 无尽模式的块也是跑道，材质贴图要一起传下去
                    texture: app.trackTex || undefined,
                    textureScale: 0.5,
                    textureTopOnly: true
                });
                // 块自带的旁生结构：顶点烘在块内坐标系，跟块共用同一个世界矩阵
                if (cs[i].decor) {
                    dyn.push({ mesh: cs[i].decor, model: m, pulse: 0, castShadow: false });
                }
            }
        } else if (app.staticItems.length) {
            // 生成动画：整条跑道跟着抬起/落下。旁生结构也得一起抬，
            // 否则跑道从下方升上来的时候，碎石和光轨已经先悬在那儿了。
            const liftM = app.buildLift ? translate(0, app.buildLift, 0) : mat4();
            for (let i = 0; i < app.staticItems.length; i++) app.staticItems[i].model = liftM;
        }

        if (app.ballVisible && app.ball) {
            const T = translate(bp[0], bp[1], bp[2]);
            // 滚动轴要跟着朝向一起转：直道的轴是世界 X 轴，右转 90° 之后就变成世界 Z 轴。
            // 轴固定成 X 的话，拐过弯球是绕着自己的左右轴在转，看起来像往侧后方滚。
            // 轴取 forward × up：heading=0 时为 (1,0,0)，heading=π/2 时为 (0,0,1)。
            const h = app.ball.heading;
            const R = rotate(app.ball.rollAngle * 180 / Math.PI, Math.cos(h), 0, Math.sin(h));
            dyn.push({ mesh: ballMesh, model: mult(T, R), pulse: 0, castShadow: true, texture: ballTexture });
        }

        if (app.track) {
            const list = app.track.pickups;
            for (let i = 0; i < list.length; i++) {
                const pk = list[i];
                if (pk.taken) continue;
                const dx = pk.x - bp[0], dz = pk.z - bp[2];
                if (dx * dx + dz * dz > 42 * 42) continue;
                const bob = Math.sin(app.time * 2.2 + i * 1.7) * (pk.core ? 0.14 : 0.09);
                const T = translate(pk.x, pk.y + bob, pk.z);
                const R = rotate(app.time * (pk.core ? 110 : 70) + i * 37, 0, 1, 0);
                // 星核放大到 1.5 倍：远看就能和普通碎片区分开
                const M = pk.core ? mult(T, mult(scale(1.5, 1.5, 1.5), R)) : mult(T, R);
                dyn.push({ mesh: pickupMesh, model: M, pulse: pk.core ? 0.55 : 0.35, castShadow: false });
            }
        }

        if (app.track) {
            pushTileItems(dyn, app.track, app.edgeColor || theme.edgeColor);
        }

        if (app.obstacles) {
            const obBase = dyn.length;
            app.obstacles.collectDrawItems(dyn);
            applyBuildLift(dyn, obBase);
        }
        effects.collectDrawItems(dyn);
        app.dynamicItems = dyn;

        const casters = [];
        for (let i = 0; i < dyn.length; i++) if (dyn[i].castShadow) casters.push(dyn[i]);
        app.casters = casters;
    }

    function render() {
        RS.GL.resizeCanvas(gl, canvas, cfg.render.maxPixelRatio);
        camera.compute(canvas.clientWidth, canvas.clientHeight);

        buildDrawItems();

        const focus = app.ball
            ? new Float32Array([app.ball.pos[0], app.ball.pos[1], app.ball.pos[2]])
            : new Float32Array([0, 2.0, 0]);
        const lightMat = renderer.beginFrame({ shadowFocus: focus });

        renderer.renderShadowPass(app.casters, focus, lightMat);
        renderer.renderMainPass({
            camera: camera,
            staticItems: app.staticItems,
            dynamicItems: app.dynamicItems,
            time: app.time,
            shadowEnabled: app.casters.length > 0
        });

        // 名牌要等 camera.compute 之后才有正确的 viewProj，所以放在最后
        if (sm.is("select")) {
            levelSelect.updateLabels(camera, canvas.clientWidth, canvas.clientHeight);
        }
        // 调试读数：实际提交了多少次绘制、被视锥剔掉多少项
        window.__draws = renderer.itemsDrawn;
        window.__culled = renderer.itemsCulled;
    }

    // ---------------- 主循环 ----------------
    let lastTime = 0;
    function frame(now) {
        if (!lastTime) lastTime = now;
        let dt = (now - lastTime) / 1000;
        lastTime = now;
        // 切标签页回来时 dt 可能是好几秒，必须钳位，否则球会一帧穿过所有障碍
        dt = Math.min(dt, 1 / 30);
        // 调试用：?freeze=1 冻住时间轴。ff 只能同步快进到某一刻，
        // 之后页面还会继续跑真实帧，想停在曲线中段就必须把 dt 掐掉
        if (app.frozen) dt = 0;

        app.time += dt;
        sm.update(dt);
        // 粒子统一在这里推进。以前只在「死亡演出」里更新，
        // 结果吃收集物时炸开的那几颗会冻在原地，一路钉在跑道上不消失
        effects.update(dt);
        hud.update(dt);
        render();

        requestAnimationFrame(frame);
    }

    // ---------------- 输入 ----------------
    // 选关态下鼠标悬停/点击走这里：每帧把屏幕坐标换算成射线，命中哪座碑就亮哪座。
    let hoverHit = -1;
    let pointerX = -1, pointerY = -1;
    let pointerIn = false;

    function toNdc(clientX, clientY, out) {
        const r = canvas.getBoundingClientRect();
        out[0] = ((clientX - r.left) / Math.max(1, r.width)) * 2 - 1;
        out[1] = 1 - ((clientY - r.top) / Math.max(1, r.height)) * 2;
        return out;
    }

    const _ndc = new Float32Array(2);

    function refreshHover() {
        if (!sm.is("select") || !pointerIn) { hoverHit = -1; return; }
        toNdc(pointerX, pointerY, _ndc);
        const prev = hoverHit;
        hoverHit = levelSelect.pick(camera, _ndc[0], _ndc[1]);
        if (hoverHit >= 0 && hoverHit !== prev) sfx.ui("hover");
        canvas.style.cursor = hoverHit >= 0 ? "pointer" : "default";
    }

    function onPointerMove(e) {
        pointerX = e.clientX;
        pointerY = e.clientY;
        pointerIn = true;
        refreshHover();
    }

    function onPointerLeave() {
        pointerIn = false;
        hoverHit = -1;
        canvas.style.cursor = "default";
    }

    function onCanvasClick(e) {
        if (!sm.is("select")) return;
        ensureAudio();
        toNdc(e.clientX, e.clientY, _ndc);
        const hit = levelSelect.pick(camera, _ndc[0], _ndc[1]);
        if (hit >= 0) {
            sfx.ui("pick");
            enterLevel(levelSelect.entries[hit]);
        }
    }

    /** 键盘直选：1 教学关、2 正式关、3 编辑关卡、4 无尽模式，答辩现场用触控板不方便时的兜底。 */
    function selectByIndex(i) {
        if (!sm.is("select")) return;
        const e = levelSelect.entries[i];
        if (e) enterLevel(e);
    }

    /**
     * 无尽模式入口：选关页走第四座碑（和另外三座同一套飞入），
     * 结算页与暂停页里按 4 直接重开一局。
     */
    function startEndless() {
        if (sm.is("select")) {
            selectByIndex(3);
        } else if (sm.is("result") || sm.is("paused")) {
            startLevel(RS.Levels.endless);
        }
    }

    function onKeyDown(e) {
        // 焦点在输入框里时，键盘事件归输入框：不拦的话 A / D 会被当成移动键，
        // 而且下面的 preventDefault 会把字母吞掉，编辑器里连名字都打不出来
        const tag = e.target && e.target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
            if (e.code === "Escape") e.target.blur();
            return;
        }

        // 浏览器的自动播放策略要求音频上下文在用户手势里创建，顺手在这里做；
        // 之后再按键只是把可能被挂起的上下文唤醒，成本可以忽略
        ensureAudio();

        // 编辑器里的快捷键要先拦，否则 A/D 会被当成移动键吃掉
        if (sm.is("editor")) {
            if (e.code === "Escape") { sm.change("select"); return; }
            if (e.altKey && (e.code === "ArrowLeft" || e.code === "ArrowRight")) {
                const n = editor.level ? editor.level.patterns.length : 0;
                if (n > 0) {
                    const d = e.code === "ArrowLeft" ? -1 : 1;
                    editor._select((editor.sel + d + n) % n);
                }
                e.preventDefault();
                return;
            }
        }

        // 商店的键位同样先拦：这里的左右是「换商品」，不是「移动球」
        if (sm.is("shop")) {
            switch (e.code) {
                case "ArrowUp":
                case "ArrowLeft":
                    shopUi.move(-1);
                    e.preventDefault();
                    return;
                case "ArrowDown":
                case "ArrowRight":
                    shopUi.move(1);
                    e.preventDefault();
                    return;
                case "Enter":
                case "Space":
                    shopUi.activate();
                    e.preventDefault();
                    return;
                case "Tab":
                    shopUi.nextCat();
                    e.preventDefault();
                    return;
                case "Escape":
                    sm.change("select");
                    return;
            }
            return;
        }

        switch (e.code) {
            case "KeyA":
            case "ArrowLeft":
                app.input.left = true;
                e.preventDefault();
                break;
            case "KeyD":
            case "ArrowRight":
                app.input.right = true;
                e.preventDefault();
                break;
            case "Escape":
                // 选关页里 Esc 是「退一层」：在五章里就回主菜单，在主菜单就什么也不做
                if (sm.is("select")) {
                    if (app.chapterOpen) closeChapter();
                } else if (sm.is("revive")) {
                    // 复活浮层里 Esc = 放弃：这时候按「暂停」没有意义
                    sm.change("result");
                } else {
                    sm.handle("pause");
                }
                break;
            case "KeyR":
                sm.handle("restart");
                break;
            case "KeyG":
                app.god = !app.god;
                hud.setGod(app.god);
                break;
            case "KeyM":
                hud.setSound(sfx.toggleMute());
                break;
            case "KeyN":
                // 音乐单独一个键：演示时经常是「留音乐、去音效」或者反过来
                if (music) hud.setMusic(music.toggleMute());
                break;
            case "KeyK": {
                // 临时预览：在全部球皮之间循环。商店做好后这条会变成「只切已购买」，
                // 保留 K 键是因为答辩时要现场演示不同皮肤，进商店点太慢
                const list = RS.Skins.ball;
                let idx = 0;
                for (let i = 0; i < list.length; i++) {
                    if (list[i].id === ballSkinId) idx = i;
                }
                applyBallSkin(list[(idx + 1) % list.length].id);
                break;
            }
            case "Digit1":
            case "Numpad1":
                selectByIndex(0);
                break;
            case "Digit2":
            case "Numpad2":
                selectByIndex(1);
                break;
            case "Digit3":
            case "Numpad3":
                selectByIndex(2);
                break;
            case "Digit4":
            case "Numpad4":
                startEndless();
                break;
            case "Digit5":
            case "Numpad5":
                if (sm.is("select")) selectByIndex(4);
                break;
            case "Enter":
                if (sm.is("select")) selectByIndex(0);
                else if (sm.is("result")) sm.handle("restart");
                else if (sm.is("revive")) doRevive();
                break;
            case "Space":
                // 跑酷时手就在方向键上，按 Esc 得挪手；空格既能暂停也能继续
                if (sm.is("playing") || sm.is("paused")) {
                    sm.handle("pause");
                    e.preventDefault();
                } else if (sm.is("select")) {
                    selectByIndex(0);
                } else if (sm.is("result")) {
                    sm.handle("restart");
                } else if (sm.is("revive")) {
                    // 复活浮层里空格 = 复活（跟「空格是确认/推进」的直觉一致）
                    doRevive();
                    e.preventDefault();
                }
                break;
        }
    }

    function onKeyUp(e) {
        switch (e.code) {
            case "KeyA":
            case "ArrowLeft":
                app.input.left = false;
                break;
            case "KeyD":
            case "ArrowRight":
                app.input.right = false;
                break;
        }
    }

    // 失去焦点时松开所有按键，否则切出去再回来球会一直往一个方向跑
    function onBlur() {
        app.input.left = false;
        app.input.right = false;
        if (sm.is("playing")) sm.change("paused");
    }

    // ---------------- 启动 ----------------
    function boot() {
        gl = RS.GL.createContext(canvas);
        renderer = new RS.Renderer(gl, cfg.render);
        camera = new RS.Camera(cfg.camera);
        effects = new RS.Effects(gl, theme);
        sfx = new RS.Sfx();
        music = new RS.Music();
        levelSelect = new RS.LevelSelect(gl, theme, RS.Levels);
        shop = new RS.Shop(gl, theme);
        shopUi = new RS.ShopUi({
            // 选中即预览：展台立刻换成这一件，但不动存档
            onPreview: function (kind, id) {
                if (kind === "ball") applyBallSkin(id);
                else if (kind === "trail") applyTrail(id);
                else if (kind === "edge") shop.setEdge(edgePreviewColor(id));
                else if (kind === "track") applyTrack(id);
            },
            // 装备才写存档
            onEquip: function (kind, id) {
                if (kind === "ball") applyBallSkin(id);
                else if (kind === "trail") applyTrail(id);
                else if (kind === "edge") shop.setEdge(edgePreviewColor(id));
                else if (kind === "track") applyTrack(id);
            },
            onPaid: function () {
                if (sfx) { ensureAudio(); sfx.ui("pick"); }
            },
            // 演示补给：答辩现场不可能先跑三局攒币，给一个明确的加币入口
            onGrant: function () {
                RS.Profile.addCoins(cfg.shop.grantCoins);
                shopUi.refresh();
                if (sfx) { ensureAudio(); sfx.finish(); }
            },
            onClose: function () { sm.change("select"); }
        });
        editor = new RS.Editor(gl, theme, {
            // 编辑器要能换天光：自制关卡的外观（五章之一）决定雾、环境光、天空。
            // applyAtmosphere 是这一层的私有函数，所以用钩子递进去
            atmo: applyAtmosphere,
            exit: function () { sm.change("select"); },
            play: function (def) {
                editor.close();
                startLevel(def);
            }
        });

        applyBallSkin(RS.Profile.equipped("ball"));
        applyTrail(RS.Profile.equipped("trail"));
        applyTrack(RS.Profile.equipped("track"));

        pickupMesh = makeMesh(function (b) {
            b.add(RS.Geometry.octahedron(0.2), mat4(), { color: theme.collectible, emissive: 1 });
        });

        window.addEventListener("keydown", onKeyDown);
        window.addEventListener("keyup", onKeyUp);
        window.addEventListener("blur", onBlur);
        canvas.addEventListener("mousemove", onPointerMove);
        canvas.addEventListener("mouseleave", onPointerLeave);
        canvas.addEventListener("click", onCanvasClick);

        // 章节页的「← 返回主菜单」：鼠标直接点，不用记 Esc
        const backBtn = document.getElementById("chapter-back");
        if (backBtn) {
            backBtn.addEventListener("click", function () {
                if (sm.is("select") && app.chapterOpen) {
                    ensureAudio();
                    sfx.ui("pick");
                    closeChapter();
                }
            });
        }

        // 先摆好选关镜头，再把状态机切到 select——unloadLevel 里会读 camera 之外的状态，
        // 顺序反过来的话第一帧会画一个没有相机的空场景。
        levelSelect.placeCamera(camera, 0);
        sm.change("select");
        requestAnimationFrame(frame);

        // 调试句柄：控制台里可以直接读 __game.ball.dist 之类的状态
        window.__game = app;
        window.__editor = editor;
        window.__cam = camera;
        window.__sfx = sfx;
        window.__music = music;
        window.__fx = effects;
        window.__shop = shop;

        // 调试入口：?level=tutorial&ff=6 可以直接从某一关开始并快进 N 秒，
        // 用来拍截图或复现某个位置的问题，不影响正常游玩。
        const params = new URLSearchParams(location.search);
        if (params.get("god") === "1") {
            app.god = true;
            hud.setGod(true);
        }
        if (params.get("freeze") === "1") app.frozen = true;
        // ?nocull=1 关掉视锥裁剪，用来拍「裁 / 不裁」的对比截图
        if (params.get("nocull") === "1") renderer.cullEnabled = false;
        const hv = params.get("hover");
        if (hv !== null) levelSelect.debugHover = parseInt(hv, 10) || 0;
        const lvName = params.get("level");
        // ?edge=<id> 临时穿上某件光边，只改内存不写存档。
        // 光边决定整条跑道的边条颜色（要重建网格），必须在装关之前生效，
        // 所以不能像 skin/trail/track 那样放到最后统一应用。
        const edgeParam = params.get("edge");
        if (edgeParam && RS.Skins.get("edge", edgeParam)) {
            const d = RS.Profile.data;
            if (d.owned.edge.indexOf(edgeParam) < 0) d.owned.edge.push(edgeParam);
            d.equipped.edge = edgeParam;
        }
        // ?enter=N 从选关点进第 N 座碑，走的是真实的飞入流程（含 1.5 秒曲线）
        const enterIdx = params.get("enter");
        if (params.get("editor") === "1") {
            sm.change("editor");
        } else if (params.get("shop") === "1") {
            sm.change("shop");
        } else if (enterIdx !== null) {
            // ?enter=1 进的是「正式关」那道章节门，再带 ?lv=3 就直接飞进第三章，
            // 调试某一章时不用先点两次碑
            const ent = levelSelect.entries[parseInt(enterIdx, 10) || 0];
            const lvParam = parseInt(params.get("lv") || "0", 10);
            if (ent && ent.kind === "chapter" && lvParam > 0) {
                openChapter();
                enterLevel(levelSelect.entries[lvParam - 1]);
            } else {
                enterLevel(ent);
            }
        } else if (lvName && RS.Levels[lvName]) {
            startLevel(RS.Levels[lvName]);
            // ?at=188&x=-2 直接把球放到某个距离、某个横向偏移上，不用跑过去就能查某一段
            const at = parseFloat(params.get("at") || "0");
            if (at > 0) {
                // 无尽模式的跑道是按球的位置流式生成的，先把链铺到那个里程再放球
                if (app.endless) app.track.stream(at);
                app.ball.reset(at, parseFloat(params.get("x") || "0"));
                camera.snapTo(app.ball.pos, app.ball.heading);
            }
            // ?t=1.6 把动画时钟拨到某一时刻（选关/商店的镜头摆动用它）。
            // 注意动态障碍已经不吃墙上时间了：它的相位跟着里程走，
            // 想查「周期性的东西正好变到另一相」要用 ?at=<米> 把球放过去。
            const t0 = parseFloat(params.get("t") || "0");
            if (t0 > 0) app.time = t0;
        }

        // 统一快进：选关态用它看镜头摆到不同相位，飞入态用它停在曲线中段
        const ff = Math.min(60, parseFloat(params.get("ff") || "0"));
        if (ff > 0) {
            const step = 1 / 60;
            for (let t = 0; t < ff; t += step) {
                app.time += step;      // 快进时时间也要走，否则选关镜头会停在第一帧
                sm.update(step);
                // 粒子同样要按快进推进，不然六秒的尾巴会一次性堆在池子里
                effects.update(step);
            }
        }

        // 皮肤与拖尾的调试参数放在最后应用：它们要覆盖「按存档装备」的那一套，
        // 放在 startLevel 之前就会被 loadLevel 重新挂的装备盖回去
        const skinParam = params.get("skin");
        if (skinParam && RS.Skins.get("ball", skinParam)) applyBallSkin(skinParam);
        const trailParam = params.get("trail");
        if (trailParam && RS.Skins.get("trail", trailParam)) applyTrail(trailParam);
        const trackParam = params.get("track");
        if (trackParam && RS.Skins.get("track", trackParam)) applyTrack(trackParam);
    }

    try {
        boot();
    } catch (err) {
        console.error(err);
        document.getElementById("overlay").classList.add("visible");
        document.getElementById("overlay-body").innerHTML =
            "<h1>启动失败</h1><p>" + String(err && err.message ? err.message : err) + "</p>";
    }

})(window.RS = window.RS || {});
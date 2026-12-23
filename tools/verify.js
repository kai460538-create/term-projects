// verify.js —— 用 CDP 驱动无头 Chrome 做实测
//
// 用法：node tools/verify.js "<查询串>" <输出png> [等待毫秒]
//   例：node tools/verify.js "?level=tutorial&ff=16.5" docs/shot.png 2500
//
// 相比 `chrome --screenshot` 的好处：
//   1. 能等真实的动画帧（不依赖 virtual-time 的近似）；
//   2. 能拿到 console 输出与未捕获异常；
//   3. 能读页面里的状态（window.__game）。

"use strict";

const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const CDP_PORT = 9333;
const BASE = "http://127.0.0.1:8130/index.html";

const query = process.argv[2] || "";
const outFile = process.argv[3] || path.join(__dirname, "..", "docs", "verify.png");
const waitMs = parseInt(process.argv[4] || "2500", 10);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(p) {
    return new Promise((resolve, reject) => {
        http.get({ host: "127.0.0.1", port: CDP_PORT, path: p }, (res) => {
            let d = "";
            res.on("data", (c) => (d += c));
            res.on("end", () => resolve(JSON.parse(d)));
        }).on("error", reject);
    });
}

async function main() {
    const profile = path.join(os.tmpdir(), "rs_verify_" + Date.now());
    const chrome = spawn(CHROME, [
        "--headless=new",
        "--enable-unsafe-swiftshader",
        "--use-angle=swiftshader",
        "--hide-scrollbars",
        "--window-size=1440,900",
        "--remote-debugging-port=" + CDP_PORT,
        "--user-data-dir=" + profile,
        "about:blank"
    ]);

    let target = null;
    for (let i = 0; i < 40; i++) {
        await sleep(250);
        try {
            const list = await getJson("/json/list");
            target = list.find((t) => t.type === "page");
            if (target) break;
        } catch (e) { /* 还没起来 */ }
    }
    if (!target) throw new Error("无法连接 Chrome 调试端口");

    const ws = new WebSocket(target.webSocketDebuggerUrl);
    const pending = new Map();
    const logs = [];
    let msgId = 0;

    await new Promise((r) => (ws.onopen = r));

    ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && pending.has(msg.id)) {
            pending.get(msg.id)(msg);
            pending.delete(msg.id);
            return;
        }
        if (msg.method === "Runtime.consoleAPICalled") {
            const args = (msg.params.args || []).map((a) =>
                a.value !== undefined ? a.value : (a.description || a.type));
            logs.push("[" + msg.params.type + "] " + args.join(" "));
        }
        if (msg.method === "Runtime.exceptionThrown") {
            const d = msg.params.exceptionDetails;
            logs.push("[exception] " + (d.exception && d.exception.description || d.text));
        }
        if (msg.method === "Log.entryAdded") {
            const e = msg.params.entry;
            if (e.level === "error") logs.push("[log.error] " + e.text);
        }
    };

    function send(method, params) {
        return new Promise((resolve) => {
            const id = ++msgId;
            pending.set(id, resolve);
            ws.send(JSON.stringify({ id, method, params: params || {} }));
        });
    }

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Log.enable");
    await send("Page.navigate", { url: BASE + query });
    await sleep(waitMs);

    const state = await send("Runtime.evaluate", {
        expression: `(function(){
            var g = window.__game;
            return JSON.stringify({
                title: document.title,
                err: (document.getElementById('errbox')||{}).textContent || '',
                hasGame: !!g,
                dist: g && g.ball ? +g.ball.dist.toFixed(2) : null,
                bx: g && g.ball ? +g.ball.x.toFixed(2) : null,
                y: g && g.ball ? +g.ball.y.toFixed(2) : null,
                grounded: g && g.ball ? g.ball.grounded : null,
                boost: g && g.ball ? +g.ball.boostT.toFixed(2) : null,
                state: g && g.__state ? g.__state : null,
                zones: g && g.track ? g.track.zones.length : null,
                deaths: g ? g.deaths : null,
                score: g ? g.coinsRun : null,
                total: g && g.track ? +g.track.totalLength.toFixed(1) : null,
                seg: g && g.track ? g.track.segments.length : null,
                verts: g && g.track && g.track.mesh ? g.track.mesh.vertexCount : null,
                draws: window.__draws || null,
                terr: g && g.track ? (function(){
                    var a = g.track.slideFloors.map(function(f){
                        return "滑[" + f.base.x0.toFixed(1) + "," + f.base.x1.toFixed(1) + "]z["
                             + f.base.z0.toFixed(1) + "," + f.base.z1.toFixed(1) + "] cur=" + f.cur.toFixed(2);
                    });
                    var b = g.track.phantomFloors.slice(0, 3).map(function(f){
                        return "幻[" + f.base.x0.toFixed(1) + "," + f.base.x1.toFixed(1) + "]z["
                             + f.base.z0.toFixed(1) + "," + f.base.z1.toFixed(1) + "] up=" + f.up;
                    });
                    return a.concat(b).join(" | ");
                })() : null,
                segList: g && g.track ? g.track.segments.map(function(s){
                    return s.id + ":" + s.startDist.toFixed(0);
                }).join(" ") : null,
                floor: (function(){
                    // 沿前进方向每 0.5 米采样一次「脚下有没有板」，用来核对缺口位置
                    if (!g || !g.track) return null;
                    // 无尽模式是流式生成，totalLength 是 Infinity：直接跳采样，否则这个循环永不结束
                    var total = g.track.totalLength;
                    if (!isFinite(total)) return "(无尽模式跳过采样)";
                    var out = [], on = null, start = 0;
                    var p = new Float32Array(3);
                    for (var d = 0; d <= total; d += 0.5) {
                        g.track.positionAt(d, 0, p);
                        var f = g.track.isOnFloor(p[0], p[2]);
                        if (on === null) { on = f; start = d; }
                        else if (f !== on) { out.push((on ? "地" : "空") + start.toFixed(1) + "-" + d.toFixed(1)); on = f; start = d; }
                    }
                    out.push((on ? "地" : "空") + start.toFixed(1) + "-" + total.toFixed(1));
                    return out.filter(function(s){ return s[0] === "空"; }).join(" ");
                })()
            });
        })()`,
        returnByValue: true
    });

    await sleep(120);
    const shot = await send("Page.captureScreenshot", { format: "png" });
    if (shot.result && shot.result.data) {
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        fs.writeFileSync(outFile, Buffer.from(shot.result.data, "base64"));
    }

    console.log("STATE " + (state.result && state.result.result ? state.result.result.value : "n/a"));
    console.log("LOGS\n" + (logs.length ? logs.join("\n") : "(空)"));

    ws.close();
    chrome.kill();
    await sleep(300);
}

main().catch((e) => {
    console.error("verify 失败:", e && e.message ? e.message : e);
    process.exit(1);
});
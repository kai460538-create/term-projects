// music.js —— 背景音乐的实测与离线试听
//
// 用法：
//   node tools/music.js test                    # 跑一遍状态断言（换曲 / N 键 / 拍子推进 / 五章 / 无尽提速 / 不长泄漏）
//   node tools/music.js render <preset> <秒> <输出wav> [bpm偏移]
//      例：node tools/music.js render home 30 docs/music_home.wav
//          node tools/music.js render endless 24 docs/music_endless_late.wav 20
//
// 与 verify.js 的区别：这里要发真正的键盘事件（AudioContext 只有在用户手势里才能起来），
// 所以走 CDP 的 Input.dispatchKeyEvent，而不是在 eval 里假装按了一下。
// 无头没有声卡，靠 --autoplay-policy 让上下文直接跑起来（去掉这条会一直挂着，判断不了拍子）。

"use strict";

const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const CDP_PORT = 9334;
const BASE = "http://127.0.0.1:8130/index.html";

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
    const mode = process.argv[2] || "test";
    const profile = path.join(os.tmpdir(), "rs_music_" + Date.now());
    const chrome = spawn(CHROME, [
        "--headless=new",
        "--enable-unsafe-swiftshader",
        "--use-angle=swiftshader",
        "--hide-scrollbars",
        "--window-size=1440,900",
        "--autoplay-policy=no-user-gesture-required",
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
    let msgId = 0;
    const logs = [];

    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && pending.has(msg.id)) {
            pending.get(msg.id)(msg);
            pending.delete(msg.id);
            return;
        }
        if (msg.method === "Runtime.exceptionThrown") {
            const d = msg.params.exceptionDetails;
            logs.push("[exception] " + (d.exception && d.exception.description || d.text));
        }
    };

    const send = (method, params) => new Promise((resolve) => {
        const id = ++msgId;
        pending.set(id, resolve);
        ws.send(JSON.stringify({ id, method, params: params || {} }));
    });

    const evaluate = async (expression) => {
        const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
        if (r.result && r.result.exceptionDetails) {
            throw new Error("eval 异常: " + JSON.stringify(r.result.exceptionDetails.exception));
        }
        return r.result.result.value;
    };

    /** 真按一下键：既解锁音频，也走一遍真实的键盘处理。 */
    const press = async (code, key) => {
        await send("Input.dispatchKeyEvent", { type: "keyDown", code: code, key: key, windowsVirtualKeyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 16 });
        await send("Input.dispatchKeyEvent", { type: "keyUp", code: code, key: key });
    };

    await send("Page.enable");
    await send("Runtime.enable");

    if (mode === "render") {
        const preset = process.argv[3] || "home";
        const seconds = Number(process.argv[4] || 30);
        const out = process.argv[5] || path.join(__dirname, "..", "docs", "music.wav");
        const bpmAdd = Number(process.argv[6] || 0);

        await send("Page.navigate", { url: BASE + "?freeze=1" });
        await sleep(2600);
        const len = await evaluate("window.__music.renderToB64('" + preset + "', " + seconds + ", 22050, " + bpmAdd + ")");
        let b64 = "";
        const CHUNK = 300000;
        for (let i = 0; i < len; i += CHUNK) {
            b64 += await evaluate("window.__wavB64.slice(" + i + "," + (i + CHUNK) + ")");
        }
        const buf = Buffer.from(b64, "base64");
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, buf);
        console.log("RENDER " + preset + " " + seconds + "s bpm+" + bpmAdd + " → " + out +
            " (" + Math.round(buf.length / 1024) + " KB, b64=" + len + ")");
    } else {
        const st = async (tag) => {
            console.log(tag + ": " + await evaluate("JSON.stringify(window.__music.state())"));
        };
        const clickOverlay = async (idx) => evaluate(
            "(function(){var b=document.querySelectorAll('#overlay-actions button');" +
            "if(!b[" + idx + "]) return 'no-button'; b[" + idx + "].click(); return b.length;})()");

        // A. 主页：第一次按键后应当起来「静海」（72 bpm，没有鼓）
        await send("Page.navigate", { url: BASE });
        await sleep(2400);
        await st("A1 主菜单未按键");
        await press("ShiftLeft", "Shift");
        await sleep(2600);
        await st("A2 按键后（应 home / running / bus>0）");

        // B. 进教学关：应换成「启程」（96 bpm，有底鼓）
        await send("Page.navigate", { url: BASE + "?level=tutorial&freeze=1" });
        await sleep(2400);
        await press("ShiftLeft", "Shift");
        await sleep(2600);
        await st("B1 教学关（应 tutorial / 96）");
        await sleep(2000);
        await st("B2 再等 2 秒（step 应继续涨、live 有界）");

        // C. N 键只管音乐
        await press("KeyN", "n");
        await sleep(500);
        await st("C1 按 N（muted 应 true、out 归零）");
        await press("KeyN", "n");
        await sleep(500);
        await st("C2 再按 N（恢复）");

        // D. 暂停 → 结算 → 回选关：音乐该切回主页那首，且不再压着
        await press("Escape", "Escape");
        await sleep(900);
        await st("D1 暂停（duck 应 0.34）");
        await clickOverlay(2);
        await sleep(900);
        await st("D2 结算页");
        await clickOverlay(1);
        await sleep(2000);
        await st("D3 回选关（应 home / duck 回 1）");

        // F. 五章各自的曲子：每章 bpm 不同，id 要跟着关卡走
        const chapters = ["main1", "main2", "main3", "main4", "main5"];
        for (let i = 0; i < chapters.length; i++) {
            await send("Page.navigate", { url: BASE + "?level=" + chapters[i] + "&freeze=1" });
            await sleep(2200);
            await press("ShiftLeft", "Shift");
            await sleep(2600);
            await st("F" + (i + 1) + " " + chapters[i]);
        }

        // G. 无尽：里程走起来速度该往上抬，封顶 +20
        await send("Page.navigate", { url: BASE + "?level=endless&freeze=1" });
        await sleep(2400);
        await press("ShiftLeft", "Shift");
        await sleep(2600);
        await st("G1 无尽起点（应 endless / 120）");
        await evaluate("window.__game.ball.dist = 660");
        await sleep(600);
        await st("G2 推到 660 米（bpmAdd 应封顶 20 → 140）");
        // 重开一局走的是 startLevel，速度偏移应该被清掉
        await press("KeyR", "r");
        await sleep(1000);
        await st("G3 按 R 重开（bpmAdd 应回 0 → 120）");
        console.log("G3 现场 " + await evaluate(
            "JSON.stringify({dist:+window.__game.ball.dist.toFixed(1),deaths:window.__game.deaths," +
            "dying:+window.__game.dyingTimer.toFixed(2)})"));

        // H. 商店：换成慢下来的那首（84 bpm，没有鼓）
        await send("Page.navigate", { url: BASE + "?shop=1" });
        await sleep(2400);
        await press("ShiftLeft", "Shift");
        await sleep(2600);
        await st("H1 商店（应 shop / 84）");

        // I. 真实进场路径：主菜单点碑 → 镜头飞入。
        // 这条路走 enterLevel/loadLevel，不经过 startLevel——之前换曲写在 startLevel 里，
        // 于是所有关卡都放着主页那首。这一段就是防止那个漏点复发。
        const viaFlight = ["?enter=1&lv=1", "?enter=1&lv=2", "?enter=1&lv=3",
            "?enter=1&lv=4", "?enter=1&lv=5", "?enter=3"];
        for (let i = 0; i < viaFlight.length; i++) {
            await send("Page.navigate", { url: BASE + viaFlight[i] });
            await sleep(1200);
            await press("ShiftLeft", "Shift");
            await sleep(3600);
            await st("I" + (i + 1) + " 飞入 " + viaFlight[i]);
        }

        // E. 静置：live 节点数不应一路上涨
        await sleep(8000);
        await st("E1 静置（live 应有界）");
    }

    if (logs.length) console.log("LOGS\n" + logs.join("\n"));
    ws.close();
    chrome.kill();
    await sleep(300);
}

main().catch((e) => {
    console.error("music 测试失败:", e && e.message ? e.message : e);
    process.exit(1);
});

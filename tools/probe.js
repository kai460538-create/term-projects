// probe.js —— 临时调试：打开页面并执行一段表达式，打印结果。
// 用法：node tools/probe.js "?editor=1&freeze=1" "<表达式>"
const { spawn } = require("child_process");
const http = require("http");
const os = require("os");
const path = require("path");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) =>
  new Promise((res, rej) => {
    http
      .get({ host: "127.0.0.1", port: 9333, path: p }, (r) => {
        let d = "";
        r.on("data", (c) => (d += c));
        r.on("end", () => res(JSON.parse(d)));
      })
      .on("error", rej);
  });

(async () => {
  const query = process.argv[2] || "";
  const expr = process.argv[3] || "document.title";
  const profile = path.join(os.tmpdir(), "probe_" + Date.now());
  const ch = spawn(CHROME, [
    "--headless=new",
    "--enable-unsafe-swiftshader",
    "--use-angle=swiftshader",
    "--window-size=1440,900",
    "--remote-debugging-port=9333",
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
    } catch (e) {
      /* Chrome 还没起来 */
    }
  }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  let id = 0;
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
  };
  const send = (method, params) =>
    new Promise((r) => {
      const i = ++id;
      pending.set(i, r);
      ws.send(JSON.stringify({ id: i, method, params: params || {} }));
    });

  await send("Page.enable");
  await send("Runtime.enable");
  // 以 / 开头时当作站点内的独立页面（例如 /tools/skins.html），
  // 否则按「index.html + 查询串」处理
  const url = query.startsWith("/")
    ? "http://127.0.0.1:8130" + query
    : "http://127.0.0.1:8130/index.html" + query;
  await send("Page.navigate", { url: url });
  await sleep(Number(process.argv[5] || 2600));

  const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result && r.result.exceptionDetails) {
    console.log("EXCEPTION:", r.result.exceptionDetails.exception.description);
  } else {
    console.log(typeof r.result.result.value === "string" ? r.result.result.value : JSON.stringify(r.result.result.value));
  }

  const shot = process.argv[4];
  if (shot) {
    await sleep(500);
    const png = await send("Page.captureScreenshot", { format: "png" });
    require("fs").writeFileSync(shot, Buffer.from(png.result.data, "base64"));
    console.log("saved " + shot);
  }

  ws.close();
  ch.kill();
  await sleep(300);
})();
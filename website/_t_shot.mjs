// Test helper (not part of the site): opens _t_scene.html in headless Chrome, waits in REAL time, saves a screenshot.
// usage: node _t_shot.mjs <name> <waitMs> '<json command>' [width] [height]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const [name, waitMs, cmd0, W = "660", H = "520"] = process.argv.slice(2); const cmd = process.env.CMD || cmd0;
const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const port = 9300 + Math.floor(Math.random() * 400);
const prof = path.join(here, "_shots", "prof" + port);
const p = spawn(chrome, ["--headless=new", "--disable-gpu", "--allow-file-access-from-files", "--hide-scrollbars", `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, `--window-size=${W},${H}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function main() {
  let targets;
  for (let i = 0; i < 40; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (targets.length) break; } catch { /* not up yet */ } await sleep(250); }
  const t = targets.find((x) => x.type === "page");
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const pend = new Map(); const logs = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d.result); pend.delete(d.id); } if (d.method === "Runtime.consoleAPICalled") logs.push(d.params.args.map((a) => a.value ?? a.description).join(" ")); if (d.method === "Runtime.exceptionThrown") logs.push("EXC " + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text)); };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send("Runtime.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: +W, height: +H, deviceScaleFactor: 1, mobile: false });
  const j = encodeURIComponent(cmd);
  await send("Page.navigate", { url: `file:///D:/App/Download/Lyra/website/_t_scene.html#${j}` });
  const steps = (process.env.STEPS || "").split("|").filter(Boolean);   // "ms:js" pairs, run in order, then the wait
  let spent = 0;
  for (const s of steps) { const k = s.indexOf(":"); const ms = +s.slice(0, k); await sleep(ms); spent += ms; const r = await send("Runtime.evaluate", { expression: s.slice(k + 1), returnByValue: true }); logs.push("eval -> " + JSON.stringify(r?.result?.value)); }
  await sleep(Math.max(0, +waitMs - spent));
  const shot = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(here, "_shots", name + ".png"), Buffer.from(shot.data, "base64"));
  console.log(name, "saved;", logs.slice(0, 8).join(" || "));
  ws.close(); p.kill();
}
main().catch((e) => { console.log("ERR", e); p.kill(); process.exit(1); });


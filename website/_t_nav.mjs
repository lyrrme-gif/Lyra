// Test helper (not part of the site): screenshots the collage section (#cl) of website/index.html at 3 scroll positions in headless Chrome.
// usage: node _t_col.mjs [width] [height]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const [W = "1500", H = "900"] = process.argv.slice(2);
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
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d.result); pend.delete(d.id); } if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") logs.push("console.error: " + d.params.args.map((a) => a.value ?? a.description).join(" ")); if (d.method === "Runtime.exceptionThrown") logs.push("EXC " + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text)); };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true }))?.result?.value;
  await send("Runtime.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: +W, height: +H, deviceScaleFactor: 1, mobile: +W < 600 });
  await send("Page.navigate", { url: "file:///D:/App/Download/Lyra/website/index.html" });
  await sleep(1500);
  for (let i = 0; i < 60; i++) { if (await ev("!!document.getElementById('cl')&&document.readyState!=='loading'")) break; await sleep(500); }
  await sleep(2500);
    logs.push(await ev(`JSON.stringify({iw:innerWidth,cw:document.documentElement.clientWidth,sw:document.documentElement.scrollWidth,vv:visualViewport.width,nav:document.querySelector('nav').getBoundingClientRect().toJSON(),over:[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>innerWidth+2&&getComputedStyle(e).position!=='fixed').slice(0,6).map(e=>e.tagName+'.'+e.className+'#'+e.id)})`));
  console.log(logs.join("\n"));
  ws.close(); p.kill();
}
main().catch((e) => { console.log("ERR", e); p.kill(); process.exit(1); });


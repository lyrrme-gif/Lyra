// Test helper (not part of the site): scrolls website/index.html through the pinned hero in headless Chrome and screenshots each scene.
// usage: node _t_pin.mjs [width] [height]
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
  await send("Emulation.setDeviceMetricsOverride", { width: +W, height: +H, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: "file:///D:/App/Download/Lyra/website/index.html" });
  await sleep(1500);
  for (let i = 0; i < 60; i++) { if (await ev("!!document.getElementById('pin')&&document.readyState!=='loading'")) break; await sleep(500); }
  await sleep(2500);
  console.log("probe: " + JSON.stringify(await send("Runtime.evaluate", { expression: "location.href+' '+document.readyState+' pin='+!!document.getElementById('pin')", returnByValue: true })), logs.join(" | "));
  const info = JSON.parse(await ev(`(()=>{const p=document.getElementById('pin'),i=document.getElementById('pinin');return JSON.stringify({top:p.getBoundingClientRect().top+scrollY,trav:p.offsetHeight-i.offsetHeight,pinH:p.offsetHeight,docH:document.documentElement.scrollHeight})})()`));
  logs.push("pin " + JSON.stringify(info));
  for (const raw of [0.08, 0.25, 0.42, 0.58, 0.75, 0.92]) {
    const y = Math.round(info.top - 84 + raw * info.trav);
    await ev(`scrollTo(0,${y})`); await sleep(2600);
    const st = await ev(`JSON.stringify({sy:Math.round(scrollY),pinTop:Math.round(document.getElementById('pinin').getBoundingClientRect().top),cap:document.getElementById('cap').textContent,seg:[...document.querySelectorAll('#seg b')].map(b=>b.style.width).join(','),chip:(document.querySelector('#qc .chip.on')||{}).textContent})`);
    logs.push(`raw ${raw}: ${st}`);
    const shot = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(here, "_shots", `pin_${String(Math.round(raw * 100)).padStart(2, "0")}.png`), Buffer.from(shot.data, "base64"));
  }
  console.log(logs.join("\n"));
  ws.close(); p.kill();
}
main().catch((e) => { console.log("ERR", e); p.kill(); process.exit(1); });

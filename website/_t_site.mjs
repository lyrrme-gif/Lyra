// Test helper (not part of the site): opens website/index.html in headless Chrome, clicks the "Home" chip with REAL mouse events,
// moves the mouse, and logs what the island iframe does over time. usage: node _t_site.mjs <name>
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const name = process.argv[2] || "site";
const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const port = 9300 + Math.floor(Math.random() * 400);
const prof = path.join(here, "_shots", "prof" + port);
const p = spawn(chrome, ["--headless=new", "--disable-gpu", "--allow-file-access-from-files", "--hide-scrollbars", `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, "--window-size=1500,900", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function main() {
  let targets;
  for (let i = 0; i < 40; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (targets.length) break; } catch { /* not up yet */ } await sleep(250); }
  const t = targets.find((x) => x.type === "page");
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const pend = new Map(); const logs = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d.result); pend.delete(d.id); } if (d.method === "Runtime.consoleAPICalled") logs.push("console: " + d.params.args.map((a) => a.value ?? a.description).join(" ")); if (d.method === "Runtime.exceptionThrown") logs.push("EXC " + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text)); };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true }))?.result?.value;
  await send("Runtime.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: "file:///D:/App/Download/Lyra/website/index.html" });
  await sleep(3500);
  const mouse = (type, x, y, extra = {}) => send("Input.dispatchMouseEvent", { type, x, y, button: "none", ...extra });
  // what the island iframe looks like right now
  const probe = `(()=>{const d=document.getElementById('fr').contentDocument;if(!d)return 'no doc';const i=d.getElementById('island');const r=i?i.getBoundingClientRect():null;return JSON.stringify({w:r&&Math.round(r.width),h:r&&Math.round(r.height),cls:i&&i.className,homeTab:!!d.querySelector('.hx-view'),homeVisible:(()=>{const e=d.querySelector('.hx-view');return e?getComputedStyle(e).display+'/'+getComputedStyle(e).opacity:'-'})()})})()`;
  logs.push("before: " + await ev(probe));
  // find the Home chip and click it with a real mouse
  const pos = JSON.parse(await ev(`(()=>{const c=[...document.querySelectorAll('#qc .chip')].find(x=>x.textContent==='Home');c.scrollIntoView({block:'center'});const r=c.getBoundingClientRect();return JSON.stringify({x:r.left+r.width/2,y:r.top+r.height/2})})()`));
  await mouse("mouseMoved", pos.x, pos.y);
  await mouse("mousePressed", pos.x, pos.y, { button: "left", clickCount: 1 });
  await mouse("mouseReleased", pos.x, pos.y, { button: "left", clickCount: 1 });
  logs.push(`clicked Home chip at ${Math.round(pos.x)},${Math.round(pos.y)}`);
  let last = 0;
  for (const ms of [300, 700, 1200, 2000]) { await sleep(ms - last); last = ms; logs.push(`t+${ms}ms: ` + await ev(probe)); }
  // now move the real mouse over the page (this is what the user does after clicking)
  const sc = JSON.parse(await ev(`(()=>{const r=document.getElementById('scr').getBoundingClientRect();return JSON.stringify({x:r.left,y:r.top,w:r.width,h:r.height})})()`));
  for (const [fx, fy] of [[0.9, 0.9], [0.5, 0.5], [0.1, 0.1], [1.2, 0.4]]) {
    await mouse("mouseMoved", sc.x + sc.w * fx, sc.y + sc.h * fy); await sleep(400);
    logs.push(`mouse at ${fx},${fy} of screen: ` + await ev(probe));
  }
  const shot = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(here, "_shots", name + ".png"), Buffer.from(shot.data, "base64"));
  console.log(logs.join("\n"));
  ws.close(); p.kill();
}
main().catch((e) => { console.log("ERR", e); p.kill(); process.exit(1); });

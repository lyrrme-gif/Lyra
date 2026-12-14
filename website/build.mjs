// Lyra website build.   node website/build.mjs            -> builds website/index.html + website/app/
//                       node website/build.mjs --serve    -> same, then serves it on http://localhost:4173
// 1) vite builds the real island preview into website/app/   2) esbuild bundles the real Mochi engine (mochi-entry.ts) as the
// global LyraMochi   3) it is inlined into template.html where `/*BUNDLE*/` is, giving website/index.html.
// Uses the tools already installed in desktop/node_modules (no new dependency). Needs `npm install` in desktop/ once.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.join(here, "..", "desktop");
const run = (args) => {
  const r = spawnSync("npx", ["--no-install", ...args], { cwd: desktop, shell: true, stdio: "inherit" });
  if (r.status !== 0) { console.error("\nFAILED: npx " + args.join(" ")); process.exit(r.status || 1); }
};

if (!fs.existsSync(path.join(desktop, "node_modules"))) { console.error("Run `npm install` in desktop/ first."); process.exit(1); }

console.log("\n[1/3] island preview (vite)");
run(["vite", "build", "--config", JSON.stringify(path.join(here, "vite.app.config.mjs"))]);

// Opened from disk (file://), browsers block `<script type="module" crossorigin>` and `<link crossorigin>`, so the island never
// starts and the iframe shows an opaque white box. Rewrite the preview page to a classic deferred script + plain stylesheet.
// This is safe only while the bundle is ONE script with no import/export/import.meta/dynamic import (true for the current island
// preview); the check below warns if that ever changes.
{
  const pv = path.join(here, "app", "island-preview.html");
  let h = fs.readFileSync(pv, "utf8");
  h = h.replace(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/g, '<script defer src="$1"></script>');
  h = h.replace(/<link\b([^>]*?)\s+crossorigin(?:="[^"]*")?([^>]*)>/g, "<link$1$2>");
  h = h.replace(/<link rel="modulepreload"[^>]*>\s*/g, "");
  fs.writeFileSync(pv, h);
  if (/type="module"|crossorigin/.test(h)) console.warn("WARNING: app/island-preview.html still has type=module / crossorigin");
  for (const m of h.matchAll(/<script defer src="([^"]+)"/g)) {
    const code = fs.readFileSync(path.join(here, "app", m[1]), "utf8");
    if (/import\.meta|\bimport\s*\(|^\s*import[\s{*]|(^|[;}])\s*export[\s{*]/m.test(code)) console.warn("WARNING: " + m[1] + " looks like an ES module (import/export); it will NOT run as a classic script from file://");
  }
}

console.log("\n[2/3] Mochi engine (esbuild)");
const mochiJs = path.join(here, ".mochi.bundle.js");
run(["esbuild", JSON.stringify(path.join(here, "mochi-entry.ts")), "--bundle", "--format=iife", "--global-name=LyraMochi", "--minify", "--target=es2020", "--outfile=" + JSON.stringify(mochiJs)]);

console.log("\n[3/3] index.html");
const tpl = fs.readFileSync(path.join(here, "template.html"), "utf8");
if (!tpl.includes("/*BUNDLE*/")) { console.error("template.html has no /*BUNDLE*/ placeholder"); process.exit(1); }
const js = fs.readFileSync(mochiJs, "utf8").replace(/<\/script/gi, "<\\/script");
fs.writeFileSync(path.join(here, "index.html"), tpl.replace("/*BUNDLE*/", () => js));
fs.rmSync(mochiJs, { force: true });
console.log("OK: website/index.html (" + Math.round(fs.statSync(path.join(here, "index.html")).size / 1024) + " KB) + website/app/");

if (process.argv.includes("--serve")) {
  const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".woff2": "font/woff2" };
  http.createServer((q, s) => {
    let p = decodeURIComponent((q.url || "/").split("?")[0]); if (p.endsWith("/")) p += "index.html";
    const f = path.join(here, path.normalize(p));
    if (!f.startsWith(here) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); s.end("not found"); return; }
    s.writeHead(200, { "Content-Type": types[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(s);
  }).listen(4173, () => console.log("Serving http://localhost:4173"));
}

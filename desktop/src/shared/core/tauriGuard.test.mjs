// The island preview (island-preview.html, an iframe in Settings) runs the REAL island code. It stays away from the real
// windows only because shared/core/tauriGuard.ts is the single file that imports Tauri. This test fails if any other
// file in the preview's import graph does, so nobody can break that by accident.
// Run:  node --test desktop/src/shared/core/tauriGuard.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, normalize, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = normalize(join(dirname(fileURLToPath(import.meta.url)), "..", ".."));
const ENTRY = join(SRC, "windows", "island", "preview.ts");
const GUARD = join(SRC, "shared", "core", "tauriGuard.ts");
const MAY_LOOK_AT_INTERNALS = new Set(["windows/island/previewShim.ts"]);
// `"__TAURI_INTERNALS__" in window` only asks "are we in Tauri?" and is harmless; anything else (reading invoke, etc.) is not.
const PRESENCE_CHECK = /["']__TAURI_INTERNALS__["']\s+in\s+window/g;

const rx = /(?:import|export)\s+(?:[^'";]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
const rel = (p) => relative(SRC, p).split(sep).join("/");

function resolveSpec(from, spec) {
  if (!spec.startsWith(".")) return null;
  const base = normalize(join(dirname(from), spec.split("?")[0]));
  for (const c of [base, base + ".ts", base + ".css", join(base, "index.ts")]) if (existsSync(c) && !c.endsWith(sep)) { try { readFileSync(c); return c; } catch { /* a folder */ } }
  return null;
}

function previewGraph() {
  const seen = new Set(), stack = [ENTRY], tauriImporters = [], internalsUsers = [];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    if (!f.endsWith(".ts")) continue;
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(rx)) {
      const spec = m[1] || m[2];
      if (spec.startsWith("@tauri-apps/")) tauriImporters.push(`${rel(f)} -> ${spec}`);
      const r = resolveSpec(f, spec);
      if (r) stack.push(r);
    }
    const code = text.split("\n").filter((l) => !l.trim().startsWith("//")).map((l) => l.replace(PRESENCE_CHECK, "")).join("\n");
    if (code.includes("__TAURI_INTERNALS__") && !MAY_LOOK_AT_INTERNALS.has(rel(f))) internalsUsers.push(rel(f));
  }
  return { files: [...seen].map(rel), tauriImporters, internalsUsers };
}

test("only tauriGuard.ts imports Tauri in the island preview's code", () => {
  const g = previewGraph();
  assert.ok(g.files.length > 40, "the graph walk found the island code");
  assert.ok(g.files.includes("shared/core/tauriGuard.ts"), "the guard is part of the graph");
  const others = g.tauriImporters.filter((x) => !x.startsWith("shared/core/tauriGuard.ts"));
  assert.deepEqual(others, [], "these files talk to Tauri directly: route them through shared/core/tauriGuard.ts");
});

test("nothing else touches window.__TAURI_INTERNALS__ (beyond asking if it exists) in the preview's code", () => {
  assert.deepEqual(previewGraph().internalsUsers, []);
});

test("the guard answers nothing in the preview", () => {
  const text = readFileSync(GUARD, "utf8");
  for (const fn of ["invoke", "emit", "listen", "getCurrentWebview"]) assert.match(text, new RegExp(`function ${fn}\\b`));
  assert.equal((text.match(/inPreview\(\)/g) || []).length >= 5, true);
});

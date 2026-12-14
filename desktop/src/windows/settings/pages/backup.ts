// Settings > Privacy & Memory > Backup: export / import of the settings file (backend prefs + island prefs + island look).
// Tidy 4 A3: moved out of main.ts, text unchanged. `UI_KEYS` stays pinned here by engine/tests/desktop/test_autohide.py.

import { h, clear } from "../../../shared/views/dom";
import { LYRA, lyra, confirmButton, item, card } from "../pageKit";
import { settings, setSettings, save } from "../settingsStore";
import { LIVE_ACTIVITIES, readExtras, writeExtras, type Settings, type UiExtras } from "../../../shared/core/state";
import { OPTIONAL_TABS } from "../../../shared/core/destinations";
import { readIslandPosition, writeIslandPosition } from "../islandPrefs";

export function backupCard(): HTMLElement {
  const result = h("div", {});
  const note = (text: string, kind: "ok" | "err" | "warn") => {
    clear(result);
    result.append(h("div", { class: `notice ${kind}`, text }));
  };

  const exportBtn = h("button", { text: "Export settings" });
  exportBtn.addEventListener("click", async () => {
    const r = await lyra("/settings/export");
    if (!r.ok) return note(r.error || "Could not export.", "err");
    const bundle = { ...r.data, ui: exportableUi(), extras: exportableExtras() };
    const text = JSON.stringify(bundle, null, 2);
    const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "application/json" })), download: "lyra-settings.json" });
    document.body.append(a);
    a.click();
    a.remove();
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      /* clipboard may be blocked */
    }
    note(
      `Export created (lyra-settings.json)${copied ? " and copied to the clipboard" : ""}. API keys and memory are not included.`,
      "ok",
    );
  });

  const file = h("input", { type: "file", accept: ".json,application/json", style: "display:none" }) as HTMLInputElement;
  const importBtn = h("button", { text: "Import settings…" });
  importBtn.addEventListener("click", () => file.click());
  file.addEventListener("change", async () => {
    const f = file.files?.[0];
    file.value = "";
    if (!f) return;
    let data: any;
    try {
      data = JSON.parse(await f.text());
    } catch {
      return note("That file isn't valid JSON.", "err");
    }
    if (!data || data.app !== "lyra-settings") return note("That isn't a Lyra settings file.", "err");
    clear(result);
    result.append(
      h("div", { class: "notice warn", text: `${f.name}: this will overwrite your current settings and matching shortcuts.` }),
      h(
        "div",
        { class: "row pad" },
        confirmButton("Apply import", "Click again to apply", async () => {
          const r = await lyra("/settings/import", data);
          if (!r.ok) return note(r.error || "Import failed.", "err");
          await applyUiImport(data.ui);
          applyExtrasImport(data.extras);
          const skipped = (r.data.skipped || []).length;
          note(`Imported ${r.data.applied} settings${skipped ? ` (${skipped} skipped: ${r.data.skipped[0]})` : ""}. Reloading…`, "ok");
          window.setTimeout(() => location.reload(), 1400);
        }, "primary"),
      ),
    );
  });

  return card(
    "Backup",
    item(
      "Export & import",
      "Saves your preferences, island look, Live Activity choices, shortcuts and provider choice to a file you can restore later or copy to another PC. API keys and memory are never included.",
      exportBtn,
      importBtn,
      file,
    ),
    result,
  );
}

const UI_KEYS = ["soundEnabled", "soundVolume", "autoCloseInterval", "compactAutoHideInterval", "screen", "islandAutoHide"] as const;

function exportableUi(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of UI_KEYS) out[k] = settings[k];
  return out;
}

/** Island prefs from an imported file: only known keys, only the right type, clamped. */
async function applyUiImport(ui: unknown) {
  if (!ui || typeof ui !== "object") return;
  const src = ui as Record<string, unknown>;
  const next = { ...settings };
  if (typeof src.soundEnabled === "boolean") next.soundEnabled = src.soundEnabled;
  if (typeof src.soundVolume === "number") next.soundVolume = Math.min(0.2, Math.max(0, src.soundVolume));
  if (typeof src.autoCloseInterval === "number") next.autoCloseInterval = Math.min(60, Math.max(3, Math.round(src.autoCloseInterval)));   // same 3-60 range as the Auto-close box
  if (typeof src.compactAutoHideInterval === "number") next.compactAutoHideInterval = Math.min(60, Math.max(1, Math.round(src.compactAutoHideInterval)));
  if (src.screen === "primary" || src.screen === "cursor") next.screen = src.screen;
  else if (typeof src.screen === "string" && /^display:[1-9]$/.test(src.screen)) next.screen = src.screen as Settings["screen"];
  if (src.islandAutoHide === "always" || src.islandAutoHide === "desktop") next.islandAutoHide = src.islandAutoHide;   // an old "apps" is ignored
  setSettings(next);
  await save();
}

/** The island look and Live Activity choices live in localStorage (UiExtras), not in the backend, so they get their own part of the backup file. */
const EXTRA_KEYS = ["shapeNotchless", "compactStyle", "glass2Effect", "islandScale", "openScale", "uiSounds", "mochiSounds", "hideCompact", "keepClipboard", "keepChat", "pointerDodge", "settingsLight", "optionalTabs", "activities", "sound", "mochi"] as const;

function exportableExtras(): Record<string, unknown> {
  const ex = readExtras();
  const out: Record<string, unknown> = {};
  for (const k of EXTRA_KEYS) out[k] = ex[k];
  out.islandPosition = readIslandPosition();
  return out;
}

/** Island look from an imported file: only known keys, only the right type, scales clamped; anything else is ignored. */
function applyExtrasImport(src: unknown): void {
  if (!src || typeof src !== "object") return;
  const s = src as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  const oneOf = (...vals: string[]) => (v: unknown): boolean => typeof v === "string" && vals.includes(v);
  const bool = (v: unknown): boolean => typeof v === "boolean";
  const scale = (v: unknown): boolean => typeof v === "number" && Number.isFinite(v);
  const flags = (v: unknown): boolean => !!v && typeof v === "object" && !Array.isArray(v);
  const pick = (k: string, ok: (v: unknown) => boolean): void => { if (k in s && ok(s[k])) patch[k] = s[k]; };
  pick("shapeNotchless", oneOf("notch", "island"));
  pick("compactStyle", oneOf("black", "frost", "clear", "glass", "glass2"));
  pick("glass2Effect", oneOf("lucent", "water", "off"));
  for (const k of ["uiSounds", "mochiSounds", "hideCompact", "keepClipboard", "keepChat", "pointerDodge", "settingsLight"]) pick(k, bool);
  for (const k of ["islandScale", "openScale"]) {
    pick(k, scale);
    if (k in patch) patch[k] = Math.min(1.2, Math.max(0.8, patch[k] as number));
  }
  for (const k of ["activities", "sound", "mochi"]) {
    if (!(k in s) || !flags(s[k])) continue;
    const clean: Record<string, boolean> = {};
    for (const a of LIVE_ACTIVITIES) { const v = (s[k] as Record<string, unknown>)[a]; if (typeof v === "boolean") clean[a] = v; }
    patch[k] = clean;
  }
  if ("optionalTabs" in s && flags(s.optionalTabs)) {
    const clean: Record<string, boolean> = {};
    for (const t of OPTIONAL_TABS) { const v = (s.optionalTabs as Record<string, unknown>)[t.view]; if (typeof v === "boolean") clean[t.view] = v; }
    patch.optionalTabs = clean;
  }
  if (Object.keys(patch).length) writeExtras(patch as Partial<UiExtras>);
  if (typeof patch.settingsLight === "boolean") document.documentElement.dataset.dTheme = patch.settingsLight ? "light" : "dark";   // the imported theme shows at once
  if (s.islandPosition === "floating" || s.islandPosition === "attached") writeIslandPosition(s.islandPosition);
  if (typeof patch.keepClipboard === "boolean") {
    void fetch(`${LYRA}/clipboard/keep`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keep: patch.keepClipboard }) }).catch(() => undefined);
  }
}

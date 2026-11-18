// Settings → Apps → Plugins (backend: engine/plugins/loader.py through GET /plugins, POST /plugins/toggle and /plugins/reload).
// A plugin is one .py file with a PLUGIN dict; Lyra loads the bundled ones and those in your plugins folder.

import { h, clear } from "../../../shared/views/dom";
import { Banner } from "../uiKit";
import { api, button } from "./panelBasics";
import { badge, copyText, type Kit } from "./panelKit";

interface Plugin { name: string; description: string; permission: string; source: string; file: string; enabled: boolean; app: boolean }
interface Info { enabled: boolean; plugins: Plugin[]; errors: Array<{ file: string; error: string }>; folder: string }

export function pluginCards(kit: Kit): HTMLElement[] {
  const host = h("div", {});
  const note = h("div", { class: "hint", role: "status", "aria-live": "polite" });

  async function load(): Promise<void> {
    const r = await api("/plugins");
    clear(host);
    if (!r.ok) { host.append(kit.card("Plugins", kit.item("Not available", r.error || "Can't reach Lyra — is she running?"))); return; }
    const d = r.data as unknown as Info;
    const rows: HTMLElement[] = [];
    if (!d.plugins.length) rows.push(kit.item("No plugins found", "Drop a .py file into the folder below and press Reload."));
    for (const p of d.plugins) {
      const tags = h("span", { class: "p9-tags" }, badge(p.source === "user" ? "Yours" : "Bundled", p.source === "user" ? "info" : "idle"),
        badge(p.permission === "SAFE" ? "Runs at once" : "Asks first", p.permission === "SAFE" ? "ok" : "warn"), p.app ? badge("Has an island app", "info") : null);
      const control = p.name === "WhatsApp"
        ? h("span", { class: "hint", text: "Always on" })
        : kit.toggle(p.enabled, (v) => { void api("/plugins/toggle", { name: p.name, enabled: v }).then((x) => kit.flashSaved(x.ok)); });
      const row = kit.item(p.name, p.description || p.file, tags, control);
      row.dataset.s += ` plugin ${p.file}`.toLowerCase();
      rows.push(row);
    }
    const reload = button("Reload plugins", async () => {
      note.textContent = "Reloading…";
      const x = await api("/plugins/reload", { action: "reload" });
      note.textContent = x.ok ? `Loaded ${(x.data.loaded ?? []).length} plugin(s).` : x.error;
      await load();
    });
    const copy = button("Copy path", async () => { note.textContent = (await copyText(d.folder)) ? "Path copied." : "Could not copy."; });
    rows.push(kit.item("Your plugins folder", h("div", { class: "hint" }, h("code", { class: "p9-path", text: d.folder }), h("span", { text: " Put a .py file with a PLUGIN dict (name, description, patterns, handler) here, then press Reload. A broken file is skipped and never stops Lyra." })), copy, reload));
    rows.push(h("div", { class: "p9-pad" }, note));
    if (!d.enabled) rows.unshift(h("div", { class: "p9-pad" }, Banner("warn", "Plugins are switched off", "Nothing below will run until the plugin feature is back on.")));
    host.append(kit.card("Plugins", ...rows));
    if (d.errors.length) {
      host.append(kit.card("Skipped files", ...d.errors.map((e) => kit.item(e.file, e.error))));
    }
  }

  void load();
  return [host];
}

// Settings → Shortcuts → Voice shortcuts: phrases that run a chain of actions ("gaming mode": open Spotify, set the volume to 30).
// Backend: engine/shortcuts/settings_api.py through GET /shortcuts, POST /shortcuts/save and /shortcuts/delete.
// Built from the uiKit pieces because the Shortcuts page is assembled by pageExtras (it has no kit of its own).

import { h, clear } from "../../../shared/views/dom";
import { Banner, Card, Row } from "../uiKit";
import { api, button, select } from "./panelBasics";
import { badge } from "./panelKit";

interface Action { type: string; [field: string]: unknown }
interface Shortcut { id: string; name: string; triggers: string[]; actions: Action[] }
interface TypeDef { label: string; field: string | null; hint?: string; kind?: "text" | "int" | "num"; min?: number; max?: number; def?: number }

const TYPES: Record<string, TypeDef> = {
  open_app: { label: "Open an app", field: "target", hint: "Spotify" },
  open_site: { label: "Open a website", field: "target", hint: "youtube" },
  open_url: { label: "Open a link", field: "url", hint: "https://example.com" },
  open_spotify: { label: "Play on Spotify", field: "query", hint: "lofi beats (empty just opens Spotify)" },
  open_folder: { label: "Open a folder", field: "path", hint: "D:\\Projects" },
  set_volume: { label: "Set the volume", field: "level", kind: "int", min: 0, max: 100, def: 40 },
  volume_up: { label: "Volume up (steps)", field: "steps", kind: "int", min: 1, max: 20, def: 2 },
  volume_down: { label: "Volume down (steps)", field: "steps", kind: "int", min: 1, max: 20, def: 2 },
  mute: { label: "Mute or unmute", field: null },
  lock_screen: { label: "Lock the screen", field: null },
  take_screenshot: { label: "Take a screenshot", field: null },
  wait: { label: "Wait (seconds)", field: "seconds", kind: "num", min: 0, max: 30, def: 1 },
};
const def = (t: string): TypeDef => TYPES[t] ?? { label: t, field: null };

const EXAMPLE: Omit<Shortcut, "id"> = {
  name: "Focus time",
  triggers: ["focus time", "let's focus"],
  actions: [{ type: "open_spotify", query: "deep focus" }, { type: "set_volume", level: 30 }, { type: "open_app", target: "Notion" }],
};

function summary(a: Action): string {
  const d = def(a.type);
  const v = d.field ? a[d.field] : "";
  return v === "" || v === undefined ? d.label : `${d.label}: ${String(v)}`;
}

export function voiceShortcutsCard(): HTMLElement {
  const host = h("div", { class: "p9-voice" });
  let items: Shortcut[] = [];
  let kinds: string[] = Object.keys(TYPES);

  async function load(): Promise<void> {
    const r = await api("/shortcuts");
    if (!r.ok) { items = []; paint(r.error || "Can't reach Lyra — is she running?"); return; }
    items = (r.data.shortcuts ?? []) as Shortcut[];
    const server = Object.keys(r.data.types ?? {});
    if (server.length) kinds = server;
    paint();
  }

  function paint(problem = ""): void {
    clear(host);
    const rows: HTMLElement[] = [];
    const add = button("New voice shortcut", () => openEditor(null), "primary");
    const ex = button("Try an example", () => openEditor({ id: "", ...EXAMPLE }));
    rows.push(Row("Say it, Lyra does it", "A phrase starts a chain of up to 20 actions: open apps and sites, play music, change the volume, lock the screen. Each phrase can only start one shortcut.", add, ex));
    if (problem) rows.push(Row("Not available", problem));
    else if (!items.length) rows.push(Row("No voice shortcuts yet", "Press New voice shortcut, or Try an example to see how one is built."));
    for (const s of items) {
      const del = twoClick("Delete", "Click again to delete", async () => { await api("/shortcuts/delete", { id: s.id }); await load(); });
      const row = Row(s.name, `${s.triggers.map((t) => `“${t}”`).join(", ")} · ${s.actions.length} action${s.actions.length === 1 ? "" : "s"}`, button("Edit", () => openEditor(s)), del);
      row.dataset.s += ` ${s.actions.map(summary).join(" ")} voice shortcut`.toLowerCase();
      row.append(h("div", { class: "p9-actions-sum" }, ...s.actions.map((a, i) => h("span", { class: "p9-badge idle", text: `${i + 1}. ${summary(a)}` }))));
      rows.push(row);
    }
    host.append(Card("Voice shortcuts", ...rows));
  }

  /** Delete buttons ask twice, like everywhere in Settings. */
  function twoClick(label: string, armedLabel: string, run: () => void): HTMLElement {
    const b = button(label, () => {
      if (b.classList.contains("armed")) { window.clearTimeout(t); b.classList.remove("armed"); b.textContent = label; run(); return; }
      b.classList.add("armed"); b.textContent = armedLabel;
      t = window.setTimeout(() => { b.classList.remove("armed"); b.textContent = label; }, 4000);
    }, "danger");
    let t = 0;
    return b;
  }

  function openEditor(src: Shortcut | null): void {
    const draft: Shortcut = src ? JSON.parse(JSON.stringify(src)) as Shortcut : { id: "", name: "", triggers: [], actions: [{ type: "open_app", target: "" }] };
    const msg = h("div", { class: "p9-pad" });
    const name = h("input", { type: "text", class: "p9-input", value: draft.name, maxlength: "60", placeholder: "Name, for example Focus time", "aria-label": "Shortcut name" }) as HTMLInputElement;
    const trig = h("textarea", { class: "p9-area", rows: "3", placeholder: "One phrase per line, for example:\nfocus time\nlet's focus", "aria-label": "Phrases" }) as HTMLTextAreaElement;
    trig.value = draft.triggers.join("\n");
    const list = h("div", { class: "p9-acts" });

    const renderActions = (): void => {
      clear(list);
      draft.actions.forEach((a, i) => {
        const d = def(a.type);
        const type = select(kinds.map((k): [string, string] => [k, def(k).label]), a.type, (v) => {
          const nd = def(v);
          draft.actions[i] = { type: v, ...(nd.field ? { [nd.field]: nd.kind ? nd.def ?? 0 : "" } : {}) };
          renderActions();
        });
        let value: HTMLElement | null = null;
        if (d.field) {
          const field = d.field;
          const input = h("input", { type: d.kind ? "number" : "text", class: "p9-input", placeholder: d.hint ?? "", "aria-label": d.label,
            ...(d.kind ? { min: String(d.min ?? 0), max: String(d.max ?? 100), step: d.kind === "num" ? "0.5" : "1" } : {}) }) as HTMLInputElement;
          input.value = a[field] === undefined ? "" : String(a[field]);
          input.addEventListener("input", () => { a[field] = d.kind ? Number(input.value) : input.value; });
          value = input;
        }
        const up = button("↑", () => { if (i > 0) { [draft.actions[i - 1], draft.actions[i]] = [draft.actions[i], draft.actions[i - 1]]; renderActions(); } });
        const down = button("↓", () => { if (i < draft.actions.length - 1) { [draft.actions[i + 1], draft.actions[i]] = [draft.actions[i], draft.actions[i + 1]]; renderActions(); } });
        const rm = button("✕", () => { draft.actions.splice(i, 1); renderActions(); });
        up.setAttribute("aria-label", "Move up"); down.setAttribute("aria-label", "Move down"); rm.setAttribute("aria-label", "Remove this action");
        list.append(h("div", { class: "p9-act" }, h("span", { class: "p9-act-n", text: String(i + 1) }), type, value, h("span", { class: "p9-mbtns-inline" }, up, down, rm)));
      });
      if (!draft.actions.length) list.append(h("div", { class: "hint", text: "Add at least one action." }));
    };
    renderActions();

    const save = button("Save shortcut", async () => {
      const body = { id: draft.id, name: name.value.trim(), triggers: trig.value.split("\n").map((s) => s.trim()).filter(Boolean), actions: draft.actions };
      const r = await api("/shortcuts/save", body);
      if (!r.ok) { clear(msg); msg.append(Banner("err", "Not saved", r.error)); return; }
      await load();
    }, "primary");
    const addAct = button("Add an action", () => { if (draft.actions.length < 20) { draft.actions.push({ type: "open_app", target: "" }); renderActions(); } });

    clear(host);
    host.append(Card(src?.id ? `Edit “${src.name}”` : "New voice shortcut",
      Row("Name", null, name),
      Row("Phrases", "What you say. 1 to 10 phrases; each one can only belong to one shortcut.", trig),
      h("div", { class: "item" }, h("div", { class: "row" }, h("label", { text: "Actions, in order" }), badge("max 20", "idle"), addAct), list),
      h("div", { class: "item" }, h("div", { class: "row" }, save, button("Cancel", () => paint())), msg)));
  }

  void load();
  return host;
}

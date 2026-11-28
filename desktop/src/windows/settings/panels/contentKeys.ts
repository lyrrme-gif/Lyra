// Phase 3: keys and settings that used to need an environment variable or a hand-edited file.
//   Settings -> AI    -> "Search & content keys"  (Tavily, Serper, TMDB, AudD, Spotify, and the "where to watch" country)
//   Settings -> Voice -> "Piper (advanced)"       (the optional offline Piper voice)
// The keys are secrets: they are sent to Lyra's backend (/p0/content/set), kept in the system keychain and never sent
// back. This window only ever learns "saved / not saved" and where. The country and the Piper numbers are ordinary
// preferences (the AI and Voice groups), so they take part in "changed" dots and resets; the keys do not.
// Built with the same card / item helpers as every other page (handed in by main.ts).

import { h } from "../../../shared/views/dom";
import { api, button, statusLine } from "./panelBasics";
import { prefPick, type Kit, type PrefsLike } from "./panelKit";

type Where = "keychain" | "file" | "none";
interface KeyItem { id: string; stored: boolean; where: Where; env: boolean; env_name: string; dot: "green" | "red" }
interface RegionInfo { override: string; env: string; auto: string; effective: string; source: string }
interface PiperInfo { resolved: string; exists: boolean; package_ok: boolean }
interface ContentStatus { ok: boolean; keychain: boolean; items: KeyItem[]; region: RegionInfo; piper: PiperInfo }

// ── one shared status, painted by every row of both cards ─────────────────────────────────────

type Listener = (s: ContentStatus) => void;
const listeners = new Set<Listener>();
const scopes = new Map<string, Set<Listener>>();   // one set per card, so a page rebuild can drop its own old listeners
let last: ContentStatus | null = null;

/** Called at the start of a card build: forgets the listeners of the previous build of the same card. */
function resetScope(scope: string): void {
  for (const fn of scopes.get(scope) ?? []) listeners.delete(fn);
  scopes.set(scope, new Set());
}

function listen(scope: string, fn: Listener): void {
  listeners.add(fn);
  scopes.get(scope)?.add(fn);
}

function publish(s: ContentStatus): void {
  last = s;
  for (const fn of listeners) fn(s);
}

async function refreshStatus(): Promise<void> {
  const r = await api("/p0/content/status");
  if (r.ok && Array.isArray(r.data.items)) publish(r.data as ContentStatus);
}

function dot(color: "green" | "red" | "grey"): HTMLElement {
  const c = color === "green" ? "#22c55e" : color === "red" ? "#f4505e" : "#6b7079";
  return h("i", { class: "dot", style: `background:${c}` });
}

function chip(text = "Checking…"): { el: HTMLElement; set: (color: "green" | "red" | "grey", text: string) => void } {
  const d = h("span", {});
  const t = h("span", { text });
  const el = h("span", { class: "chip" }, d, t);
  const set = (color: "green" | "red" | "grey", msg: string): void => { d.replaceChildren(dot(color)); t.textContent = msg; };
  set("grey", text);
  return { el, set };
}

const baseName = (p: string): string => p.split(/[\\/]/).pop() || p;

// ── Search & content keys ───────────────────────────────────────────────────────────────────

interface KeyDef { id: string; label: string; hint: string; placeholder: string; secret: boolean }

const KEYS: KeyDef[] = [
  { id: "serper", label: "Serper key (Google results)", secret: true, placeholder: "Paste your serper.dev key",
    hint: "Real Google results and Google's knowledge panel for Lyra's web searches. A free starter key is at serper.dev. Without it Lyra tries Tavily, then DuckDuckGo." },
  { id: "tavily", label: "Tavily key", secret: true, placeholder: "tvly-…",
    hint: "A second web-search service, used when Google results (Serper) are not set up or fail. Free at tavily.com. Without it Lyra searches with DuckDuckGo instead." },
  { id: "tmdb", label: "TMDB key", secret: true, placeholder: "API key or Read Access Token",
    hint: "Posters, cast, social links and “where to watch” on the cards for films, series, anime and actors. Free at themoviedb.org. Without it the cards still show Wikipedia's text and picture, just no poster, cast or where-to-watch." },
  { id: "audd", label: "AudD token", secret: true, placeholder: "AudD token",
    hint: "A second song recogniser, tried only when Shazam does not find the song. Without it Shazam does the job alone, so little changes." },
  { id: "spotify_client_id", label: "Spotify client ID", secret: false, placeholder: "Client ID",
    hint: "From developer.spotify.com. It needs the client secret below as well; together they let Lyra search songs through Spotify itself. Without them Lyra finds songs with a web search of open.spotify.com and Spotify's public preview data." },
  { id: "spotify_client_secret", label: "Spotify client secret", secret: true, placeholder: "Client secret",
    hint: "Goes with the client ID above. Without it Lyra finds songs with a web search of open.spotify.com instead." },
];

function stateText(it: KeyItem): string {
  const env = it.env_name ? ` (overrides ${it.env_name})` : "";
  if (it.stored) return `${it.where === "keychain" ? "Saved in the system keychain" : "Saved in a plain file on this PC"}${it.env ? env : ""}`;
  if (it.env) return `Set by the ${it.env_name} environment variable`;
  return "Not set";
}

function keyRow(kit: Kit, def: KeyDef, note: { show: (m: string, bad?: boolean) => void }): HTMLElement {
  const state = chip();
  const input = h("input", {
    type: def.secret ? "password" : "text", placeholder: def.placeholder, autocomplete: "off", spellcheck: "false",
    "aria-label": def.label, style: "flex:1 1 140px;min-width:0",
  }) as HTMLInputElement;
  const remove = button("Remove", () => void send("/p0/content/clear", {}), "danger");
  remove.hidden = true;
  const save = button("Save", () => void send("/p0/content/set", { value: input.value.trim() }), "primary");

  async function send(path: string, extra: Record<string, unknown>): Promise<void> {
    if (path.endsWith("/set") && !String(extra.value || "")) return;   // nothing typed: nothing to save
    note.show("");
    const r = await api(path, { name: def.id, ...extra });
    kit.flashSaved(r.ok);
    if (r.ok) { input.value = ""; publish(r.data as ContentStatus); } else note.show(r.error || "Could not save.", true);
  }
  input.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter") void send("/p0/content/set", { value: input.value.trim() }); });

  const paint = (s: ContentStatus): void => {
    const it = s.items.find((i) => i.id === def.id);
    if (!it) return;
    state.set(it.dot, stateText(it));
    remove.hidden = !it.stored;
    input.placeholder = it.stored ? "••••••••  (saved: paste to replace)" : def.placeholder;
  };
  listen("keys", paint);
  if (last) paint(last);
  return kit.item(def.label, def.hint, state.el, input, save, remove);
}

/** Settings -> AI: the keys, the status dots and the country for "where to watch". */
export function contentKeysCards(kit: Kit, ai: PrefsLike): HTMLElement[] {
  resetScope("keys");
  const note = statusLine();
  const keychainNote = h("div", { class: "hint", text: "Keys are kept in your system keychain and are never shown again. Environment variables still work as a fallback; a key saved here wins over one." });

  // The country Lyra uses for "where to watch". Empty = LYRA_REGION, then the Windows region.
  const regionState = chip();
  const region = h("input", {
    type: "text", maxlength: "2", placeholder: "Auto", spellcheck: "false", autocomplete: "off",
    "aria-label": "Country for where to watch", value: String(ai.data.watch_region ?? ""), style: "width:4rem;text-transform:uppercase",
  }) as HTMLInputElement;
  region.addEventListener("change", () => {
    const v = region.value.trim().toUpperCase();
    if (v && !/^[A-Z]{2}$/.test(v)) {
      note.show("Use two letters, such as MA or US, or leave it empty.", true);
      region.value = String(ai.data.watch_region ?? "");
      return;
    }
    note.show("");
    region.value = v;
    ai.set("watch_region", v);
    window.setTimeout(() => void refreshStatus(), 700);   // the preference is saved a moment after the change
  });
  listen("keys", (s) => {
    const r = s.region;
    if (!r) return;
    regionState.set("green", `Using ${r.effective} (${r.source})${r.override && r.auto && r.auto !== r.override ? ` · this PC says ${r.auto}` : ""}`);
    keychainNote.textContent = s.keychain
      ? "Keys are kept in your system keychain and are never shown again. Environment variables still work as a fallback; a key saved here wins over one."
      : "No system keychain is available here, so keys are kept in a plain file in Lyra's data folder and are never shown again. Environment variables still work as a fallback; a key saved here wins over one.";
  });
  const regionRow = kit.item("Country for where to watch", "The two-letter country whose streaming services Lyra lists under “where to watch” (MA, US, FR…). Leave it empty to use the LYRA_REGION variable, then the Windows region. It works together with the TMDB key.", regionState.el, region);

  void refreshStatus();
  return [kit.card("Search & content keys", ...KEYS.map((k) => keyRow(kit, k, note)), regionRow, note.el, keychainNote)];
}

// ── Piper (advanced) ────────────────────────────────────────────────────────────────────────

function slider(p: PrefsLike, key: string, min: number, max: number, step: number, def: number, fmt: (v: number) => string): HTMLElement[] {
  const cur = Number(p.data[key] ?? def);
  const val = h("span", { class: "val", text: fmt(cur) });
  const el = h("input", { type: "range", min: String(min), max: String(max), step: String(step), value: String(cur) }) as HTMLInputElement;
  el.addEventListener("input", () => { val.textContent = fmt(Number(el.value)); });
  el.addEventListener("change", () => p.set(key, Number(el.value)));
  return [el, val];
}

/** Settings -> Voice: the optional Piper offline voice. */
export function piperCards(kit: Kit, voice: PrefsLike): HTMLElement[] {
  resetScope("piper");
  const note = statusLine();
  const state = chip();
  const file = h("input", {
    type: "text", placeholder: "Automatic", spellcheck: "false", autocomplete: "off", "aria-label": "Piper voice file",
    value: String(voice.data.piper_model ?? ""), style: "flex:1 1 180px;min-width:0",
  }) as HTMLInputElement;
  const later = (): void => { window.setTimeout(() => void refreshStatus(), 700); };   // the preference is saved a moment after the change
  file.addEventListener("change", () => { voice.set("piper_model", file.value.trim()); later(); });
  const browse = button("Browse…", async () => {
    note.show("");
    const r = await api("/p0/content/pick-model", {});
    if (!r.ok) { note.show(r.error || "Could not open the file window.", true); return; }
    if (r.data.error) { note.show(String(r.data.error), true); return; }
    if (r.data.picked && r.data.path) { file.value = String(r.data.path); voice.set("piper_model", file.value); later(); }
  });
  const clear = button("Use automatic", () => { file.value = ""; voice.set("piper_model", ""); later(); });

  const paintPiper: Listener = (s) => {
    const p = s.piper;
    if (!p) return;
    if (!p.package_ok) state.set("red", "The piper package is not installed");
    else if (p.exists) state.set("green", `Using ${baseName(p.resolved)}`);
    else state.set("red", "No Piper voice file found");
  };
  listen("piper", paintPiper);
  if (last) paintPiper(last);

  const test = button("Test voice", async () => {
    note.show("");
    const r = await api("/voice/test", {});
    note.show(r.ok ? "Playing a sample…" : r.error || "Could not play: is Lyra running?", !r.ok);
  }, "primary");

  void refreshStatus();
  return [kit.card("Piper (advanced)",
    kit.item("Piper voice file", "A Piper voice: the .onnx file. Leave it automatic to use the LYRA_PIPER_MODEL variable, then the first .onnx file in Lyra's voices folder.", state.el, file, browse, clear),
    kit.item("Offline voice engine", "Which offline voice speaks when Voice engine (Lyra's voice card) is set to Offline voice. Kokoro is the default. If Piper is not ready, Lyra falls back to Kokoro or the Microsoft voice.",
      prefPick(voice, "offline_voice", [["", "Kokoro (default)"], ["piper", "Piper"]], "")),
    kit.item("Piper variation", "How much the voice changes from one word to the next. Higher sounds livelier, lower sounds flatter. Normal is 0.85.", ...slider(voice, "piper_noise", 0, 2, 0.05, 0.85, (v) => v.toFixed(2))),
    kit.item("Piper rhythm variation", "How much the timing of the words changes. Higher sounds more relaxed, lower sounds more even. Normal is 1.00.", ...slider(voice, "piper_noise_w", 0, 2, 0.05, 1, (v) => v.toFixed(2))),
    kit.item("Piper speed", "How slowly Piper speaks. Higher is slower, lower is faster. Normal is 1.00.", ...slider(voice, "piper_length", 0.3, 3, 0.05, 1, (v) => v.toFixed(2))),
    kit.item("Try it", "Speaks a sample line with the voice settings. Changes apply from the next reply.", test),
    note.el)];
}

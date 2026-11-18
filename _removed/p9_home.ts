// Settings → Home: how Lyra is doing at a glance, where to go next, and a few things most people never find.
// Every tile is a shortcut to its page. Each lookup is independent: one that fails only dims its own tile.

import { h, clear } from "../../../shared/views/dom";
import { lineIcon } from "../lyra/icons";
import { StatusPill, type Tone } from "../uiKit";
import { api, button, prettyKey } from "./p2_common";
import { whenVisible } from "../lazy";
import type { Kit } from "./p9_common";

interface Tile { page: string; icon: string; title: string; tone: Tone; pill: string; value: string; sub: string }

const TIPS = [
  "Press Ctrl+K anywhere in Settings to jump to any setting by name.",
  "Type “changed” in the search box to see every setting you have changed from its default.",
  "Say “Hey Lyra, start recording” to record your screen, or open Recording → Meetings to take notes of a call.",
  "Add your name, your friends' names and your jargon under Dictation → Dictionary, and dictation stops getting them wrong.",
  "Voice shortcuts chain actions: one phrase can open Spotify, set the volume and lock the screen.",
  "Eco mode (System) cuts CPU and GPU use: no blurs, slower polling, a calmer Mochi.",
  "Game mode (Features) removes Lyra's key listeners while a game runs, so nothing of her is in your keyboard path.",
  "Everything Lyra remembers is in Privacy & Memory, and every entry has its own Forget button.",
];

const go = (page: string): void => { window.dispatchEvent(new CustomEvent("lyra-settings-goto", { detail: page })); };

export function homeCards(kit: Kit): HTMLElement[] {
  const grid = h("div", { class: "p9-grid" });
  const hero = h("div", { class: "p9-hero" });
  const when = new Date().getHours();
  hero.append(h("div", { class: "p9-hero-t", text: when < 5 ? "Still up?" : when < 12 ? "Good morning" : when < 18 ? "Good afternoon" : "Good evening" }),
    h("div", { class: "p9-hero-s", text: "Here is how Lyra is doing. Tap a tile to change it." }));

  const tileEl = (t: Tile): HTMLElement => {
    const b = h("button", { class: `p9-tile ${t.tone}`, type: "button", "aria-label": `${t.title}: ${t.value}. Open ${t.title} settings.` },
      h("span", { class: "p9-tile-head" }, h("span", { class: "p9-tile-ic", html: lineIcon(t.icon, 18) }), h("span", { class: "p9-tile-t", text: t.title }), StatusPill(t.tone, t.pill)),
      h("span", { class: "p9-tile-v", text: t.value }),
      h("span", { class: "p9-tile-s", text: t.sub }));
    b.addEventListener("click", () => go(t.page));
    return b;
  };
  const off = (page: string, icon: string, title: string): Tile => ({ page, icon, title, tone: "idle", pill: "Unknown", value: "Could not check", sub: "Is Lyra's backend running?" });

  async function load(): Promise<void> {
    const [health, llm, voice, p2, notes, plugins, apps, shortcuts, privacy] = await Promise.all([
      api("/health"), api("/settings/llm"), api("/settings/voice"), api("/p2/settings"), api("/p7/notetaker/status"),
      api("/plugins"), api("/apps"), api("/shortcuts"), api("/settings/privacy"),
    ]);
    const tiles: Tile[] = [];

    tiles.push(health.ok
      ? { page: "advanced", icon: "advanced", title: "Backend", tone: "ok", pill: "Running", value: "Lyra is awake", sub: "Logs, restarts and diagnostics" }
      : { page: "advanced", icon: "advanced", title: "Backend", tone: "err", pill: "Offline", value: "Lyra is not answering", sub: "Open Advanced to restart it" });

    if (llm.ok) {
      const p = String(llm.data.provider || "openrouter");
      const has = p === "ollama" ? !!llm.data.has_ollama : !!llm.data[`has_${p}`];
      const model = String(llm.data[`${p}_model`] || "automatic");
      tiles.push({ page: "ai", icon: "ai", title: "AI", tone: has ? "ok" : "warn", pill: has ? "Ready" : "No key", value: p === "ollama" ? "Ollama (this PC)" : p[0].toUpperCase() + p.slice(1), sub: has ? model : "Add a key so Lyra can think" });
    } else tiles.push(off("ai", "ai", "AI"));

    if (voice.ok) {
      const mic = String(voice.data.audio_input || "Default Microphone");
      tiles.push({ page: "voice", icon: "voice", title: "Voice", tone: "ok", pill: voice.data.tts_engine === "offline" ? "Offline voice" : "Microsoft voice", value: mic === "Default Microphone" ? "Default microphone" : mic, sub: `Talk key: ${prettyKey(String(p2.data?.settings?.p2_talk_key || "rctrl"))}` });
    } else tiles.push(off("voice", "voice", "Voice"));

    if (voice.ok && p2.ok) {
      const on = voice.data.dictation_enabled !== false;
      tiles.push({ page: "p2_dictation", icon: "p2_dictation", title: "Dictation", tone: on ? "ok" : "idle", pill: on ? "On" : "Off", value: `Hold ${prettyKey(String(p2.data.settings?.p2_dictation_key || "lalt"))}`, sub: "Talk in any window, text appears" });
    } else tiles.push(off("p2_dictation", "p2_dictation", "Dictation"));

    if (notes.ok) {
      const rec = !!notes.data.recorder?.recording;
      const busy = !!notes.data.processing?.stage;
      tiles.push({ page: "notetaker", icon: "notetaker", title: "Recording", tone: rec ? "err" : busy ? "info" : "idle", pill: rec ? "Recording" : busy ? "Making notes" : "Ready", value: rec ? "A meeting is being recorded" : "Screen and meeting notes", sub: notes.data.settings?.p7_summarize ? "Summaries on" : "Summaries off" });
    } else tiles.push(off("notetaker", "notetaker", "Recording"));

    if (plugins.ok) {
      const list = (plugins.data.plugins ?? []) as Array<{ enabled: boolean }>;
      const wa = ((apps.data?.apps ?? []) as Array<{ id: string; connected: boolean }>).find((a) => a.id === "whatsapp");
      tiles.push({ page: "apps", icon: "apps", title: "Apps & plugins", tone: wa?.connected ? "ok" : "idle", pill: wa?.connected ? "WhatsApp linked" : "WhatsApp not linked", value: `${list.filter((p) => p.enabled).length} plugin${list.length === 1 ? "" : "s"} active`, sub: "Link WhatsApp, manage plugins" });
    } else tiles.push(off("apps", "apps", "Apps & plugins"));

    if (shortcuts.ok) {
      const n = (shortcuts.data.shortcuts ?? []).length;
      tiles.push({ page: "shortcuts", icon: "shortcuts", title: "Shortcuts", tone: "info", pill: n ? `${n} voice` : "Keys only", value: "Keys and voice shortcuts", sub: n ? "Say a phrase, Lyra runs the chain" : "Build your first voice shortcut" });
    } else tiles.push(off("shortcuts", "shortcuts", "Shortcuts"));

    if (privacy.ok) {
      const log = privacy.data.activity_log_enabled !== false;
      tiles.push({ page: "privacy", icon: "privacy", title: "Privacy", tone: "ok", pill: "Local only", value: privacy.data.confirm_before_click === false ? "Clicks without asking" : "Asks before clicking", sub: log ? "Activity log on" : "Activity log off" });
    } else tiles.push(off("privacy", "privacy", "Privacy"));

    clear(grid);
    for (const t of tiles) grid.append(tileEl(t));
  }

  const tip = h("div", { class: "p9-tip-text" });
  let ti = Math.floor(Math.random() * TIPS.length);
  const showTip = (): void => { tip.textContent = TIPS[ti]; };
  showTip();
  const problems = h("div", { class: "hint", role: "status", "aria-live": "polite" });

  const grids = h("div", {}, hero, grid);
  whenVisible(grids, () => void load(), "home");

  const actions = kit.card("Quick actions",
    kit.item("Check for problems", "Looks for missing voice models, a busy port, a missing AI key or no microphone.",
      button("Run the check", async () => {
        problems.textContent = "Checking…";
        const r = await api("/diagnostics");
        const list = (r.data?.problems ?? []) as string[];
        problems.textContent = !r.ok ? r.error || "Could not reach Lyra." : list.length ? list.map((p, i) => `${i + 1}. ${p}`).join(" ") : "All good: models, microphone and key look fine.";
      }, "primary")),
    h("div", { class: "p9-pad" }, problems),
    kit.item("Take the tour", "A quick walk through everything Lyra can do.", button("Replay the tour", () => window.dispatchEvent(new Event("lyra-settings-tour")))),
    kit.item("Refresh the tiles", null, button("Refresh", () => void load())));
  const tips = kit.card("Did you know",
    h("div", { class: "item" }, h("div", { class: "row" }, tip, button("Another one", () => { ti = (ti + 1) % TIPS.length; showTip(); }))));
  return [grids, actions, tips];
}

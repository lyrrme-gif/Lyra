// Setup wizard: the data and the small builders (no wizard state in here).
// Tidy 4 B1: moved out of setupWizard.ts, text unchanged except that everything is exported.

import { h } from "../../../shared/views/dom";
import { THEME_LOOKS } from "../themePreview";

// ── Data ─────────────────────────────────────────────────────────────────────

export const THEMES = THEME_LOOKS;
export const MATERIALS: Array<{ id: "black" | "frost" | "clear" | "glass" | "glass2"; name: string }> = [{ id: "black", name: "Black" }, { id: "frost", name: "Frost" }, { id: "clear", name: "Clear" }, { id: "glass", name: "Glass" }, { id: "glass2", name: "Glass 2" }];

export const REPLY_MODES: Array<{ id: "mochi" | "both" | "speak"; name: string; note: string }> = [
  { id: "mochi", name: "Mochi sounds", note: "The Mochi plays a sound and a little animation, with a subtitle, instead of speaking." },
  { id: "both", name: "Both", note: "The sound and the voice." },
  { id: "speak", name: "Speak", note: "Voice only." },
];

export const PROVIDERS = [
  { id: "openrouter", name: "OpenRouter", key: "openrouter_api_key", placeholder: "sk-or-…", url: "https://openrouter.ai/settings/keys",
    note: "One key, hundreds of models. Has free ones.", steps: ["Sign in or create an account", "Open Keys and press Create Key", "Copy it and paste it here"] },
  { id: "gemini", name: "Google Gemini", key: "gemini_api_key", placeholder: "AIza…", url: "https://aistudio.google.com/api-keys",
    note: "Fast and generous free tier. Sees images too.", steps: ["Sign in with your Google account", "Open API keys and create one", "Copy it and paste it here"] },
  { id: "groq", name: "Groq", key: "groq_api_key", placeholder: "gsk_…", url: "https://console.groq.com/keys",
    note: "Very fast answers. Free tier.", steps: ["Create or sign in to a Groq account", "Open API Keys and create one", "Copy it and paste it here"] },
  { id: "ollama", name: "Ollama", key: "ollama_api_key", placeholder: "No key needed", url: "https://ollama.com/download",
    note: "Runs on your PC. No key, no internet.", steps: ["Install and start Ollama", "Run: ollama pull llama3.2:3b", "Press Continue. Nothing else is needed"] },
] as const;
export type ProviderId = typeof PROVIDERS[number]["id"];

export type StepId = "welcome" | "talk" | "commands" | "dictate" | "circle" | "look" | "island" | "replies" | "mochi" | "wheel"
  | "f-island" | "f-daily" | "f-pc" | "record" | "f-helpers" | "whatsapp" | "models" | "keys" | "privacy" | "ready";
// "models" sits right after "welcome": speech recognition is required (without it dictation and commands are poor), and every
// page after it (talk, commands, dictate, circle ...) uses it. First setup cannot continue until it is downloaded.
export const STEPS: StepId[] = ["welcome", "models", "talk", "commands", "dictate", "circle", "look", "island", "replies", "mochi", "wheel",
  "f-island", "f-daily", "f-pc", "record", "f-helpers", "whatsapp", "keys", "privacy", "ready"];

export const OWN_PAGE_IDS = new Set(["mascot", "mascot_stay", "circle_ask", "record"]);        // they have their own page, so the feature pages skip them
export const DICTATION_PHRASE = "Hi Sam, can we move our meeting to Friday? Thanks!";

/** What you can say, and what you get. Each has a small scene that plays on the Commands page. */
export interface Command { say: string; short: string; scene: () => HTMLElement }
export const COMMANDS: Command[] = [
  { say: "Search lo-fi beats on YouTube", short: "Search the web or YouTube", scene: () => h("div", { class: "wz-cs wz-cs-search", html:
    `<div class="wz-cs-head"><b class="yt">▶</b><span>YouTube · lo-fi beats</span></div>
     <div class="wz-cs-vid"><i style="background:linear-gradient(135deg,#7a5cff,#2b3a8f)"></i><span><b>lofi hip hop radio · beats to relax/study to</b><small>Live · 12K watching</small></span></div>
     <div class="wz-cs-vid"><i style="background:linear-gradient(135deg,#ff8f6b,#c2406a)"></i><span><b>1 hour of calm lo-fi · focus mix</b><small>1:02:14 · 2.1M views</small></span></div>
     <div class="wz-cs-vid"><i style="background:linear-gradient(135deg,#3fc6b0,#1d6e80)"></i><span><b>Rainy day lo-fi · no ads</b><small>48:20 · 640K views</small></span></div>` }) },
  { say: "Play some Daft Punk", short: "Play music", scene: () => h("div", { class: "wz-cs wz-cs-music", html:
    `<i class="art"></i><div class="meta"><b>Get Lucky</b><small>Daft Punk</small><div class="bar"><u></u></div></div><div class="ctl"><span>⏮</span><span class="play">❚❚</span><span>⏭</span></div>` }) },
  { say: "Set a timer for 10 minutes", short: "Timers and reminders", scene: () => h("div", { class: "wz-cs wz-cs-timer", html:
    `<div class="ring"><b>9:58</b></div><div class="meta"><b>Timer</b><small>10 minutes · stays in the small island</small></div>` }) },
  { say: "Remind me at 5 pm to call mum", short: "Reminders", scene: () => h("div", { class: "wz-cs wz-cs-remind", html:
    `<span class="bell">🔔</span><div class="meta"><b>Reminder set</b><small>Call mum · today, 5:00 PM</small></div>` }) },
  { say: "What's the weather tomorrow?", short: "Weather", scene: () => h("div", { class: "wz-cs wz-cs-weather", html:
    `<span class="sun">☀</span><div class="meta"><b>24°</b><small>Tomorrow · mostly sunny · H 26° L 17°</small></div>` }) },
  { say: "Add bread to my to-do list", short: "Your to-do list", scene: () => h("div", { class: "wz-cs wz-cs-todo", html:
    `<div class="row"><i></i><span>Call the bank</span></div><div class="row"><i></i><span>Finish the report</span></div><div class="row new"><i></i><span>Bread</span></div>` }) },
  { say: "Translate good morning to French", short: "Translate", scene: () => h("div", { class: "wz-cs wz-cs-trans", html:
    `<small>English → French</small><b>Bonjour</b><small class="dim">“Good morning”</small>` }) },
  { say: "Start recording", short: "Record your screen", scene: () => h("div", { class: "wz-cs wz-cs-rec", html:
    `<span class="dot"></span><div class="meta"><b>Recording</b><small>00:03 · say “stop recording” to finish</small></div>` }) },
];

// ── Small builders ────────────────────────────────────────────────────────────

export const ICON_CURSOR = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M5 3l14 8-6.5 1.8L9.5 19z"/></svg>';
export const ICON_MAIL = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3.5 7l8.5 6 8.5-6"/></svg>';
export const ICON_LINK = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';
export const ICON_WAVE = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M4 10v4M8 6v12M12 9v6M16 4v16M20 9v6"/></svg>';
export const ICON_RING = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><ellipse cx="12" cy="12" rx="8.5" ry="6.5" stroke-dasharray="3.2 3"/></svg>';
export const ICON_VOICE = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>';

export const icon = (svg: string, cls = ""): HTMLElement => h("span", { class: cls, html: svg });

export function toggle(on: boolean, onChange: (v: boolean) => void): HTMLElement {
  const el = h("button", { class: "wz-switch" + (on ? " on" : ""), type: "button", role: "switch", "aria-checked": on ? "true" : "false" });
  el.addEventListener("click", () => {
    const next = !el.classList.contains("on");
    el.classList.toggle("on", next);
    el.setAttribute("aria-checked", String(next));
    onChange(next);
  });
  return el;
}

export const key = (text: string, on = false): HTMLElement => h("span", { class: "wz-key" + (on ? " on" : ""), text });
export const chip = (text: string, cls = ""): HTMLElement => h("span", { class: "wz-chip " + cls, text });
export const bars = (): HTMLElement => h("span", { class: "wz-bars" }, h("i", {}), h("i", {}), h("i", {}), h("i", {}));

/** A pretend desktop: wallpaper, taskbar, and whatever goes on it. */
export function desk(...kids: Array<Node | null>): HTMLElement {
  return h("div", { class: "wz-desk" },
    ...kids,
    h("div", { class: "wz-taskbar" },
      h("span", { class: "wz-tb-dots" }, h("i", {}), h("i", {}), h("i", {}), h("i", {})),
      h("span", { class: "wz-tb-clock", text: "10:24" })));
}

export const mb = (n: number) => `${Math.round(n / 1e6)} MB`;

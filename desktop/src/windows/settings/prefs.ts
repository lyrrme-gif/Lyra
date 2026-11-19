// Settings: the backend preference groups (notifications, privacy, ai, voice, music, advanced, features) and the controls bound to them.
// Stored in the backend's settings.json; read / written over /settings/<group>. Moved out of main.ts (Tidy 4, A1) with the code unchanged.

import { h } from "../../shared/views/dom";
import { setEco } from "../../shared/core/eco";
import { LYRA, flashSaved, toggle } from "./pageKit";

export type PrefVal = boolean | number | string;
export type Prefs = { data: Record<string, PrefVal>; set: (key: string, value: PrefVal) => void; flush: () => Promise<boolean> };

export const PREF_DEFAULTS: Record<string, Record<string, PrefVal>> = {
  notifications: {
    notify_toast_ms: 4000,
    notify_reminders: true,
    notify_calls_only: false,
    notify_other_apps: true,
    notify_muted_apps: "",
    notify_quiet_enabled: false,
    notify_quiet_start: "22:00",
    notify_quiet_end: "07:00",
  },
  privacy: {
    confirm_before_click: true,
    activity_log_enabled: true,
  },
  ai: {
    llm_fallback_provider: "",
    reply_style: "balanced",
    watch_region: "",   // 2-letter country for "where to watch"; "" = LYRA_REGION, then the Windows region
    convo_memory_turns: 6,            // same as engine/core/settings_store.py (config.CONVO_MEMORY_TURNS)
    convo_idle_reset_seconds: 180,    // 0 = never (config.CONVO_IDLE_RESET_SECONDS)
  },
  voice: {
    audio_input: "Default Microphone",
    audio_output: "Default Speaker",
    tts_voice: "",
    tts_engine: "edge",
    dictation_enabled: true,
    dictation_hotkey: "ctrl+alt",
    dictation_hotkey_mode: "hold",
    dictation_polish: true,
    mochi_sound_mode: "mochi",
    whisper_model: "base",
    whisper_threads: 0,
    speech_idle_unload_min: 5,
    whisper_idle_unload_min: 10,
    low_priority_backend: true,
    tts_auto_language: true,
    dictation_refine: true,
    dictation_refine_early: false,
    wake_name: "Lyra",
    piper_model: "",
    offline_voice: "",
    piper_noise: 0.85,
    piper_noise_w: 1,
    piper_length: 1,
    tts_rate_pct: 0,   // Speech speed, -30..+30 %, 0 = normal
    barge_in: "",      // "" = follow the LYRA_BARGE_IN variable (off unless set) | on | off
  },
  music: {
    music_recognition_mode: "manual",
  },
  advanced: {
    log_level: "INFO",
  },
  features: {
    feature_notifications: true,
    feature_clipboard: true,
    feature_downloads: true,
    feature_volume: true,
    feature_status: true,
    feature_light_mode: true,
    feature_circle_ask: true,
    feature_eco_mode: false,
    proactive_enabled: true,
    timer_alarm_sound: true,
  },
};

export async function loadPrefs(group: string): Promise<Prefs> {
  const data: Record<string, PrefVal> = { ...PREF_DEFAULTS[group] };
  try {
    const r = await fetch(`${LYRA}/settings/${group}`);
    if (r.ok) Object.assign(data, await r.json());
    if (group === "features") setEco(data.feature_eco_mode === true);
  } catch {
    /* backend offline: defaults until it is back */
  }
  let pending: Record<string, PrefVal> = {};
  let timer = 0;
  let saving: Promise<boolean> | null = null;
  const flush = async (): Promise<boolean> => {
    window.clearTimeout(timer);
    const body = pending;
    pending = {};
    if (!Object.keys(body).length) return true;
    const request = (async () => {
      try {
        const r = await fetch(`${LYRA}/settings/${group}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!r.ok) throw new Error(r.statusText);
        Object.assign(data, await r.json()); // the backend clamps; keep its value
        if (group === "features") setEco(data.feature_eco_mode === true);   // every window follows through localStorage
        flashSaved();
        return true;
      } catch {
        // Put the values back in the queue so a later change/retry cannot silently lose them.
        pending = { ...body, ...pending };
        flashSaved(false);
        return false;
      }
    })();
    saving = request;
    try { return await request; } finally { if (saving === request) saving = null; }
  };
  return {
    data,
    set(key, value) {
      data[key] = value;
      pending[key] = value;
      window.clearTimeout(timer);
      // Normal controls are batched briefly; this is still persisted automatically.
      timer = window.setTimeout(() => void flush(), 150);
    },
    flush: async () => {
      if (saving) await saving;
      return flush();
    },
  };
}

export function prefToggle(p: Prefs, key: string): HTMLElement {
  return toggle(p.data[key] === true, (v) => p.set(key, v));
}

/** Number box; `scale` converts between the shown unit and the stored one (e.g. s ↔ ms). */
export function prefNumber(p: Prefs, key: string, min: number, max: number, step = 1, scale = 1): HTMLInputElement {
  const el = h("input", {
    type: "number",
    min: String(min),
    max: String(max),
    step: String(step),
    value: String(Number(p.data[key]) / scale),
    style: "width:5rem",
  }) as HTMLInputElement;
  el.addEventListener("change", () => {
    const v = Math.min(max, Math.max(min, Number(el.value) || min));
    el.value = String(v);
    p.set(key, Math.round(v * scale));
  });
  return el;
}

export function prefTime(p: Prefs, key: string): HTMLInputElement {
  const el = h("input", { type: "time", value: String(p.data[key]) }) as HTMLInputElement;
  el.addEventListener("change", () => {
    if (el.value) p.set(key, el.value);
  });
  return el;
}

/** Dropdown bound to a pref. `options` = [value, label]; an unknown saved value is kept as its own entry. */
export function prefSelect(p: Prefs, key: string, options: Array<[string, string] | [string, string, string]>, unknownLabel = (v: string) => v): HTMLSelectElement {
  const el = h("select", {}) as HTMLSelectElement;
  const cur = String(p.data[key] ?? "");
  const list: Array<[string, string] | [string, string, string]> = options.some(([v]) => v === cur) ? options : [...options, [cur, unknownLabel(cur)] as [string, string]];
  for (const [v, label, desc] of list) {
    const o = h("option", { value: v, text: label }) as HTMLOptionElement;
    if (desc) o.dataset.desc = desc;      // shown under the title when the choice is drawn as a card (choiceKit.ts)
    el.append(o);
  }
  el.value = cur;
  el.addEventListener("change", () => p.set(key, el.value));
  return el;
}

/** Slider bound to a numeric pref; saves on release, shows the live value through `fmt`. */
export function prefRange(p: Prefs, key: string, min: number, max: number, step: number, fmt: (v: number) => string): HTMLElement[] {
  const val = h("span", { class: "val", text: fmt(Number(p.data[key])) });
  const el = h("input", {
    type: "range",
    min: String(min),
    max: String(max),
    step: String(step),
    value: String(p.data[key]),
  }) as HTMLInputElement;
  el.addEventListener("input", () => (val.textContent = fmt(Number(el.value))));
  el.addEventListener("change", () => p.set(key, Number(el.value)));
  return [el, val];
}

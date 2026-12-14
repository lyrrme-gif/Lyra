// Settings -> the one table of "what is the default of this setting, and is it changed?".
//
// Rows in Settings are built in many places and stored in four different ways (localStorage extras, the Settings object,
// backend prefs, feature switches). Instead of touching every row, this file lists them once. It drives:
//   - the "changed from default" dot on a row (resetUi.ts finds the row by page + card + label),
//   - "Reset this page" and "Reset all" (they work on pages that have not been built yet, because they never need the DOM).
// Nothing here renames or drops a stored key. Things that are not preferences (API keys, sign-ins, memory, indexed
// folders, recordings, shortcuts) are deliberately NOT in this table, so no reset can ever wipe them.

import { DEFAULT_EXTRAS, DEFAULT_SETTINGS, readExtras, writeExtras, type LiveActivity, type Settings, type UiExtras } from "../../shared/core/state";
import { p2Cache, p2Put } from "./panels/panelBasics";

export interface Spec {
  /** Settings page (tab id) the row lives on. */
  page: string;
  /** Title of the card the row is in, when the same label appears in several cards (Live Activities). */
  card?: string;
  /** The row's label exactly as shown; empty = no row of its own (it only counts for the page / reset all). */
  label: string;
  changed(): boolean;
  reset(): void;
}

type PrefVal = boolean | number | string;
export interface PrefsLike { data: Record<string, PrefVal>; set(key: string, value: PrefVal): void }

export interface RegistryCtx {
  settings(): Settings;
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void;
  prefs: Record<"notifications" | "privacy" | "ai" | "voice" | "advanced" | "features" | "music", PrefsLike>;
  prefDefaults: Record<string, Record<string, PrefVal>>;
  activities: Array<{ id: LiveActivity; label: string }>;
  /** Island feature switches (Features page + the Mochi switches): label, whether it differs from its default, put it back. */
  features: Array<{ page: string; card?: string; label: string; changed(): boolean; reset(): void }>;
  writeIslandPosition(p: "floating" | "attached"): void;
  setKeepClipboard(v: boolean): void;
}

const same = (a: unknown, b: unknown): boolean => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 1e-9 : a === b);

/** Defaults of the backend feature prefs that have no entry in PREF_DEFAULTS. Mirrors engine/core/settings_store.py. */
const FEATURE_PREF_DEFAULTS: Record<string, PrefVal> = {
  pomo_focus_min: 25, pomo_break_min: 5, pomo_long_break_min: 15,
  proactive_break_minutes: 50, proactive_hydration_minutes: 90, proactive_bedtime_time: "23:00",
  proactive_cpu_percent: 90, proactive_ram_percent: 90, proactive_disk_percent: 92,
  feature_eco_mode: false, feature_game_mode: true,
  feature_mascot: false, feature_mascot_stay: false, feature_mascot_activities: true, mascot_shape: "cloud", mascot_size: "medium",
};

export function buildSpecs(c: RegistryCtx): Spec[] {
  const out: Spec[] = [];
  const add = (s: Spec): void => { out.push(s); };

  // ── localStorage extras (UiExtras) ──
  const extra = <K extends keyof UiExtras>(page: string, label: string, key: K, card?: string, after?: () => void): void =>
    add({ page, card, label, changed: () => !same(readExtras()[key], DEFAULT_EXTRAS[key]),
          reset: () => { writeExtras({ [key]: DEFAULT_EXTRAS[key] } as Partial<UiExtras>); after?.(); } });
  const flag = (page: string, card: string, label: string, key: "activities" | "sound" | "mochi", a: LiveActivity): void =>
    add({ page, card, label, changed: () => readExtras()[key]?.[a] === false,
          reset: () => { const cur = readExtras(); const next = { ...cur[key] }; delete next[a]; writeExtras({ [key]: next } as Partial<UiExtras>); } });

  // ── the Settings object ──
  const setting = <K extends keyof Settings>(page: string, label: string, key: K): void =>
    add({ page, label, changed: () => !same(c.settings()[key], DEFAULT_SETTINGS[key]), reset: () => c.setSetting(key, DEFAULT_SETTINGS[key]) });

  // ── backend prefs ──
  const pref = (page: string, label: string, p: PrefsLike, key: string, def: PrefVal, card?: string): void =>
    add({ page, card, label, changed: () => p.data[key] !== undefined && !same(p.data[key], def), reset: () => p.set(key, def) });
  const group = (g: keyof RegistryCtx["prefs"], key: string): PrefVal => c.prefDefaults[g]?.[key] as PrefVal;

  // Look
  add({ page: "look", label: "Shape", changed: () => readExtras().shapeNotchless !== DEFAULT_EXTRAS.shapeNotchless,
        reset: () => { writeExtras({ shapeNotchless: DEFAULT_EXTRAS.shapeNotchless }); c.writeIslandPosition(DEFAULT_EXTRAS.shapeNotchless === "notch" ? "attached" : "floating"); } });
  extra("look", "Material", "compactStyle");
  extra("look", "Glass 2 effect", "glass2Effect");
  setting("look", "Auto-close", "autoCloseInterval");
  setting("look", "Auto-hide", "islandAutoHide");
  setting("look", "Island lives on", "screen");
  setting("look", "Small island hides after", "compactAutoHideInterval");
  extra("look", "Keep chat after reconnect", "keepChat");
  extra("look", "Pointer dodge", "pointerDodge");

  // Live Activities: ONE sound and ONE Mochi switch (card "Effects") + one row per activity (card "Show on the notch").
  // The labels are the rows built in main.ts (effectsCard / showOnNotchCard). The island still reads one flag per activity (UiExtras sound / mochi),
  // and the three switches write all of them, so an effect counts as changed while ANY activity it applies to has it off.
  const NO_EFFECT: Record<"sound" | "mochi", LiveActivity[]> = { sound: [], mochi: ["clipboard", "listening"] };   // same as main.ts
  for (const [key, label] of [["sound", "Sound"], ["mochi", "Mochi reacts"]] as Array<["sound" | "mochi", string]>) {
    add({ page: "live", card: "Effects", label,
          changed: () => c.activities.some((a) => !NO_EFFECT[key].includes(a.id) && readExtras()[key]?.[a.id] === false),
          reset: () => writeExtras({ [key]: {} } as Partial<UiExtras>) });   // no entries = every activity on
  }
  for (const a of c.activities) flag("live", "Show on the notch", a.label, "activities", a.id);
  // Music: the player, its lyrics and song recognition (Settings > Music, pages/musicPage.ts). Same stored keys as when they sat on Live Activities.
  extra("music", "Music player colours", "musicTheme", "Player");
  extra("music", "Hide while music plays", "hideCompact", "Player");
  extra("music", "Text on the small island", "pillText", "Lyrics");
  extra("music", "Lyrics on the small island", "lyricWords", "Lyrics");
  extra("music", "Lyrics in the player", "lyricFill", "Lyrics");
  extra("music", "Word-by-word for every song", "lyricEstimate", "Lyrics");
  pref("music", "Recognition mode", c.prefs.music, "music_recognition_mode", group("music", "music_recognition_mode"), "Song recognition");
  add({ page: "live", card: "Clipboard", label: "Keep clipboard", changed: () => readExtras().keepClipboard !== DEFAULT_EXTRAS.keepClipboard,
        reset: () => { writeExtras({ keepClipboard: DEFAULT_EXTRAS.keepClipboard }); c.setKeepClipboard(DEFAULT_EXTRAS.keepClipboard); } });
  const f = c.prefs.features;
  pref("live", "Focus length", f, "pomo_focus_min", FEATURE_PREF_DEFAULTS.pomo_focus_min, "Timers");
  pref("live", "Short break", f, "pomo_break_min", FEATURE_PREF_DEFAULTS.pomo_break_min, "Timers");
  pref("live", "Long break", f, "pomo_long_break_min", FEATURE_PREF_DEFAULTS.pomo_long_break_min, "Timers");
  const n = c.prefs.notifications;
  pref("live", "Pop-up duration", n, "notify_toast_ms", group("notifications", "notify_toast_ms"), "Messages");
  pref("live", "All other apps", n, "notify_other_apps", group("notifications", "notify_other_apps"), "Messages");
  pref("live", "Muted apps", n, "notify_muted_apps", group("notifications", "notify_muted_apps"), "Messages");
  pref("live", "Only calls", n, "notify_calls_only", group("notifications", "notify_calls_only"), "Messages");
  const quiet = ["notify_quiet_enabled", "notify_quiet_start", "notify_quiet_end"];
  add({ page: "live", card: "Messages", label: "Quiet hours",
        changed: () => quiet.some((k) => n.data[k] !== undefined && !same(n.data[k], group("notifications", k))),
        reset: () => quiet.forEach((k) => n.set(k, group("notifications", k))) });
  pref("live", "Calendar reminders", n, "notify_reminders", group("notifications", "notify_reminders"), "Reminders");

  // Mochi (the page is built from hero controls, so these have no row of their own: they count for the page and Reset all)
  const m = c.prefs.features;
  for (const [k, def] of [["feature_mascot", false], ["feature_mascot_stay", false], ["feature_mascot_activities", true], ["mascot_shape", "cloud"], ["mascot_size", "medium"]] as Array<[string, PrefVal]>) {
    add({ page: "mochi", label: "", changed: () => m.data[k] !== undefined && !same(m.data[k], def), reset: () => m.set(k, def) });
  }
  pref("mochi", "Done, opened, errors", c.prefs.voice, "mochi_sound_mode", group("voice", "mochi_sound_mode"));

  // Voice & AI
  pref("ai", "Fallback provider", c.prefs.ai, "llm_fallback_provider", group("ai", "llm_fallback_provider"));
  pref("ai", "Reply length & style", c.prefs.ai, "reply_style", group("ai", "reply_style"));
  pref("voice", "Microphone", c.prefs.voice, "audio_input", group("voice", "audio_input"));
  pref("voice", "Speaker", c.prefs.voice, "audio_output", group("voice", "audio_output"));
  pref("voice", "Voice engine", c.prefs.voice, "tts_engine", group("voice", "tts_engine"));
  pref("voice", "Microsoft voice", c.prefs.voice, "tts_voice", group("voice", "tts_voice"));
  pref("p2_dictation", "Dictation", c.prefs.voice, "dictation_enabled", group("voice", "dictation_enabled"));
  // The double-tap switch is one of the /p2/ settings (engine/voice/dictation_clean.py), not part of the Voice prefs group.
  add({ page: "p2_dictation", label: "Double-tap to keep listening", changed: () => p2Cache.p2_handsfree === false, reset: () => p2Put("p2_handsfree", true) });

  // Apps & Tools: the on/off switches (island tabs, helpers, Mochi) and the heads-up thresholds
  for (const ft of c.features) add({ page: ft.page, card: ft.card, label: ft.label, changed: ft.changed, reset: ft.reset });
  pref("features", "Break interval", f, "proactive_break_minutes", FEATURE_PREF_DEFAULTS.proactive_break_minutes);
  pref("features", "Hydration interval", f, "proactive_hydration_minutes", FEATURE_PREF_DEFAULTS.proactive_hydration_minutes);
  pref("features", "CPU alert threshold", f, "proactive_cpu_percent", FEATURE_PREF_DEFAULTS.proactive_cpu_percent);
  pref("features", "Memory alert threshold", f, "proactive_ram_percent", FEATURE_PREF_DEFAULTS.proactive_ram_percent);
  pref("features", "Disk alert threshold", f, "proactive_disk_percent", FEATURE_PREF_DEFAULTS.proactive_disk_percent);
  pref("features", "Bedtime", f, "proactive_bedtime_time", FEATURE_PREF_DEFAULTS.proactive_bedtime_time);
  for (const [k, label, def] of [["proactive_deadlines", "deadlines", true], ["proactive_break", "break", true], ["proactive_hydration", "hydration", false], ["proactive_bedtime", "bedtime", false], ["proactive_resources", "resources", true]] as Array<[string, string, boolean]>) {
    add({ page: "features", card: "Smart heads-ups", label, changed: () => f.data[k] !== undefined && f.data[k] !== def, reset: () => f.set(k, def) });
  }
  pref("features", "Switch Lyra's key shortcuts off while you play", f, "feature_game_mode", FEATURE_PREF_DEFAULTS.feature_game_mode);

  // Privacy & Data
  pref("privacy", "Confirm before clicking", c.prefs.privacy, "confirm_before_click", group("privacy", "confirm_before_click"));

  // System
  extra("system", "White theme", "settingsLight", "Appearance", () => { document.documentElement.dataset.dTheme = "dark"; });   // Reset: back to dark at once
  add({ page: "system", label: "Sound", changed: () => !same(c.settings().soundEnabled, DEFAULT_SETTINGS.soundEnabled) || !same(c.settings().soundVolume, DEFAULT_SETTINGS.soundVolume),
        reset: () => { c.setSetting("soundEnabled", DEFAULT_SETTINGS.soundEnabled); c.setSetting("soundVolume", DEFAULT_SETTINGS.soundVolume); } });
  setting("system", "Launch at startup", "autostart");
  pref("system", "Eco mode", f, "feature_eco_mode", FEATURE_PREF_DEFAULTS.feature_eco_mode);
  pref("advanced", "Log level", c.prefs.advanced, "log_level", group("advanced", "log_level"));

  // Settings extras (phase 9): speech, performance, wake name, dictation checks, alarm, recognition mode, activity log
  const vp = c.prefs.voice;
  pref("voice", "Speech model size", vp, "whisper_model", group("voice", "whisper_model"));
  pref("voice", "CPU threads for speech", vp, "whisper_threads", group("voice", "whisper_threads"));
  pref("voice", "Free the main speech model after", vp, "speech_idle_unload_min", group("voice", "speech_idle_unload_min"));
  pref("voice", "Free the Whisper model after", vp, "whisper_idle_unload_min", group("voice", "whisper_idle_unload_min"));
  pref("voice", "Speak in the reply's language", vp, "tts_auto_language", group("voice", "tts_auto_language"));
  pref("voice", "Name you say", vp, "wake_name", group("voice", "wake_name"));
  // Phase 4: values that used to be fixed in config.py. Their defaults are the old config.py values (see engine/core/runtime_prefs.py).
  pref("voice", "Speech speed", vp, "tts_rate_pct", group("voice", "tts_rate_pct"));
  pref("voice", "Interrupt Lyra while she speaks", vp, "barge_in", group("voice", "barge_in"));
  pref("ai", "Turns she remembers", c.prefs.ai, "convo_memory_turns", group("ai", "convo_memory_turns"), "Replies & memory");
  pref("ai", "Reset chat after idle", c.prefs.ai, "convo_idle_reset_seconds", group("ai", "convo_idle_reset_seconds"), "Replies & memory");
  // Phase 3: the country for "where to watch" and the Piper (advanced) card. The keys of "Search & content keys" are secrets:
  // they are NOT in this table, so no reset (this page, Reset all) can ever wipe them.
  pref("ai", "Country for where to watch", c.prefs.ai, "watch_region", group("ai", "watch_region"));
  pref("voice", "Piper voice file", vp, "piper_model", group("voice", "piper_model"));
  pref("voice", "Offline voice engine", vp, "offline_voice", group("voice", "offline_voice"));
  pref("voice", "Piper variation", vp, "piper_noise", group("voice", "piper_noise"));
  pref("voice", "Piper rhythm variation", vp, "piper_noise_w", group("voice", "piper_noise_w"));
  pref("voice", "Piper speed", vp, "piper_length", group("voice", "piper_length"));
  pref("p2_dictation", "Fix the text when you stop", vp, "dictation_refine", group("voice", "dictation_refine"));
  pref("p2_dictation", "Check sentences while you talk", vp, "dictation_refine_early", group("voice", "dictation_refine_early"));
  pref("system", "Keep Lyra out of the way", vp, "low_priority_backend", group("voice", "low_priority_backend"));
  pref("live", "Alarm sound", f, "timer_alarm_sound", group("features", "timer_alarm_sound"), "Timers");
  pref("privacy", "Keep an activity log", c.prefs.privacy, "activity_log_enabled", group("privacy", "activity_log_enabled"));
  return out;
}

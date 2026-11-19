// Settings > Live Activities: the card "Effects", the card "Show on the notch" and one card per activity that has settings of its own.
// Tidy 4 A7: moved out of main.ts, text unchanged. main.ts still builds the page: `[liveStage.el, ...liveCards(notifyPrefs, featurePrefs, musicPrefs, liveStage)]`
// and hands `ACTIVITY_DEFS` to buildSpecs (registry.ts), so it is exported.

import { h } from "../../../shared/views/dom";
import { LIVE_ACTIVITIES, readExtras, writeExtras, type LiveActivity, type UiExtras } from "../../../shared/core/state";
import { prefPick } from "../panels/panelKit";
import { LYRA, card, flashSaved, item, toggle } from "../pageKit";
import { settings } from "../settingsStore";
import { type Prefs, prefNumber, prefRange } from "../prefs";
import { type IslandStage, replaySound, testSound } from "../livePreview";

export const ACTIVITY_DEFS: Array<{ id: LiveActivity; label: string; sub: string; group: string }> = [
  { id: "music", group: "Media", label: "Now Playing", sub: "Artwork and controls in the notch" },
  { id: "volume", group: "System", label: "Volume", sub: "Replace the Windows volume pop-up" },
  { id: "brightness", group: "System", label: "Brightness", sub: "Replace the Windows brightness pop-up" },
  { id: "devices", group: "System", label: "Connected devices", sub: "Headphones and Bluetooth audio" },
  { id: "downloads", group: "System", label: "Downloads", sub: "Progress for files you download" },
  { id: "timer", group: "System", label: "Timers", sub: "Countdown, stopwatch and Pomodoro" },
  { id: "listening", group: "Assistant", label: "Listening", sub: "Shows while Lyra hears you" },
  { id: "recognition", group: "Assistant", label: "Song recognition", sub: "Identify what is playing" },
  { id: "clipboard", group: "Assistant", label: "Clipboard", sub: "Copied items at a glance" },
  { id: "notifications", group: "Assistant", label: "Messages", sub: "Messages and calls from every app on this PC" },
  { id: "calls", group: "Assistant", label: "Calls", sub: "Caller name with answer and decline" },
  { id: "reminders", group: "Assistant", label: "Reminders", sub: "Your calendar reminders" },
];

type Effect = "glow" | "sound" | "mochi";
/** Activities an effect does not apply to (the clipboard has no glow and no Mochi reaction, Listening has no Mochi reaction). */
const NO_EFFECT: Record<Effect, LiveActivity[]> = { glow: ["clipboard"], sound: [], mochi: ["clipboard", "listening"] };

/** Settings > Live Activities. ONE glow, ONE sound and ONE Mochi switch for every activity (card "Effects"), ONE list of what shows on the
 *  notch (card "Show on the notch", a Test button on each row), and a card only for the activities that have settings of their own.
 *  The switches write the value into every activity's flag (UiExtras glow / sound / mochi), so the island, which still reads one flag
 *  per activity, needs no change. */
export function liveCards(notify: Prefs, feat: Prefs, music: Prefs, stage: IslandStage): HTMLElement[] {
  const own = ACTIVITY_DEFS.map((a) => activityCard(a, notify, feat, music)).filter((c): c is HTMLElement => !!c);
  return [effectsCard(), showOnNotchCard(stage), ...own];
}

/** The three effects, one switch each. A switch is on while at least one activity still has the effect on, so a mixed state
 *  (an old backup, or flags set by an older version) never looks switched off. Turning it on or off sets every activity. */
function effectsCard(): HTMLElement {
  const anyOn = (k: Effect): boolean => ACTIVITY_DEFS.some((a) => !NO_EFFECT[k].includes(a.id) && readExtras()[k]?.[a.id] !== false);
  const setAll = (k: Effect, v: boolean): void => {
    const next: Partial<Record<LiveActivity, boolean>> = {};
    if (!v) for (const a of LIVE_ACTIVITIES) next[a] = false;   // on = no entries (a missing key means on)
    writeExtras({ [k]: next } as Partial<UiExtras>);
  };
  const testBtn = h("button", { class: "btn lp-test", type: "button", text: "Test sound", "aria-label": "Play a sample activity sound" });
  testBtn.addEventListener("click", () => testSound("notifications"));
  return card(
    "Effects",
    item("Glow", "The light effect round the notch while an activity plays (also while Lyra listens and thinks). One switch for all activities.", toggle(anyOn("glow"), (v) => setAll("glow", v))),
    item("Sound", "The sounds of the activities (messages, calls, timers, volume...). One switch for all of them; the main Sound switch in System still applies on top.", toggle(anyOn("sound"), (v) => { setAll("sound", v); if (v) testSound("notifications"); }), testBtn),
    item("Mochi reacts", "The Mochi shows a mood while an activity plays. One switch for all of them; it needs the Mochi switched on (Mochi page).", toggle(anyOn("mochi"), (v) => setAll("mochi", v))),
  );
}

/** Which activities appear on the notch: one row each, with a Test button that plays it on the real island bar at the top of
 *  the page (livePreview.ts), with the glow, Mochi and sound as set in "Effects". An activity that is switched off shows nothing, and says so. */
function showOnNotchCard(stage: IslandStage): HTMLElement {
  const rows = ACTIVITY_DEFS.map((a) => {
    const on = (): boolean => readExtras().activities?.[a.id] !== false;
    const status = h("span", { class: "lp-status", role: "status" });
    const test = h("button", { class: "btn primary lp-test", type: "button", text: "Test", "aria-label": `Test ${a.label} on the island` });
    test.addEventListener("click", () => {
      status.textContent = on() ? "" : "Switched off: turn it on here to see it.";
      stage.play(a.id, a.label);
      replaySound(a.id, settings.soundEnabled);
    });
    return item(a.label, a.sub, toggle(on(), (v) => {
      writeExtras({ activities: { ...readExtras().activities, [a.id]: v } });
      if (v) status.textContent = "";
    }), test, status);
  });
  return card("Show on the notch", ...rows);
}

/** The settings that only belong to one activity. Returns null for an activity that has none (it only has its row above). */
function activityCard(a: { id: LiveActivity; label: string; sub: string }, notify: Prefs, feat: Prefs, music: Prefs): HTMLElement | null {
  const rows: HTMLElement[] = [];

  // The settings that only belong to this activity (they used to sit on other pages).
  if (a.id === "music") rows.push(hideCompactItem(), lyricWordsItem());
  if (a.id === "clipboard") rows.push(keepClipboardItem());
  if (a.id === "timer") {
    rows.push(
      item("Focus length", "Pomodoro focus time in minutes.", ...prefRange(feat, "pomo_focus_min", 1, 180, 1, (v) => `${v} min`)),
      item("Short break", "Pomodoro break in minutes.", ...prefRange(feat, "pomo_break_min", 1, 60, 1, (v) => `${v} min`)),
      item("Long break", "Long break after a focus cycle.", ...prefRange(feat, "pomo_long_break_min", 1, 120, 1, (v) => `${v} min`)),
      item("Alarm sound", "Play the finish chime when a timer or reminder ends.", toggle(feat.data.timer_alarm_sound !== false, (v) => feat.set("timer_alarm_sound", v))),
    );
  }
  if (a.id === "notifications") {
    const perApp = (key: string, label: string, hint: string): HTMLElement =>
      item(label, hint, toggle(notify.data[key] !== false, (v) => notify.set(key, v)));
    const quietStart = h("input", { type: "time", class: "lp-time", value: String(notify.data.notify_quiet_start ?? "22:00"), "aria-label": "Quiet hours start" }) as HTMLInputElement;
    const quietEnd = h("input", { type: "time", class: "lp-time", value: String(notify.data.notify_quiet_end ?? "07:00"), "aria-label": "Quiet hours end" }) as HTMLInputElement;
    quietStart.addEventListener("change", () => { if (quietStart.value) notify.set("notify_quiet_start", quietStart.value); });
    quietEnd.addEventListener("change", () => { if (quietEnd.value) notify.set("notify_quiet_end", quietEnd.value); });
    rows.push(
      item("Pop-up duration", "How long a message, call or reminder stays in the notch before it hides.", prefNumber(notify, "notify_toast_ms", 1.5, 15, 0.5, 1000), h("span", { class: "hint", text: "seconds" })),
      perApp("notify_other_apps", "All other apps", "Show the notifications of every other app on this PC (mail, browser, system...) on the notch, with the app's icon. Quiet hours and Only calls still apply."),
      mutedAppsItem(notify),
      item("Only calls", "Hide chat messages and other apps' notifications; only incoming calls show.", toggle(notify.data.notify_calls_only === true, (v) => notify.set("notify_calls_only", v))),
      item("Quiet hours", "No pop-ups between these times.", toggle(notify.data.notify_quiet_enabled === true, (v) => notify.set("notify_quiet_enabled", v)), quietStart, h("span", { class: "hint", text: "to" }), quietEnd),
    );
  }
  if (a.id === "recognition") {
    rows.push(item("Recognition mode", "Off: never listens. Manual: only when you ask or press the button. Automatic: while music is playing, it checks a short sample about every 90 seconds and shows the song. Applies at once.",
      prefPick(music, "music_recognition_mode", [["off", "Off"], ["manual", "Manual"], ["automatic", "Automatic"]], "manual")));
  }
  if (a.id === "reminders") rows.push(item("Calendar reminders", "Show your calendar reminders on the notch.", toggle(notify.data.notify_reminders !== false, (v) => notify.set("notify_reminders", v))));

  return rows.length ? card(a.label, ...rows) : null;
}

/** "Muted apps": names of other apps whose notifications never show on the notch (comma separated, any capitals). */
function mutedAppsItem(notify: Prefs): HTMLElement {
  const input = h("input", { type: "text", placeholder: "Spotify, Windows Security", value: String(notify.data.notify_muted_apps ?? ""), spellcheck: "false", "aria-label": "Muted apps" }) as HTMLInputElement;
  input.style.cssText = "min-width:14rem";
  input.addEventListener("change", () => notify.set("notify_muted_apps", input.value.trim()));
  return item("Muted apps", "Apps that never show on the notch. Type their names separated by commas, as they appear on the notification.", input);
}

function lyricWordsItem(): HTMLElement {
  const sel = h("select", {}) as HTMLSelectElement;
  sel.append(
    h("option", { value: "grow", text: "Words appear, island grows" }),
    h("option", { value: "ghost", text: "Whole line, words light up" }),
    h("option", { value: "off", text: "Whole line at once" }),
  );
  sel.value = readExtras().lyricWords;
  sel.addEventListener("change", () => { writeExtras({ lyricWords: sel.value as UiExtras["lyricWords"] }); flashSaved(); });
  return item("Lyrics on the small island", "For songs with word-by-word lyrics. Words appear: each word shows when it is sung and the island grows with the line. Whole line, words light up: the full line is there, dim, and each word turns bright when sung. Whole line at once: no word timing. Songs without word timing always show the whole line.", sel);
}

function hideCompactItem(): HTMLElement {
  return item("Hide while music plays", "Keep the island out of the way even when music is playing.", toggle(readExtras().hideCompact, (v) => writeExtras({ hideCompact: v })));
}

function keepClipboardItem(): HTMLElement {
  return item("Keep clipboard", "Keep copied items and dropped files after Lyra restarts.", toggle(readExtras().keepClipboard, (v) => {
    writeExtras({ keepClipboard: v });
    void fetch(`${LYRA}/clipboard/keep`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keep: v }) }).catch(() => undefined);
  }));
}

// Settings — Lyra: LLM providers + editable mod slots + Lyra general prefs.

import "./settings.css";
import "./settings-mac.css";
import "./settings-lyra.css";
import "./settings-lyra-shell.css";
import "./settings-frameless.css";
import "./controls-v2.css";
import "./settings-still.css";   // last: no animation or transition anywhere in Settings, flat sidebar selection
import "./panels/panelsExtra.css";
import { meetingsPanel } from "./panels/meetings";
import { pluginCards } from "./panels/plugins";
import { privacyExtraCards } from "./panels/privacy";
import { contentKeysCards, piperCards } from "./panels/contentKeys";
import { developerCards } from "./panels/developer";   // phase 7: the read-only "Developer" card on the Advanced page
import { sectionSwitcher } from "./panels/panelKit";
import { Bridge, onEvent } from "../../shared/core/bridge";
import { h, clear } from "../../shared/views/dom";
import { FEATURES } from "../../shared/core/features";
import { writeIslandPosition } from "./islandPrefs";   // Tidy 4 A3 (the other four island-pref helpers are used by onboarding.ts)
import { aboutCard, advancedCards } from "./pages/advancedPage";
import { backupCard } from "./pages/backup";
import { filesHost } from "./files";
import { visiblePoll } from "../../shared/core/visiblePoll";
import { announceFeaturesChanged } from "../../shared/core/featuresCache";
import { islandStage, previewFeaturesChanged } from "./livePreview";
import { buildSpecs } from "./registry";
import { ResetUi } from "./resetUi";
// >>> phase-8 begin
import { updateCards } from "./panels/updates";
// <<< phase-8 end
import { ollamaCard } from "./ollama";
import { enhanceSelects } from "./uiKit";
import { installControlKit } from "./choiceKit";
import { mochiCards } from "../island/tabs/mochi/settings/mochiPanel";
import { appsCards } from "../island/tabs/apps/settings/appsPanel";
import { type LlmInfo, renderStatus, pollBackend } from "./statusStrip";   // Tidy 4 A2: status strip + shared LLM state
import { llmSection, aiCards } from "./pages/aiPage";   // Tidy 4 A2: the AI page
// >>> phase-1 begin
import { voiceEngineCards } from "./panels/voiceEngine";
// <<< phase-1 end
// >>> phase-2 begin
import { recordingsCards } from "../island/tabs/record/settings/recordingsPanel";
// <<< phase-2 end
// >>> phase-3 begin
import { statsCards } from "./panels/statistics";
// <<< phase-3 end
// >>> phase-4 begin
import { register as registerPageExtras } from "./panels/pageExtras";
// <<< phase-4 end
// >>> phase-5 begin
// <<< phase-5 end
// >>> phase-6 begin
// <<< phase-6 end
// >>> phase-7 begin
// <<< phase-7 end

// Live UI trace (clicks, what opened, errors) -> backend terminal. See core/trace.ts.
import { installTracer } from "../../shared/core/trace";
import { registerPanel, withOwner } from "../../shared/core/loadOwner";
import { slog } from "./settingsLog";
import { LYRA, flashSaved, toggle, lyra, confirmButton, item, card, panel, type Kid } from "./pageKit";   // Tidy 4 A1: the building blocks that used to sit below
import { settings, version, setSettings, setVersion, save } from "./settingsStore";
import { PREF_DEFAULTS, loadPrefs } from "./prefs";
import { type VoiceDevices, voiceCards, shortRepliesCard, dictationBasicsCard } from "./pages/voicePage";   // Tidy 4 A4: the Voice page + two small cards
import { memoryHost, privacyCards } from "./pages/privacyPage";   // Tidy 4 A5: the Privacy & Memory page
import { soundCard, appearanceCard, ecoCard } from "./pages/systemPage";   // Tidy 4 A6: the System page
import { islandCard, displayCards } from "./pages/lookPage";   // Tidy 4 A6: the Look page
import { ACTIVITY_DEFS, liveCards } from "./pages/livePage";   // Tidy 4 A7: the Live Activities page
import { featureIsOn, applyFeature, featuresCards } from "./pages/featuresPage";   // Tidy 4 A8: the Features page + the feature switch helpers
import { onboardingDone, showOnboarding } from "./onboarding";   // Tidy 4 A8: first-launch setup / tour
import { TABS, buildDictationPanels, buildShell, shellHooks } from "./shell";   // Tidy 4 A9: sidebar, page list, title bar, search
import "./settings-light.css";   // very last: fixes for the white theme (Settings > System > White theme), only active under data-d-theme="light"
installTracer();
slog.start("general");   // Settings log (settingsLog.ts): from here on every request and tab change is recorded

const root = document.getElementById("settings-root")!;

// ── Auto-save indicator ───────────────────────────────────────────────────────

// (flashSaved, toggle, statusDot, lyra, confirmButton, item, card, panel: pageKit.ts. settings, version, save, saveSoon: settingsStore.ts.)

// ── Layout building blocks ────────────────────────────────────────────────────

let resetUi: ResetUi | null = null;   // created in main(); the Advanced page's "Reset all settings" uses it
// (ensureBuilt / ensureAll, which main() fills in below, are `shellHooks` in shell.ts.)

// ── Status strip + LLM providers: statusStrip.ts, pages/aiPage.ts (Tidy 4 A2) ──

// ── Mods (editable names, up to 4) ────────────────────────────────────────────

// ── General / Island prefs (Lyra island prefs — unchanged behaviour) ────────

// (soundCard, appearanceCard, ecoCard: pages/systemPage.ts. islandCard, displayCards: pages/lookPage.ts.)

// (aboutCard, advancedCards: pages/advancedPage.ts.)

// ── Backend prefs groups (notifications, etc.) ──────────────────────────────
// Stored in the backend's settings.json; read/written over /settings/<group>.

// (Prefs, PREF_DEFAULTS, loadPrefs and the pref* controls: prefs.ts.)

// (AI tab: fallback provider + reply style = aiCards, pages/aiPage.ts.)

// ── Voice tab: devices, push-to-talk, speech ─────────────────────────────────────

// (VoiceDevices, voiceCards, shortRepliesCard, dictationBasicsCard: pages/voicePage.ts.)

// ── Privacy & Memory tab ──────────────────────────────────────────────────────

// (memoryHost, privacyCards: pages/privacyPage.ts.)

/** Export / import of everything Settings controls. Keys and memory are never included. */
// (backupCard, UI_KEYS, EXTRA_KEYS and the export / import helpers: pages/backup.ts.)

// ── Shell: sidebar tabs + search ──────────────────────────────────────────────

// (previewTile, radioTiles and displayCards, the Look page cards: pages/lookPage.ts.)

// (ACTIVITY_DEFS, liveCards and the Effects / Show on the notch / per-activity cards: pages/livePage.ts.)

// (TABS, TAB_ALIASES, GLYPHS, the sidebar icons, NAV_GROUPS, buildShell: shell.ts, Tidy 4 A9.)

// ── Features page + first-launch setup: pages/featuresPage.ts, onboarding.ts (Tidy 4 A8) ──

// ── Boot ──────────────────────────────────────────────────────────────────────

async function main() {
  const boot = await Bridge.boot();
  if (boot) {
    setSettings({ ...settings, ...boot.settings });
    setVersion(boot.version);
  }

  if (!onboardingDone()) {
    await showOnboarding(root);
    return;
  }

  let llm: LlmInfo = {
    provider: "openrouter",
    openrouter_model: "google/gemini-3.8-flash",
    gemini_model: "gemini-3.8-flash",
    groq_model: "openai/gpt-oss-120b",
    ollama_model: "",
    has_openrouter: false,
    has_gemini: false,
    has_groq: false,
    has_ollama: false,
  };
  // Everything the first paint needs is requested at once (it used to be llm, then six prefs, then devices, one
  // after the other: ~9 round trips in a row while the window froze).
  const fetchJson = (path: string): Promise<Record<string, unknown> | null> =>
    fetch(`${LYRA}${path}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const devicesP = fetchJson("/voice/devices");
  const llmP = fetchJson("/settings/llm");
  const [notifyPrefs, aiPrefs, voicePrefs, privacyPrefs, advancedPrefs, featurePrefs, musicPrefs] = await Promise.all([
    loadPrefs("notifications"),
    loadPrefs("ai"),
    loadPrefs("voice"),
    loadPrefs("privacy"),
    loadPrefs("advanced"),
    loadPrefs("features"),
    loadPrefs("music"),
  ]);
  { const j = await llmP; if (j) llm = { ...llm, ...(j as Partial<typeof llm>) }; }
  // Notification switches keep whatever you chose (Live Activities > Messages).
  let devices: VoiceDevices = { inputs: [], outputs: [], voices: [] };
  { const j = await devicesP; if (j) devices = { ...devices, ...(j as Partial<VoiceDevices>) }; }   // offline: the pickers show only the saved choice

  // First-run: friendly tip if no LLM key or no mic listed yet.
  const firstRunBits: HTMLElement[] = [];
  const hasAnyKey = !!(llm.has_openrouter || llm.has_gemini || llm.has_groq || llm.has_ollama);
  if (!hasAnyKey) {
    firstRunBits.push(
      h("div", {
        class: "notice warn",
        text: "Welcome — add an API key under AI (OpenRouter, Gemini or Groq), or pick Ollama to run on this PC, so Lyra can think.",
      }),
    );
  }
  if (!devices.inputs || devices.inputs.length === 0) {
    firstRunBits.push(
      h("div", {
        class: "notice warn",
        text: "No microphone listed yet. Plug one in and pick it under Voice, or open Advanced → Check for problems.",
      }),
    );
  }

  // No feature switches any more, so none are offered in settings search or "reset".
  const featureSpecs: Parameters<typeof buildSpecs>[0]["features"] = [];
  const specs = buildSpecs({
    settings: () => settings,
    setSetting: (k, v) => { setSettings({ ...settings, [k]: v }); },
    prefs: { notifications: notifyPrefs, privacy: privacyPrefs, ai: aiPrefs, voice: voicePrefs, advanced: advancedPrefs, features: featurePrefs, music: musicPrefs },
    prefDefaults: PREF_DEFAULTS,
    activities: ACTIVITY_DEFS,
    features: featureSpecs,
    writeIslandPosition,
    setKeepClipboard: (v) => { void fetch(`${LYRA}/clipboard/keep`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keep: v }) }).catch(() => undefined); },
  });
  const mascotDef = FEATURES.find((f) => f.id === "mascot")!;
  const kit9 = { card, item, toggle, confirmButton, flashSaved };   // what the phase-9 panels (Meetings, Plugins, Activity log) build with
  // A Mochi switch was flipped: once it is saved, tell the island (another window) so it follows right away.
  const announceMochi = () => void featurePrefs.flush().then((ok) => { if (ok) { announceFeaturesChanged(); previewFeaturesChanged(); } });
  const stayDef = FEATURES.find((f) => f.id === "mascot_stay")!;
  // The island bar at the top of Look: the real island, shown the first time the page is on screen and again after every choice (livePreview.ts).
  const lookStage = islandStage({ sticky: true, initial: "rest", hint: "Change anything below and watch it here, on the real island." });
  // The island bar at the top of Live Activities: the real island, loaded only while you press Test (livePreview.ts).
  const liveStage = islandStage({ sticky: true, hint: "Press Test on any activity below to watch it here, on the real island." });
  // Only General is built before the window is first drawn. Every other tab starts as an empty shell (title and
  // subtitle, so the sidebar, the page title and search keep working) and is filled in one task at a time afterwards,
  // or at once when its tab is opened or a search starts. Building all of them in one go froze the page for
  // ~330 ms every time Settings opened (the slow script in the trace was this very block).
  const pendingBuild = new Map<string, () => Kid[]>();
  const builders = new Map<string, () => Kid[]>();   // kept after a page is built, so a reset can build it again
  const shellKids = new Map<string, number>();       // children a page had before its cards were added (title, subtitle)
  const later = (id: string, title: string, sub: string, build: () => Kid[]): HTMLElement => {
    pendingBuild.set(id, build);
    builders.set(id, build);
    return panel(title, sub);
  };
  // General also holds the island and Mochi cards (they used to be tabs of their own). Sound is
  // built up front; the island and Mochi cards (live previews: the heavy part) follow in the first idle slice and
  // are appended after the cards already there (and stay ahead of the other tabs in the queue: Map keeps insertion order).
  // The Mochi page: its switches and look, plus how Lyra gives short replies (it used to sit under Voice).
  const mochiPage = (): Kid[] => [
    ...mochiCards({
        card, item, toggle, prefs: featurePrefs,
        isOn: () => featureIsOn(mascotDef, featurePrefs),
        setOn: (v) => {
          applyFeature(mascotDef, v, featurePrefs);
          if (!v && featureIsOn(stayDef, featurePrefs)) applyFeature(stayDef, false, featurePrefs);   // no Mochi, nothing on screen
          announceMochi();
        },
        isStay: () => featureIsOn(stayDef, featurePrefs),
        setStay: (v) => { applyFeature(stayDef, v, featurePrefs); announceMochi(); },
        // On unless switched off (a missing value is ON, same default as the backend).
        isActs: () => featurePrefs.data.feature_mascot_activities !== false,
        setActs: (v) => { featurePrefs.set("feature_mascot_activities", v); announceMochi(); },
        onShape: announceMochi,
      }),
    shortRepliesCard(voicePrefs),
  ];
  const panels: Record<string, HTMLElement> = {
    look: later("look", "Look", "How your island looks and behaves. The island bar at the top shows every change as you make it.", () => {
      const display = displayCards(lookStage);
      return [lookStage.el, display.look, islandCard(display.behaviour)];
    }),
    mochi: later("mochi", "Mochi", "Your little companion: whether it shows, how it looks and how it reacts.", mochiPage),
    system: later("system", "System", "This window's look, sound, startup and performance.", () => [appearanceCard(), soundCard(), ecoCard(featurePrefs, voicePrefs)]),
    ai: later("ai", "AI", "Which model Lyra thinks with, and the keys for search, posters and songs.", () => [...(hasAnyKey ? [] : firstRunBits.slice(0, 1)), llmSection(llm), ...aiCards(aiPrefs), ollamaCard({ lyra: LYRA, card, item, flashSaved }), ...contentKeysCards(kit9, aiPrefs)]),
    voice: later("voice", "Voice", "Microphone, speaker and voice.", () => {
      const kids: Kid[] = [...(devices.inputs && devices.inputs.length ? [] : firstRunBits.slice(hasAnyKey ? 0 : 1)), ...voiceCards(voicePrefs, devices), /* >>> phase-1 */ ...voiceEngineCards({ lyra: LYRA, card, item, toggle, confirmButton, flashSaved }), /* <<< phase-1 */ ...piperCards(kit9, voicePrefs)];
      // >>> phase-5 begin
      // <<< phase-5 end
      return kids;
    }),
    notetaker: later("notetaker", "Recording", "Record your screen to a video, or take notes of a call or meeting.", () => {
      const screen = h("div", {}, ...recordingsCards({ card, item, flashSaved, lyra: LYRA }));
      return sectionSwitcher([["screen", "Screen", screen], ["meetings", "Meetings", meetingsPanel(kit9)]], "screen");
    }),
    features: later("features", "Features", "The tour, the screen guide, smart heads-ups and game mode. Everything else in Lyra is always on.", () => [...featuresCards(featurePrefs, () => void showOnboarding(root, { replay: true }))]),
    apps: later("apps", "Apps", "Connect WhatsApp here. Once connected, your chats show up in the island's Apps tab.",
      () => [...appsCards({ card, item, toggle, confirmButton, flashSaved }), ...pluginCards(kit9)]),
    live: later("live", "Live Activities", "One glow, one sound and one Mochi switch for everything, and a list of what shows on the notch. Press Test on any activity to watch it on the island bar below.",
      () => [liveStage.el, ...liveCards(notifyPrefs, featurePrefs, musicPrefs, liveStage)]),
    shortcuts: later("shortcuts", "Shortcuts", "Keys that run Lyra.", () => []),
    files: later("files", "Files", "Choose folders Lyra can index and search.", () => [filesHost({ card, item, lyra, flashSaved })]),
    privacy: later("privacy", "Privacy & Memory", "What Lyra keeps and what she sends.", () => [...privacyCards(privacyPrefs), ...privacyExtraCards(kit9, privacyPrefs), memoryHost(), backupCard()]),
    advanced: later("advanced", "Advanced", "Logs, restarts and resets.", () => [...advancedCards(advancedPrefs, () => resetUi), ...developerCards(kit9)]),
    // >>> phase-8 begin
    about: later("about", "About", "Version and privacy.", () => [aboutCard(), ...updateCards(version)]),
    // <<< phase-8 end
  };
  // >>> phase-6 begin
  // <<< phase-6 end

  // >>> phase-2 begin
  panels.p2_dictation = later("p2_dictation", "Dictation", "Hold a key, talk, and your words appear in any app. Everything here runs on this PC.",
    () => Array.from(buildDictationPanels({ panel, card, item, toggle, confirmButton, lyra, flashSaved, extra: [dictationBasicsCard(voicePrefs)],
      // >>> phase-3 begin
      statistics: () => statsCards({ card, item, toggle, confirmButton, flashSaved, lyra, base: LYRA }),   // Statistics now lives inside the Dictation tab
      // <<< phase-3 end
    }).p2_dictation.children).slice(2));
  // <<< phase-2 end
  let rebuildPage: (id: string) => void = () => {};
  resetUi = new ResetUi(specs, {
    rebuild: (id) => rebuildPage(id),
    title: (id) => TABS.find((t) => t[0] === id)?.[1] ?? id,
    afterReset: async () => {
      await Promise.all([featurePrefs, notifyPrefs, privacyPrefs, aiPrefs, voicePrefs, advancedPrefs, musicPrefs].map((p) => p.flush()));
      await save();
      announceFeaturesChanged();
      previewFeaturesChanged();
    },
    pages: () => TABS.map((t) => t[0]),
  });
  for (const [pid, pel] of Object.entries(panels)) registerPanel(pid, pel);   // Settings log: element -> tab
  slog.pending([...pendingBuild.keys()]);
  clear(root);
  root.append(buildShell(panels));
  enhanceSelects(document.body);   // dark, keyboard-friendly dropdowns instead of the browser's own
  installControlKit(document.body); // choice cards / pills, steppers, eye, sliders, undo toasts (choiceKit.ts)
  renderStatus();
  const fill = (id: string, why = "opened"): void => {
    const build = pendingBuild.get(id);
    const el = panels[id];
    if (!build || !el) return;
    pendingBuild.delete(id);
    slog.pending([...pendingBuild.keys()]);
    slog.buildStart(id, why);
    const t0 = performance.now();
    try {
      // the owner tells the Settings log who made any request fired while the cards are constructed
      const kids = withOwner(`build:${id}:${why.split(" ")[0]}`, build).filter((k): k is Node | string => !!k);
      const privacy = el.querySelector(":scope > .p4-privacy");   // added to the empty shell by pageExtras: keep it last
      shellKids.set(id, el.children.length - (privacy ? 1 : 0));
      el.append(...kids);
      if (privacy) el.append(privacy);
      resetUi?.decorate(id, el);   // "changed from default" dots + Reset this page
    } catch (e) {
      console.error(`settings: could not build "${id}"`, e);
    }
    slog.buildEnd(id, performance.now() - t0, why);
  };
  // Build a page again (after a reset) so its controls show the new values. A page that is not built yet needs nothing.
  const rebuild = (id: string): void => {
    const el = panels[id]; const build = builders.get(id);
    if (!el || !build || pendingBuild.has(id)) return;
    const privacy = el.querySelector(":scope > .p4-privacy");
    privacy?.remove();
    while (el.children.length > (shellKids.get(id) ?? 2)) el.lastElementChild?.remove();
    const kids = withOwner(`build:${id}:reset`, build).filter((k): k is Node | string => !!k);
    el.append(...kids);
    if (privacy) el.append(privacy);
    resetUi?.decorate(id, el);
    enhanceSelects(el);
  };
  rebuildPage = rebuild;
  shellHooks.ensureBuilt = (id) => fill(id, "opened");
  shellHooks.ensureAll = () => { for (const id of [...pendingBuild.keys()]) fill(id, "search"); };
  window.addEventListener("lyra-settings-build-all", () => shellHooks.ensureAll());
  const whenIdle = (cb: () => void): void => {
    const ric = (window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(cb, { timeout: 1500 }); else window.setTimeout(cb, 60);
  };
  whenIdle(() => fill("look", "idle fill"));   // the Look page (island picture) is what opens first
  const drain = (): void => {
    const next = pendingBuild.keys().next();
    if (next.done) return;
    fill(next.value, "idle fill");
    whenIdle(drain);          // one panel per idle slice: no single task blocks a frame for long
  };
  window.setTimeout(() => whenIdle(drain), 900);   // after the window's opening animation
  // Backend / LLM-key chips: at start, then at most every 30 s, and not at all while this window is hidden.
  visiblePoll(pollBackend, { ms: 30_000, floorMs: 30_000, name: "backend-chips" });
}

void main();
// >>> phase-4 begin
registerPageExtras();
// <<< phase-4 end

onEvent("settings-changed", () => {
  /* island picks up general prefs via Bridge */
});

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
import { PREF_DEFAULTS, startPrefs } from "./prefs";
import { type VoiceDevices, voiceCards, shortRepliesCard, dictationBasicsCard } from "./pages/voicePage";   // Tidy 4 A4: the Voice page + two small cards
import { memoryHost, privacyCards } from "./pages/privacyPage";   // Tidy 4 A5: the Privacy & Memory page
import { soundCard, startupCard, appearanceCard, ecoCard } from "./pages/systemPage";   // Tidy 4 A6: the General page (was System)
import { islandCards, displayCards } from "./pages/lookPage";   // Tidy 4 A6: the Look page
import { ACTIVITY_DEFS, liveCards } from "./pages/livePage";   // Tidy 4 A7: the Live Activities page
import { musicCards } from "./pages/musicPage";   // the Music page: player colours, lyrics, song recognition (they used to sit on Live Activities)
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

// (soundCard, appearanceCard, ecoCard: pages/systemPage.ts. islandCards, displayCards: pages/lookPage.ts.)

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
  // NOTHING here waits for the backend any more: the window draws at once (an empty dark shell with the sidebar) and every page is
  // built as soon as the data it reads has arrived (`needs` / `isReady` below). It used to wait for llm, seven prefs and the audio
  // devices before drawing anything, so a slow backend (the devices call is the slowest) left the window on "Loading…".
  const fetchJson = (path: string): Promise<Record<string, unknown> | null> =>
    fetch(`${LYRA}${path}`, { signal: AbortSignal.timeout(6000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const notifyPrefs = startPrefs("notifications");
  const aiPrefs = startPrefs("ai");
  const voicePrefs = startPrefs("voice");
  const privacyPrefs = startPrefs("privacy");
  const advancedPrefs = startPrefs("advanced");
  const featurePrefs = startPrefs("features");
  const musicPrefs = startPrefs("music");
  // Notification switches keep whatever you chose (Live Activities > Messages).
  let devices: VoiceDevices = { inputs: [], outputs: [], voices: [] };
  // First-run tips, made when the data they depend on is in (null = no tip): the key tip goes on the AI page, the microphone tip on Voice.
  let keyTip: HTMLElement | null = null;
  let micTip: HTMLElement | null = null;
  const loaded = { prefs: false, llm: false, devices: false };
  const dataP = {
    prefs: Promise.all([notifyPrefs, aiPrefs, voicePrefs, privacyPrefs, advancedPrefs, featurePrefs, musicPrefs].map((p) => p.ready)).then(() => { loaded.prefs = true; }),
    llm: fetchJson("/settings/llm").then((j) => {
      if (j) llm = { ...llm, ...(j as Partial<typeof llm>) };
      loaded.llm = true;
      if (!(llm.has_openrouter || llm.has_gemini || llm.has_groq || llm.has_ollama)) {
        keyTip = h("div", { class: "notice warn", text: "Welcome — add an API key under AI (OpenRouter, Gemini or Groq), or pick Ollama to run on this PC, so Lyra can think." });
      }
    }),
    devices: fetchJson("/voice/devices").then((j) => {
      if (j) devices = { ...devices, ...(j as Partial<VoiceDevices>) };   // offline: the pickers show only the saved choice
      loaded.devices = true;
      if (!devices.inputs || devices.inputs.length === 0) {
        micTip = h("div", { class: "notice warn", text: "No microphone listed yet. Plug one in and pick it under Voice, or open Advanced → Check for problems." });
      }
    }),
  };
  type NeedKey = keyof typeof loaded;
  /** The data a page reads while it is built. Everything reads prefs; AI also reads the LLM info, Voice the audio devices. */
  const needs = (id: string): NeedKey[] => (id === "ai" ? ["prefs", "llm"] : id === "voice" ? ["prefs", "devices"] : ["prefs"]);
  const isReady = (id: string): boolean => needs(id).every((k) => loaded[k]);
  const whenReady = (id: string): Promise<unknown> => Promise.all(needs(id).map((k) => dataP[k]));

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
      return [lookStage.el, display.look, ...islandCards(display.behaviour)];
    }),
    music: later("music", "Music", "The music player: its colours, the lyrics on the island and in the player, and song recognition. Turn Now Playing on or off, and test it, under Live Activities.", () => musicCards(musicPrefs)),
    mochi: later("mochi", "Mochi", "Your little companion: whether it shows, how it looks and how it reacts.", mochiPage),
    system: later("system", "General", "Startup, this window's look, sound, performance, and a backup of your settings.", () => [startupCard(), appearanceCard(), soundCard(), ecoCard(featurePrefs, voicePrefs), backupCard()]),
    ai: later("ai", "AI", "Which model Lyra thinks with, how she replies, and the keys for search, posters and songs.", () => {
      const provider = llmSection(llm);   // must be built before aiCards (it fills the shared status the fallback card reads)
      return [...(keyTip ? [keyTip] : []), provider, ollamaCard({ lyra: LYRA, card, item, flashSaved }), ...aiCards(aiPrefs), ...contentKeysCards(kit9, aiPrefs)];
    }),
    voice: later("voice", "Voice", "Your microphone and speaker, how you talk to Lyra, how she sounds, and how she understands you.", () => {
      const vc = voiceCards(voicePrefs, devices);   // Devices, Talking to Lyra, Lyra's voice, Speech recognition (voicePage.ts)
      // Order: devices, talking, her voice (+ the optional Piper voice), then everything about understanding you (Whisper + the Parakeet model).
      const kids: Kid[] = [...(micTip ? [micTip] : []), ...vc.slice(0, 3), ...piperCards(kit9, voicePrefs), ...vc.slice(3), /* >>> phase-1 */ ...voiceEngineCards({ lyra: LYRA, card, item, toggle, confirmButton, flashSaved }) /* <<< phase-1 */];
      // >>> phase-5 begin
      // <<< phase-5 end
      return kids;
    }),
    notetaker: later("notetaker", "Recording", "Record your screen to a video, or take notes of a call or meeting.", () => {
      const screen = h("div", {}, ...recordingsCards({ card, item, flashSaved, lyra: LYRA }));
      return sectionSwitcher([["screen", "Screen", screen], ["meetings", "Meetings", meetingsPanel(kit9)]], "screen");
    }),
    features: later("features", "Features", "The screen guide, smart heads-ups and game mode, and the tour. Everything else in Lyra is always on.", () => [...featuresCards(featurePrefs, () => void showOnboarding(root, { replay: true }))]),
    apps: later("apps", "Apps", "Connect your apps here (WhatsApp, Discord). Once connected, they show up on the island.",
      () => [...appsCards({ card, item, toggle, confirmButton, flashSaved }), ...pluginCards(kit9)]),
    live: later("live", "Live Activities", "One sound switch and one Mochi switch for everything, and a list of what shows on the notch. Press Test on any activity to watch it on the island bar below.",
      () => [liveStage.el, ...liveCards(notifyPrefs, featurePrefs, liveStage)]),
    shortcuts: later("shortcuts", "Shortcuts", "Keys that run Lyra.", () => []),
    files: later("files", "Files", "Choose folders Lyra can index and search.", () => [filesHost({ card, item, lyra, flashSaved })]),
    privacy: later("privacy", "Privacy & Memory", "What Lyra keeps and what she sends.", () => {
      const [yourData, confirmations] = privacyCards(privacyPrefs);   // privacyPage.ts: Your data, Confirmations (the backup card lives on General only)
      return [yourData, memoryHost(), confirmations, ...privacyExtraCards(kit9, privacyPrefs)];   // Your data | Memory | Confirmations | Activity log | Screen access
    }),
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
    // The data this page reads has not arrived yet (slow backend): build it the moment it has. The window itself is already on screen.
    if (!isReady(id)) { void whenReady(id).then(() => fill(id, why)); return; }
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
    if (!pendingBuild.size) return;
    const id = [...pendingBuild.keys()].find(isReady);   // a page whose data has not arrived yet waits; the others go on
    if (id === undefined) { void Promise.all([dataP.prefs, dataP.llm, dataP.devices]).then(() => whenIdle(drain)); return; }
    fill(id, "idle fill");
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

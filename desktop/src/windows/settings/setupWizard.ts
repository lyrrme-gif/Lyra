// First-run setup and tour ("Meet Lyra"): one light card, one idea per page, a preview you can try.
//
// Pages: welcome · voice models (required) · talk (Right Ctrl) · commands · dictate (Left Alt) · circle to ask (Ctrl, Ctrl) · look · island ·
// short replies · Mochi · tab wheel · one page per feature group · WhatsApp · API keys · privacy · done.
// Nothing is saved until the last page, except what has to be live to be tried (look, island, Mochi) and the
// things that are real actions (a model download, linking WhatsApp, testing a key).
// main.ts hands in everything the wizard needs to read and write (see WizardCtx), so this file has no
// knowledge of where settings live.
//
// Tidy 4: this file keeps the chrome (card, Continue button, dots), the choices, the navigation and finish(). The pages live in
// wizard/: pagesKeys.ts (talk, commands, dictate, circle), pagesLook.ts (look, island, replies, Mochi, wheel),
// pagesApps.ts (feature groups, record, WhatsApp), pagesSetup.ts (models, keys, privacy, ready); the helpers they share are in
// wizardKit.ts and the data in wizardData.ts. Only the welcome page is still here.

import "./setupWizard.css";
import { h, clear } from "../../shared/views/dom";
import { FEATURES, type FeatureDef } from "../../shared/core/features";
import { CHAR_DEFS } from "../../shared/mascot/characters";
import { readExtras } from "../../shared/core/state";
import { normalizeAutoHide, type AutoHideMode } from "../../shared/core/autohide";
// Tidy 4 B1: the data and the small builders (no wizard state) live in wizard/wizardData.ts
import { PROVIDERS, STEPS } from "./wizard/wizardData";
// Tidy 4 B2: the helpers every page uses + the wizard's mutable flags (one `state` object), and the input demo pages
import { createWizardKit, newWizardState, type WizardChoices } from "./wizard/wizardKit";
import { talkPage, commandsPage, dictatePage, circlePage } from "./wizard/pagesKeys";
// Tidy 4 B3 / B4 / B5: the other pages
import { lookPage, islandPage, repliesPage, mochiPage, wheelPage } from "./wizard/pagesLook";
import { featuresPage, recordPage, whatsappPage } from "./wizard/pagesApps";
import { modelsPage, keysPage, privacyPage, readyPage } from "./wizard/pagesSetup";

export interface WizPrefs { data: Record<string, any>; set(key: string, value: any): void; flush(): Promise<boolean> }

export interface WizardCtx {
  root: HTMLElement;
  replay: boolean;
  lyra: string;                                   // backend base URL
  loadPrefs(group: string): Promise<WizPrefs>;
  featureIsOn(f: FeatureDef, p: WizPrefs): boolean;
  applyFeature(f: FeatureDef, on: boolean, p: WizPrefs): void;
  theme: { read(): string; write(t: string): void };
  position: { read(): "floating" | "attached"; write(p: "floating" | "attached"): void };
  settings: { islandAutoHide: AutoHideMode; screen: string; autostart: boolean };
  saveSettings(): Promise<void>;
  markDone(): void;
}

// (Data + small builders: wizard/wizardData.ts, Tidy 4 B1.) ── ────────────────────────────────────────────────────────────

// ── The wizard ────────────────────────────────────────────────────────────────

export async function showSetupWizard(ctx: WizardCtx): Promise<void> {
  const { root, replay, lyra } = ctx;
  const state = newWizardState();                      // every flag that changes while the wizard runs (wizard/wizardKit.ts)
  const { downloading, keyState } = state;            // never reassigned: finish() and the loading block keep the short names

  const [featPrefs, privacyPrefs, voicePrefs] = await Promise.all([ctx.loadPrefs("features"), ctx.loadPrefs("privacy"), ctx.loadPrefs("voice")]);

  const ex = readExtras();
  const choices: WizardChoices = {
    theme: ctx.theme.read(),
    material: (ex.compactStyle as string) || "black",
    position: ctx.position.read(),
    autoHide: normalizeAutoHide(ctx.settings.islandAutoHide) as AutoHideMode,
    screen: String(ctx.settings.screen || "primary"),
    reply: (["mochi", "both", "speak"].includes(String(voicePrefs.data.mochi_sound_mode)) ? String(voicePrefs.data.mochi_sound_mode) : "mochi") as "mochi" | "both" | "speak",
    mic: String(voicePrefs.data.audio_input || "Default Microphone"),
    ttsEngine: String(voicePrefs.data.tts_engine || "edge"),
    autostart: !!ctx.settings.autostart,
    provider: "openrouter",
    keys: { openrouter_api_key: "", gemini_api_key: "", groq_api_key: "", ollama_api_key: "" } as Record<string, string>,
    features: {} as Record<string, boolean>,
    shape: String(featPrefs.data.mascot_shape || "cloud"),
  };
  if (!CHAR_DEFS[choices.shape]) choices.shape = "cloud";
  for (const f of FEATURES) choices.features[f.id] = ctx.featureIsOn(f, featPrefs);

  try {
    const r = await fetch(`${lyra}/settings/llm`).catch(() => null);
    if (r?.ok) {
      const l = await r.json();
      if (PROVIDERS.some((p) => p.id === l.provider)) choices.provider = l.provider;
      state.hasSavedKey = !!(l.has_openrouter || l.has_gemini || l.has_groq || l.has_ollama);
      for (const p of PROVIDERS) if (l[`has_${p.id}`]) keyState[p.id] = { text: p.id === "ollama" ? "Ready" : "Key saved", ok: true };
    }
  } catch { /* defaults are fine */ }
  void fetch(`${lyra}/voice/devices`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d?.inputs) state.micList = d.inputs; }).catch(() => undefined);

  // ── chrome ──
  const card = h("div", { class: "wz-card" });
  const back = h("button", { class: "wz-back", type: "button", "aria-label": "Back", html: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>' });
  const skip = h("button", { class: "wz-skip", type: "button", text: replay ? "Close" : "Skip" });
  const main = h("div", { class: "wz-main" });
  const next = h("button", { class: "wz-next", type: "button", text: "Continue" }) as HTMLButtonElement;
  const dots = h("div", { class: "wz-dots" });
  card.append(back, skip, main, h("div", { class: "wz-foot" }, next, dots));
  const shell = h("div", { class: "wz" }, card);

  // The helpers every page uses (onLeave, spawn, title, sub, status, canContinue ...) and the wizard's flags live in wizard/wizardKit.ts (Tidy 4 B2)
  const kit = createWizardKit({ ctx, card, main, next, choices, state, featPrefs, privacyPrefs, voicePrefs });
  const { onLeave, spawn, title, sub } = kit;

  // ── pages ── (the welcome page is the only one still here; the rest are in wizard/pages*.ts, called by render())
  const pageWelcome = () => {
    const slot = h("div", { class: "wz-hero-mochi" });
    const ch = spawn(slot, 200);
    ch.setEmote("wave");
    const t = window.setTimeout(() => ch.setEmote("idle"), 1600);
    onLeave(() => window.clearTimeout(t));
    let lvl = 0, last = 0;
    slot.addEventListener("click", () => {                              // poke it
      const now = performance.now();
      lvl = now - last > 4200 ? 1 : Math.min(6, lvl + 1); last = now;
      ch.provoke?.(lvl);
    });
    main.append(h("div", { class: "wz-center" }, slot, title("Meet Lyra", "Lyra"),
      sub("Your voice, in control. Right on your PC."),
      h("p", { class: "wz-small", text: "Lyra lives at the top of your screen. Go on, point at it." })));
    next.textContent = "Get started";
  };

  // ── navigation ── (canContinue / syncKeysButton moved to the kit in Tidy 4 B5: the models + keys pages call them)
  const renderDots = () => {
    clear(dots);
    for (let i = 0; i < STEPS.length; i++) dots.append(h("i", { class: i === state.step ? "on" : "" }));
  };

  const render = () => {
    kit.leave();
    clear(main);
    const id = STEPS[state.step];
    card.dataset.step = id;
    next.textContent = "Continue";
    back.style.visibility = state.step === 0 ? "hidden" : "visible";
    // First setup cannot be skipped or closed. Only the tour replayed from Settings has Close.
    skip.style.display = replay ? "" : "none";
    skip.style.visibility = id === "ready" ? "hidden" : "visible";
    if (id === "welcome") pageWelcome();
    else if (id === "talk") talkPage(kit);
    else if (id === "commands") commandsPage(kit);
    else if (id === "dictate") dictatePage(kit);
    else if (id === "circle") circlePage(kit);
    else if (id === "look") lookPage(kit);
    else if (id === "island") islandPage(kit);
    else if (id === "replies") repliesPage(kit);
    else if (id === "mochi") mochiPage(kit);
    else if (id === "wheel") wheelPage(kit);
    else if (id === "f-island") featuresPage(kit, "island");
    else if (id === "f-daily") featuresPage(kit, "daily");
    else if (id === "f-pc") featuresPage(kit, "pc");
    else if (id === "record") recordPage(kit);
    else if (id === "f-helpers") featuresPage(kit, "helpers");
    else if (id === "whatsapp") whatsappPage(kit);
    else if (id === "models") modelsPage(kit);
    else if (id === "keys") keysPage(kit);
    else if (id === "privacy") privacyPage(kit);
    else readyPage(kit);
    next.disabled = !kit.canContinue();
    renderDots();
  };

  const finish = async () => {
    const typedKey = PROVIDERS.some((p) => p.id !== "ollama" && choices.keys[p.key].trim());
    const useLocal = choices.provider === "ollama";
    if (!replay && !state.sttReady) { state.step = STEPS.indexOf("models"); render(); return; }
    if ((downloading.stt || downloading.tts) && !state.forceFinish) {
      state.forceFinish = true; state.step = STEPS.indexOf("ready"); state.finishError = "A voice model is still downloading. Finishing restarts Lyra and stops it. Press Finish again to continue anyway."; render(); return;
    }
    next.disabled = true; next.textContent = "Saving…";

    ctx.position.write(choices.position);
    ctx.theme.write(choices.theme);
    ctx.settings.islandAutoHide = choices.autoHide;
    ctx.settings.screen = choices.screen;
    ctx.settings.autostart = choices.autostart;
    await ctx.saveSettings();

    if (typedKey || useLocal) {
      let ok = false;
      try {
        const r = await fetch(`${lyra}/settings/llm`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: choices.provider, ...choices.keys }) });
        ok = r.ok;
      } catch { ok = false; }
      if (!ok) { state.step = STEPS.indexOf("keys"); state.finishError = "Lyra could not save the API key. Make sure Lyra is running and try again."; render(); return; }
    }

    // Feature switches: island tabs apply now, helpers when the backend restarts below.
    for (const f of FEATURES) if (f.id === "mascot" || f.id === "mascot_stay") ctx.applyFeature(f, choices.features[f.id], featPrefs);      // the other features are always on
    featPrefs.set("mascot_shape", choices.shape);
    // Talk is Right Ctrl only (there is no wake word).
    voicePrefs.set("audio_input", choices.mic);
    voicePrefs.set("mochi_sound_mode", choices.reply);
    voicePrefs.set("tts_engine", choices.ttsEngine);
    const flushed = await Promise.all([featPrefs.flush(), privacyPrefs.flush(), voicePrefs.flush()]);
    if (flushed[2]) { try { await fetch(`${lyra}/backend/restart`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); } catch { /* ignore */ } }
    kit.detachMouse();
    ctx.markDone();
    window.setTimeout(() => location.reload(), 120);
  };

  next.addEventListener("click", () => { if (state.step < STEPS.length - 1) { state.step++; render(); } else void finish(); });
  back.addEventListener("click", () => { if (state.step > 0) { state.step--; render(); } });
  skip.addEventListener("click", () => {
    if (replay) { ctx.markDone(); location.reload(); }                       // first setup has no skip button at all
  });

  clear(root);
  root.append(shell);
  render();
}

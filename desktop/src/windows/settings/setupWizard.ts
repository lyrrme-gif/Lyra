// First-run setup and tour ("Meet Lyra"): one light card, one idea per page, a preview you can try.
//
// Pages: welcome · voice models (required) · talk (Right Ctrl) · commands · dictate (Left Alt) · circle to ask (Ctrl, Ctrl) · look · island ·
// short replies · Mochi · tab wheel · one page per feature group · WhatsApp · API keys · privacy · done.
// Nothing is saved until the last page, except what has to be live to be tried (look, island, Mochi) and the
// things that are real actions (a model download, linking WhatsApp, testing a key).
// main.ts hands in everything the wizard needs to read and write (see WizardCtx), so this file has no
// knowledge of where settings live.

import "./setupWizard.css";
import { h, clear } from "../../shared/views/dom";
import { FEATURES, FEATURE_GROUPS, type FeatureDef } from "../../shared/core/features";
import { featurePreview } from "./featureScenes";
import { islandScene } from "./screenPreview";
import { themePreview } from "./themePreview";
import { createCharacter, type Character } from "../../shared/mascot/character";
import { mochiIn } from "../island/tabs/mochi/settings/mochiLive";
import { CHAR_DEFS, CHARACTER_IDS, RAGE_LINES } from "../../shared/mascot/characters";
import { Bridge } from "../../shared/core/bridge";
import { onTourSignal } from "../../shared/core/tour";
import { readExtras, writeExtras } from "../../shared/core/state";
import { appsPost, fetchApps, type AppView } from "../../shared/core/appsApi";
import { playMochi } from "../../shared/core/mochiSound";
import { AUTOHIDE_HINT, AUTOHIDE_MODES, normalizeAutoHide, type AutoHideMode } from "../../shared/core/autohide";
// Tidy 4 B1: the data and the small builders (no wizard state) live in wizard/wizardData.ts
import { THEMES, MATERIALS, REPLY_MODES, PROVIDERS, STEPS, OWN_PAGE_IDS, ICON_LINK, ICON_WAVE, ICON_VOICE, icon, toggle, key, mb } from "./wizard/wizardData";
// Tidy 4 B2: the helpers every page uses + the wizard's mutable flags (one `state` object), and the input demo pages
import { createWizardKit, newWizardState, type WizardChoices } from "./wizard/wizardKit";
import { talkPage, commandsPage, dictatePage, circlePage } from "./wizard/pagesKeys";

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
  const { downloading, keyState } = state;            // never reassigned: the pages keep the short names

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

  // The helpers every page uses (onLeave, spawn, title, sub, status ...) and the wizard's flags live in wizard/wizardKit.ts (Tidy 4 B2)
  const kit = createWizardKit({ ctx, card, main, next, choices, state, featPrefs, privacyPrefs, voicePrefs });
  const { watchers, onLeave, spawn, title, sub, status } = kit;

  // ── pages ──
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

  const pageLook = () => {
    const grid = h("div", { class: "wz-themes" });
    let mochis: Character[] = [];
    const renderThemes = () => {
      mochis.forEach((c) => c.destroy()); mochis = []; watchers.forEach((w) => { if (!w.host.isConnected) watchers.delete(w); });
      clear(grid);
      for (const t of THEMES) {
        const sel = choices.theme === t.id;
        const pv = themePreview(t, choices.shape); mochis.push(pv.mochi);
        const b = h("button", { class: "wz-theme" + (sel ? " on" : ""), type: "button" },
          pv.el, h("strong", { text: t.name }), h("small", { text: t.note }));
        b.addEventListener("click", () => {
          choices.theme = t.id;
          ctx.theme.write(t.id);                                          // your real island changes right now
          renderThemes();
        });
        grid.append(b);
      }
    };
    onLeave(() => { mochis.forEach((c) => c.destroy()); mochis = []; });
    renderThemes();

    const mats = h("div", { class: "wz-mats" });
    const renderMats = () => {
      clear(mats);
      for (const mt of MATERIALS) {
        const b = h("button", { class: "wz-mat" + (choices.material === mt.id ? " on" : ""), type: "button" },
          h("div", { class: "wz-mat-prev" }, islandScene({ shape: choices.position === "attached" ? "notch" : "island", material: mt.id, state: "rest" })), h("strong", { text: mt.name }));
        b.addEventListener("click", () => { choices.material = mt.id; writeExtras({ compactStyle: mt.id }); renderMats(); });
        mats.append(b);
      }
    };
    renderMats();
    main.append(title("Pick your Lyra look"), sub("The theme styles the expanded island and the tab dock. Your real island changes as you pick."), grid,
      h("div", { class: "wz-section", text: "Small island" }), h("p", { class: "wz-small tight", text: "Black, Frost or Glass for the small island, whatever the theme." }), mats);
  };

  const pageIsland = () => {
    const wrap = h("div", { class: "wz-two" });
    let mochis: Character[] = [];
    const mk = (kind: "floating" | "attached", name: string, note: string) => {
      const sel = choices.position === kind;
      const m = h("span", { class: "wz-posmochi" });
      const b = h("button", { class: "wz-pos" + (sel ? " on" : ""), type: "button" },
        h("div", { class: `wz-posdesk ${kind}` }, h("span", { class: "wz-posisl" }, m)),
        h("strong", { text: name }), h("small", { text: note }));
      m.style.width = "26px";
      mochis.push(mochiIn(m, "cloud", true));   // live cloud Mochi in the Floating / Attached cards (created only once on screen)
      b.addEventListener("click", () => {
        choices.position = kind; ctx.position.write(kind);
        writeExtras({ shapeNotchless: kind === "attached" ? "notch" : "island" });
        renderAll();
      });
      return b;
    };
    const seg = h("div", { class: "wz-seg", role: "group" });
    const paintSeg = () => { for (const b of Array.from(seg.children) as HTMLElement[]) b.classList.toggle("on", b.dataset.id === choices.autoHide); };
    for (const m of AUTOHIDE_MODES) {
      const b = h("button", { class: "wz-seg-btn", type: "button", text: m.label });
      b.dataset.id = m.id;
      b.addEventListener("click", () => { choices.autoHide = m.id; paintSeg(); });
      seg.append(b);
    }
    paintSeg();
    // Which screen the island lives on: big choice cards right under Floating / Attached (the list grows by one card per extra monitor).
    const screens = h("div", { class: "wz-screens" });
    const screenOpts: Array<{ id: string; name: string; note: string }> = [
      { id: "primary", name: "Main display", note: "Always on your main screen." },
      { id: "cursor", name: "Follows the cursor", note: "Appears on the screen you are using." },
    ];
    const paintScreens = () => {
      clear(screens);
      for (const o of screenOpts) {
        const sel = choices.screen === o.id;
        const b = h("button", { class: "wz-screen" + (sel ? " on" : ""), type: "button" },
          h("span", { class: "wz-screen-ico", html: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>' }),
          h("strong", { text: o.name }), h("small", { text: o.note }));
        b.addEventListener("click", () => { choices.screen = o.id; paintScreens(); });
        screens.append(b);
      }
    };
    paintScreens();
    void (async () => {                                           // with two or more screens each one can be picked, like in Settings → Island
      try {
        const { availableMonitors } = await import("@tauri-apps/api/window");
        const mons = await availableMonitors();
        if (mons.length < 2) return;
        mons.forEach((m, i) => screenOpts.push({ id: `display:${i + 1}`, name: `Screen ${i + 1}${m.position.x === 0 && m.position.y === 0 ? " (main)" : ""}`, note: `${m.size.width}×${m.size.height}` }));
        paintScreens();
      } catch { /* not running inside Lyra: the two basic choices stay */ }
    })();
    const setRow = (name: string, note: string, control: HTMLElement): HTMLElement =>
      h("div", { class: "wz-row" }, h("div", { class: "wz-row-copy" }, h("strong", { text: name }), h("small", { text: note })), control);
    const behave = h("div", { class: "wz-list narrow" },
      setRow("Auto-hide", `${AUTOHIDE_HINT} When the island is hidden, rest the pointer on the top centre of the screen for a moment and it comes back.`, seg));
    const renderAll = () => { mochis.forEach((c) => c.destroy()); mochis = []; clear(wrap); wrap.append(mk("floating", "Floating", "A small gap above the island."), mk("attached", "Attached", "Flush with the top edge, like a notch.")); };
    onLeave(() => { mochis.forEach((c) => c.destroy()); mochis = []; });
    renderAll();
    main.append(title("Where should it sit?"), sub("Floating keeps a little breathing room above the island. Attached glues it to the top of the screen."), wrap,
      h("div", { class: "wz-section", text: "Which screen?" }), screens, behave);
  };

  const pageReplies = () => {
    const wrap = h("div", { class: "wz-replies" });
    const paint = () => {
      clear(wrap);
      for (const r of REPLY_MODES) {
        const sel = choices.reply === r.id;
        const m = h("span", { class: "wz-isl-mochi" });
        const badge = h("span", { class: "wz-reply-badge" },
          r.id !== "speak" ? icon(ICON_WAVE) : null, r.id !== "mochi" ? icon(ICON_VOICE) : null);
        const sublt = h("span", { class: "wz-reply-sub", text: "Opening Spotify" });
        const isl = h("div", { class: "wz-isl reply" }, m, sublt, badge);
        const ch = spawn(m, 36); ch.setEmote("wink");
        const b = h("button", { class: "wz-reply" + (sel ? " on" : ""), type: "button" },
          h("div", { class: "wz-reply-stage" }, isl), h("strong", { text: r.name }), h("small", { text: r.note }));
        b.addEventListener("click", () => {
          choices.reply = r.id; voicePrefs.set("mochi_sound_mode", r.id);
          // Hear exactly what this choice does: the Mochi sound, Lyra's own voice, or the sound and then the voice.
          // (Voice goes through the backend's "Test voice", so it is the real voice, speed and engine.)
          const sayIt = () => { void fetch(`${lyra}/voice/test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "Opening Spotify" }) }).catch(() => undefined); };
          try { if (r.id !== "speak") playMochi("opened"); } catch { /* ignore */ }
          if (r.id === "speak") sayIt();
          else if (r.id === "both") window.setTimeout(sayIt, 650);
          paint();
          // the island of the card you clicked plays: it pops, and the subtitle and badge light up while it sounds
          const el = wrap.children[REPLY_MODES.findIndex((x) => x.id === r.id)]?.querySelector(".wz-isl");
          if (el) { el.classList.add("playing"); window.setTimeout(() => el.classList.remove("playing"), 1900); }
        });
        wrap.append(b);
      }
    };
    paint();
    main.append(title("How should short replies sound?"), sub("For quick answers like “Done” or “Opening Spotify”, Lyra can show a subtitle on the island with a Mochi sound instead of talking. Longer answers are always spoken."), wrap,
      h("p", { class: "wz-small", text: "Click one to hear it: the Mochi sound, Lyra’s voice, or both. You can change this any time in Settings → Voice." }));
  };

  const pageMochi = () => {
    // a big Mochi you can poke, and a row of every character
    const bigHost = h("div", { class: "wz-mochi-big" });
    const bubble = h("div", { class: "wz-bubble", text: "Poke me" });
    const poked = h("div", { class: "wz-status", text: "Tap your Mochi a few times. Each one gets angry in its own way." });
    let big: Character | null = null;
    const mount = () => {
      big?.destroy(); watchers.forEach((w) => { if (w.ch === big) watchers.delete(w); });
      clear(bigHost);
      const slot = h("div", { class: "wz-mochi-slot" });
      bigHost.append(slot);
      slot.style.width = "150px";
      big = createCharacter(slot, { tight: true, sharp: 2 });
      big.setShape?.(choices.shape);
      big.setEmote("idle");
      watchers.add({ host: slot, ch: big });
    };
    mount();
    onLeave(() => { big?.destroy(); watchers.forEach((w) => { if (w.ch === big) watchers.delete(w); }); });
    let lvl = 0, last = 0;
    bigHost.addEventListener("click", () => {
      const now = performance.now();
      lvl = now - last > 4200 ? 1 : Math.min(6, lvl + 1);
      last = now;
      big?.provoke?.(lvl);
      const line = RAGE_LINES[choices.shape]?.[lvl - 1];
      bubble.textContent = line || "…";
      bubble.classList.add("show");
      window.setTimeout(() => { if (performance.now() - last > 1300) bubble.classList.remove("show"); }, 1500);
      poked.textContent = lvl >= 6 ? "That’s as angry as it gets." : `Poked ${lvl}×`;
    });
    const grid = h("div", { class: "wz-mochi-grid" });
    for (const id of CHARACTER_IDS) {
      const host = h("div", { class: "wz-mochi-tile-host" });
      const t = h("button", { class: "wz-mochi-tile" + (id === choices.shape ? " on" : ""), type: "button", "aria-label": CHAR_DEFS[id].label }, host, h("span", { text: CHAR_DEFS[id].label }));
      host.style.width = "52px";
      mochiIn(host, id, true);   // live; each tile's Mochi is only created once the tile is on screen (see mochiLive.ts)
      t.addEventListener("click", () => {
        choices.shape = id;
        featPrefs.set("mascot_shape", id);                              // your real Mochi follows right away
        grid.querySelectorAll(".wz-mochi-tile").forEach((n) => n.classList.remove("on"));
        t.classList.add("on");
        lvl = 0; bubble.classList.remove("show"); poked.textContent = `${CHAR_DEFS[id].label}. Give it a poke.`;
        mount();
      });
      grid.append(t);
    }
    const sw = (id: string, name: string, note: string) => {
      const f = FEATURES.find((x) => x.id === id);
      if (!f) return null;
      return h("div", { class: "wz-row" }, h("div", { class: "wz-row-copy" }, h("strong", { text: name }), h("small", { text: note })),
        toggle(choices.features[id], (v) => { choices.features[id] = v; ctx.applyFeature(f, v, featPrefs); }));
    };
    main.append(title("Choose your Mochi"), sub("A little character that lives in the island and can hang out on your screen."),
      h("div", { class: "wz-mochi-stage" }, bubble, bigHost), poked, grid,
      h("div", { class: "wz-list narrow" }, sw("mascot", "Show it on my screen", "Next to the subtitles, following your cursor."), sw("mascot_stay", "Keep it on screen", "Otherwise it goes back to the island when idle.")));
  };

  const pageWheel = () => {
    const wf = FEATURES.find((f) => f.id === "tab_wheel");
    const done = { open: false, pick: false };
    const r1 = h("div", { class: "wz-task" }, h("span", { class: "wz-task-dot" }), h("span", { class: "wz-task-copy" }, h("strong", { text: "Hold Ctrl + CapsLock" }), h("small", { text: "A wheel of tabs appears right at your cursor." })));
    const r2 = h("div", { class: "wz-task" }, h("span", { class: "wz-task-dot" }), h("span", { class: "wz-task-copy" }, h("strong", { text: "Point at a tab and let go" }), h("small", { text: "The island opens that tab." })));
    const paint = () => {
      r1.classList.toggle("done", done.open); (r1.firstChild as HTMLElement).textContent = done.open ? "✓" : "";
      r2.classList.toggle("done", done.pick); (r2.firstChild as HTMLElement).textContent = done.pick ? "✓" : "";
    };
    void onTourSignal((s) => {
      if (STEPS[state.step] !== "wheel") return;
      if (s.kind === "wheel-open") done.open = true;
      if (s.kind === "wheel-pick") { done.open = true; done.pick = true; }
      paint();
    });
    main.append(title("Open any tab with the wheel"), sub("Hold Ctrl + CapsLock anywhere. Point at a group, then at a tab, and let go. You can also right-click the island."),
      h("div", { class: "wz-demo" }, wf ? featurePreview(wf) : null),
      h("div", { class: "wz-tasks" }, r1, r2), h("p", { class: "wz-small", text: "Optional: this works once Lyra is running. You can skip it." }));
  };

  /** How a message pop-up looks in the notch (Message pop-ups, on the helpers page). */
  const notifDemo = (): HTMLElement => {
    const apps = [
      { app: "WhatsApp", who: "Alex", text: "Lunch at 1?", color: "linear-gradient(135deg,#3fd16f,#13a04a)", letter: "W" },
      { app: "Discord", who: "Study group", text: "Anyone free to review chapter 3?", color: "linear-gradient(135deg,#7a8bff,#4a56d6)", letter: "D" },
      { app: "Telegram", who: "Sam", text: "See you at 6!", color: "linear-gradient(135deg,#4cc2ff,#1a8ad6)", letter: "T" },
    ];
    const toast = h("div", { class: "wz-toast" });
    const m = h("span", { class: "wz-isl-mochi" });
    const isl = h("div", { class: "wz-isl note" }, m, toast);
    spawn(m, 34);
    let i = 0;
    const show = () => {
      const a = apps[i % apps.length]; i++;
      isl.classList.remove("in"); void isl.offsetWidth;
      clear(toast);
      toast.append(h("span", { class: "wz-toast-ico", style: `background:${a.color}`, text: a.letter }), h("span", { class: "wz-toast-copy" }, h("b", { text: `${a.who} · ${a.app}` }), h("small", { text: a.text })));
      isl.classList.add("in");
    };
    show();
    const iv = window.setInterval(show, 3600);
    onLeave(() => window.clearInterval(iv));
    return h("div", { class: "wz-notif" }, h("div", { class: "wz-notif-desk" }, isl), h("div", { class: "wz-notif-copy" },
      h("strong", { text: "Message pop-ups" }), h("small", { text: "New Discord, WhatsApp and Telegram messages appear in the notch, then fold away." })));
  };

  const pageFeatures = (group: FeatureDef["group"]) => {
    const g = FEATURE_GROUPS.find((x) => x.id === group)!;
    const list = h("div", { class: "wz-fgrid" });
    for (const f of FEATURES.filter((x) => x.group === group && !OWN_PAGE_IDS.has(x.id))) {
      const c = h("div", { class: "wz-fcard" },
        h("div", { class: "wz-fprev" }, featurePreview(f)),
        h("div", { class: "wz-fbody" },
          h("div", { class: "wz-fhead" }, h("strong", { text: f.name })),
          h("span", { class: "wz-fblurb", text: f.blurb }),
          h("em", { class: "wz-ftip", text: `Try: ${f.tip}` })));
      list.append(c);
    }
    main.append(title(g.title), sub(`${g.sub} Everything here is always on.`),
      h("div", { class: "wz-scroll" }, group === "helpers" ? notifDemo() : null, list),
      h("p", { class: "wz-small", text: group === "helpers" ? "Background helpers start when Lyra restarts, which happens when you finish." : "" }));
  };

  // ── Screen recording: a preview of the red pill, then the few things worth setting up (recorder, quality, folder, OBS) ──
  const pageRecord = () => {
    // The preview: the island while you say "start / pause / stop recording".
    const seq: Array<{ say: string; label: string; cls: string; run: boolean }> = [
      { say: "Start recording", label: "Recording", cls: "", run: true },
      { say: "Pause recording", label: "Paused", cls: "paused", run: false },
      { say: "Stop recording", label: "Saved", cls: "done", run: false },
    ];
    const fmt = (n: number) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
    const tm = h("span", { class: "wz-rec-time", text: "0:00" });
    const lbl = h("span", { class: "wz-rec-lbl" });
    const isl = h("div", { class: "wz-rec-isl" }, h("i", { class: "wz-rec-dot" }), tm, lbl, h("i", { class: "wz-rec-pause" }), h("i", { class: "wz-rec-stop" }));
    const say = h("div", { class: "wz-rec-say" });
    let idx = 0, secs = 0, running = false;
    const apply = () => {
      const st = seq[idx];
      say.textContent = `Say “${st.say}”`;
      lbl.textContent = st.label;
      isl.className = `wz-rec-isl ${st.cls}`;
      running = st.run;
      if (idx === 0) { secs = 0; tm.textContent = fmt(0); }
    };
    apply();
    const tick = window.setInterval(() => { if (running) { secs++; tm.textContent = fmt(secs); } }, 1000);
    const cyc = window.setInterval(() => { idx = (idx + 1) % seq.length; apply(); }, 2800);
    onLeave(() => { window.clearInterval(tick); window.clearInterval(cyc); });
    const demo = h("div", { class: "wz-rec" }, h("div", { class: "wz-rec-desk" }, isl), say);

    // The setup. Recorder, quality and folder are saved the moment you change them (they live in Lyra's recording settings).
    const post = async (path: string, body: Record<string, unknown> = {}) => {
      try {
        const r = await fetch(`${lyra}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        return (await r.json()) as { ok?: boolean; message?: string; error?: string; folder?: string };
      } catch { return { ok: false, error: "Lyra isn’t running yet, so this can be set later in Settings → Recording." }; }
    };
    const row = (name: string, note: string, ...controls: Node[]) =>
      h("div", { class: "wz-row" }, h("div", { class: "wz-row-copy" }, h("strong", { text: name }), h("small", { text: note })), ...controls);
    const pickOf = (label: string, options: Array<[string, string]>, onPick: (v: string) => void): HTMLSelectElement => {
      const sel = h("select", { class: "wz-select", "aria-label": label }) as HTMLSelectElement;
      for (const [v, t] of options) sel.append(h("option", { value: v, text: t }));
      sel.addEventListener("change", () => onPick(sel.value));
      return sel;
    };

    const obsNote = status();
    const obsBtn = h("button", { class: "wz-testbtn", type: "button", text: "Check OBS" }) as HTMLButtonElement;
    obsBtn.addEventListener("click", async () => {
      obsBtn.disabled = true; obsNote.classList.remove("ok"); obsNote.textContent = "Connecting to OBS…";
      const r = await post("/record/obs-test");
      obsNote.textContent = r.message ?? r.error ?? (r.ok ? "Connected." : "Couldn’t connect.");
      obsNote.classList.toggle("ok", !!r.ok);
      obsBtn.disabled = false;
    });
    const obsRow = row("Connect OBS", "Lyra records through OBS Studio. In OBS open Tools → WebSocket Server Settings and tick “Enable WebSocket server”. Leave the port as it is.", obsBtn);

    const showObs = (v: string) => { obsRow.style.display = v === "obs" ? "" : "none"; obsNote.style.display = v === "obs" ? "" : "none"; };
    const backend = pickOf("Recorder", [["obs", "OBS Studio (recommended)"], ["lyra", "Built-in (experimental)"]], (v) => {
      showObs(v);
      void post("/settings/recordings", { record_backend: v });
    });
    const quality = pickOf("Quality", [["obs", "OBS settings"], ["high", "High · 1080p · 60 fps"], ["medium", "Medium · 720p · 30 fps"], ["low", "Low · 480p · 30 fps"]],
      (v) => void post("/settings/recordings", { obs_quality: v }));

    const where = h("small", { text: "Videos\\Lyra Recordings" });
    const change = h("button", { class: "wz-testbtn", type: "button", text: "Change…" }) as HTMLButtonElement;
    change.addEventListener("click", async () => {
      change.disabled = true;
      const r = await post("/record/folder", { action: "pick" });
      if (r.ok !== false && r.folder) where.textContent = r.folder;
      change.disabled = false;
    });

    void fetch(`${lyra}/settings/recordings`).then((r) => (r.ok ? r.json() : null)).then((j: Record<string, unknown> | null) => {
      if (!j) return;
      backend.value = j.record_backend === "lyra" ? "lyra" : "obs";
      showObs(backend.value);
      const q = String(j.obs_quality ?? "obs");
      quality.value = ["obs", "high", "medium", "low"].includes(q) ? q : "obs";
    }).catch(() => undefined);
    void fetch(`${lyra}/record/folder`).then((r) => (r.ok ? r.json() : null)).then((j: { folder?: string } | null) => { if (j?.folder) where.textContent = j.folder; }).catch(() => undefined);

    const list = h("div", { class: "wz-list narrow" },
      row("Recorder", "OBS gives the smoothest result. The built-in recorder needs no OBS but is experimental.", backend),
      obsRow,
      row("Quality", "OBS settings means Lyra leaves OBS’s own video settings alone.", quality),
      h("div", { class: "wz-row" }, h("div", { class: "wz-row-copy" }, h("strong", { text: "Save recordings in" }), where), change));
    main.append(title("Record your screen", "Record"), sub("One tap on the island or one phrase, and Lyra records your screen. Pause, resume and stop the same way."),
      h("div", { class: "wz-scroll" }, demo, list, obsNote),
      h("p", { class: "wz-small", text: "You can change all of this later in Settings → Recording." }));
  };

  const pageWhatsApp = () => {
    const box = h("div", { class: "wz-wa" });
    const stat = h("div", { class: "wz-wa-status", text: "Checking…" });
    let timer = 0, enabled = true, busy = false, lastTry = 0;
    // The QR code only exists once WhatsApp's helper is running. Settings → Apps starts it with its Connect button;
    // this page has no such button, so it starts the helper itself (safe to call twice) and retries now and then.
    const startWhatsApp = async (force = false) => {
      const now = Date.now();
      if (!force && now - lastTry < 8000) return;
      lastTry = now;
      await appsPost("/apps/connect", { id: "whatsapp" });
    };
    const paint = (s: { connected: boolean; account: string; qr?: AppView; down?: boolean; off?: boolean }) => {
      clear(box);
      if (s.down) { box.append(h("p", { class: "wz-small", text: "Lyra isn’t running yet, so WhatsApp can’t be linked now. You can do it later in Settings → Apps." })); return; }
      if (s.off) { box.append(h("p", { class: "wz-small", text: "WhatsApp is off. Turn it on above to link your phone." })); return; }
      if (s.connected) { box.append(h("div", { class: "wz-wa-ok" }, h("span", { text: "✓" }), h("div", {}, h("strong", { text: "WhatsApp is connected" }), h("small", { text: s.account ? `Linked as ${s.account}. Your chats show up in the island’s Apps tab.` : "Your chats show up in the island’s Apps tab." })))); return; }
      const steps = ["Open WhatsApp on your phone", "Settings → Linked devices → Link a device", "Point the phone at this code"];
      box.append(h("div", { class: "wz-wa-qr" },
        s.qr?.image ? h("img", { src: s.qr.image, alt: "QR code to scan", width: 188, height: 188 })
          : h("div", { class: "wz-wa-wait" },
              h("span", { text: !s.qr?.text || /press connect/i.test(s.qr.text) ? "Getting the code…" : s.qr.text }),
              h("button", { class: "wz-testbtn", type: "button", text: "Connect", onclick: () => { stat.textContent = "Starting WhatsApp…"; void startWhatsApp(true).then(() => poll()); } })),
        h("div", { class: "wz-wa-steps" }, h("strong", { text: "Scan to link" }), h("ol", {}, ...steps.map((t) => h("li", { text: t }))), h("small", { text: "The code refreshes by itself. This turns to a tick when it works." }))));
    };
    const poll = async () => {
      if (busy) return; busy = true;
      try {
        const data = await fetchApps();
        if (!data) { paint({ connected: false, account: "", down: true }); stat.textContent = ""; return; }
        const wa = data.apps.find((a) => a.id === "whatsapp");
        if (!enabled || !wa) { paint({ connected: false, account: "", off: true }); return; }
        if (wa.connected) { paint({ connected: true, account: wa.account }); stat.textContent = "Connected"; return; }
        stat.textContent = "Waiting for you to scan…";
        let res = await appsPost<{ ok: boolean; view?: AppView }>("/apps/view", { id: "whatsapp", route: "" });
        if (res?.view?.type !== "qr") {
          // No code yet: the helper is not running (or has stopped). Start it, then look again shortly.
          await startWhatsApp();
          await new Promise((r) => window.setTimeout(r, 700));
          res = await appsPost<{ ok: boolean; view?: AppView }>("/apps/view", { id: "whatsapp", route: "" });
        }
        paint({ connected: false, account: "", qr: res?.view });
      } finally { busy = false; }
    };
    const row = h("div", { class: "wz-row" }, h("div", { class: "wz-row-copy" }, h("strong", { text: "Use WhatsApp with Lyra" }), h("small", { text: "Read and answer your chats from the notch, with a pop-up for every new message." })),
      toggle(true, (v) => { enabled = v; void fetch(`${lyra}/plugins/toggle`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "WhatsApp", enabled: v }) }).then(() => poll()).catch(() => undefined); }));
    void fetch(`${lyra}/plugins`).then((r) => (r.ok ? r.json() : null)).then((d) => {
      const wa = (d?.plugins as Array<{ name: string; enabled: boolean }> | undefined)?.find((p) => p.name === "WhatsApp");
      if (wa) { enabled = wa.enabled; const sw = row.querySelector<HTMLElement>(".wz-switch"); sw?.classList.toggle("on", wa.enabled); sw?.setAttribute("aria-checked", String(wa.enabled)); }
    }).catch(() => undefined).finally(() => void poll());
    timer = window.setInterval(() => void poll(), 2600);
    onLeave(() => window.clearInterval(timer));
    main.append(h("div", { class: "wz-wa-logo", text: "W" }), title("Link WhatsApp"), sub("Optional. Link your phone once and Lyra shows your chats and new messages in the island."),
      h("div", { class: "wz-list narrow" }, row), box, stat);
  };

  const pageModels = () => {
    interface Row { bar: HTMLElement; fill: HTMLElement; text: HTMLElement; btn: HTMLButtonElement; cancel?: HTMLButtonElement; pill: HTMLElement; note: HTMLElement }
    const mkRow = (name: string, desc: string, withCancel: boolean): { el: HTMLElement; r: Row } => {
      const pill = h("span", { class: "wz-pill", text: "Checking…" });
      const note = h("div", { class: "wz-model-note" });
      const fill = h("div", { class: "wz-bar-fill" });
      const bar = h("div", { class: "wz-bar" }, fill);
      const text = h("span", { class: "wz-model-text" });
      const btn = h("button", { class: "wz-testbtn", type: "button", text: "Download" }) as HTMLButtonElement;
      const cancel = withCancel ? h("button", { class: "wz-linkbtn", type: "button", text: "Cancel" }) as HTMLButtonElement : undefined;
      const el = h("div", { class: "wz-model" }, h("div", { class: "wz-model-head" }, h("div", { class: "wz-model-name" }, h("strong", { text: name }), h("small", { text: desc })), pill),
        h("div", { class: "wz-model-body" }, bar, text, btn, cancel ?? null), note);
      return { el, r: { bar, fill, text, btn, cancel, pill, note } };
    };
    const stt = mkRow(replay ? "Speech recognition" : "Speech recognition (required)", "Understands what you say. Runs on this PC, no audio is sent anywhere. About 700 MB, one time.", true);
    const tts = mkRow("Offline voice (optional)", "Lets Lyra speak without internet. Otherwise she uses Microsoft’s online voice. About 350 MB, one time.", false);
    const useOff = h("div", { class: "wz-row slim" }, h("div", { class: "wz-row-copy" }, h("strong", { text: "Speak with the offline voice" }), h("small", { text: "Available once it is downloaded." })),
      toggle(choices.ttsEngine === "offline", (v) => { choices.ttsEngine = v ? "offline" : "edge"; voicePrefs.set("tts_engine", choices.ttsEngine); }));
    useOff.style.display = "none";

    const paint = (r: Row, s: { ready: boolean; busy: boolean; pct: number; text: string; note?: string; none?: boolean }) => {
      r.pill.textContent = s.none ? "Lyra isn’t running" : s.ready ? "Ready ✓" : s.busy ? "Downloading…" : "Not downloaded";
      r.pill.classList.toggle("ok", s.ready); r.pill.classList.toggle("busy", s.busy);
      r.bar.style.display = s.busy ? "" : "none"; r.fill.style.width = `${Math.round(s.pct * 100)}%`;
      r.text.textContent = s.busy ? s.text : "";
      r.btn.style.display = !s.ready && !s.busy && !s.none ? "" : "none";
      if (r.cancel) r.cancel.style.display = s.busy ? "" : "none";
      r.note.textContent = s.note || "";
    };
    const getJson = async (path: string) => { try { const r = await fetch(`${lyra}${path}`); return r.ok ? await r.json() : null; } catch { return null; } };
    const post = async (path: string) => { try { await fetch(`${lyra}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); } catch { /* shown by the poll */ } };
    const refresh = async () => {
      const s = await getJson("/p1/voice/status");
      if (!s) { state.sttReady = false; paint(stt.r, { ready: false, busy: false, pct: 0, text: "", none: true }); }
      else {
        const p = s.parakeet || {};
        downloading.stt = !!s.downloading;
        // Ready when installed. If the speech package itself is missing the app falls back to Whisper, so never trap the person here.
        state.sttReady = !!p.installed || p.available === false;
        paint(stt.r, { ready: !!p.installed, busy: !!s.downloading, pct: s.progress || 0, text: p.bytes_total ? `${mb(p.bytes_done)} of ${mb(p.bytes_total)}${p.state === "verifying" ? " · verifying" : ""}` : "Starting…",
          note: s.error || p.error || (p.available === false ? "The speech package isn’t installed, so Whisper is used instead." : "") });
      }
      const o = await getJson("/voice/offline");
      if (!o) paint(tts.r, { ready: false, busy: false, pct: 0, text: "", none: true });
      else {
        downloading.tts = !!o.downloading;
        paint(tts.r, { ready: !!o.installed, busy: !!o.downloading, pct: o.total ? o.done / o.total : 0, text: `${mb(o.done || 0)} of ${mb(o.total || 0)}`, note: o.error ? `Download failed: ${o.error}` : "" });
        useOff.style.display = o.installed ? "" : "none";
      }
      next.disabled = !canContinue();
      gate.textContent = replay || state.sttReady ? "" : "Download the speech model to continue. It is the part that makes Lyra understand you well.";
    };
    const gate = h("p", { class: "wz-error" });
    stt.r.btn.addEventListener("click", async () => { stt.r.btn.disabled = true; await post("/p1/voice/download"); stt.r.btn.disabled = false; void refresh(); });
    stt.r.cancel?.addEventListener("click", async () => { await post("/p1/voice/cancel"); void refresh(); });
    tts.r.btn.addEventListener("click", async () => { tts.r.btn.disabled = true; await post("/voice/offline/download"); tts.r.btn.disabled = false; void refresh(); });
    void refresh();
    const iv = window.setInterval(() => void refresh(), 1000);
    onLeave(() => window.clearInterval(iv));
    main.append(title("Download the voice models"), sub(replay ? "Lyra listens and speaks on this PC. These are one-time downloads. Keep this window open while they run." : "Lyra listens on this PC, so speech recognition has to be downloaded once before anything else. Keep this window open while it runs."),
      h("div", { class: "wz-models" }, stt.el, tts.el, useOff), gate, h("p", { class: "wz-small", text: replay ? "The offline voice is optional; you can also download it later in Settings → Voice. Finishing the setup restarts Lyra and stops a running download." : "The offline voice is optional and can be downloaded later in Settings → Voice. Finishing the setup restarts Lyra and stops a running download." }));
  };

  const pageKeys = () => {
    const list = h("div", { class: "wz-providers" });
    const paintKeys = () => {
      clear(list);
      for (const p of PROVIDERS) {
        const local = p.id === "ollama";
        const used = choices.provider === p.id;
        const st = keyState[p.id];
        const input = h("input", { class: "wz-input", type: "password", placeholder: p.placeholder, autocomplete: "off", spellcheck: "false", value: choices.keys[p.key], "aria-label": `${p.name} API key` }) as HTMLInputElement;
        input.addEventListener("input", () => { choices.keys[p.key] = input.value; keyState[p.id] = { text: input.value ? "Not tested yet" : "", ok: null }; next.disabled = !canContinue(); syncKeysButton(); const s = card.querySelector(`[data-st="${p.id}"]`); if (s) s.textContent = keyState[p.id].text; });
        const open = h("button", { class: "wz-linkbtn", type: "button" }, local ? "Download Ollama" : `Get a ${p.name} key`, icon(ICON_LINK));
        open.addEventListener("click", () => { void Bridge.openUrl(p.url).catch(() => window.open(p.url, "_blank")); });
        const test = h("button", { class: "wz-testbtn", type: "button", text: "Test" }) as HTMLButtonElement;
        test.addEventListener("click", async () => {
          if (!local && !choices.keys[p.key].trim() && !state.hasSavedKey) { keyState[p.id] = { text: "Paste a key first", ok: false }; paintKeys(); return; }
          test.disabled = true; test.textContent = "Testing…";
          try {
            // The backend tests the saved key, so save what is typed first (blank fields keep the saved key).
            await fetch(`${lyra}/settings/llm`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: p.id, ...choices.keys }) });
            const r = await fetch(`${lyra}/settings/llm/test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: p.id }) });
            const d = await r.json().catch(() => ({}));
            keyState[p.id] = { text: d.ok ? `Works${d.ms ? ` · ${d.ms} ms` : ""}` : String(d.message || "That did not work").slice(0, 90), ok: !!d.ok };
            if (d.ok) { state.hasSavedKey = true; if (!used) choices.provider = p.id; }
          } catch { keyState[p.id] = { text: "Could not reach Lyra. Is it running?", ok: false }; }
          paintKeys(); next.disabled = !canContinue(); syncKeysButton();
        });
        const stEl = h("span", { class: "wz-pstatus" + (st?.ok === true ? " ok" : st?.ok === false ? " bad" : ""), "data-st": p.id, text: st?.text || "" });
        const use = h("button", { class: "wz-use" + (used ? " on" : ""), type: "button", text: used ? "In use" : "Use this" });
        use.addEventListener("click", () => { choices.provider = p.id; paintKeys(); next.disabled = !canContinue(); syncKeysButton(); });
        list.append(h("div", { class: "wz-prov" + (used ? " on" : "") },
          h("div", { class: "wz-prov-head" }, h("span", { class: "wz-prov-mark", text: p.name.slice(0, 1) }),
            h("div", { class: "wz-prov-name" }, h("strong", { text: p.name }), h("small", { text: p.note })), stEl, use),
          h("div", { class: "wz-prov-body" }, local ? h("span", { class: "wz-prov-steps", text: p.steps.join("  ·  ") }) : input, open, test),
          local ? null : h("ol", { class: "wz-prov-steps list" }, ...p.steps.map((s) => h("li", { text: s })))));
      }
    };
    paintKeys();
    main.append(title("Connect Lyra"),
      sub(state.hasSavedKey ? "You already have a key saved. Add another or just continue." : "Optional. Lyra uses an AI provider for answers and chat. Pick one, open its page, paste the key, and press Test. Keys stay on this PC."),
      h("div", { class: "wz-scroll" }, list),
      h("p", { class: "wz-small", text: "Don’t want a key right now? Press Skip for now. You can add one any time in Settings → AI." }),
      h("div", { class: "wz-error", text: state.finishError }));
    syncKeysButton();
  };

  const pagePrivacy = () => {
    const sel = h("select", { class: "wz-select", "aria-label": "Microphone" }) as HTMLSelectElement;
    for (const name of ["Default Microphone", ...state.micList.filter((n) => n !== "Default Microphone")]) {
      const o = h("option", { value: name, text: name === "Default Microphone" ? "Default microphone" : name }) as HTMLOptionElement;
      if (name === choices.mic) o.selected = true;
      sel.append(o);
    }
    sel.addEventListener("change", () => { choices.mic = sel.value; });
    const row = (t: string, s: string, c: Node) => h("div", { class: "wz-row" }, h("div", { class: "wz-row-copy" }, h("strong", { text: t }), h("small", { text: s })), c);
    const slot = h("div", { class: "wz-hero-mochi small" });
    spawn(slot, 92);
    main.append(h("div", { class: "wz-center top" }, slot, title("Private by design"), sub("Everything runs on this PC. Your voice never leaves it.")),
      h("div", { class: "wz-list" },
        row("Start with Windows", "Lyra is ready when you sit down.", toggle(choices.autostart, (v) => { choices.autostart = v; })),
        row("Microphone", "Which one Lyra listens on when you hold Right Ctrl.", sel)),
      h("p", { class: "wz-small", text: "Change these any time in Settings." }));
  };

  const pageReady = () => {
    const row = (k: string, t: string) => h("div", { class: "wz-way" }, key(k), h("span", { text: t }));
    main.append(title("You’re all set"), sub("Everything is on and ready. Here is how to reach Lyra."),
      h("div", { class: "wz-ways" },
        row("Right Ctrl", "Hold it, talk, let go."),
        row("Left Alt", "Hold it and dictate into any app."),
        row("Ctrl + CapsLock", "Open the tab wheel at your cursor."),
        row("Ctrl + Win", "Open Chat and type to Lyra."),
        row("Tray icon", "Settings, pause Lyra, or quit. Replay this tour from Settings → Features.")),
      h("div", { class: "wz-error", text: state.finishError }));
    next.textContent = replay ? "Save changes" : "Finish setup";
  };

  // ── navigation ──
  const canContinue = (): boolean => {
    if (STEPS[state.step] === "models") return replay || state.sttReady;
    return true;                                                            // the API key page can be skipped: keys can be added later in Settings → AI
  };
  const hasKeyChoice = (): boolean => state.hasSavedKey || choices.provider === "ollama" || PROVIDERS.some((p) => p.id !== "ollama" && choices.keys[p.key].trim());
  const syncKeysButton = () => { if (STEPS[state.step] === "keys") next.textContent = hasKeyChoice() ? "Continue" : "Skip for now"; };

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
    else if (id === "look") pageLook();
    else if (id === "island") pageIsland();
    else if (id === "replies") pageReplies();
    else if (id === "mochi") pageMochi();
    else if (id === "wheel") pageWheel();
    else if (id === "f-island") pageFeatures("island");
    else if (id === "f-daily") pageFeatures("daily");
    else if (id === "f-pc") pageFeatures("pc");
    else if (id === "record") pageRecord();
    else if (id === "f-helpers") pageFeatures("helpers");
    else if (id === "whatsapp") pageWhatsApp();
    else if (id === "models") pageModels();
    else if (id === "keys") pageKeys();
    else if (id === "privacy") pagePrivacy();
    else pageReady();
    next.disabled = !canContinue();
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

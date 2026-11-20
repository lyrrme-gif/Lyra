// Setup wizard: the look pages (theme + small island, where it sits, short replies, Mochi, tab wheel).
// Tidy 4 B3: moved out of setupWizard.ts, text unchanged except that a page is now `xPage(k: WizardKit)` and reads the
// helpers (main, title, spawn, choices ...) from the kit instead of from the closure of showSetupWizard.

import { h, clear } from "../../../shared/views/dom";
import { FEATURES } from "../../../shared/core/features";
import { featurePreview } from "../featureScenes";
import { islandScene } from "../screenPreview";
import { themePreview } from "../themePreview";
import { createCharacter, type Character } from "../../../shared/mascot/character";
import { mochiIn } from "../../island/tabs/mochi/settings/mochiLive";
import { CHAR_DEFS, CHARACTER_IDS, RAGE_LINES } from "../../../shared/mascot/characters";
import { onTourSignal } from "../../../shared/core/tour";
import { writeExtras } from "../../../shared/core/state";
import { playMochi } from "../../../shared/core/mochiSound";
import { AUTOHIDE_HINT, AUTOHIDE_MODES } from "../../../shared/core/autohide";
import { THEMES, MATERIALS, REPLY_MODES, STEPS, ICON_VOICE, ICON_WAVE, icon, toggle } from "./wizardData";
import type { WizardKit } from "./wizardKit";

export function lookPage(k: WizardKit): void {
  const { main, title, sub, choices, ctx, watchers, onLeave } = k;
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
}

export function islandPage(k: WizardKit): void {
  const { main, title, sub, choices, ctx, onLeave } = k;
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
}

export function repliesPage(k: WizardKit): void {
  const { main, title, sub, choices, voicePrefs, lyra, spawn } = k;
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
}

export function mochiPage(k: WizardKit): void {
  const { main, title, sub, choices, ctx, featPrefs, watchers, onLeave } = k;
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
}

export function wheelPage(k: WizardKit): void {
  const { main, title, sub, state } = k;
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
}

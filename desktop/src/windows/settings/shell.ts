// Settings shell: the sidebar, the page list, the title bar with back / forward + search, and the close button.
// Tidy 4 A9: moved out of main.ts, text unchanged except two things:
//  - `ensureBuilt` / `ensureAll` (module `let`s in main.ts, assigned in main()) are now fields of the shared object `shellHooks`
//    (same idea as `status` in statusStrip.ts): main() sets `shellHooks.ensureBuilt / ensureAll`, buildShell calls them.
//  - TABS, buildDictationPanels, buildShell, shellHooks are exported for main.ts.

import { lineIcon } from "./lyra/icons";
import { registerDictationPanels } from "./panels/dictation";
import { h } from "../../shared/views/dom";
import { SETTINGS_GOTO_KEY } from "../../shared/core/appsApi";
import { WHATSAPP_BG, WHATSAPP_GLYPH } from "../island/tabs/apps/settings/whatsappIcon";
import { backendChip, llmChip } from "./statusStrip";
import { savedEl } from "./pageKit";
import { version } from "./settingsStore";
import { slog } from "./settingsLog";

/** Filled in by main(): build a tab that is still an empty shell now / all of them (search needs every card). */
export const shellHooks: { ensureBuilt: (id: string) => void; ensureAll: () => void } = {
  ensureBuilt: () => {},
  ensureAll: () => {},
};

// Pages, by what you want to do (see the Phase A mapping). Every stored key keeps its name; only the place changed.
export const TABS: [string, string][] = [
  ["look", "Look"],
  ["music", "Music"],
  ["live", "Live Activities"],
  ["mochi", "Mochi"],
  ["ai", "AI"],
  ["voice", "Voice"],
  ["features", "Features"],
  ["apps", "Apps"],
  ["notetaker", "Recording"],
  ["files", "Files"],
  ["privacy", "Privacy & Memory"],
  ["system", "General"],
  ["shortcuts", "Shortcuts"],
  ["advanced", "Advanced"],
  ["about", "About & updates"],
];

/** Old page ids that other windows (or old links) may still ask for. */
const TAB_ALIASES: Record<string, string> = { general: "look" };

// SF-style glyphs (24×24) drawn inside coloured rounded squares, like System Settings.
type Glyph = { c: string; bg: string };
export const GLYPHS: Record<string, Glyph> = {
  general: { bg: "linear-gradient(#9a9aa0,#6e6e73)", c: '<path d="M10.9 2h2.2l.35 2.1c.6.17 1.16.4 1.67.71l1.9-1 1.55 1.55-1 1.9c.3.5.54 1.07.7 1.67l2.13.35v2.2l-2.12.35c-.17.6-.4 1.16-.71 1.67l1 1.9-1.55 1.55-1.9-1c-.5.3-1.07.54-1.67.7L13.1 22h-2.2l-.35-2.12c-.6-.17-1.16-.4-1.67-.71l-1.9 1L5.43 18.6l1-1.9c-.3-.5-.54-1.07-.7-1.67L3.6 14.7v-2.2l2.12-.35c.17-.6.4-1.16.71-1.67l-1-1.9 1.55-1.55 1.9 1c.5-.3 1.07-.54 1.67-.7L10.9 2zM12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6z" fill-rule="evenodd"/>' },
  ai: { bg: "linear-gradient(#b07cff,#6d4ee6)", c: '<path d="M10 4l1.8 5.2L17 11l-5.2 1.8L10 18l-1.8-5.2L3 11l5.2-1.8z"/><path d="M18 2.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/><path d="M18.5 14l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>' },
  voice: { bg: "linear-gradient(#ff6b6b,#e5322d)", c: '<path d="M12 2.5a3.5 3.5 0 0 0-3.5 3.5v6a3.5 3.5 0 0 0 7 0V6A3.5 3.5 0 0 0 12 2.5z"/><path d="M5.5 11.2a.9.9 0 0 1 1.8 0 4.7 4.7 0 0 0 9.4 0 .9.9 0 0 1 1.8 0 6.5 6.5 0 0 1-5.6 6.43V20.3h2.2a.9.9 0 0 1 0 1.8H9a.9.9 0 0 1 0-1.8h2.2v-2.67A6.5 6.5 0 0 1 5.5 11.2z"/>' },
  notetaker: { bg: "linear-gradient(#ff8a5c,#e8442e)", c: '<circle cx="12" cy="12" r="5.5"/><circle cx="12" cy="12" r="9" fill="none" stroke="#fff" stroke-width="1.8"/>' }, // phase-7
  island: { bg: "linear-gradient(#4aa8ff,#0a6cff)", c: '<path fill-rule="evenodd" d="M5 5h14a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zm4 2.2a1.4 1.4 0 0 0 0 2.8h6a1.4 1.4 0 0 0 0-2.8H9z"/>' },
  mochi: { bg: "linear-gradient(#b39cff,#6b52e8)", c: '<ellipse cx="12" cy="14" rx="6.6" ry="5.1"/><circle cx="9.6" cy="14" r="1.15" fill="#6b52e8"/><circle cx="14.4" cy="14" r="1.15" fill="#6b52e8"/><path fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" d="M4.9 13.2a7.1 7.1 0 0 1 14.2 0"/><rect x="3.3" y="11.6" width="2.3" height="4.8" rx="1.1"/><rect x="18.4" y="11.6" width="2.3" height="4.8" rx="1.1"/>' },
  apps: { bg: WHATSAPP_BG, c: WHATSAPP_GLYPH },   // the Apps tab is WhatsApp only, so it wears the WhatsApp mark
  features: { bg: "linear-gradient(#5ee08a,#1fa74a)", c: '<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/>' },
  live: { bg: "linear-gradient(#b983ff,#7b4dea)", c: '<circle cx="12" cy="12" r="3.2"/><path fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" d="M6.6 6.6a7.6 7.6 0 0 0 0 10.8M17.4 6.6a7.6 7.6 0 0 1 0 10.8"/>' },
  music: { bg: "linear-gradient(#ff5f7e,#e0245e)", c: '<path fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M9.2 17V6.4l9.6-2v10.8"/><circle cx="6.8" cy="17" r="2.6"/><circle cx="16.4" cy="15.2" r="2.6"/>' },
  notifications: { bg: "linear-gradient(#ff6b5f,#ea3b30)", c: '<path d="M12 2.6a1.2 1.2 0 0 1 1.2 1.2v.7c2.7.5 4.6 2.8 4.6 5.6v3.2c0 .9.4 1.7 1 2.4l.7.8c.5.6.1 1.5-.7 1.5H5.2c-.8 0-1.2-.9-.7-1.5l.7-.8c.6-.7 1-1.5 1-2.4V10.1c0-2.8 1.9-5.1 4.6-5.6v-.7A1.2 1.2 0 0 1 12 2.6zM9.6 19.5h4.8a2.4 2.4 0 0 1-4.8 0z"/>' },
  shortcuts: { bg: "linear-gradient(#ffb340,#ff8a00)", c: '<path fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M9 9V6.5A2.5 2.5 0 1 0 6.5 9H9zm0 0h6m-6 0v6m6-6V6.5A2.5 2.5 0 1 1 17.5 9H15zm0 0v6m0 0h2.5a2.5 2.5 0 1 1-2.5 2.5V15zm0 0H9m0 0H6.5A2.5 2.5 0 1 0 9 17.5V15"/>' },
  privacy: { bg: "linear-gradient(#5ab0ff,#2a7de8)", c: '<path d="M6 10.5h12a1.5 1.5 0 0 1 1.5 1.5v7.5a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5V12A1.5 1.5 0 0 1 6 10.5z"/><path fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>' },
  files: { bg: "linear-gradient(#63b5ff,#2878d0)", c: '<path d="M3 5.5A2.5 2.5 0 0 1 5.5 3h4l2 2H18.5A2.5 2.5 0 0 1 21 7.5v10a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/><path fill="none" stroke="#fff" stroke-width="1.3" d="M3.5 8h17"/>' },
  recordings: { bg: "linear-gradient(#ff7a7a,#d92b3a)", c: '<circle cx="12" cy="12" r="4.6"/><circle cx="12" cy="12" r="8.6" fill="none" stroke="#fff" stroke-width="1.8"/>' },
  screen: { bg: "linear-gradient(#52d6c4,#16a99a)", c: '<path d="M3 4.5h18a1 1 0 0 1 1 1V16a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1z"/><path d="M8.5 20h7a.9.9 0 0 1 0 1.8h-7a.9.9 0 0 1 0-1.8zM11 17h2v3.2h-2z"/>' },
  advanced: { bg: "linear-gradient(#9a9aa0,#6e6e73)", c: '<path fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2.3"/><circle cx="15.5" cy="12" r="2.3"/><circle cx="8" cy="17" r="2.3"/>' },
  about: { bg: "linear-gradient(#9a9aa0,#6e6e73)", c: '<path fill-rule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 4.3a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6zM10.7 10.8h2.6v6.9h-2.6z"/>' },
  // >>> phase-2 begin
  p2_dictation: { bg: "linear-gradient(#ff7a7a,#e0373b)", c: '<path d="M12 2.5a3.5 3.5 0 0 0-3.5 3.5v6a3.5 3.5 0 0 0 7 0V6A3.5 3.5 0 0 0 12 2.5z"/><path fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3.5"/>' },
  // <<< phase-2 end
  // >>> phase-3 begin
  statistics: { bg: "linear-gradient(#7c86ff,#4f5be8)", c: '<rect x="3.5" y="12" width="3.6" height="8" rx="1.2"/><rect x="10.2" y="5" width="3.6" height="15" rx="1.2"/><rect x="16.9" y="9" width="3.6" height="11" rx="1.2"/>' },
  // <<< phase-3 end
};

const ICON_OF: Record<string, string> = { look: "island", system: "general", mochi: "mochi" };   // the new pages reuse the existing line icons (music has its own, lyra/icons.ts)
function sideIcon(id: string): HTMLElement {
  const el = h("span", { class: "tab-icon" });
  el.innerHTML = lineIcon(ICON_OF[id] ?? id);   // line icons (lyra/icons.ts); the coloured GLYPHS above stay for the onboarding / tour
  return el;
}

// The sidebar, by what you want to do: Island (how it looks and what it shows), Assistant (how you talk to Lyra and what she thinks with),
// Tools (what she can do), Lyra (the app itself: startup, privacy, logs, version). A page is only listed here: its id and stored keys never change.
const NAV_GROUPS: Array<[string | null, string[]]> = [
  ["Island", ["look", "music", "live", "mochi"]],
  ["Assistant", ["ai", "voice", "p2_dictation", "shortcuts"]],
  ["Tools", ["features", "apps", "notetaker", "files"]],
  ["Lyra", ["system", "privacy", "advanced", "about"]],
];
// >>> phase-2 begin
export const buildDictationPanels = registerDictationPanels(TABS, NAV_GROUPS);   // adds the Dictation tab (Statistics is a section inside it) (runs once, when this file loads, before buildShell)
// <<< phase-2 end

/** Shorter names for the sidebar where the page title is too long to fit. */
const NAV_SHORT: Record<string, string> = { notetaker: "Recording", about: "About" };

/** Area (sidebar heading) of a page, for search results. */
const areaOf = (id: string): string => NAV_GROUPS.find(([, ids]) => ids.includes(id))?.[0] ?? "";

export function buildShell(panels: Record<string, HTMLElement>) {
  let active = "look";
  const history: string[] = ["look"];
  let hpos = 0;
  const tabBtns = new Map<string, HTMLElement>();
  const labelOf = (id: string) => TABS.find((t) => t[0] === id)?.[1] ?? id;

  const nav = h("nav", { class: "tabs", role: "tablist" });
  for (const [heading, ids] of NAV_GROUPS) {
    const grp = h("div", { class: "tab-group" }, heading ? h("div", { class: "tab-heading", text: heading }) : null);
    for (const id of ids) {
      const b = h("button", { class: "tab", role: "tab", type: "button" },
        sideIcon(id),
        h("span", { class: "tab-label", text: NAV_SHORT[id] ?? labelOf(id) }),
      );
      b.addEventListener("click", () => go(id));
      tabBtns.set(id, b);
      grp.append(b);
    }
    nav.append(grp);
  }

  const search = h("input", {
    type: "text",
    class: "search",
    placeholder: "Search settings",
    "aria-label": "Search settings",
    spellcheck: "false",
  }) as HTMLInputElement;
  const searchWrap = h("div", { class: "search-wrap" }, search);
  const noMatch = h("p", { class: "nomatch", text: "No settings match. Try fewer words, or type \u201cchanged\u201d to see what you have changed." });
  noMatch.hidden = true;

  const titleEl = h("h1", { class: "win-title", text: "Look" });
  const backBtn = h("button", { class: "nav-arrow", type: "button", "aria-label": "Back", title: "Back", html: '<svg viewBox="0 0 24 24" width="14" height="14"><path d="M15 5.5 8.5 12 15 18.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>' }) as HTMLButtonElement;
  const fwdBtn = h("button", { class: "nav-arrow", type: "button", "aria-label": "Forward", title: "Forward", html: '<svg viewBox="0 0 24 24" width="14" height="14"><path d="M9 5.5 15.5 12 9 18.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>' }) as HTMLButtonElement;

  function go(id: string, record = true) {
    shellHooks.ensureBuilt(id);   // the tab may still be an empty shell
    search.value = "";
    if (record && id !== active) {
      history.splice(hpos + 1);
      history.push(id);
      hpos = history.length - 1;
    }
    active = id;
    slog.tab(id, record ? "tab click" : "back/forward");
    applyView();
  }
  backBtn.addEventListener("click", () => { if (hpos > 0) { hpos--; go(history[hpos], false); } });
  fwdBtn.addEventListener("click", () => { if (hpos < history.length - 1) { hpos++; go(history[hpos], false); } });

  /** Show the active tab, or — while searching — every setting that matches. */
  const applyView = () => {
    const q = search.value.trim().toLowerCase();
    slog.search(q);
    if (q) shellHooks.ensureAll();   // search looks through every card, so every tab has to exist
    let any = false;
    const words = q.split(/\s+/).filter(Boolean);
    const onlyChanged = words.length === 1 && (words[0] === "changed" || words[0] === "modified");
    for (const [id] of TABS) {
      const p = panels[id];
      let panelHit = false;
      for (const c of p.querySelectorAll<HTMLElement>(".card")) {
        const items = c.querySelectorAll<HTMLElement>(".item");
        let hit = false;
        for (const it of items) {
          const hay = `${it.dataset.s ?? ""} ${c.querySelector(":scope > h3")?.textContent?.toLowerCase() ?? ""} ${p.dataset.title ?? ""} ${areaOf(id).toLowerCase()}`;
          const match = !q || (onlyChanged ? !!it.querySelector(".rs-dot:not([hidden])") : words.every((w) => hay.includes(w)));
          it.hidden = !match;
          if (match) hit = true;
        }
        c.hidden = q ? !hit : false;
        if (q && hit) c.dataset.crumb = `${areaOf(id)} \u203a ${labelOf(id)}`; else delete c.dataset.crumb;
        if (hit) panelHit = true;
      }
      p.hidden = q ? !panelHit : id !== active;
      if (panelHit) any = true;
      tabBtns.get(id)!.classList.toggle("on", !q && id === active);
      tabBtns.get(id)!.classList.toggle("dim", !!q && !panelHit);
    }
    noMatch.hidden = !q || any;
    titleEl.textContent = q ? "Search results" : labelOf(active);
    backBtn.disabled = hpos <= 0;
    fwdBtn.disabled = hpos >= history.length - 1;
    mainEl.scrollTop = 0;
  };
  search.addEventListener("input", applyView);
  // "/" jumps to the search box (Ctrl+K opens the command palette, pageExtras.ts)
  document.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable))) {
      e.preventDefault();
      search.focus();
    }
  });
  search.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      search.value = "";
      applyView();
    }
  });

  // The window has no title bar: this is its close button (and .win-drag below is where it can be dragged by).
  const closeBtn = h("button", { class: "win-close", type: "button", title: "Close", "aria-label": "Close settings" });
  closeBtn.innerHTML = '<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  closeBtn.addEventListener("click", () => {
    void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().close()).catch(() => window.close());
  });

  const top = h(
    "div",
    { class: "topbar" },
    h("div", { class: "nav-arrows" }, backBtn, fwdBtn),
    titleEl,
    h("div", { class: "strip" }, backendChip, llmChip),
    savedEl,
    closeBtn,
  );
  const mainEl = h("main", { class: "main" }, top, h("div", { class: "content" }, ...TABS.map(([id]) => panels[id]), noMatch));

  // Brand at the top of the sidebar: just the wordmark.
  // The version moved to General and About; pageExtras still reads it from this (hidden) line.
  const acct = h("div", { class: "brand" },
    h("span", { class: "brand-name", text: "LYRA" }),
    h("span", { class: "acct-text", hidden: "" }, h("small", { text: `Version ${version || "1.0.0"}` })),
  );

  const side = h("aside", { class: "sidebar" }, acct, searchWrap, nav);
  applyView();

  // The island's "Set up in Settings" asks for a section through localStorage (the windows share it).
  const gotoRequested = () => {
    try {
      const id = localStorage.getItem(SETTINGS_GOTO_KEY);
      if (id) { localStorage.removeItem(SETTINGS_GOTO_KEY); const target = TAB_ALIASES[id] ?? id; if (panels[target]) go(target); }
    } catch { /* storage unavailable: nothing to do */ }
  };
  gotoRequested();
  window.addEventListener("storage", gotoRequested);
  window.addEventListener("focus", gotoRequested);
  return h("div", { class: "shell" }, h("div", { class: "win-drag", "data-tauri-drag-region": "" }), side, mainEl);
}

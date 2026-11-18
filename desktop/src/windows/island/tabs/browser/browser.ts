// Browser tab: any website inside the island, in a real (native) webview.
//
// The page is NOT part of the island's DOM. It is a child webview of the island window (src-tauri/src/browser.rs) that
// the shell places exactly over the empty "stage" below. That has three consequences, all handled here:
//   - Nothing from the island can draw over the page. The address bar and buttons sit ABOVE the stage, never on it.
//   - The page is a plain rectangle. It sits 10 px inside the island's rounded card, which is enough for the card's
//     28 px corner to hide the square corners (distance from the corner circle's centre is 25.5 < 28).
//   - The page must not follow the card while it resizes. A short poll watches the stage's rect: while it moves the
//     page is hidden, and once it has been still for a moment the page is placed (or created) at the final rect.
//
// Lifecycle (same idea as the Watch tab): the page exists only while this tab is on screen (selected AND the island open).
// Leaving the tab, collapsing or hiding the island destroys it, so no sound can come from an invisible island. While a page
// is loaded the island does not auto-collapse (browserHoldsOpen). The address is remembered and loaded again on return.
//
// Phone mode (default): the page is created with a phone's user agent and the card is a tall portrait rectangle, so
// search results and feeds show their mobile layout and scroll like on a phone. The button next to Close switches to the
// wide desktop view (desktop user agent, wide card) and back. A user agent can only be set when a page is created, so
// switching closes the page and opens it again at the same address.
//
// Fullscreen: the page's own fullscreen button (YouTube, any player) is replaced by a stand-in (browser.rs,
// FAKE_FULLSCREEN) that fills the page view and tells us through the event "browser-fullscreen". We then reshape the card
// like the Watch tab's "full size": exactly 16:9, no address bar, the video filling it. Leaving fullscreen (the player's
// button, Esc, or a new page loading) puts the card back.

import "./browser.css";
import { Bridge, onEvent } from "../../../../shared/core/bridge";
import { ICONS } from "../../../../shared/views/icons";
import { h, svg } from "../../../../shared/views/dom";
import type { ViewActions, ViewHost } from "../../views/views";

// ── Sizes ─────────────────────────────────────────────────────────────────────────────────
export const BROWSER_W = 660;          // wide (desktop) card (the native window is 720 wide)
export const BROWSER_H = 300;
export const BROWSER_TALL_H = 500;     // wide card height; fits the tall native window (700 px) with the dock under it
export const BROWSER_R = 28;
export const BROWSER_PHONE_W = 450;    // phone card: portrait, as tall as the native window allows (dock stays under it)
export const BROWSER_PHONE_H = 580;
const FS_INSET = 5;                    // fullscreen: the page sits 5 px inside the card ...
const FS_R = 16;                       // ... whose corner is smaller, so the square page corners still stay hidden (16 * (1 - 1/sqrt 2) = 4.7 < 5)

let phone = true;                      // remembered between openings
let fullscreen = false;                // a page element is "fullscreen" (see above)

// ── Skins ──────────────────────────────────────────────────────────────────────────────────────────────────────
// A skin is a site opened from the wheel's Search menu (TikTok, Instagram, YouTube) with its own card shape and its own
// injected CSS / JS (the CSS and JS strings live in src-tauri/src/browser.rs, "SKINS"). It is chosen by HOW the page is opened
// (the wheel sends "browser:tiktok"), never by the address: the plain Browser (skin "") keeps its normal look on any site.
// The skin is passed to Rust when the page is created, like the user agent, so changing it closes and reopens the page.
// Card size and bar are tweaked here.
export type SkinId = "" | "tiktok" | "instagram";

interface SkinDef {
  label: string;
  home: string;            // the address a skin opens on the first time
  w: number;               // card size (logical px); a slim skin's page covers it, 5 px inside
  h: number;
  slim: boolean;           // true = no island bar at all: the page covers the card and draws its own Back / Close (browser.rs)
  mobile: boolean;         // user agent of the page: true = phone, false = desktop (the card keeps its shape either way)
}

export const SKINS: Record<string, SkinDef> = {
  // Instagram: a phone-shaped card WITH the island's bar (Back, Forward, Reload, address, Close), phone user agent (its mobile site is made for a narrow card).
  // Its CSS / JS (app-install nags hidden, no scrollbars) is in browser.rs, SKIN_INSTAGRAM_CSS / SKIN_APPNAG_JS.
  instagram: { label: "Instagram", home: "https://www.instagram.com/", w: 400, h: 580, slim: false, mobile: true },
  // YouTube is NOT a skin: the wheel's "browser:youtube" opens the plain Browser on youtube.com (HOMES below), so it is exactly the Browser.
  // Tall card: 380 x 580, the page covers all of it (5 px in). Narrower than ~350 px TikTok's login buttons get cut off at the side.
  tiktok: { label: "TikTok", home: "https://www.tiktok.com/", w: 380, h: 580, slim: true, mobile: false },   // desktop UA: the phone site went white after 1-2 scrolls
};

let skin: SkinId = "";                 // the skin of the page that is (or will be) shown; "" = the plain Browser

/** Search-menu entries that are just the plain Browser opened on a site (no skin of their own). */
const HOMES: Record<string, string> = { youtube: "https://www.youtube.com/?app=desktop" };   // app=desktop: the same YouTube layout the Browser shows (phone UA would redirect to m.youtube.com)

const skinDef = (): SkinDef | undefined => (skin ? SKINS[skin] : undefined);

/** The Browser tab's island size. */
export function browserSize(): { w: number; h: number; r: number } {
  const sk = skinDef();
  if (sk) return { w: sk.w, h: sk.h, r: sk.slim ? FS_R : BROWSER_R };   // a skin has a fixed card (its sites' own fullscreen fills the card too); a slim one is covered by its page, 5 px in, with the smaller corner
  if (fullscreen) {
    const pw = BROWSER_W - 2 * FS_INSET;
    return { w: BROWSER_W, h: Math.round((pw * 9) / 16) + 2 * FS_INSET, r: FS_R };   // the page is exactly 16:9
  }
  if (phone) return { w: BROWSER_PHONE_W, h: BROWSER_PHONE_H, r: BROWSER_R };
  return { w: BROWSER_W, h: BROWSER_TALL_H, r: BROWSER_R };
}

let ctl: { holdsOpen(): boolean; setSkin(id: string, address?: string): void } | null = null;

/** True while a page is loaded: the island must not auto-collapse (see island.ts fsm.holdOpen). */
export function browserHoldsOpen(): boolean {
  return ctl ? ctl.holdsOpen() : false;
}

/** The wheel's Search menu picked a mode: "" = the plain Browser, "tiktok" ... = a skin. Call it BEFORE the island shows the
 *  Browser tab: it sets the card size and, when the skin changes, closes the page so the next one is created with the new skin. */
export function openBrowserSkin(id: string): void {
  if (ctl) ctl.setSkin(id);
  else skin = id in SKINS ? (id as SkinId) : "";
}

/** A YouTube address in the layout the YouTube tab shows: www.youtube.com with app=desktop (the phone user agent would be sent to
 *  m.youtube.com otherwise), and a youtu.be short link turned into its watch page. Any other address comes back unchanged. */
export function youtubeDesktopUrl(raw: string): string {
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^(www|m)\./i, "").toLowerCase();
    if (host === "youtu.be") {
      const id = u.pathname.slice(1);
      if (!/^[\w-]{11}$/.test(id)) return raw;
      const t = u.searchParams.get("t");
      return `https://www.youtube.com/watch?v=${id}${t ? `&t=${encodeURIComponent(t)}` : ""}&app=desktop`;
    }
    if (host !== "youtube.com") return raw;
    u.hostname = "www.youtube.com";
    if (!u.searchParams.has("app")) u.searchParams.set("app", "desktop");
    return u.toString();
  } catch {
    return raw;
  }
}

/** Opens the plain Browser on this address (a video the Watch tab cannot play, see watch.ts; any YouTube link, see shared/core/bridge.ts).
 *  Call it BEFORE the island shows the Browser tab. A video that starts playing there goes fullscreen by itself (browser.rs). */
export function openBrowserAt(url: string): void {
  if (ctl) ctl.setSkin("", youtubeDesktopUrl(url));
}

// Stroke icons that icons.ts does not have: the view switch (a phone / a monitor).
const ICON_PHONE = "M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2";
const ICON_DESKTOP = "M4 5h16v11H4zM9 20h6M12 16v4";

/** How long the stage must have stood still before the page is placed on it (ms). */
const SETTLE_MS = 160;

/** A short, readable name for an address: youtube.com instead of https://www.youtube.com/watch?v=... */
const siteName = (u: string): string => {
  try { return new URL(u).hostname.replace(/^(www|m)\./, "") || u; } catch { return u; }
};

export function buildBrowser(actions: ViewActions): ViewHost {
  let active = false;
  let wanted = "";          // the address to show ("" = nothing yet: the start screen)
  let current = "";         // the address the page reports right now
  let created = false;      // the native page exists
  let shown = false;        // ... and is placed at the stage's current rect
  let navPending = false;   // `wanted` has not been sent to the page yet
  let lastKey = "";
  let stableAt = 0;
  let timer = 0;

  // ── DOM ─────────────────────────────────────────────────────────────────────────────
  const btn = (label: string, icon: SVGSVGElement, onClick: () => void): HTMLButtonElement =>
    h("button", { class: "bv-btn", type: "button", title: label, "aria-label": label, onclick: onClick }, icon) as HTMLButtonElement;

  const backBtn = btn("Back", svg(ICONS.chevronLeft, 16, { stroke: 2.2 }), () => void Bridge.browserNav("back"));
  const fwdBtn = btn("Forward", svg(ICONS.chevronRight, 16, { stroke: 2.2 }), () => void Bridge.browserNav("forward"));
  const reloadBtn = btn("Reload", svg(ICONS.restart, 15, { stroke: 2 }), () => void Bridge.browserNav("reload"));
  const modeBtn = btn("Desktop view", svg(ICON_DESKTOP, 16, { stroke: 2 }), () => toggleMode());
  const closeBtn = btn("Close", svg(ICONS.xmark, 14), () => closeBrowser());

  const input = h("input", {
    class: "bv-url", type: "text", placeholder: "Search or type an address",
    spellcheck: "false", autocomplete: "off", "aria-label": "Address",
  }) as HTMLInputElement;

  const bar = h("div", { class: "bv-bar" }, backBtn, fwdBtn, reloadBtn, input, modeBtn, closeBtn);
  fwdBtn.classList.add("bv-fwd");              // these four are hidden in a skin's slim bar (browser.css)
  reloadBtn.classList.add("bv-reload");
  modeBtn.classList.add("bv-mode");

  const hint = h(
    "div", { class: "bv-hint" },
    h("div", { class: "bv-hint-title", text: "Browser" }),
    h("div", { class: "bv-hint-sub", text: "Type an address or a search above." }),
  );
  const stage = h("div", { class: "bv-stage" }, hint);
  const root = h("div", { class: "browser-view" }, bar, stage);
  const el = h("div", { class: "view" }, root);

  /** The mode button shows the view you would switch TO. */
  const paintMode = (): void => {
    modeBtn.replaceChildren(svg(phone ? ICON_DESKTOP : ICON_PHONE, 16, { stroke: 2 }));
    const label = phone ? "Desktop view" : "Phone view";
    modeBtn.title = label;
    modeBtn.setAttribute("aria-label", label);
  };
  paintMode();

  /** The slim bar (Back, Close) of a skin, or the full bar of the plain Browser. */
  const paintSkin = (): void => {
    const sk = skinDef();
    root.classList.toggle("slim", !!sk?.slim);
    modeBtn.style.display = sk && !sk.slim ? "none" : "";   // a skin is always the phone view: the phone / desktop switch has nothing to do (a slim skin has no bar at all)
    if (skin) root.dataset.skin = skin; else delete root.dataset.skin;
  };
  paintSkin();
  const memory: Record<string, string> = {};   // the address each skin (and the plain Browser, "") was last on

  // ── Address bar ─────────────────────────────────────────────────────────────────────
  const go = (text: string): void => {
    const t = text.trim();
    if (!t) return;
    wanted = t;
    navPending = true;
    hint.hidden = true;
  };

  // The field shows the site's name (youtube.com); the full address appears while you edit it and as the tooltip.
  const paintAddress = (): void => {
    if (document.activeElement === input) return;
    const full = navPending ? wanted : (current || wanted);
    input.value = full ? siteName(full) : "";
    input.title = full;
  };

  input.addEventListener("keydown", (e) => {
    e.stopPropagation();                       // typing here must never reach the island's own shortcuts
    if (e.key === "Enter") {
      go(input.value);
      input.blur();
    } else if (e.key === "Escape") {
      if (wanted) { input.value = current || wanted; input.blur(); }
      else closeBrowser();
    }
  });
  // The page may hold the keyboard: take it back for the island's own text field.
  input.addEventListener("pointerdown", () => { void Bridge.focusWindow(true); });
  input.addEventListener("focus", () => {
    void Bridge.focusWindow(true);
    input.value = navPending ? wanted : (current || wanted);
    input.select();
  });
  input.addEventListener("blur", paintAddress);

  // The page moved to another address (a click, a redirect, or a single-page site changing its route).
  void onEvent<string>("browser-url", (u) => {
    if (!active || typeof u !== "string") return;
    current = u;
    paintAddress();
  }).catch(() => undefined);

  // ── Fullscreen (the page asked for it, or left it) ───────────────────────────────────
  const setFullscreen = (on: boolean): void => {
    if (on === fullscreen) return;
    if (on && skinDef()) return;                // a skin keeps its own card: the page's fake fullscreen just fills the page area
    fullscreen = on;
    root.classList.toggle("fs", on);           // hides the address bar and shrinks the padding (browser.css)
    actions.relayout(!on);                     // the card animates to browserSize(); check() re-places the page after it
  };

  void onEvent<boolean>("browser-fullscreen", (on) => {
    if (!active) return;
    setFullscreen(on === true);
  }).catch(() => undefined);

  // A skin's own Close button (drawn inside the page, browser.rs UI_HOST) was pressed.
  void onEvent<boolean>("browser-close", () => {
    if (!active) return;
    closeBrowser();
  }).catch(() => undefined);

  // ── Placing the page ────────────────────────────────────────────────────────────────
  const rect = (): { x: number; y: number; w: number; h: number } => {
    const r = stage.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  };

  const check = (): void => {
    if (!active) return;
    const r = rect();
    const key = [r.x, r.y, r.w, r.h].map(Math.round).join(",");
    const now = performance.now();
    if (key !== lastKey) {
      // The card is moving or resizing: take the page off the screen until it has settled.
      lastKey = key;
      stableAt = now;
      if (shown) { shown = false; void Bridge.browserShow(false); }
      return;
    }
    if (!wanted || r.w < 60 || r.h < 60 || now - stableAt < SETTLE_MS) return;
    if (navPending || !created) {
      navPending = false;
      created = true;
      shown = true;
      void Bridge.browserOpen(wanted, r.x, r.y, r.w, r.h, skin ? (SKINS[skin]?.mobile ?? true) : phone, skin);   // creates the page, or moves it here and loads the address (a skin sets its own user agent)
    } else if (!shown) {
      shown = true;
      void Bridge.browserSetBounds(r.x, r.y, r.w, r.h);
    }
  };

  // ── Controls ────────────────────────────────────────────────────────────────────────
  /** Destroys the page (and its sound). The address is kept for the next time the tab opens. */
  const release = (): void => {
    created = false;
    shown = false;
    navPending = false;
    if (current) wanted = current;
    if (fullscreen) { fullscreen = false; root.classList.remove("fs"); }   // the page that was fullscreen is gone
    void Bridge.browserClose();
  };

  /** Phone <-> desktop view. The user agent is fixed when a page is created, so the page is closed and made again. */
  const toggleMode = (): void => {
    if (skin) return;                          // a skin is always the phone view
    phone = !phone;
    paintMode();
    const hadPage = created;
    release();
    if (hadPage && wanted) navPending = true;  // load the same address again once the card has its new size
    actions.relayout(false);                   // the island animates to browserSize(); check() places the page after it
  };

  /** The wheel's Search menu picked a mode. A different skin is a different page (user agent and skin are fixed when a page is
   *  created): close this one and come back on that mode's own address (its home the first time, the plain Browser's start screen). */
  const setSkin = (id: string, address?: string): void => {
    const next: SkinId = id in SKINS ? (id as SkinId) : "";
    const home = address ?? HOMES[id];                    // "youtube": the plain Browser, started on that site
    if (next === skin && !home) return;
    memory[skin] = current || wanted;          // remember where the mode we leave was
    skin = next;
    release();
    current = "";
    wanted = home ?? memory[next] ?? SKINS[next]?.home ?? "";
    paintSkin();
    paintMode();
    if (active) {
      hint.hidden = wanted !== "";
      navPending = wanted !== "";
      paintAddress();
      actions.relayout(false);                 // the island animates to browserSize(); check() places the page after it
      if (!wanted) window.setTimeout(() => { if (active && !wanted) input.focus(); }, 180);
    }
  };

  const closeBrowser = (): void => {
    release();
    actions.collapse();
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (!active || e.key !== "Escape" || document.activeElement === input) return;
    if (fullscreen) { void Bridge.browserNav("exitfs"); return; }   // Esc leaves fullscreen first, it does not close the tab
    closeBrowser();
  };

  ctl = { holdsOpen: () => active && wanted !== "", setSkin };

  return {
    el,
    sync() {},
    focus() { input.focus(); },
    setActive(on: boolean) {
      if (on === active) return;
      active = on;
      if (on) {
        lastKey = "";
        stableAt = performance.now();
        window.addEventListener("keydown", onKeyDown, true);
        timer = window.setInterval(check, 100);
        input.value = wanted;
        paintSkin();
        paintAddress();
        hint.hidden = wanted !== "";
        paintMode();
        if (wanted) {
          navPending = true;                   // come back to the same address
        } else {
          window.setTimeout(() => { if (active && !wanted) input.focus(); }, 180);
        }
      } else {
        window.clearInterval(timer);
        window.removeEventListener("keydown", onKeyDown, true);
        release();
      }
    },
  };
}

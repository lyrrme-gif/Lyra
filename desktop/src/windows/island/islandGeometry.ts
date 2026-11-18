/** IslandGeometry — collaborator extracted from island.ts */
import type { Island } from "./island";
import { ATTACHED_ROOM, ATTACHED_ROOM_VIEWS, GAME_HUD_H, GAME_HUD_W } from "./islandConstants";

/** Height of the strip Lyra gets at the TOP of an open tab while she listens / thinks / speaks (see lyraStatus.ts CSS: it uses the same 60 px, times --island-scale). */
const VOICE_ROOM = 60;
/** Smallest width of the lyrics-only pill (art + EQ + a few letters), so a tiny line like "♪" does not make a tiny pill. */
const LYRIC_PILL_MIN_W = 200;

import { Bridge } from "../../shared/core/bridge";
import { State } from "../../shared/core/state";
import { PULSE_H, PULSE_W } from "./pulse";
import { deckHeight } from "./tabs/chat/searchDeck";
import { translateSize } from "./tabs/translate/translate";
import { APPS_CHAT_H, APPS_CHAT_W, appsChatActive } from "./tabs/apps/apps";
import { watchSize } from "./tabs/watch/watch";
import { browserSize } from "./tabs/browser/browser";
import { TAB_SIZES } from "./tabs/tabSizes";
import type { TabSize } from "./tabs/tabSize";
import { EXPANDED_CORNER, EXPANDED_W, MOCHI_SLOT_W, PANEL_W, ROUNDED_CORNER, VOLUME_HUD_H, VOLUME_HUD_W, islandSize, PEEK_SIZES } from "../../shared/core/layout";
import { traceLimited } from "../../shared/core/trace";

/** A tab's size config by view name (tabs/<tab>/<tab>Config.ts); undefined for views that are not a tab (result, searching, settings ...). */
function tabSizeOf(view: string): TabSize | undefined {
  return (TAB_SIZES as Record<string, TabSize | undefined>)[view];
}

/** Views that are not tabs but use the same compact card (400 px wide, the Music footprint). The tabs say it themselves: `compactCard` in their config. */
const NON_TAB_COMPACT_VIEWS: ReadonlySet<string> = new Set([
  "screen", "result", "searching", "settings", "note", "empty", "choose", "mail",
]);

export class IslandGeometry {
  constructor(private readonly i: Island) {}

  /** Last --ih written (see applyGeometry). */
  private lastIh = -1;

  /**
   * Dense tabs (music+lyrics, calendar, stats…) must not shrink as far as a
   * simple pill — their fixed internal layout breaks below these floors.
   * Compact mode uses the global scale only.
   */
  private viewMinScale(): number {
    if (State.mode !== "expanded") return 0.8;
    const v = State.view;
    // Each tab's own floor lives in its folder: tabs/<tab>/<tab>Config.ts (`minScale`, Music also `lyricsMinScale`). A view that is not a tab (result, searching ...) uses 0.8.
    const t = tabSizeOf(v);
    if (!t) return 0.8;
    if (v === "music" && State.lyricsOpen && t.lyricsMinScale) return t.lyricsMinScale;
    return t.minScale;
  }

  /** Combined user scale: overall size × (open scale when expanded), clamped per tab. */
  private userScale(): number {
    const base = Number(State.extras.islandScale) || 1;
    const open = State.mode === "expanded" ? (Number(State.extras.openScale) || 1) : 1;
    const raw = base * open;
    const min = this.viewMinScale();
    const max = 1.2;
    return Math.min(max, Math.max(min, raw));
  }

  targetSize(): { w: number; h: number; r: number } {
    let s = this.i.targetSizeBase();
    if (State.islandPosition === "attached" && State.mode === "expanded" && ATTACHED_ROOM_VIEWS.has(State.view) && s.h <= 270) {
      s = { ...s, h: s.h + ATTACHED_ROOM };
    }
    // A voice turn inside an open tab: the island grows by the voice strip and shrinks back when she is done.
    // Any other live activity drawn as a strip (a notification, see tabStrip.ts) adds the same room; the two never show together (island.ts wantedStrip).
    if (State.mode === "expanded" && ((this.i.voiceInTab && this.i.lyraStatusKind !== null) || this.i.stripInTab)) {
      s = { ...s, h: s.h + VOICE_ROOM };
    }
    const scale = this.userScale();
    if (Math.abs(scale - 1) < 0.005) return s;
    return {
      w: Math.round(s.w * scale),
      h: Math.round(s.h * scale),
      r: Math.round(s.r * scale),
    };
  }

  /** True while a compact Live Activity owns the notch AND the Mochi is shown in its left slot (notchMochi.ts sets
   *  `mochi-ok` on the island while the Mochi is enabled, home and not hidden by a screen share). */
  mochiSlotOn(): boolean {
    const i = this.i;
    if (State.mode !== "compact" || i.lyraStatusKind !== null) return false;      // Lyra's own turn draws its own Mochi
    if (!i.islandEl.classList.contains("mochi-ok")) return false;
    return i.toastOn || i.pulseOn || i.volumeHudOn || i.gameHudOn || i.timerChip.el.classList.contains("show") || i.isSpotifyCompactActive();
  }

  /** The notch size for the current state, plus the Mochi's slot on the left while an activity is showing. */
  targetSizeBase(): { w: number; h: number; r: number } {
    const s = this.sizeBase();
    return this.mochiSlotOn() ? { ...s, w: s.w + MOCHI_SLOT_W } : s;
  }

  private sizeBase(): { w: number; h: number; r: number } {
    // Lyra listening / thinking / speaking owns the compact notch: a slightly wider pill (Mochi + text or wave).
    if (this.i.lyraStatusKind !== null && State.mode === "compact") {
      // The same look as the setup previews: a roomy pill with the Mochi, the words / bars and the round button.
      return { w: 392, h: 58, r: 29 };
    }
    // The volume HUD only ever lives in the compact notch (see onVolume).
    if (this.i.volumeHudOn && State.mode === "compact" && !this.i.downloadIsSecondary()) {
      if (this.i.volumeHud.dataset.activityKind === "download" && this.i.volumeHud.dataset.downloadCompact !== "1") {
        return { w: 380, h: 58, r: 29 }; // roomy download card: tile, name, stats, progress bar
      }
      return { w: VOLUME_HUD_W, h: VOLUME_HUD_H, r: VOLUME_HUD_H / 2 };
    }
    // An "added" pulse swells the compact notch into a wide pill (the spring gives it the bounce).
    let base = islandSize(State.mode, State.view, State.chatVisible().length);
    // Spotify with synced lyrics: the compact pill fits the line it shows (never smaller than the resting pill);
    // a very long line wraps onto 2-3 rows and the pill gets taller instead of cutting the lyric off.
    if (State.mode === "compact" && !this.i.pulseOn && !this.i.toastOn) {
      const lb = this.i.lyricBox;
      if (lb && this.i.lyricMode !== null && this.i.isSpotifyCompactActive()) {
        // The lyric text is a fixed 13px (not scaled), but targetSize() scales the whole pill: below 100% Size the pill came out
        // narrower than the text and the line was cut with "...". Divide by the shrink factor so the scaled pill still fits it.
        const fit = Math.min(1, this.userScale());
        // No resting-width floor (COMPACT_W 274 left a big gap between a short line and the EQ bars): only a small minimum.
        base = { ...base, w: Math.max(LYRIC_PILL_MIN_W, Math.ceil(lb.w / fit)), h: Math.max(base.h, Math.ceil(lb.h / fit)) };
      }
    }
    if (this.i.pulseOn && State.mode === "compact") {
      // A mode switch only swells the notch a little (like a notification); "added" opens the wide pill.
      return this.i.pulseCompact ? { w: base.w + 64, h: base.h + 12, r: (base.h + 12) / 2 } : { w: PULSE_W, h: PULSE_H, r: PULSE_H / 2 };
    }
    // A notification (reminder, WhatsApp, Discord...) swells the notch a bit while it is showing.
    if (this.i.toastOn && State.mode === "compact") return { w: base.w + 56, h: base.h + 12, r: (base.h + 12) / 2 };
    // A game is running: a slim, slightly wider pill with the Mochi and the PC's load (gameHud.ts). No swelling on hover.
    if (this.i.gameHudOn && State.mode === "compact") {
      const gh = Math.min(base.h, GAME_HUD_H);
      return { w: GAME_HUD_W, h: gh, r: gh / 2 };
    }
    // Pointer resting on the compact notch: it swells a little, as if asking "open me?" (see invite.ts).
    const asking = State.mode === "compact" && this.i.wasInIsland && !this.i.toastOn;
    if (asking) return { w: base.w + 40, h: base.h + 10, r: (base.h + 10) / 2 };
    // A YouTube video: the same card as the Music player with its lyrics open (see views/watch.ts).
    if (State.mode === "expanded" && State.view === "watch") return watchSize();
    // A web page in the island: a fixed card the native page sits inside (see views/browser.ts).
    if (State.mode === "expanded" && State.view === "browser") return browserSize();
    // Chat has three deliberate sizes: a comfortable empty composer, a larger
    // everyday conversation surface, and the full-height research/search surface.
    // Normal conversations should feel substantial without becoming as tall as
    // a results-heavy web search.
    if (State.mode === "expanded" && State.view === "prompt") {
      // Rest: just a composer pill. It grows when you ask, shows the answer, then shrinks back.
      if (State.chatVisible().length === 0) {
        if (State.chatExtra > 0) return { w: 460, h: 54 + State.chatExtra, r: 28 };
        return { w: 420, h: 54, r: 27 };
      }
      if (this.i.searchResultOpen) {
        // Exact height, so nothing ever scrolls: every part of the result deck has a fixed height (views/searchDeck.ts).
        if (State.searchResult) return { w: EXPANDED_W, h: deckHeight(State.searchResult), r: EXPANDED_CORNER };
      }
      return { w: EXPANDED_W, h: 360, r: EXPANDED_CORNER };
    }
    if (State.mode === "expanded" && State.view === "translate") {
      // The pill / tab text is a fixed size but targetSize() scales the whole island (down to 0.82 on this tab): below 100% Size the
      // pill came out narrower than its text and the words were cut with "..." ("h... -> bo..."). Divide by the shrink factor, as the
      // lyric pill does, so the scaled island still holds it. The size also includes Lyra's wave row while she speaks (translate.ts).
      const t = translateSize();
      const fit = Math.min(1, this.userScale());
      return { w: Math.ceil(t.w / fit), h: Math.ceil(t.h / fit), r: Math.round(t.r / fit) };
    }
    if (State.mode === "expanded" && State.view === "record") return { w: 340, h: 84, r: 34 };
    // Controls: its rows have fixed pixel heights, but targetSize() scales the whole island (down to 0.86 on this tab): below 100% Size the
    // card came out shorter than its content and the power row (Lock / Sleep / Restart / Shut down) was squeezed against the bottom edge.
    // Divide the height by the shrink factor (as Translate does) so the scaled card keeps its full height; the width still follows Size.
    if (State.mode === "expanded" && tabSizeOf(State.view)?.fitHeight) {
      const fit = Math.min(1, this.userScale());
      return { w: base.w, h: Math.ceil(base.h / fit), r: EXPANDED_CORNER };
    }
    const pk = PEEK_SIZES[State.view];
    if (State.mode === "expanded" && State.peek && pk) return { ...pk };
    // Music-sized panel: compact card used by every utility tab (not the full 600px shell).
    const MUSIC_W = 400;
    const MUSIC_H = 176;
    const MUSIC_R = 40;
    const LYRICS_W = 580;
    const LYRICS_H = 268;
    const LYRICS_R = 36;
    if (State.mode === "expanded" && State.view === "music") {
      if (State.lyricsOpen) return { w: LYRICS_W, h: LYRICS_H, r: LYRICS_R };
      return { w: MUSIC_W, h: MUSIC_H, r: MUSIC_R };
    }
    // Same footprint as Music for timer / volume / clipboard / recognition / etc.
    // Home (overview) + Chat (prompt) keep the wider shell so Mochi + content fit.
    // Which tabs use the compact card, which are the tall variant and which need extra height is each tab's own config
    // (tabs/<tab>/<tab>Config.ts: `compactCard`, `tallCard`, `extraCardH`: Weather's 30 px for its big temperature + hourly row).
    const cfg = tabSizeOf(State.view);
    const compactCard = cfg ? !!cfg.compactCard : NON_TAB_COMPACT_VIEWS.has(State.view);
    if (State.mode === "expanded" && compactCard) {
      const tall = !!cfg?.tallCard;
      return { w: MUSIC_W, h: tall ? Math.min(base.h, 220) : MUSIC_H + (cfg?.extraCardH ?? 0), r: MUSIC_R };
    }
    // Apps: an open conversation (WhatsApp) is a big chat; the chat list keeps the normal Apps size.
    if (State.mode === "expanded" && State.view === "apps" && appsChatActive()) {
      return { w: APPS_CHAT_W, h: APPS_CHAT_H, r: EXPANDED_CORNER };
    }
    const h = base.h;
    // Compact: a full pill (radius = half the height), the same shape as the Settings preview. Hidden keeps the small corner.
    const r = State.mode === "expanded" ? EXPANDED_CORNER : State.mode === "compact" ? h / 2 : ROUNDED_CORNER;
    return { w: base.w, h, r };
  }

  animateGeometry(shrinking: boolean) {
    const { w, h, r } = this.i.targetSize();
    traceLimited("geometry", 120, "size", `island ${shrinking ? "shrinking" : "growing"} ${Math.round(this.i.width.value)}x${Math.round(this.i.height.value)} -> ${w}x${h} (corner ${r}) for ${State.mode}/${State.view}`);
    if (shrinking) {
      this.i.width.curveTowards(w);
      this.i.height.curveTowards(h);
      this.i.radius.curveTowards(r);
    } else {
      this.i.width.springTo(w);
      this.i.height.springTo(h);
      this.i.radius.springTo(r);
    }
    this.i.ensureRunning();
  }

  applyGeometry() {
    // Snap to whole pixels. The width is kept EVEN: the island is centred with translateX(-50%), so an odd width put
    // its edges on half pixels and the flared corners (separate layers) met it with a faint seam.
    let w = Math.round(this.i.width.value / 2) * 2;
    let hh = Math.round(this.i.height.value);
    let r = this.i.radius.value;
    if (State.mode === "compact") {
      // Perfect stadium: radius must be exactly half the (now integer) height.
      r = hh / 2;
    } else {
      r = Math.round(r);
    }
    // STRAIGHT TOP (attached): no flared corners. The island is a plain box whose top edge is flush with the screen and
    // whose bottom corners are rounded (see the border-radius below). No shoulder layers, no widened box, no one-piece mask:
    // the corners used to flash white while the island resized, and with nothing there to flash the problem cannot return.
    // --sh stays 0 so any leftover shoulder-sized element (musicShoulders.css strip) collapses to nothing.
    const el = this.i.islandEl;
    el.style.width = `${w}px`;
    el.style.removeProperty("border-left");
    el.style.removeProperty("border-right");
    el.dataset.op = "0";
    this.i.islandEl.style.height = `${hh}px`;
    // --ih is INHERITED and only read by the compact notch's 4px top strip (style.css [data-mode="compact"]::after).
    // Changing an inherited custom property on #island makes the browser re-style the whole island subtree (every tab lives
    // in it), and this runs on every animation frame: so it is written only while something can read it, and only when it changed.
    if (State.mode !== "expanded" && this.lastIh !== hh) {
      this.lastIh = hh;
      this.i.islandEl.style.setProperty("--ih", `${hh}px`);
    }
    this.i.islandEl.style.setProperty("--sh", "0px");
    // Drive text / control scaling with the same factor so the whole island feels consistent.
    const scale = this.userScale();
    this.i.islandEl.style.setProperty("--island-scale", String(scale));

    const attached = State.islandPosition === "attached";

    // Attached mode restores the old Lyra look: square top edge flush with the
    // screen, only the bottom corners rounded (classic notch / drop-zone style).
    // Floating keeps the fully-rounded Dynamic Island silhouette.
    if (attached) {
      // The bottom radius is animated like width and height (style.css no longer pins it with !important).
      // Capped at the old fixed 28px so the attached look is unchanged; never negative (spring overshoot).
      const ar = Math.max(0, Math.min(r, 28));
      this.i.islandEl.style.borderRadius = `0 0 ${ar}px ${ar}px`;
      // --ir feeds the one-piece mask (onePiece.css), which only exists while data-op="1" (it is always "0" now). Written only then:
      // it changes every frame and, being inherited, it re-styled the whole island subtree for nothing.
      if (el.dataset.op === "1") this.i.islandEl.style.setProperty("--ir", `${ar}px`);
    } else {
      this.i.islandEl.style.borderRadius = `${r}px`;
    }

    // Attached sits flush at y=0 (old behaviour). Floating has a small breathing gap.
    const islandTop = attached ? 0 : 18;
    this.i.islandEl.style.transform = `translateX(-50%) translateY(${islandTop}px)`;

    const dockTop = islandTop + hh + 6;
    this.i.tabDock.el.style.top = `${dockTop}px`;
    this.i.tabDock.el.style.zIndex = "1000";
    // Whether the dock (it holds the scroller) shows is decided in views/dock.ts sync(): hidden for "Tab wheel", shown while expanded for "Scroller" / "Both".
    // These follow the island as it resizes, so they belong here rather than in
    // the state-driven DOM sync.

    // Position the secondary island, then tell the native layer what is clickable.
    for (const side of ["left", "right"] as const) {
      const slot = this.i.slots[side];
      // Attached: the small islands are attached too (CSS: flush top, square top corners, rounded bottom corners).
      const pos = attached ? "attached" : "floating";
      if (slot.el.dataset.position !== pos) slot.el.dataset.position = pos;
      if (!slot.shown) continue;
      const sr = this.i.secondaryRect(slot, side, (PANEL_W - w) / 2, w, islandTop, hh);
      slot.el.style.left = `${sr.x}px`;
      slot.el.style.top = `${sr.y}px`;
      if (attached) {
        slot.el.style.height = `${sr.h}px`;
        slot.el.style.setProperty("--sec-r", `${sr.h / 2}px`);   // bottom corners = half the height, like the compact main island
      } else {
        slot.el.style.removeProperty("height");
        slot.el.style.removeProperty("--sec-r");
      }
    }
    this.i.pushHitShapes({ x: (PANEL_W - w) / 2, y: islandTop, w, h: hh });
  }

  /**
   * Native click-through. The clickable shapes are measured from the real elements
   * (island, dock, secondary island), so what you see is exactly what takes the click;
   * everything else behaves like the desktop behind it.
   */
  pushHitShapes(fallback?: { x: number; y: number; w: number; h: number }) {
    const box = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    };
    const ib = box(this.i.islandEl);
    const rect = State.mode === "hidden" || ib.w < 2 ? (fallback ?? this.i.islandRect()) : ib;
    const extra: { x: number; y: number; w: number; h: number }[] = [];
    for (const side of ["left", "right"] as const) {
      if (!this.i.slots[side].shown) continue;
      const sb = box(this.i.slots[side].el);
      if (sb.w > 2) extra.push(sb);
    }
    if (State.mode === "expanded") {
      const db = box(this.i.tabDock.el);
      if (db.w > 2) extra.push(db);
    }
    const key = [rect.x, rect.y, rect.w, rect.h, ...extra.flatMap((e) => [e.x, e.y, e.w, e.h])];
    const p = this.i.pushedKey;
    if (p.length !== key.length || key.some((v, k) => Math.abs(v - p[k]) > 0.5)) {
      this.i.pushedKey = key;
      void Bridge.setIslandRect(rect.x, rect.y, rect.w, rect.h, extra);
    }
  }

  /** Island rect in window coordinates (origin top-left of the 1200×320 window). */
  islandRect(): { x: number; y: number; w: number; h: number } {
    const w = this.i.width.value;
    const hh = this.i.height.value;
    return { x: (PANEL_W - w) / 2, y: 0, w, h: hh };
  }

  // ── Window collapse (hidden → tiny wake strip, zero polling) ────────────────

  /**
   * Tall native window for Chat / search results. Growing happens at once (the island needs the room before it
   * opens). Releasing it must wait for the shrink animation: shrinking the window first cut the still-tall island
   * off with a flat edge (search results -> Mochi tab looked "cut" and only then got small).
   */
  /** Views that need the tall native window: Chat, and the Apps tab while a conversation is open. */
  wantsTall(mode: string, view: string): boolean {
    return (mode === "expanded" && (view === "prompt" || view === "watch" || view === "browser" || (view === "apps" && appsChatActive()))) || this.voiceNeedsTall(mode, view);   // watch: room for the 16:9 player
  }

  /** Tabs whose normal size plus Lyra's voice strip (VOICE_ROOM) plus the island's top gap no longer fits the 320 px window: `voiceTall` in the tab's config (tabs/<tab>/<tab>Config.ts). */
  private static readonly VOICE_TALL_VIEWS: ReadonlySet<string> = new Set(
    Object.entries(TAB_SIZES).filter(([, t]) => t.voiceTall).map(([view]) => view),
  );

  /** True while Lyra's turn OR a live activity (a notification / HUD strip, see tabStrip.ts) adds a strip to an open tab: the native window grows with it (and is released after the island shrinks back).
   *  Lyra's strip: only the taller tabs listed above. A live activity's strip is on EVERY tab (no exceptions), so it asks for the tall window on every tab: Camera, Recognition, To-do,
   *  an open search card, the Browser's phone card ... would not fit 320 px with 60 px more. (The tall window is 700 px, see island.rs set_chat_geometry.) */
  voiceNeedsTall(mode: string, view: string): boolean {
    if (mode !== "expanded") return false;
    if (this.i.stripInTab) return true;
    if (this.i.lyraStatusKind !== null) return true;   // her strip is on EVERY tab now: any of them (Recognition, Camera, a search card ...) may not fit 320 px with 60 px more
    return IslandGeometry.VOICE_TALL_VIEWS.has(view) || (!!tabSizeOf(view)?.voiceTallWhenLyrics && State.lyricsOpen);
  }

  chatPanel(tall: boolean) {
    this.i.chatPanelWanted = tall;
    if (this.i.chatPanelTimer != null) {
      window.clearTimeout(this.i.chatPanelTimer);
      this.i.chatPanelTimer = null;
    }
    if (tall) {
      void Bridge.setChatPanel(true);
      return;
    }
    // curveTowards() runs 340 ms; a little extra so the last frames are never clipped. It must stay BELOW the 420 ms
    // collapse timer (updateWindowCollapsed): releasing after the wake-strip resize would undo it.
    this.i.chatPanelTimer = window.setTimeout(() => {
      this.i.chatPanelTimer = null;
      if (!this.i.chatPanelWanted && !this.i.collapsed) void Bridge.setChatPanel(false);
    }, 380);
  }

  updateWindowCollapsed() {
    if (this.i.collapseTimer != null) {
      window.clearTimeout(this.i.collapseTimer);
      this.i.collapseTimer = null;
    }
    if (State.mode === "hidden") {
      // Let the island finish retracting, then drop the window to the wake strip:
      // from there the OS delivers no cursor events, so nothing polls at all.
      this.i.collapseTimer = window.setTimeout(() => {
        this.i.collapseTimer = null;
        if (State.mode !== "hidden") return;
        this.i.collapsed = true;
        void Bridge.setCollapsed(true);
      }, 420);
    } else if (this.i.collapsed) {
      // Grow the window back before the island animates open.
      this.i.collapsed = false;
      void Bridge.setCollapsed(false);
    }
  }

  // ── Input ───────────────────────────────────────────────────────────────────

}

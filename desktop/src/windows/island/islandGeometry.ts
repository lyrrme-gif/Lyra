/** IslandGeometry — collaborator extracted from island.ts */
import type { Island } from "./island";
import { ATTACHED_ROOM, ATTACHED_ROOM_VIEWS, DISCORD_HUD_H, DISCORD_HUD_W, DISCORD_MIN_W, GAME_HUD_H, GAME_HUD_W } from "./islandConstants";

/** Height of the strip Lyra gets at the TOP of an open tab while she listens / thinks / speaks (see lyraStatus.ts CSS: it uses the same 60 px, times --island-scale). */
const VOICE_ROOM = 60;
/** The compact notch growing (+40 x +10 px) while the pointer rests on it. OFF on the user's order (MohamedSon, 2026-11-22). */
const HOVER_SWELL = false;
/** Smallest width of the lyrics-only pill (art + EQ + a few letters), so a tiny line like "♪" does not make a tiny pill. */
const LYRIC_PILL_MIN_W = 200;
// A HUD pop-up without a bar (#volume-hud.nobar in styles/notch.css): side padding 20, icon 22, gap 12, then the label. Keep in sync with notch.css.
const HUD_PAD = 20;
const HUD_ICON_W = 22;
const HUD_GAP = 12;
// Same pop-up while the Mochi slot is on (mochiSlot.css: content starts at x=54, icon box 32 px)
const HUD_MOCHI_PAD_L = 54;
const HUD_MOCHI_ICON_W = 32;
const HUD_NOBAR_MIN_W = 150;
const HUD_RING_W = 26;   // the charge ring on the right of a Bluetooth pop-up (#volume-hud.has-ring, notch.css); it also needs one more gap
/** Width of the app / folder launch card (styles/appLaunch.css): padding 14 + tile 36 + gap 12 + name (about 190) + padding 18; a long name gets an ellipsis. */
const LAUNCH_CARD_W = 300;

import { Bridge } from "../../shared/core/bridge";
import { installShimmerProbe } from "./shimmerProbe";
import { State } from "../../shared/core/state";
import { PULSE_H, PULSE_W } from "./pulse";
import { deckHeight } from "./tabs/chat/searchDeck";
import { translateSize } from "./tabs/translate/translate";
import { APPS_CHAT_H, APPS_CHAT_W, appsChatActive } from "./tabs/apps/apps";
import { watchSize } from "./tabs/watch/watch";
import { browserSize } from "./tabs/browser/browser";
import { discordSize } from "./tabs/discord/discord";
import { TAB_SIZES } from "./tabs/tabSizes";
import { MUSIC_HEADER_ON } from "./tabs/music/musicHeaderFlag";   // gamer 2026-11-27: Music player header on / off (the card loses its 30 px header room when off)
import type { TabSize } from "./tabs/tabSize";
import { TAB_BAR_ROOM, TAB_TABS_ROOM, tabBar } from "./tabs/tabBar";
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

/**
 * Chill (user 2026-11-23: "give all tabs the same size as the Home tab, but not the small Music card"): every open tab takes Home's size (600 x 258,
 * tabs/mochi/mochiConfig.ts) so switching tabs no longer changes the island's size. ONE flag: false = every tab has its own old size again.
 * Not Home-sized (they keep their own size, see homeSized()): Chat / Watch / Browser (content-driven), the Music lyrics card, an open Apps
 * conversation, Translate's voice pill, and every SMALL PEEK card (the small Music card, also Weather / Recognition / Stats: `State.peek`).
 */
const HOME_SIZE_ON = true;
const OWN_SIZE_VIEWS: ReadonlySet<string> = new Set(["prompt", "watch", "browser", "discord"]);

export class IslandGeometry {
  constructor(private readonly i: Island) {}

  /** True while the open tab takes Home's size (see HOME_SIZE_ON). `view` defaults to the open tab. */
  homeSized(view: string = State.view): boolean {
    if (!HOME_SIZE_ON || State.mode !== "expanded") return false;
    if (!tabSizeOf(view) || OWN_SIZE_VIEWS.has(view)) return false;
    if (State.peek && (PEEK_SIZES as Record<string, unknown>)[view]) return false;   // the small card (peek) stays small; a tap that grows it = Home size
    if (view === "music") return false;                                                // Amine 1 (user: the Music player is far too big for its content): the player keeps its OWN compact size (see sizeBase()), the lyrics card its 580 x 268. Delete this line = the player is Home-sized again.
    if (view === "apps" && appsChatActive()) return false;                             // an open WhatsApp conversation = the big chat
    if (view === "translate" && translateSize().h < 120) return false;                 // Translate's voice pill (a one-row pill, not the tab)
    return true;
  }

  /** Last --ih written (see applyGeometry). */
  private lastIh = -1;
  /** Last --island-scale written, and whether --sh was written (both inherited: not rewritten every frame, see applyGeometry). */
  private lastScale = Number.NaN;
  private shWritten = false;
  /** Last hover-swell values written to the music pill's word / cover / bars (see applyGeometry, "swell"). */
  private swellKey = "";
  private probeOn = false;

  /** Timer of the final-size check (see scheduleCheck). */
  private checkTimer = 0;
  /**
   * FINAL SIZE GUARD. Called by the frame loop every time the island stops moving. 250 ms later (longer than every deliberate delay in the island code:
   * strip fade 110 ms, retry 60 ms ...) it asks: is the size the island ended at the size it SHOULD have for the state it is in now? If a state change
   * never reached animateGeometry (the old "circle-sized with the cover squeezed" bug: the size was only recomputed on mode changes), or a measure
   * changed late (a web font loaded, lyric box, HUD label), the island used to stay at the stale size for good. Now it animates there.
   */
  scheduleCheck() {
    window.clearTimeout(this.checkTimer);
    this.checkTimer = window.setTimeout(() => this.reconcile(), 250);
  }

  private reconcile() {
    this.checkTimer = 0;
    const i = this.i;
    // Moving: its end schedules the next check. Hidden: the notch is intentionally gone / flat.
    if (State.mode === "hidden" || i.width.animating || i.height.animating || i.radius.animating) return;
    const t = this.targetSize();
    const dw = t.w - i.width.value;
    const dh = t.h - i.height.value;
    if (Math.abs(dw) <= 1.5 && Math.abs(dh) <= 1.5) return;
    traceLimited("geometry", 120, "size", `final size guard: island ended ${Math.round(i.width.value)}x${Math.round(i.height.value)} but should be ${t.w}x${t.h} for ${State.mode}/${State.view}: animating there`);
    // The tall native window must be asked for BEFORE the island grows into it (same order as every other grow, see tabStrip / applyLyraStatus).
    if (State.mode === "expanded") this.chatPanel(this.wantsTall(State.mode, State.view));
    this.animateGeometry(dw + dh < 0);
    i.dirty = true;
  }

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
    if (this.homeSized(v)) return t.lyricsMinScale ?? TAB_SIZES.music.lyricsMinScale ?? 0.9;   // same floor as the lyrics player (the shared size is its 580 x 268)
    if (v === "music" && State.lyricsOpen && t.lyricsMinScale) return t.lyricsMinScale;
    return t.minScale;
  }

  /** User scale: the ONE Size setting (`islandScale`), clamped per tab. SIZE-ONE (claude 2026-11-30): the separate "Open size" (`openScale`) is no longer used (the field stays in state.ts / backups, ignored). */
  private userScale(): number {
    const raw = Number(State.extras.islandScale) || 1;
    const min = this.viewMinScale();
    const max = 1.2;
    return Math.min(max, Math.max(min, raw));
  }

  /** Island Size by Ctrl + wheel (islandResize.ts): the scale the island is drawn at right now, and the smallest one the open tab allows. */
  scaleNow(): number { return this.userScale(); }
  scaleFloor(): number { return this.viewMinScale(); }

  targetSize(): { w: number; h: number; r: number } {
    let s = this.i.targetSizeBase();
    if (State.islandPosition === "attached" && State.mode === "expanded" && (ATTACHED_ROOM_VIEWS.has(State.view) && !this.homeSized()) && s.h <= 270) {
      s = { ...s, h: s.h + ATTACHED_ROOM };
    }
    // A voice turn inside an open tab: the island grows by the voice strip and shrinks back when she is done.
    // Any other live activity drawn as a strip (a notification, see tabStrip.ts) adds the same room; the two never show together (island.ts wantedStrip).
    if (State.mode === "expanded" && ((this.i.voiceInTab && this.i.lyraStatusKind !== null) || this.i.stripInTab)) {
      s = { ...s, h: s.h + VOICE_ROOM };
    }
    // A tab with a bottom bar (Timer): while the pointer rests at the bottom of the tab the island grows by the bar's room (tabs/tabBar.ts).
    if (State.mode === "expanded" && tabBar.open && (tabBar.generic || tabSizeOf(State.view)?.bottomBar)) {
      s = { ...s, h: s.h + (tabBar.generic ? TAB_TABS_ROOM : TAB_BAR_ROOM) };
    }
    const scale = this.userScale();
    // The width target is always a whole EVEN number: the island is centred with translateX(-50%), so an odd width puts its edges on half pixels.
    // applyGeometry draws fractional sizes while the island MOVES (smooth) and snaps to the target when it stops: with an even integer target
    // that last snap is exactly zero pixels (no 1 px pop at the end).
    // PIXEL-JUMP-2 (user video 2026-11-30_22-47-14.mp4): "even" must be even on the DEVICE pixel grid, the grid applyGeometry() / applyPins() draw on
    // (Math.round(w * dpr / 2) * 2 / dpr). An even CSS width can be an ODD number of device px at a fractional dpr (210 css px x 1.5 = 315): that target sits
    // exactly half-way between two drawable widths, so the spring's tail (a hair BELOW the target) was drawn 1 device px narrower on each side and the final
    // snap to the target drew it wider = the whole pill jumped 1 px about 0.85 s after it had stopped. A target that is already on the grid has no half-way case.
    // At dpr 1 this is the old Math.round(n / 2) * 2.
    const dpr = window.devicePixelRatio || 1;
    const even = (n: number) => Math.round((n * dpr) / 2) * 2 / dpr;
    // PIXEL-JUMP-3 (claude 2026-12-06, user: the small music player still jumped 1 px at the end): the HEIGHT target was a whole CSS px (Math.round(h)). At dpr 1.25 / 1.5 a whole
    // CSS px can sit exactly half-way between two device px (102 css x 1.25 = 127.5 device px): the spring tail and the final snap then differ by 1 device px. The height is drawn on the
    // device grid (applyGeometry: dev()), so the target is put on that grid too (an integer device px is always exact). At dpr 1 this is the old Math.round(h).
    const devH = (n: number) => Math.round(n * dpr) / dpr;
    if (Math.abs(scale - 1) < 0.005) return { w: even(s.w), h: devH(s.h), r: s.r };
    return {
      w: even(s.w * scale),
      h: devH(s.h * scale),
      r: Math.round(s.r * scale),
    };

  }

  /** True while a compact Live Activity owns the notch AND the Mochi is shown in its left slot (notchMochi.ts sets
   *  `mochi-ok` on the island while the Mochi is enabled, home and not hidden by a screen share). */
  mochiSlotOn(): boolean {
    const i = this.i;
    if (State.mode !== "compact" || i.lyraStatusKind !== null) return false;      // Lyra's own turn draws its own Mochi
    if (!i.islandEl.classList.contains("mochi-ok")) return false;
    return i.toastOn || i.pulseOn || i.volumeHudOn || i.gameHudOn || i.discordHudOn || i.timerChip.el.classList.contains("show") || i.isSpotifyCompactActive();
  }

  /** The notch size for the current state, plus the Mochi's slot on the left while an activity is showing. */
  targetSizeBase(): { w: number; h: number; r: number } {
    const s = this.sizeBase();
    return this.mochiSlotOn() ? { ...s, w: s.w + MOCHI_SLOT_W } : s;
  }

  /** Width in px of a HUD label (bold 13 px, same font as #volume-hud-label). Canvas measure, cached for the last text: sizeBase() runs every frame. */
  private hudMeasure: { ctx: CanvasRenderingContext2D | null; font: string; text: string; w: number; fonts: string } = { ctx: null, font: "", text: "", w: 0, fonts: "" };
  private hudLabelWidth(text: string): number {
    const m = this.hudMeasure;
    // The measure depends on the font that is really loaded: one taken while the web font was still loading (fallback font = other letter widths)
    // must not stay cached for the same text. `document.fonts.status` flips "loading" -> "loaded": then the font + the width are taken again.
    const fonts = (document as Document & { fonts?: { status?: string } }).fonts?.status ?? "";
    if (m.ctx && m.fonts !== fonts) {
      m.fonts = fonts;
      m.font = `700 13px ${getComputedStyle(this.i.volumeLabel).fontFamily || "system-ui, sans-serif"}`;
      m.w = 0;
    }
    if (!m.ctx) {
      m.ctx = document.createElement("canvas").getContext("2d");
      m.fonts = fonts;
      m.font = `700 13px ${getComputedStyle(this.i.volumeLabel).fontFamily || "system-ui, sans-serif"}`;
    }
    if (m.text === text && m.w > 0) return m.w;
    let w = text.length * 8;   // fallback if canvas is unavailable
    if (m.ctx) { m.ctx.font = m.font; w = m.ctx.measureText(text).width; }
    m.text = text;
    m.w = Math.ceil(w) + 6;     // a little slack: a later-loading font or rounding must never cut the last letter with "..."
    return m.w;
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
      // claude 2026-12-01 (APP-LAUNCH-CARD): the app / folder launch card: icon tile, name, "Opening…", bar (styles/appLaunch.css). Fixed pixel layout, so
      // divide by the Size shrink factor like the lyric / HUD pills; the Mochi slot is added (and scaled) later in targetSizeBase.
      if (this.i.volumeHud.dataset.activityKind === "app_launch") {
        return { w: Math.ceil(LAUNCH_CARD_W / Math.min(1, this.userScale())), h: 58, r: 29 };
      }
      // A pop-up WITHOUT a bar (Caps Lock On, Bluetooth disconnected ...): the pill is exactly icon + label + padding, no empty space on the right.
      // Volume / brightness / battery (with a bar) keep VOLUME_HUD_W.
      const hud = this.i.volumeHud;
      if (hud.classList.contains("nobar") && !hud.classList.contains("activity") && !hud.classList.contains("recognition-result")) {
        // The label is a fixed 13 px (not scaled) but targetSize() scales the whole pill: divide by the shrink factor so the text still fits.
        // With the Mochi slot on (styles/mochiSlot.css) the content starts at x=54 and the icon box is 32 px; targetSizeBase() then adds
        // MOCHI_SLOT_W (which is scaled too), so the whole fixed part is counted here and the slot is taken off again.
        const mochi = this.mochiSlotOn();
        const ring = hud.classList.contains("has-ring") ? HUD_GAP + HUD_RING_W : 0;
        const fixed = (mochi ? HUD_MOCHI_PAD_L + HUD_MOCHI_ICON_W + HUD_GAP + HUD_PAD : HUD_PAD * 2 + HUD_ICON_W + HUD_GAP) + ring;
        const fit = Math.min(1, this.userScale());
        const w = Math.ceil((fixed + this.hudLabelWidth(this.i.volumeLabel.textContent || "")) / fit) - (mochi ? MOCHI_SLOT_W : 0);
        return { w: Math.min(VOLUME_HUD_W, Math.max(HUD_NOBAR_MIN_W, w)), h: VOLUME_HUD_H, r: VOLUME_HUD_H / 2 };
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
    // In a Discord voice channel: the same slim pill with the avatars and the channel name (discord/discordPill.ts).
    if (this.i.discordHudOn && State.mode === "compact") {
      const dh = Math.min(base.h, DISCORD_HUD_H);
      // Only as wide as what is in it (discordPill.fitWidth); DISCORD_HUD_W is the ceiling, DISCORD_MIN_W the floor. The pointer on the island makes room for the quick buttons.
      const content = Math.max(DISCORD_MIN_W, Math.min(DISCORD_HUD_W, this.i.discordPill.fitWidth(this.i.discordPill.hot)));
      // The avatars, the quick buttons and the Mochi's 54 px gap are fixed pixels, but targetSize() scales the whole pill: at Size 80% the pill was
      // 20% narrower than its content, so with the buttons shown (pointer on the island) the centred overflow slid under the Mochi. Divide by the
      // shrink factor, as the lyric / HUD / translate pills do. The Mochi slot is added (and scaled) later in targetSizeBase, so it is counted here
      // with the content and taken off again (same trick as the no-bar HUD above).
      const mochi = this.mochiSlotOn();
      const fit = Math.min(1, this.userScale());
      const w = Math.ceil((content + (mochi ? MOCHI_SLOT_W : 0)) / fit) - (mochi ? MOCHI_SLOT_W : 0);
      return { w, h: dh, r: dh / 2 };
    }
    // Pointer resting on the compact notch: it swells a little, as if asking "open me?" (see invite.ts).
    // MohamedSon (user: "remove immediately the island getting bigger when the cursor is on it"): the hover swell (+40 x +10 px) is OFF.
    // To bring it back: `HOVER_SWELL = true` (paintSwell + the two font-size rules at the end of notch.css follow it / were removed).
    const asking = HOVER_SWELL && State.mode === "compact" && this.i.wasInIsland && !this.i.toastOn;
    if (asking) return { w: base.w + 40, h: base.h + 10, r: (base.h + 10) / 2 };
    // Chill (user: "all tabs the same size as the Home tab"): the open tab IS Home's size, whatever its own config / special case below says (see homeSized()).
    if (this.homeSized()) {
      // User (2nd message, screenshot of the Music lyrics player): the shared size is the LYRICS PLAYER's 580 x 268 (r 36), not Home's 600 x 258. Same numbers as LYRICS_W / H / R below.
      return { w: 580, h: 268, r: 36 };
    }
    // A YouTube video: the same card as the Music player with its lyrics open (see views/watch.ts).
    if (State.mode === "expanded" && State.view === "watch") return watchSize();
    // A web page in the island: a fixed card the native page sits inside (see views/browser.ts).
    if (State.mode === "expanded" && State.view === "browser") return browserSize();
    // The expanded Discord call: a small card (no chat) whose height grows with the number of people in the call (tabs/discord/discord.ts discordSize).
    // Fixed pixel layout, so divide by the Size shrink factor like Translate does.
    if (State.mode === "expanded" && State.view === "discord") {
      const d = discordSize();
      const fit = Math.min(1, this.userScale());
      return { w: Math.ceil(d.w / fit), h: Math.ceil(d.h / fit), r: Math.round(d.r / fit) };
    }
    // Chat has three deliberate sizes: a comfortable empty composer, a larger
    // everyday conversation surface, and the full-height research/search surface.
    // Normal conversations should feel substantial without becoming as tall as
    // a results-heavy web search.
    if (State.mode === "expanded" && State.view === "prompt") {
      // A terminal command waits for OK / Deny, or is running / finished: the Chat tab is the conversation panel (580 x 360, as wide as the Mochi tab but taller, the card needs room):
      // pill on top, the old chats, then the card with Mochi on its left, all INSIDE the chat (tabs/chat/chat.ts,
      // approvalCard.css, terminalCard.css). One size for both, so the island does not jump when the question turns into the live output.
      if (State.approval || State.terminalRun) return { w: 580, h: 360, r: 36 };   // 580 wide + r 36 = the Mochi / Home tab's width and corner (user 2026-11-28 #2); still 360 high: the command + 3 buttons do not fit 268
      // Rest: the Chat tab is always the big conversation panel with the old chats in it (tabs/chat/chat.ts `chat-big`); the old 420 x 54 pill is gone (user 2026-11-28).
      // SIZE = the Mochi (Home) tab's: 580 x 268, r 36 (user 2026-11-28 #2: "give it the same size as the mochi tab"). Same numbers as homeSized() above.
      if (State.chatVisible().length === 0) {
        return { w: 580, h: 268, r: 36 };
      }
      if (this.i.searchResultOpen) {
        // Exact height, so nothing ever scrolls: every part of the result deck has a fixed height (views/searchDeck.ts).
        if (State.searchResult) return { w: EXPANDED_W, h: deckHeight(State.searchResult), r: EXPANDED_CORNER };
      }
      return { w: 580, h: 268, r: 36 };
    }
    if (State.mode === "expanded" && State.view === "translate") {
      // The pill / tab text is a fixed size but targetSize() scales the whole island (down to 0.82 on this tab): below 100% Size the
      // pill came out narrower than its text and the words were cut with "..." ("h... -> bo..."). Divide by the shrink factor, as the
      // lyric pill does, so the scaled island still holds it. The size also includes Lyra's wave row while she speaks (translate.ts).
      const t = translateSize();
      const fit = Math.min(1, this.userScale());
      return { w: Math.ceil(t.w / fit), h: Math.ceil(t.h / fit), r: Math.round(t.r / fit) };
    }
    if (State.mode === "expanded" && State.view === "record" && !(State.peek && PEEK_SIZES.record)) return { w: 400, h: 124, r: 34 };   // 22 px shared tab header + the old 84 px card + air (was 340 x 84). claude 2026-11-28: not while the small Record card is shown (it has its own peek size, below)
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
    const MUSIC_HEAD = MUSIC_HEADER_ON ? 30 : 0;   // extra height of the Music player only (header strip), NOT of the other compact tabs. gamer 2026-11-27: 0 while the header is removed (tabs/music/musicHeaderFlag.ts)
    const MUSIC_R = 40;
    const LYRICS_W = 580;
    const LYRICS_H = 268;
    const LYRICS_R = 36;
    if (State.mode === "expanded" && State.view === "music") {
      if (State.lyricsOpen) return { w: LYRICS_W, h: LYRICS_H, r: LYRICS_R };
      return { w: 440, h: 192 + MUSIC_HEAD, r: MUSIC_R };   // Amine 1: player card 440 x 222 = 192 body + the 30 px Timer-style header strip (tabs/music/musicLiner.css, .lm-head). Matches the "Amine 1 player sizing" block at the end of musicLiner.css: change both together.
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

  /** `fast` (claude 2026-11-28, user: "the island grows slower than the lyrics, which show 3 dots"): used by the small lyric pill, where a new line / word must
   *  not wait for the pill. A critically damped ~0.16 s spring (the normal small change is 0.4 s), so the pill is wide enough almost at once. */
  animateGeometry(shrinking: boolean, fast = false) {
    const { w, h, r } = this.i.targetSize();
    traceLimited("geometry", 120, "size", `island ${shrinking ? "shrinking" : "growing"} ${Math.round(this.i.width.value)}x${Math.round(this.i.height.value)} -> ${w}x${h} (corner ${r}) for ${State.mode}/${State.view}`);
    // Amine1 (user: "give Lyra the exact Nusa animation", recording 2026-11-22_15-26-52, measured at 8-12 fps): Nusa collapses to the pill in ~0.2 s
    // (the tab is clipped by the shrinking shape, not faded) and opens in ~0.3 s with no visible bounce. A shrink that stays inside an open
    // island (big tab -> small tab) keeps the old 340 ms curve. Tune here: NUSA_CLOSE_MS (collapse) / NUSA_OPEN_S + 0.9 damping (open).
    const NUSA_CLOSE_MS = 220;
    const NUSA_OPEN_S = 0.32;
    if (shrinking) {
      const closeMs = State.mode === "expanded" ? 340 : NUSA_CLOSE_MS;
      this.i.width.curveTowards(w, closeMs);
      this.i.height.curveTowards(h, closeMs);
      this.i.radius.curveTowards(r, closeMs);
    } else {
      // A SMALL change (pill <-> volume HUD <-> music pill, a strip, tab <-> tab): the bouncy spring (damping 0.72) overshot by ~4 px and settled back
      // (the island seemed to change size twice, recording 2026-11-22), so it is critically damped = same speed, no overshoot. big opens (pill -> tab) now follow Nusa too: 0.32 s, damping 0.9 (the old 0.5 s / 0.72 bounce is gone).
      const small = Math.abs(w - this.i.width.value) <= 170 && Math.abs(h - this.i.height.value) <= 80;
      const response = fast ? 0.16 : small ? 0.4 : NUSA_OPEN_S;
      const damping = fast || small ? 1 : 0.9;
      this.i.width.springTo(w, response, damping);
      this.i.height.springTo(h, response, damping);
      this.i.radius.springTo(r, response, damping);
    }
    this.applyPins(w, h);
    this.i.ensureRunning();
  }

  /**
   * CONTENT STAGE (Mohamed, shimmer probe + recordings 2026-11-22). The open tab is ALWAYS laid out at the size the island is going to have (the
   * target), for the whole time the island grows OR shrinks, and stays that way afterwards: the island only animates the clipping shape around a
   * tab that never re-flows, never slides and never has a "release" step that could shift it by a fraction of a pixel. The pinned size is the size
   * applyGeometry really settles on (device-pixel grid), so pinned and settled are the same layout. Not pinned (as before): while a strip / Lyra's
   * voice strip shifts the content top, while the Timer's bottom bar pins its own block, on the Mochi tab (its clip layer is overflow:visible),
   * and outside the open island.
   */
  private applyPins(w: number, h: number) {
    const el = this.i.islandEl;
    const eligible = State.mode === "expanded" && this.i.tabStripKind === "" && this.i.lyraStatusKind === null && !tabBar.open;
    const dpr = window.devicePixelRatio || 1;
    if (eligible) {
      el.style.setProperty("--target-h", `${Math.round(h * dpr) / dpr}px`);
      el.classList.add("grow-pin");
    } else {
      el.classList.remove("grow-pin");
    }
    if (eligible && State.view !== "overview") {
      el.style.setProperty("--target-w", `${Math.round((w * dpr) / 2) * 2 / dpr}px`);
      el.classList.add("grow-pin-w");
    } else {
      el.classList.remove("grow-pin-w");
    }
    this.pinKey = "";
  }
  /** Last settled size written into the pin variables (see applyGeometry). */
  private pinKey = "";

  /**
   * Hover swell of the compact music pill's content, one value per frame from the pill's own width (see the call in applyGeometry).
   * Inline `scale` on the word (only the song-name / lyric pill: its text is the artist element), the cover and the equaliser;
   * the CSS in notch.css has no `scale` transition for them any more, and the inline value is removed again when the pill is not
   * the compact music pill (or has no swell), so the old look is untouched there. Written only when the numbers change.
   */
  private paintSwell(w: number) {
    const i = this.i;
    const live = State.mode === "compact" && !i.toastOn && !i.pulseOn && i.isSpotifyCompactActive();
    let art = 1;
    let word = 1;
    if (live) {
      const asking = HOVER_SWELL && i.wasInIsland;   // same rule as targetSize(): pointer resting on the compact notch = +40 px wide
      const rest = Math.max(1, i.width.target - (asking ? 40 : 0));
      const p = HOVER_SWELL ? Math.max(0, Math.min(1, (w - rest) / 40)) : 0;
      const wm = Math.max(200, rest);   // same ratio as islandLyrics.ts measureLyric: (pill + 40) / pill, at most 1.16
      art = 1 + 0.1 * p;
      word = 1 + (Math.min(1.16, (wm + 40) / wm) - 1) * p;
    }
    const lyric = i.lyricMode !== null;
    const key = live ? `${art.toFixed(3)}|${word.toFixed(3)}|${lyric ? 1 : 0}` : "";
    if (key === this.swellKey) return;
    this.swellKey = key;
    const root = i.islandEl;
    const put = (sel: string, v: number | null) => {
      const el = root.querySelector<HTMLElement>(sel);
      if (!el) return;
      if (v === null || Math.abs(v - 1) < 0.0005) el.style.removeProperty("scale");
      else el.style.scale = String(v);
    };
    put("#spotify-compact-art-wrap", live ? art : null);
    put("#spotify-compact-eq", live ? art : null);
    put("#spotify-compact-artist", live && lyric ? word : null);
  }

  applyGeometry() {
    if (!this.probeOn) { this.probeOn = true; installShimmerProbe(this.i.islandEl); }   // diagnostic only (shimmerProbe.ts), idle until the island resizes
    // While the island MOVES its size is drawn with decimals: a slow change used to advance in 2 px steps (width snapped to an even number,
    // height to a whole number every frame) = visible stepping. When it has stopped, the size snaps to the whole EVEN width / whole height
    // (the island is centred with translateX(-50%), an odd width would put its edges on half pixels). targetSize() hands out even widths and
    // whole heights, so that final snap moves nothing.
    const moving = this.i.width.animating || this.i.height.animating || this.i.radius.animating;
    // 1/32 px steps (not 2 decimals): width / 2 is then a multiple of 1/64 px = exactly what the layout engine stores, so the centred
    // content never lands on a rounding edge that flips by 1 px between two frames (that flip was the "words keep moving" shimmer).
    const q = (v: number) => Math.round(v * 32) / 32;
    // FlIpPy (1px text snap, step 2): with a fractional display scale (dpr 1.25: 35 css px = 43.75 device px) a whole-css-px size still ends on a
    // fractional device pixel, and the text inside is re-rasterised / snapped when the last animation stops. So size, radius and the top offset live on
    // the DEVICE pixel grid, moving or settled: width = an EVEN number of device px (w / 2 stays a device pixel for the centring margin), height = whole
    // device px. At dpr 1 this is the old whole-px / even-px behaviour; `q` (1/32 px) is no longer used for width / height.
    const dpr = window.devicePixelRatio || 1;
    const dev = (v: number) => Math.round(v * dpr) / dpr;
    let w = Math.round((this.i.width.value * dpr) / 2) * 2 / dpr;
    let hh = dev(this.i.height.value);
    let r = this.i.radius.value;
    if (State.mode === "compact") {
      // Perfect stadium: radius must be exactly half the (now integer) height.
      r = hh / 2;
    } else {
      r = moving ? q(r) : dev(r);
    }
    // STRAIGHT TOP (attached): no flared corners. The island is a plain box whose top edge is flush with the screen and
    // whose bottom corners are rounded (see the border-radius below). No shoulder layers, no widened box, no one-piece mask:
    // the corners used to flash white while the island resized, and with nothing there to flash the problem cannot return.
    // --sh stays 0 so any leftover shoulder-sized element (musicShoulders.css strip) collapses to nothing.
    const el = this.i.islandEl;
    el.style.width = `${w}px`;
    el.style.removeProperty("border-left");
    el.style.removeProperty("border-right");
    if (el.dataset.op !== "0") el.dataset.op = "0";   // only when it differs: an attribute write restyles even with the same value
    this.i.islandEl.style.height = `${hh}px`;
    if (!moving && el.classList.contains("grow-pin")) {
      const key = `${w}|${hh}`;
      if (key !== this.pinKey) {
        this.pinKey = key;
        el.style.setProperty("--target-h", `${hh}px`);
        if (el.classList.contains("grow-pin-w")) el.style.setProperty("--target-w", `${w}px`);
      }
    }
    // --ih is INHERITED and only read by the compact notch's 4px top strip (style.css [data-mode="compact"]::after).
    // Changing an inherited custom property on #island makes the browser re-style the whole island subtree (every tab lives
    // in it), and this runs on every animation frame: so it is written only while something can read it, and only when it changed.
    // Whole pixels only: sizes have decimals while the island moves, and a new value every frame would restyle the subtree every frame.
    const ih = Math.round(hh);
    if (State.mode !== "expanded" && this.lastIh !== ih) {
      this.lastIh = ih;
      this.i.islandEl.style.setProperty("--ih", `${ih}px`);
    }
    // --sh (always 0) and --island-scale are inherited as well: written only when they change, not on every frame.
    if (!this.shWritten) {
      this.shWritten = true;
      this.i.islandEl.style.setProperty("--sh", "0px");
    }
    // Drive text / control scaling with the same factor so the whole island feels consistent.
    const scale = this.userScale();
    if (this.lastScale !== scale) {
      this.lastScale = scale;
      this.i.islandEl.style.setProperty("--island-scale", String(scale));
    }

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
    const islandTop = attached ? 0 : dev(18);   // 18 css px = 22.5 device px at dpr 1.25 (half pixel): on the device grid
    // CENTRING IN LAYOUT, NOT IN A TRANSFORM: `left:50%` (style.css) + `margin-left:-w/2` keeps the island symmetric around the same centre line,
    // exactly like translateX(-50%) did, but the box is positioned by the layout engine. #island has a backdrop-filter (= its own
    // composited layer); a fractional translateX on such a layer is re-sampled at a new sub-pixel phase every frame, which made every word
    // and icon inside shimmer while the island resized. The transform now only carries the whole-pixel vertical offset.
    this.i.islandEl.style.marginLeft = `${-w / 2}px`;
    this.i.islandEl.style.transform = `translateY(${islandTop}px)`;

    // HOVER SWELL, driven by the pill itself (FlIpPy, text snap step 3). The word / cover / bars used to grow with a separate CSS `scale`
    // transition (.42 s) that ended ~100 ms after the pill's spring, and the text was re-rasterised (and moved ~1 px) at that moment.
    // Now their scale is computed from the pill's own width every frame: p = how far the pill is from its resting width towards the +40 px
    // hover width, so they start, move and STOP in the very same frame as the pill. Rest width = target - 40 while hovering (same rule as
    // targetSize `asking`), = target otherwise (also correct while the pill is still shrinking back).
    this.paintSwell(w);

    const dockTop = islandTop + hh + 6;
    this.i.tabDock.el.style.top = `${dockTop}px`;
    this.i.tabDock.el.style.zIndex = "1000";
    // Whether the dock shows is decided in views/dock.ts sync() (the tab scroller is gone; navigation is the tab wheel + the dock).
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
    const extra: { x: number; y: number; w: number; h: number; r: number }[] = [];
    for (const side of ["left", "right"] as const) {
      if (!this.i.slots[side].shown) continue;
      const sb = box(this.i.slots[side].el);
      if (sb.w > 2) extra.push({ ...sb, r: Math.min(sb.h / 2, 20) });
    }
    if (State.mode === "expanded") {
      const db = box(this.i.tabDock.el);
      if (db.w > 2) extra.push({ ...db, r: Math.min(db.h / 2, 17) });
    }
    // Corner radius of the island itself (the Glass blur follows the shape).
    const rad = Math.min(this.i.radius.value, rect.h / 2, rect.w / 2);
    const key = [rect.x, rect.y, rect.w, rect.h, rad, ...extra.flatMap((e) => [e.x, e.y, e.w, e.h, e.r])];
    const p = this.i.pushedKey;
    if (p.length !== key.length || key.some((v, k) => Math.abs(v - p[k]) > 0.5)) {
      this.i.pushedKey = key;
      void Bridge.setIslandRect(rect.x, rect.y, rect.w, rect.h, extra, rad);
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
    return IslandGeometry.VOICE_TALL_VIEWS.has(view) || this.homeSized(view) || (!!tabSizeOf(view)?.voiceTallWhenLyrics && State.lyricsOpen);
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

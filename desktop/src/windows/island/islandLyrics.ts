/** IslandLyrics — collaborator extracted from island.ts (Tidy 3, slice 1).
 *  The lyric line on the small Spotify island: which line shows, the word-by-word lighting, and the size the pill needs.
 *  Behaviour is unchanged. island.ts keeps thin delegates (paintArtistLine, syncLyricTicker, currentLyricLine, currentLyric)
 *  and the getters `lyricMode` / `lyricBox` that islandGeometry.ts reads. */
import type { Island } from "./island";
import { State } from "../../shared/core/state";
import { h } from "../../shared/views/dom";
import { isEco } from "../../shared/core/eco";
import { isReallyVisible } from "../../shared/core/visibility";
import { currentPosition, isSpotifySource } from "../../shared/spotify/model";
import type { CurrentLine } from "./tabs/music/lyricsLine";
import { timedSpans, type TimedWord, type WordSpan } from "./tabs/music/lyricsFill";

/** Widest the lyrics-only pill gets (the Mochi slot adds 40 on top; the window is 1200 wide, so 760 x Size 150% = 1140 still fits). Longer lines wrap onto 2-3 rows. */
const LYRIC_PILL_MAX_W = 720;
/** A word lights up this long before its sung start (its fade-in takes a moment). */
const LYRIC_WORD_LEAD_MS = 40;

export class IslandLyrics {
  constructor(private readonly i: Island) {}

  /** What the second notch line currently shows (artist or a lyric). */
  artistShown: string | null = null;
  /** "lyrics": Spotify + synced lyrics, the pill shows only the current line. "intro": same, but before the first line (the song name).
   *  null: no lyrics / not Spotify, so the pill keeps its normal title + artist look. */
  lyricMode: "lyrics" | "intro" | null = null;
  private lyricCtx: CanvasRenderingContext2D | null = null;
  lyricTimer: number | null = null;
  /** Word by word (see paintLyricWords): the word spans of the shown line, their sung windows, how many are lit, which line, the fast timer. */
  private lyricWordEls: HTMLElement[] = [];
  private lyricSpans: WordSpan[] = [];
  private lyricOn = 0;
  private lyricLineKey = "";
  private lyricHasWords = false;
  private lyricWordTimer: number | null = null;
  private lyricWords: TimedWord[] | null = null;
  /** Settings > Live Activities > Now Playing > "Lyrics on the small island": "grow" (words appear, island grows) or "ghost" (whole line dim, words light up). */
  private lyricWordMode: "grow" | "ghost" = "grow";

  currentLyricLine(): CurrentLine | null {
    const s = this.i.spotifyState;
    if (!s || s.status === "idle" || !s.trackKey) return null;
    const pos = currentPosition(s, this.i.spotifyReceivedAt, performance.now());
    return this.i.lyrics.at(s.trackKey, pos);
  }

  currentLyric(): string | null {
    return this.currentLyricLine()?.text ?? null;
  }

  /** Puts the lyric into the pill. With REAL word timing: one span per word (dim until sung, see paintLyricWords); else plain text. */
  private setLyricText(el: HTMLElement, text: string, words?: TimedWord[]): void {
    this.lyricWordEls = [];
    this.lyricSpans = [];
    this.lyricOn = 0;
    this.lyricWords = words ?? null;
    el.classList.toggle("lw-ghost", this.lyricWordMode === "ghost");
    if (!words) { el.textContent = text; return; }
    el.textContent = "";
    const frag = document.createDocumentFragment();
    for (const w of words) {
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(w.text);
      const pre = m ? m[1] : "";
      const body = m ? m[2] : w.text;
      const post = m ? m[3] : "";
      if (pre) frag.append(" ");
      const sp = h("span", { class: "lw", text: body });
      frag.append(sp);
      if (post) frag.append(" ");
      this.lyricWordEls.push(sp);
    }
    el.append(frag);
    this.lyricSpans = timedSpans(words);
  }

  /** Lights the words of the shown line as they are sung (adds `.on`; CSS fades each one in). Writes only the words that changed. */
  private paintLyricWords(): void {
    const els = this.lyricWordEls;
    if (!els.length) return;
    const s = this.i.spotifyState;
    const pos = s ? currentPosition(s, this.i.spotifyReceivedAt, performance.now()) : null;
    if (pos == null) return;
    const sp = this.lyricSpans;
    let n = 0;
    while (n < sp.length && sp[n].start <= pos + LYRIC_WORD_LEAD_MS) n++;
    const old = this.lyricOn;
    if (n === old) return;
    for (let i = Math.min(n, old); i < Math.max(n, old); i++) els[i]?.classList.toggle("on", i < n);
    this.lyricOn = n;
    // Unsung words are not shown at all ("grow"), so the pill follows the words said so far and grows with each one.
    if (this.lyricWordMode !== "grow") return;
    this.measureLyric();
    if (State.mode === "compact") {
      const t = this.i.targetSize();
      this.i.animateGeometry(t.w * t.h < this.i.width.value * this.i.height.value);
    }
  }

  /** What the pill shows right now: the words sung so far (at least the first, so the pill never collapses), or the whole text. */
  private visibleLyricText(): string {
    const w = this.lyricWords;
    if (!w || this.lyricWordMode !== "grow") return this.artistShown ?? "";
    return w.slice(0, Math.max(1, this.lyricOn)).map((x) => x.text).join("").replace(/\s+/g, " ").trim();
  }

  /** The 250 ms lyric ticker is too slow for words: while a timed line is up and the song plays, repaint every 50 ms (Eco: 120 ms). */
  private syncLyricWordTimer(): void {
    const want = this.lyricWordEls.length > 0 && this.i.spotifyState?.status === "playing";
    if (want && this.lyricWordTimer == null) {
      this.lyricWordTimer = window.setInterval(() => {
        if (!isReallyVisible() || !this.i.isSpotifyCompactActive()) return;
        this.paintArtistLine();   // also picks up the next line the moment it starts
      }, isEco() ? 120 : 50);
    } else if (!want && this.lyricWordTimer != null) {
      window.clearInterval(this.lyricWordTimer);
      this.lyricWordTimer = null;
    }
  }

  paintArtistLine() {
    const s = this.i.spotifyState;
    if (!s) { this.syncLyricWordTimer(); return; }
    const line = this.currentLyricLine();
    const lyric = line?.text ?? null;
    // Spotify with synced lyrics: only the lyric (white, bold) and the island follows its length. Before the first
    // line, only the song name (no artist). Anything else (YouTube, no lyrics found...) keeps title + artist.
    let mode: "lyrics" | "intro" | null = null;
    let text = s.artist || s.album || "";
    let words: TimedWord[] | undefined;   // real word timing of this line (undefined = show the line whole)
    const wmode = State.extras.lyricWords ?? "grow";   // Settings: "grow" | "ghost" | "off"
    this.lyricWordMode = wmode === "ghost" ? "ghost" : "grow";
    if (isSpotifySource(s) && s.trackKey && this.i.lyrics.has(s.trackKey)) {
      if (lyric != null) {
        mode = "lyrics"; text = lyric;
        words = wmode === "off" ? undefined : line?.words;
        if (words) {
          const joined = words.map((w) => w.text).join("").replace(/\s+/g, " ").trim();
          if (joined) text = joined; else words = undefined;   // measured text = what the spans show
        }
      }
      else if (s.title) { mode = "intro"; text = s.title; }
    }
    const lineKey = line ? `${s.trackKey}:${line.idx}:${wmode}` : "";
    const sameLine = text === this.artistShown && mode === this.lyricMode && lineKey === this.lyricLineKey;
    if (sameLine && !!words === this.lyricHasWords) { this.paintLyricWords(); this.syncLyricWordTimer(); return; }
    const modeChanged = mode !== this.lyricMode;
    this.artistShown = text;
    this.lyricMode = mode;
    this.lyricLineKey = lineKey;
    this.lyricHasWords = !!words;
    const el = this.i.spotifyArtist;
    this.setLyricText(el, text, words);
    el.title = text;
    el.classList.toggle("lyric", lyric != null);
    this.i.spotifyCompact.classList.toggle("lyric-only", mode !== null);
    this.i.spotifyCompact.classList.toggle("lyric-intro", mode === "intro");
    if ((lyric != null || mode === "intro") && !sameLine) {   // word timing arriving for the line already up must not replay the fade
      el.classList.remove("swap");
      void el.offsetWidth;
      el.classList.add("swap");
    }
    // The pill grows / shrinks with the text (and goes back to its normal width when lyrics mode ends).
    this.measureLyric();
    if ((mode !== null || modeChanged) && State.mode === "compact") {
      const t = this.i.targetSize();
      this.i.animateGeometry(t.w * t.h < this.i.width.value * this.i.height.value);
    }
    this.paintLyricWords();
    this.syncLyricWordTimer();
  }

  /** Size the lyrics-only pill needs for the text it shows now. Measured once per line (not per frame) and read by
   *  IslandGeometry.sizeBase(). A line that is too long for one row wraps onto 2-3 rows and the pill gets taller. */
  lyricBox: { w: number; h: number; lines: number } | null = null;

  private measureLyric(): void {
    this.lyricBox = null;
    const text = this.visibleLyricText();
    if (this.lyricMode === null || !text) { this.i.spotifyCompact.style.removeProperty("--lyric-lines"); return; }
    this.lyricCtx ??= document.createElement("canvas").getContext("2d");
    const ctx = this.lyricCtx;
    if (!ctx) return;
    ctx.font = `700 12.5px ${getComputedStyle(this.i.spotifyArtist).fontFamily || "sans-serif"}`;   // keep in sync with .lyric-only in style.css (= toast title)
    const CHROME = 100;   // 14+28+12 left, 12+20+14 right (no extra spare: the pill fits the line, see LYRIC_PILL_MIN_W in islandGeometry; the Mochi slot is added on top there)
    const room = LYRIC_PILL_MAX_W - CHROME;
    const full = Math.ceil(ctx.measureText(text).width * 1.06) + 4;   // a little extra: the real text renders slightly wider than the canvas measure
    let lines = 1;
    if (full > room) {
      let cur = "";
      for (const word of text.split(/\s+/)) {
        const next = cur ? `${cur} ${word}` : word;
        if (cur && ctx.measureText(next).width * 1.06 > room) { lines++; cur = word; } else cur = next;
      }
      lines = Math.min(3, lines);
    }
    this.i.spotifyCompact.style.setProperty("--lyric-lines", String(lines));
    this.lyricBox = {
      w: lines > 1 ? LYRIC_PILL_MAX_W : Math.min(LYRIC_PILL_MAX_W, full + CHROME),
      h: lines === 1 ? 0 : 20 + lines * 20,   // 0 = keep the normal pill height
      lines,
    };
  }

  syncLyricTicker() {
    if (this.i.isSpotifyMediaActive() && isSpotifySource(this.i.spotifyState)) {   // only Spotify has lyrics to paint
      if (this.lyricTimer == null) {
        this.lyricTimer = window.setInterval(() => {
          if (this.i.isSpotifyCompactActive()) this.paintArtistLine();
        }, 250);
      }
    } else if (this.lyricTimer != null) {
      window.clearInterval(this.lyricTimer);
      this.lyricTimer = null;
    }
  }
}

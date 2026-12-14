// The old player's lyrics panel, as it was (ported from music.ts). Only the lyrics: the vinyl player stays on the left.
import { h } from "../../../../../shared/views/dom";
import { SpotifyFeed } from "../../../../../shared/spotify/feed";
import { currentPosition } from "../../../../../shared/spotify/model";
import { readExtras } from "../../../../../shared/core/state";
import { isReallyVisible } from "../../../../../shared/core/visibility";
import { isEco } from "../../../../../shared/core/eco";
import { lineIndexAt, lyricEstimateOn, type LyricLine } from "../lyricsLine";
import { lyricsRequest } from "../lyricsGate";
import { cleanTimedWords, decodeEntities, estimateTimedWords, timedSpans, usableWordTiming, type WordSpan } from "../lyricsFill";
import "./lyrics.css";
import "../musicWave.css";

const LYRICS_BASE = "http://127.0.0.1:8765";
const LYR_ANCHOR_Y = 92, DIST_CAP = 5, DIST_STEP = 6, LYR_WORD_LEAD_MS = 40;
const lyricsCache = new Map<string, LyricsView>();

type LyricsView =
  | { kind: "loading" }
  | { kind: "none" }
  | { kind: "offline" }
  | { kind: "instrumental" }
  | { kind: "synced"; lines: LyricLine[] }
  | { kind: "plain"; text: string };


/** Time-stamped lines from the backend, cleaned: numeric stamps only, in order. */
function cleanLines(raw: unknown): LyricLine[] {
  if (!Array.isArray(raw)) return [];
  const out: LyricLine[] = [];
  for (const l of raw) {
    const t = Number((l as LyricLine)?.t);
    if (!Number.isFinite(t)) continue;
    const text = decodeEntities(String((l as LyricLine).text ?? "")).trim();
    const words = usableWordTiming(cleanTimedWords((l as LyricLine).words), text);   // real word timing, when the service had it AND it is per word (else the guess is used)
    out.push({ t, text, ...(words ? { words } : {}) });
  }
  return out.sort((a, b) => a.t - b.t);
}

export function buildLyrics(onClose: () => void) {
  const track = h("div", { class: "lm-track" });
  const plainBox = h("div", { class: "lm-plain" });
  const msgBox = h("div", { class: "lm-msg" });
  const lyrics = h("div", { class: "lm-lyrics", title: "Lyrics from LRCLIB", "data-kind": "msg" }, track, plainBox, msgBox);
  const host = h("div", { class: "lm-view lm-lyrics-on vl-host" }, lyrics);
  const close = h("button", { class: "vl-close", type: "button", title: "Close lyrics", "aria-label": "Close lyrics", text: "\u2715" });
  close.addEventListener("click", (e) => { e.stopPropagation(); onClose(); });
  const el = h("div", { class: "vl" }, close);
  lyrics.addEventListener("wheel", (e) => e.stopPropagation());   // plain lyrics scroll; not a volume change
  let lyricsOn = false, lyricsTrack = "", lyricsView: LyricsView = { kind: "loading" };
  let lineEls: HTMLElement[] = [], lineWords: (HTMLElement[] | null)[] = [];
  let curIdx = -2, curSpans: WordSpan[] = [], curWordEls: HTMLElement[] = [], fillWhole = -1, sweepIdx = -1;
  let fillStyle = "word";
  const syncLoop = () => {};   // the vinyl player's frame loop calls tick()

  function setKind(kind: "synced" | "plain" | "msg") {
    lyrics.dataset.kind = kind;
  }

  function resetSynced() {
    track.replaceChildren();
    track.style.transform = "";
    lineEls = [];
    lineWords = [];
    curIdx = -2;
    curSpans = [];
    curWordEls = [];
    fillWhole = -1;
    sweepIdx = -1;
  }

  function paintLyrics() {
    resetSynced();
    plainBox.textContent = "";
    msgBox.textContent = "";
    lyrics.scrollTop = 0;
    const v = lyricsView;
    if (v.kind === "synced") {
      setKind("synced");
      const frag = document.createDocumentFragment();
      for (const line of v.lines) {
        const d = h("div", { class: "lm-line", text: line.text || "\u266a" });
        // Click a line to seek the player to that lyric's timestamp.
        d.title = "Jump to this line";
        d.addEventListener("click", (e) => {
          e.stopPropagation();
          if (!Number.isFinite(line.t)) return;
          SpotifyFeed.seek(line.t);
        });
        lineEls.push(d);
        lineWords.push(null);
        frag.append(d);
      }
      track.append(frag);
      syncLyricsLine(true);
    } else if (v.kind === "plain") {
      setKind("plain");
      plainBox.textContent = v.text;
    } else {
      setKind("msg");
      msgBox.textContent =
        v.kind === "loading" ? "Finding lyrics…"
        : v.kind === "instrumental" ? "Instrumental ♪"
        : v.kind === "offline" ? "Couldn't reach the lyrics service"
        : "No lyrics found for this song";
    }
    syncLoop();
  }

  /** Lines get a distance from the current one (data-d); CSS turns it into opacity + scale. */
  function setDistances(idx: number, prev: number) {
    const n = lineEls.length;
    let from = 0;
    let to = n - 1;
    if (prev >= -1 && Math.abs(idx - prev) <= DIST_STEP) {
      from = Math.max(0, Math.min(idx, prev) - DIST_CAP - 1);
      to = Math.min(n - 1, Math.max(idx, prev) + DIST_CAP + 1);
    }
    for (let i = from; i <= to; i++) {
      const v = String(Math.min(DIST_CAP, Math.abs(i - idx)));
      if (lineEls[i].dataset.d !== v) lineEls[i].dataset.d = v;
    }
  }

  /**
   * Makes line `idx` the current one.
   *  - The service gave REAL word timing for this line (NetEase "YRC"): the line is split into one span per timed word
   *    and fills word by word, exactly when each word is sung.
   *  - No word timing: the words are GUESSED (Riff-style weights, `estimateTimedWords` in lyricsFill.ts) so every song goes
   *    word by word; real timing always wins. With `LYRIC_ESTIMATE_ON = false` such a line is just the bright one (line by line).
   */
  function activateLine(lines: LyricLine[], idx: number) {
    if (curIdx >= 0) lineEls[curIdx]?.classList.remove("cur");
    curIdx = idx;
    curSpans = [];
    curWordEls = [];
    fillWhole = -1;
    sweepIdx = -1;
    if (idx < 0) return;
    const lineEl = lineEls[idx];
    let timed = lines[idx].words ?? null;   // real word timing always wins
    if (!timed && lyricEstimateOn()) {      // else the cached guess, else a new one (only while the Settings switch is on)
      timed = lines[idx].est ?? estimateTimedWords(lines[idx].text, lines[idx].t, lines[idx + 1]?.t ?? null);
      if (timed) lines[idx].est = timed;
    }
    if (!timed) {                                 // nothing to split (a ♪ line) or estimate off: line by line
      lineEl.classList.add("cur");
      return;
    }
    let words = lineWords[idx];
    if (!words) {
      lineEl.textContent = "";
      // One span per timed word (a word can be one syllable); its own trailing space stays as plain text.
      words = timed.map((tw) => {
        const body = tw.text.replace(/\s+$/, "");
        const sp = h("span", { class: "lm-w", text: body });
        lineEl.append(sp);
        if (body.length !== tw.text.length) lineEl.append(" ");
        return sp;
      });
      lineWords[idx] = words;
    } else {
      for (const w of words) { w.classList.remove("done", "sweep"); w.style.removeProperty("--p"); }
    }
    curWordEls = words;
    curSpans = timedSpans(timed);
    lineEl.classList.add("cur");
  }

  /** Moves the column so the line's centre sits at LYR_ANCHOR_Y. One layout read per LINE change, none per frame. */
  function scrollToLine(idx: number, snap: boolean) {
    const target = lineEls[Math.max(0, idx)];
    if (!target) return;
    const y = target.offsetTop + target.offsetHeight / 2 - LYR_ANCHOR_Y;
    if (snap) track.classList.add("snap");
    track.style.transform = `translate3d(0, ${-Math.round(y)}px, 0)`;
    if (snap) requestAnimationFrame(() => requestAnimationFrame(() => track.classList.remove("snap")));
  }

  /** Word by word, like the small pill: a word lights up WHOLE the moment it is sung (no letter-by-letter fill), from the
   *  service's real word timing (nothing when the line has none). Writes only when the number of lit words changes. */
  function paintFill(pos: number) {
    if (curIdx < 0 || !curWordEls.length) return;
    if (fillStyle === "sweep") {
      // Sweep: words already sung = solid (.done); the word being sung = a soft edge moving left to right (--p 0..1, written on that ONE word per frame).
      let doneN = 0;
      while (doneN < curSpans.length && curSpans[doneN].end <= pos) doneN++;
      const now = doneN < curSpans.length && pos >= curSpans[doneN].start ? doneN : -1;
      if (doneN !== fillWhole) {
        for (let i = 0; i < curWordEls.length; i++) curWordEls[i].classList.toggle("done", i < doneN);
        fillWhole = doneN;
      }
      if (now !== sweepIdx) {
        if (sweepIdx >= 0) { curWordEls[sweepIdx]?.classList.remove("sweep"); curWordEls[sweepIdx]?.style.removeProperty("--p"); }
        if (now >= 0) curWordEls[now]?.classList.add("sweep");
        sweepIdx = now;
      }
      if (now >= 0) {
        const sp = curSpans[now];
        curWordEls[now].style.setProperty("--p", Math.min(1, Math.max(0, (pos - sp.start) / Math.max(1, sp.end - sp.start))).toFixed(3));
      }
      return;
    }
    let n = 0;
    while (n < curSpans.length && curSpans[n].start <= pos + LYR_WORD_LEAD_MS) n++;
    if (n === fillWhole) return;
    for (let i = 0; i < curWordEls.length; i++) curWordEls[i].classList.toggle("done", i < n);
    fillWhole = n;
  }

  function currentPos(): number | null {
    const s = SpotifyFeed.state;
    return s ? currentPosition(s, SpotifyFeed.receivedAt, performance.now()) : null;
  }

  function syncLyricsLine(force = false) {
    if (!lyricsOn || lyricsView.kind !== "synced") return;
    const pos = currentPos();
    const lines = lyricsView.lines;
    if (pos == null) {
      // The player reports no position: nothing to follow, but the lines must still be readable (first lines, top).
      if (curIdx === -2) { activateLine(lines, -1); setDistances(-1, -2); scrollToLine(-1, true); }
      return;
    }
    const idx = lineIndexAt(lines, pos);
    if (force || idx !== curIdx) {
      const prev = curIdx;
      const first = prev === -2;
      activateLine(lines, idx);
      setDistances(idx, prev);
      scrollToLine(idx, force || first);
    }
    paintFill(pos);
  }

  // The fill needs a steady clock; nothing else does. It runs ONLY while the lyrics are visible and the song plays.
  let lyricsRetry: number | undefined;
  /** `attempt` > 0: the engine said word timing was still coming; ask again quietly (no "loading", no cache read). */
  async function loadLyrics(attempt = 0) {
    const s = SpotifyFeed.state;
    const key = s?.trackKey ?? "";
    if (!s || !key || !s.title) return;
    if (el.classList.contains("lm-lyrics-wait")) return;   // LYRICS-BTN-7: the opening morph is running; setLyrics() calls us again when it ends
    if (attempt === 0) window.clearTimeout(lyricsRetry);
    lyricsTrack = key;
    const req = lyricsRequest(s);                          // null = this session gets no lyrics (no artist, a YouTube video ...): no lookup, no message
    if (!req) { lyricsView = { kind: "none" }; paintLyrics(); return; }
    if (attempt === 0) {
      const cached = lyricsCache.get(key);
      if (cached) {
        lyricsView = cached;
        paintLyrics();
        return;
      }
      lyricsView = { kind: "loading" };
      paintLyrics();
    }
    const q = new URLSearchParams({ ...req });             // title / artist cleaned for non-Spotify players (lyricsGate.ts), Spotify as reported
    let view: LyricsView;
    let pending = false;                                   // line-by-line for now; word timing is still being fetched
    try {
      const r = await fetch(`${LYRICS_BASE}/lyrics?${q}`);
      if (!r.ok) throw new Error(String(r.status));
      const d = await r.json();
      pending = d.words_pending === true;
      if (d.error) view = { kind: "offline" };
      else if (!d.found) view = { kind: "none" };
      else if (d.instrumental) view = { kind: "instrumental" };
      else {
        const lines = cleanLines(d.synced);
        const plain = decodeEntities(String(d.plain || "")).trim();
        if (lines.length) view = { kind: "synced", lines };
        else if (plain) view = { kind: "plain", text: plain };
        else view = { kind: "none" };
      }
    } catch {
      view = { kind: "offline" };
    }
    if (pending && view.kind === "none") view = { kind: "loading" };      // nothing yet, but a word-timed source may still turn it up
    if (view.kind !== "offline" && !pending) lyricsCache.set(key, view);
    if (lyricsTrack !== key) return; // the song changed while we were fetching
    if (pending) {                                         // no cap: ask every 7 s for as long as the engine's word search runs (it has no time limit); stops when the song changes or the lyrics close
      window.clearTimeout(lyricsRetry);
      lyricsRetry = window.setTimeout(() => { if (lyricsOn && lyricsTrack === key) void loadLyrics(attempt + 1); }, 7000);
    }
    if (attempt > 0 && pending) return;                    // nothing new yet: do not repaint (no jump)
    if (lyricsTrack !== key) return;
    lyricsView = view;
    paintLyrics();
  }


  const settings = () => {
    fillStyle = readExtras().lyricFill === "sweep" ? "sweep" : "word";
    host.classList.toggle("lm-fill-sweep", fillStyle === "sweep");
    lyricEstimateOn(true);
    if (lyricsOn) paintLyrics();
  };
  window.addEventListener("storage", (e) => { if (e.key === "lyra-ui-extras") settings(); });
  let lastSync = 0;
  return {
    el, host,
    setOpen(on: boolean) { lyricsOn = on; if (on) { settings(); lyricsTrack = ""; } else window.clearTimeout(lyricsRetry); },
    /** Called every frame while open. */
    tick() {
      if (!isReallyVisible()) return;
      const key = SpotifyFeed.state?.trackKey ?? "";
      if (key && key !== lyricsTrack) void loadLyrics();
      const now = performance.now();
      if (isEco() && now - lastSync < 48) return;
      lastSync = now;
      syncLyricsLine();
    },
  };
}

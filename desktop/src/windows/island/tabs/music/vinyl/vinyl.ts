// Vinyl deck: the Music tab. Drag the record to scratch / seek, scroll for volume, tap the wave to jump.
import { h, svg } from "../../../../../shared/views/dom";
import { ICONS } from "../../../../../shared/views/icons";
import { State, readExtras, writeExtras } from "../../../../../shared/core/state";
import { SpotifyFeed } from "../../../../../shared/spotify/feed";
import { currentPosition, formatTime, labels } from "../../../../../shared/spotify/model";
import { themeForCover } from "../musicTheme";
import { getLyricNow, onLyricNow } from "../lyricNow";
import { morphBegin, morphEnd, registerMorphParts } from "../musicMorph";
import type { ViewActions, ViewHost } from "../../../views/views";
import { attachCoverTilt } from "../coverTilt";
import { switchMusicTheme } from "../musicSwitchFx";
import { tintIsland } from "../musicTint";
import { buildLyrics } from "./lyrics";
import "./vinyl.css";

export function buildVinyl(actions: ViewActions): ViewHost {
  const div = (c: string, ...kids: HTMLElement[]) => h("div", { class: c }, ...kids);
  const label = div("vy-label"), disc = div("vy-disc", label), pic = div("vy-pic"), sleeve = div("vy-sleeve", pic), arm = div("vy-arm");
  const deck = div("vy-deck", disc, sleeve, arm);
  const title = div("vy-title"), artist = div("vy-artist"), lyric = div("vy-lyric");
  const bars = Array.from({ length: 56 }, () => h("i"));
  const wave = div("vy-wave", ...bars);
  const now = h("span"), left = h("span"), volume = h("span", { class: "vy-vol" });
  const button = (c: string, name: string, icon: string, act: "toggle" | "next" | "previous" | "shuffle") => {
    const b = h("button", { class: `vy-btn ${c}`, type: "button", title: name, "aria-label": name }, svg(icon, 16)) as HTMLButtonElement;
    b.addEventListener("click", (e) => { e.stopPropagation(); SpotifyFeed.control(act); });
    return b;
  };
  const shuffle = button("side", "Shuffle", ICONS.shuffle, "shuffle");
  const prev = button("", "Previous", ICONS.prev, "previous");
  const toggle = button("main", "Play / pause", ICONS.play, "toggle");
  const next = button("", "Next", ICONS.next, "next");
  const lyrBtn = h("button", { class: "vy-btn", type: "button", title: "Lyrics", "aria-label": "Lyrics" }, svg(ICONS.lyrics, 16));
  const card = div("vy-card", div("vy-top", deck, div("vy-copy", title, artist, lyric)), wave,
    div("vy-bottom", now, shuffle, prev, toggle, next, volume, left));
  const el = div("view music-view vy-view", card);
  let lyrSwap = false;   // LYRICS-MOTION: true while the lyrics toggle runs its morph: name + artist then swap in place (fade) instead of sliding across the cover / disc
  registerMorphParts("full", () => ({ art: sleeve, ...(lyrSwap ? {} : { title, sub: artist }), prev, toggle, next, shuffle, lyr: lyrBtn, progress: wave }));

  /** LYRICS-MOTION: copies of the name / artist / lyric line as they are NOW (before the layout changes), to fade out where they were. */
  const textGhosts = () => {
    const isl = document.getElementById("island");
    if (!isl) return [];
    const o = isl.getBoundingClientRect(), cx = o.left + o.width / 2;
    const out: { node: HTMLElement; ox: number; oy: number; w: number }[] = [];
    for (const src of [title, artist, lyric]) {
      const text = src === lyric ? src.dataset.line ?? "" : src.textContent ?? "";
      const r = src.getBoundingClientRect();
      if (!text.trim() || r.width < 1 || r.height < 1) continue;
      const cs = getComputedStyle(src), node = h("div", { class: "vy-ghost", text });
      Object.assign(node.style, { font: cs.font, color: cs.color, letterSpacing: cs.letterSpacing, textShadow: cs.textShadow, lineHeight: cs.lineHeight, textAlign: cs.textAlign, whiteSpace: cs.whiteSpace, overflow: "hidden", textOverflow: "ellipsis", maxHeight: cs.maxHeight });
      out.push({ node, ox: r.left - cx, oy: r.top - o.top, w: r.width });   // from the island's centre-top line, like musicMorph.ts
    }
    return out;
  };
  /** Puts the ghosts where the old text was (relative to the island's centre-top line, which does not move while the shell springs) and fades them out. */
  const placeGhosts = (list: ReturnType<typeof textGhosts>) => {
    const isl = document.getElementById("island");
    if (!isl || !list.length) return;
    const o = isl.getBoundingClientRect(), cx = o.left + o.width / 2, c = card.getBoundingClientRect();
    const z = parseFloat(getComputedStyle(card).zoom) || 1;   // the card is zoomed by --island-scale: its inside is in unzoomed px
    for (const g of list) {
      Object.assign(g.node.style, { position: "absolute", margin: "0", pointerEvents: "none", zIndex: "9", left: `${(cx + g.ox - c.left) / z}px`, top: `${(o.top + g.oy - c.top) / z}px`, width: `${g.w / z}px` });
      card.append(g.node);
      const a = g.node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" });
      a.onfinish = a.oncancel = () => g.node.remove();
    }
  };

  let open = false, lyrOn = false, lyrTimer = 0, leaveTimer = 0;   // lyrOn: the lyrics panel has started loading (opening waits for the morph, see setLyrics)
  const setLyrics = (on: boolean, relayout = true) => {
    if (on === open) return;
    open = on;
    const move = relayout && State.mode === "expanded";
    let ghosts: ReturnType<typeof textGhosts> = [];
    if (move) { lyrSwap = true; morphBegin("full"); ghosts = textGhosts(); }   // the shared morph: it follows the island's own spring
    State.lyricsOpen = on;
    window.clearTimeout(leaveTimer);
    lyrics.host.classList.toggle("vl-leaving", !on && move);   // LYRICS-MOTION: closing keeps the panel on screen and fades it out (vinyl.css) instead of cutting it in one frame
    if (!on && move) leaveTimer = window.setTimeout(() => lyrics.host.classList.remove("vl-leaving"), 320);
    lyrics.host.classList.toggle("lm-lyrics-wait", on && move);   // LYRICS-LOAD-DELAY: the lines of the last open stay in the DOM; while the opening morph runs the panel is hidden + not laid out (lyrics.css), like the old player's LYRICS-BTN-7
    el.classList.toggle("vy-lyrics", on);
    window.clearTimeout(lyrTimer);
    lyrOn = !(on && move);   // LYRICS-LOAD-DELAY: opening WITH a morph starts the lyrics (DOM + fetch) only after it, see the end of this function
    if (!(on && move)) lyrics.setOpen(on);
    if (!move) return;
    actions.relayout(!on);
    morphEnd(undefined, "full", on);
    lyrSwap = false;
    // claude 2026-12-08 (VINYL-LYRICS-DISK, user: the disk was missing behind the cover during the lyrics transition): the shared morph moves only the cover, so the disc + arm
    // (which sit in the same deck, a fixed distance from it) now make the SAME move: the same time + curve and the same start offset, read from the cover's own "mm" animation.
    // They use the `translate` property, not `transform`: the loop writes the disc's rotation into its inline transform every frame, and a transform animation would freeze it.
    let follow = false;
    const mm = sleeve.getAnimations().find((a) => a.id === "mm");
    const t0 = mm?.effect?.getTiming();
    const kf0 = (mm?.effect as KeyframeEffect | null | undefined)?.getKeyframes()[0] as { transform?: string } | undefined;
    const m = /translate\(\s*([-+\d.e]+)px,\s*([-+\d.e]+)px\)/.exec(kf0?.transform ?? "");
    if (t0 && m && Number.isFinite(+m[1]) && Number.isFinite(+m[2])) {
      for (const p of [disc, arm]) {
        p.style.willChange = "transform";   // SNAP-ALL: keep the layer when the animation ends (see the PIXEL-JUMP note)
        p.animate([{ translate: `${m[1]}px ${m[2]}px` }, { translate: "0px 0px" }], { duration: t0.duration, easing: t0.easing, delay: t0.delay, fill: "backwards" });
      }
      follow = true;
    }
    // claude 2026-12-08 (LYRICS-MOTION, user video: the name + artist slid across the cover and the disc): they were taken out of the shared morph (lyrSwap), so they now swap in place like iOS
    // does when a title changes layout: the old text fades out where it was (ghost) while the new one fades in and rises into its new place, on iOS's own curve.
    if (t0) {
      placeGhosts(ghosts);
      for (const p of [title, artist]) {
        p.style.willChange = "transform";   // SNAP-ALL
        p.animate([{ opacity: 0, transform: "translateY(7px)" }, { opacity: 1, transform: "translateY(0px)" }], { duration: 400, delay: 120, easing: "cubic-bezier(.32, .72, 0, 1)", fill: "backwards" });
      }
    }
    for (const p of follow ? [now, left] : [disc, arm, now, left]) p.animate([{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }], { duration: 420, easing: "ease-out" });
    if (on) {   // LYRICS-LOAD-DELAY (user: the lyrics lagged the transition): build + fetch the lyrics once the cover has landed (its morph time + a small gap)
      const wait = (typeof t0?.duration === "number" ? t0.duration : 400) + 80;
      lyrTimer = window.setTimeout(() => { if (open) { lyrOn = true; lyrics.host.classList.remove("lm-lyrics-wait"); lyrics.setOpen(true); } }, wait);
    }
  };
  const lyrics = buildLyrics(() => setLyrics(false));
  el.append(lyrics.el, lyrics.host);
  for (const b of [lyrBtn, lyric]) b.addEventListener("click", (e) => { e.stopPropagation(); setLyrics(b === lyrBtn ? !open : true); });
  next.after(lyrBtn);
  attachCoverTilt(el, sleeve, pic);   // the whole island, lyrics panel included
  const applyTheme = () => {

    const follow = readExtras().musicTheme !== "island", url = art;
    sleeve.title = follow ? "Using album colours - click for island theme" : "Using island theme - click for album colours";
    el.classList.toggle("vy-island", !follow);
    lyrics.host.classList.toggle("lm-themed", follow && !!url);
    if (!follow || !url) lyrics.host.removeAttribute("style");
    if (!follow || !url) { el.style.removeProperty("--cv-hi-rgb"); tintIsland(null, null); return; }
    void themeForCover(url).then((t) => {
      if (!t || art !== url || readExtras().musicTheme === "island") return;
      el.style.setProperty("--cv-hi-rgb", t.vars["--cv-hi-rgb"]);
      for (const [k, val] of Object.entries(t.vars)) lyrics.host.style.setProperty(k, String(val));
      tintIsland(t.bgA, t.bgB);
    });
  };
  sleeve.addEventListener("mousedown", (e) => e.stopPropagation());
  sleeve.addEventListener("click", (e) => {
    e.stopPropagation();
    switchMusicTheme(sleeve, art || null, () => {
      const theme = readExtras().musicTheme === "island" ? "music" : "island";
      writeExtras({ musicTheme: theme });
      State.extras = readExtras();
      window.dispatchEvent(new CustomEvent("lyra:music-theme", { detail: theme }));
    });
  });
  window.addEventListener("lyra:music-theme", applyTheme);
  window.addEventListener("storage", (e) => { if (e.key === "lyra-ui-extras") applyTheme(); });

  let angle = 0, last = 0, frame = 0, active = false, track = "", art = "";
  let drag: { a: number; pos: number } | null = null;
  const total = () => SpotifyFeed.state?.durationMs ?? 0;
  const position = () => SpotifyFeed.state ? currentPosition(SpotifyFeed.state, SpotifyFeed.receivedAt, performance.now()) ?? 0 : 0;

  const paintLyric = () => {
    const line = getLyricNow();
    if (lyric.dataset.line === line) return;
    lyric.dataset.line = line;
    lyric.replaceChildren(...line.split(" ").map((w, i) => {   // words land one after the other
      const span = h("span", { text: w });
      span.style.animationDelay = `${i * 70}ms`;
      return span;
    }));
  };

  const render = () => {
    const s = SpotifyFeed.state;
    const live = !!s?.running && !!s.title;
    const text = live ? labels(s!) : { title: "Nothing playing", artist: "Drop the needle on something" };
    title.textContent = text.title;
    artist.textContent = text.artist;
    const key = live ? s!.trackKey : "";
    if (key !== track) {
      track = key;
      let seed = [...key].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);   // a stable wave shape per song
      for (const b of bars) {
        seed = (seed * 1103515245 + 12345) >>> 0;
        b.style.height = `${25 + ((seed >>> 16) % 76)}%`;
      }
      deck.classList.remove("out"); void deck.offsetWidth; deck.classList.add("out");
    }
    const url = live ? SpotifyFeed.art ?? "" : "";
    if (url !== art) {
      art = url;
      pic.style.backgroundImage = label.style.backgroundImage = url ? `url("${url}")` : "";
      applyTheme();
    }
    const playing = s?.status === "playing";
    el.classList.toggle("playing", playing);
    toggle.replaceChildren(svg(playing ? ICONS.pause : ICONS.play, 20));
    toggle.disabled = !s?.canToggle; prev.disabled = !s?.canPrev; next.disabled = !s?.canNext;
    shuffle.disabled = !s?.canShuffle; shuffle.classList.toggle("on", !!s?.shuffle);
    paintLyric();
  };

  const paint = (pos: number) => {
    const f = total() ? Math.min(1, pos / total()) : 0;
    bars.forEach((b, i) => b.classList.toggle("done", i / bars.length < f));
    arm.style.setProperty("--arm", `${14 + f * 20}deg`);
    now.textContent = formatTime(pos);
    left.textContent = total() ? `-${formatTime(Math.max(0, total() - pos))}` : "";
  };

  const loop = (t: number) => {
    if (!active) return;
    const dt = Math.max(0, Math.min(100, t - last)); last = t;
    if (!drag) {
      if (SpotifyFeed.state?.status === "playing") angle += dt * 0.2;   // 33 rpm
      paint(position());
    }
    disc.style.transform = `rotate(${angle}deg)`;
    if (open && lyrOn) lyrics.tick();
    frame = requestAnimationFrame(loop);
  };

  // scratch: one full turn of the record = 12 s of song
  const pointerAngle = (e: PointerEvent) => {
    const r = disc.getBoundingClientRect();
    return Math.atan2(e.clientY - r.top - r.height / 2, e.clientX - r.left - r.width / 2) * 180 / Math.PI;
  };
  disc.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    disc.setPointerCapture(e.pointerId);
    drag = { a: pointerAngle(e), pos: position() };
  });
  disc.addEventListener("mousedown", (e) => e.stopPropagation());
  disc.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const a = pointerAngle(e), d = ((a - drag.a + 540) % 360) - 180;
    drag.a = a;
    angle += d;
    drag.pos = Math.max(0, Math.min(total(), drag.pos + d * 12000 / 360));
    paint(drag.pos);
    State.lastActivity = performance.now();
  });
  const drop = () => { if (drag && total()) SpotifyFeed.seek(drag.pos); drag = null; };
  disc.addEventListener("pointerup", drop);
  disc.addEventListener("pointercancel", drop);
  wave.addEventListener("click", (e) => {
    const r = wave.getBoundingClientRect();
    if (total()) SpotifyFeed.seek((e.clientX - r.left) / r.width * total());
  });
  let volTimer = 0;
  card.addEventListener("wheel", (e) => {
    e.preventDefault(); e.stopPropagation();
    void SpotifyFeed.volumeGet().then((v) => {
      if (v == null) return;
      const level = Math.max(0, Math.min(1, v + (e.deltaY < 0 ? 0.05 : -0.05)));
      void SpotifyFeed.volumeSet(level);
      volume.textContent = `${Math.round(level * 100)}%`;
      window.clearTimeout(volTimer);
      volTimer = window.setTimeout(() => { volume.textContent = ""; }, 1200);
    });
  }, { passive: false });

  let off: (() => void)[] = [];
  return {
    el,
    sync() { if (active) render(); },
    setActive(on: boolean) {
      if (on === active) return;
      active = on;
      if (on) {
        State.lyricsOpen = false;
        off = [SpotifyFeed.subscribe(render), onLyricNow(paintLyric)];
        render();
        last = performance.now();
        frame = requestAnimationFrame(loop);
      } else {
        off.forEach((f) => f());
        setLyrics(false, false);
        cancelAnimationFrame(frame);
        drag = null;
      }
      void SpotifyFeed.setActive(on);
    },
  };
}

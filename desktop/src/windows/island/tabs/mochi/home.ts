// The Mochi tab (this used to be Home): the Mochi, up close, plus the two things worth a glance.
//
//   ┌ Mochi ──────────┐ ┌ Weather ─────┐
//   │ 6:46 PM  Sat 17 │ └──────────────┘
//   │      (◕ ◕)      │ ┌ To-do ───────┐
//   │  ‹  Crown  ›    │ │ ○ item       │
//   │  · · ● · · · ·  │ │ ○ item  …    │
//   └─────────────────┘ └──────────────┘
//
// The Mochi is the real one (same engine as the notch and the screen mascot): its eyes follow
// the cursor, it grooves while music plays, and the arrows switch the character (Cloud, Cat ...). The
// pick is saved to the same backend setting as Settings → Mochi, so the notch and the screen Mochi follow.
// Drag the Mochi out of this card and it hops onto the screen, where it stays; drag it back onto the island and it
// flies home (the screen half lives in src/mascot/engine.ts, the two windows talk through src/mascot/carry.ts).
// Every other tab (Music, Calendar, Timer, Stats, ...) is on the tab wheel.

import { visiblePoll, type VisiblePoll } from "../../../../shared/core/visiblePoll";
import { h, svg } from "../../../../shared/views/dom";
import { ICONS } from "../../../../shared/views/icons";
import type { ViewActions, ViewHost } from "../../views/views";
import type { IslandViewName } from "../../../../shared/core/layout";
import { State } from "../../../../shared/core/state";
import { getTodos, onTodos, refreshTodos, toggleTodo } from "../../../../shared/core/todoStore";
import { nowPlaying, onNowPlaying, spotifyPlaying } from "../../../../shared/core/nowPlaying";
import { Sound } from "../../../../shared/core/sound";
import { isReallyVisible } from "../../../../shared/core/visibility";
import { getFeatures, postFeatures } from "../../../../shared/core/featuresCache";
import { gazeToward, type Character, type EmoteName } from "../../../../shared/mascot/character";
import { claimMochi, mochiEmote, sharedMochi } from "./sharedMochi";
import { inIslandPreview, previewPointer } from "../../../../shared/core/previewProtocol";
import { AWAY_TIMEOUT_MS, onAway } from "../../../../shared/mascot/dock";
import { carry, emitCarryStart, emitPreviewCarryEnd, emitPreviewCarryMove, onCarryState, previewCarry } from "../../../../shared/mascot/carry";
import { CHAR_DEFS, CHARACTER_IDS, RAGE_LINES } from "../../../../shared/mascot/characters";
import { buildTabHeader } from "../tabHeader";
import { openableFor } from "../../../../shared/core/destinations";
import "./homex.css";
import "./homeApple.css";
import "./mochiPlay.css";

const MOCHI_PX = 128;     // body width of the Mochi on this tab (150 was too big; it has no card, see the "Mohamed" block at the end of homex.css)
/** The faces the Chat tab gives the shared Mochi while Lyra works / a command runs (chat.ts mood): this tab does not keep them when it gets the Mochi. */
const CHAT_FACES = new Set<EmoteName>(["think", "focus", "sad", "happy"]);

/** The Home cards step back while the destination view settles in.
 *  There used to be a grey "glass" ghost here that animated left/top/width/height from the pressed tile to the full island.
 *  The island resizes at the same moment, so that layout animation stuttered and left a translucent rectangle floating
 *  over the To-do / Weather view for half a second. Only the cheap fade below is kept. */
function growFrom(item: HTMLElement) {
  const root = item.closest<HTMLElement>(".hx-view");
  root?.classList.add("grow");
  window.setTimeout(() => root?.classList.remove("grow"), 450);
  // Safety: no leftover ghost from an older build / an interrupted switch.
  item.closest<HTMLElement>("#island")?.querySelectorAll(".widget-ghost").forEach((g) => g.remove());
}

/** Rounded-square colour tile with a white glyph (iOS app-icon style). */
function tile(from: string, to: string, glyph: SVGSVGElement, cls = ""): HTMLElement {
  const t = h("span", { class: `hx-tile-ico ${cls}`.trim() }, glyph);
  t.style.background = `linear-gradient(160deg, ${from}, ${to})`;
  return t;
}

export function buildHome(actions: ViewActions): ViewHost {
  // The website / Settings preview has no backend, so the other tabs would open empty: the shortcut icons and the
  // Weather / To-do cards stay as a picture there and do not open anything.
  const still = inIslandPreview();
  const go = (view: IslandViewName) => (e: Event) => {
    e.stopPropagation();
    if (still) return;
    actions.blip();
    growFrom(e.currentTarget as HTMLElement);
    actions.setView(view);
  };
  const opener = (cls: string, view: IslandViewName, ...kids: Array<Node | null>) => {
    const b = h("button", { class: cls, type: "button", onclick: go(view) }, ...kids) as HTMLButtonElement;
    if (still) { b.style.cursor = "default"; b.tabIndex = -1; }
    return b;
  };

  // ── Mochi ───────────────────────────────────────────────────────────────────
  const clock = h("div", { class: "hx-clock" });
  const date = h("span", { class: "hx-eyebrow" });

  const host = h("div", { class: "hx-mochi-host" });
  host.style.width = `${MOCHI_PX}px`;
  // Empty while the Mochi is out on the screen (or in the cursor's hand): it lights up when the Mochi is held above it.
  const nest = h("div", { class: "hx-nest", "aria-hidden": "true" }, h("span", { text: "Drag Mochi back here" }));
  const spot = h("button", { class: "hx-mochi-spot", type: "button", title: "Say hi, or drag me out onto the screen", "aria-label": "Mochi" }, nest, host) as HTMLButtonElement;
  const mochi: Character = sharedMochi("home", host);   // the ONE live Mochi shared with the Chat / WhatsApp tabs (sharedMochi.ts): it keeps its mood + anger when the tab changes
  mochi.setActive?.(false);   // drawn only while this tab is on screen

  let shape: string = CHARACTER_IDS[0];
  let waveTimer = 0;
  let sleepTimer = 0;
  let clicks = 0, lastClick = 0, dizzyUntil = 0, asleep = false;

  /** A little word that pops up over the Mochi, and floating glyphs (hearts, stars ...). */
  const say = (text: string) => {
    const b = h("span", { class: "hx-say", text });
    spot.append(b);
    window.setTimeout(() => b.remove(), 1700);
  };
  const burst = (glyph: string, n: number) => {
    for (let i = 0; i < n; i++) {
      const f = h("span", { class: "hx-fx", text: glyph });
      f.style.setProperty("--x", `${22 + Math.random() * 56}%`);
      f.style.setProperty("--dx", `${(Math.random() - 0.5) * 46}px`);
      f.style.animationDelay = `${i * 110}ms`;
      spot.append(f);
      window.setTimeout(() => f.remove(), 1500 + i * 110);
    }
  };
  /** Falls asleep when left alone for a while; a click wakes it up. */
  const armSleep = () => {
    window.clearTimeout(sleepTimer);
    sleepTimer = window.setTimeout(() => {
      if (!isReallyVisible()) return;
      asleep = true;
      mochi.setEmote("sleep");
      burst("\u{1F4A4}", 2);
    }, 28_000);
  };

  // Clicks: 1 wave (or dance while music plays) -> 2 happy -> 3 love -> 4 startled -> 5 quick clicks = dizzy.
  const PLAY: EmoteName[] = ["wave", "happy", "love", "surprised"];
  spot.addEventListener("click", (e) => {
    e.stopPropagation();
    const now = performance.now();
    if (away || carried || now < noClickUntil) return;   // out on the screen, or the click that ended a drag
    // The Mochi's own poke sound: Settings > Mochi > Mochi sounds (not the island interaction switch). The characters with their own
    // reactions (panda / knight / grimm ...) make the SAME sound as the floating Mochi when poked (its "rage" kind = slap): their own voice.
    Sound.mochi(CHAR_DEFS[shape] ? "slap" : "blip");
    if (now < dizzyUntil) return;                     // still seeing stars: ignore the poking
    window.clearTimeout(waveTimer);
    armSleep();
    if (asleep) {                                     // woken up
      asleep = false; clicks = 0; lastClick = now;
      mochi.setEmote("surprised"); say("Huh? I'm up!");
      waveTimer = window.setTimeout(() => mochi.setEmote("idle"), 1500);
      return;
    }
    clicks = now - lastClick < 4200 ? clicks + 1 : 1;
    lastClick = now;
    if (CHAR_DEFS[shape]) {                           // nobody gets dizzy any more: each poke = angrier, in the Mochi's own way
      const lvl = Math.min(6, clicks);
      mochi.provoke?.(lvl);
      const line = RAGE_LINES[shape]?.[lvl - 1];
      if (line) say(line);
      if (lvl >= 3) burst("\u{1F4A2}", lvl >= 5 ? 3 : 1);
      return;
    }
    if (clicks >= 5) {
      clicks = 0; dizzyUntil = now + 3600;
      mochi.setEmote("dizzy"); say("Whoa... so dizzy!"); burst("\u{1F4AB}", 5);
      waveTimer = window.setTimeout(() => {
        mochi.setEmote("tired"); say("Phew...");
        waveTimer = window.setTimeout(() => mochi.setEmote("idle"), 1700);
      }, 3600);
      return;
    }
    const playing = nowPlaying.running && nowPlaying.status === "playing";
    const emote: EmoteName = playing && clicks === 1 ? "dance" : (PLAY[clicks - 1] ?? "wave");
    mochi.setEmote(emote);
    if (emote === "happy" || emote === "love") burst("\u{1F497}", emote === "love" ? 4 : 2);
    if (emote === "surprised") say("Hey!");
    waveTimer = window.setTimeout(() => mochi.setEmote("idle"), 1500);
  });

  // ── Drag the Mochi out onto the screen (and back) ───────────────────────────
  // Pulling it out hands it to the screen Mochi (the overlay window): it hops out of this card into the cursor's
  // hand, and where the button is let go it stays (or flies back in when let go over the island). While it is
  // out this card shows its empty nest.
  let mascotOn = false;                  // Settings → Mochi → Lyra mascot (the overlay window exists only then)
  let tabOn = false;                     // this tab is on screen
  let away = false;                      // the Mochi is out of the island (on the screen, or in the cursor's hand)
  let carried = false;                   // pulled out of this card and still held
  let awayTimer = 0, carryGuard = 0, noClickUntil = 0;
  let picking: { x: number; y: number } | null = null;

  const paintAway = () => {
    spot.classList.toggle("hx-away", away && !carried);
    spot.classList.toggle("hx-carried", carried);
    if (!away && !carried) spot.classList.remove("hx-nest-hot");
  };
  const endCarry = () => {
    carried = false;
    carry.active = false;
    window.clearTimeout(carryGuard);
    noClickUntil = performance.now() + 400;
    paintAway();
  };
  void onAway((a) => {                   // same heartbeat the notch Mochi follows: it times out if the overlay goes quiet
    window.clearTimeout(awayTimer);
    away = a;
    paintAway();
    if (a) awayTimer = window.setTimeout(() => { away = false; paintAway(); }, AWAY_TIMEOUT_MS);
  });
  void onCarryState((st) => {
    if (typeof st.over === "boolean") spot.classList.toggle("hx-nest-hot", st.over && (away || carried));
    if (!st.end) return;
    const home = st.end === "island";
    if (home) { away = false; window.clearTimeout(awayTimer); }
    endCarry();
    if (home && tabOn) {                 // it flew back into this card: a little landing
      host.classList.remove("hx-land");
      void host.offsetWidth;
      host.classList.add("hx-land");
      window.setTimeout(() => host.classList.remove("hx-land"), 650);
      mochi.setEmote("happy");
      waveTimer = window.setTimeout(() => mochi.setEmote("idle"), 1500);
      armSleep();
    }
  });

  /** Where the Mochi sits in this card (island-window coordinates), for the screen Mochi to land on. */
  carry.spot = () => {
    if (!tabOn) return null;
    const r = host.getBoundingClientRect();
    return r.width < 4 ? null : { cx: r.left + r.width / 2, cy: r.top + r.height / 2, body: r.width * (82 / 84) };
  };

  const startCarry = (e: PointerEvent) => {
    // The Settings preview has no screen to put it on; the website's preview does (its page said so with "carry-ok").
    if (inIslandPreview() ? !previewCarry.allowed : !mascotOn) {
      if (!inIslandPreview()) say("Turn on the Lyra mascot to drag me out");
      noClickUntil = performance.now() + 600;
      return;
    }
    const r = host.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    window.clearTimeout(waveTimer);
    window.clearTimeout(sleepTimer);
    asleep = false; clicks = 0;
    carried = true;
    carry.active = true;                                   // the island stays open while the Mochi is in the hand
    noClickUntil = performance.now() + 1500;
    window.clearTimeout(carryGuard);
    carryGuard = window.setTimeout(endCarry, 30_000);      // the screen Mochi never answered: take the nest back
    paintAway();
    actions.blip();
    emitCarryStart({ fx: cx, fy: cy, gx: e.clientX - cx, gy: e.clientY - cy, body: r.width * (82 / 84), winW: window.innerWidth, shape });
  };
  spot.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || away || carried) return;
    picking = { x: e.clientX, y: e.clientY };
    try { spot.setPointerCapture(e.pointerId); } catch { /* the moves still arrive while over it */ }
  });
  spot.addEventListener("pointermove", (e) => {
    // On the website the cursor is still held by this card (pointer capture is kept): the page needs every move.
    if (carried && inIslandPreview()) { emitPreviewCarryMove(e.clientX, e.clientY); return; }
    if (!picking || carried) return;
    if (Math.hypot(e.clientX - picking.x, e.clientY - picking.y) < 8) return;   // a click, not a drag
    picking = null;
    if (!inIslandPreview()) { try { spot.releasePointerCapture(e.pointerId); } catch { /* already released */ } }
    startCarry(e);
  });
  const dropPick = (e: PointerEvent) => {
    picking = null;
    if (carried && inIslandPreview()) emitPreviewCarryEnd(e.clientX, e.clientY);   // website: let go, the page decides where it lands
  };
  spot.addEventListener("pointerup", dropPick);
  spot.addEventListener("pointercancel", dropPick);

  const skinName = h("div", { class: "hx-skin-name" });
  const dots = CHARACTER_IDS.map((id) =>
    h("button", { class: "hx-skin-dot", type: "button", title: CHAR_DEFS[id].label, "aria-label": CHAR_DEFS[id].label,
      onclick: (e: Event) => { e.stopPropagation(); setShape(id); } }) as HTMLButtonElement);
  const arrow = (label: string, path: string, dir: 1 | -1) =>
    h("button", { class: "hx-skin-arrow", type: "button", title: label, "aria-label": label,
      onclick: (e: Event) => {
        e.stopPropagation();
        const i = Math.max(0, (CHARACTER_IDS as readonly string[]).indexOf(shape));
        setShape(CHARACTER_IDS[(i + dir + CHARACTER_IDS.length) % CHARACTER_IDS.length]);
      } }, svg(path, 12, { stroke: 2.6 })) as HTMLButtonElement;
  const skinRow = h("div", { class: "hx-skin-row" }, arrow("Previous character", ICONS.chevronLeft, -1), skinName, arrow("Next character", ICONS.chevronRight, 1));
  const dotRow = h("div", { class: "hx-skin-dots" }, ...dots);

  const mochiCard = h("div", { class: "hx-card hx-mochi" },
    h("div", { class: "hx-mochi-head" }, clock, date), spot, skinRow, dotRow);

  const paintSkin = () => {
    skinName.textContent = CHAR_DEFS[shape]?.label ?? shape;
    dots.forEach((d, i) => d.classList.toggle("on", CHARACTER_IDS[i] === shape));
  };
  const setShape = (id: string) => {
    shape = id;
    mochi.setShape?.(id);
    Sound.setCharacter(id);          // and its own sounds
    paintSkin();
    actions.blip();
    // Same setting as Settings → Mochi → Character: the notch and the screen Mochi pick it up from there.
    void postFeatures({ mascot_shape: id });   // backend not up: the character still shows here until the next load
  };
  const loadPrefs = async () => {
    try {
      const p = (await getFeatures()) as { mascot_shape?: string; feature_mascot?: boolean } | null;
      if (!p) return;
      mascotOn = p.feature_mascot === true;
      shape = (CHARACTER_IDS as readonly string[]).includes(p.mascot_shape ?? "") ? String(p.mascot_shape) : "cloud";
      mochi.setShape?.(shape);   // the character chosen in Settings → Mochi
      paintSkin();
      paintVibe();
    } catch { /* backend not up yet: keep what is showing */ }
  };

  // A little groove while a track is playing.
  const paintVibe = () => mochi.setVibing?.(spotifyPlaying());
  onNowPlaying(paintVibe);

  // The eyes follow the cursor (same window coordinates the island is fed).
  const aim = () => {
    // The website sends its own cursor into the preview (previewPointer); Settings does not, so there the eyes look straight at you.
    const m = inIslandPreview() ? previewPointer : State.mouse;
    if ((inIslandPreview() && !previewPointer.on) || m.x < -5000 || m.y < -5000) { mochi.look(0, 0); return; }   // no cursor to follow (or a game is in front): the eyes look straight at you
    const [gx, gy] = gazeToward(host, m.x, m.y);
    mochi.look(gx, gy);
  };

  // ── To-do: the actual list, tick things off right here ──────────────────────
  const todoCount = h("span", { class: "hx-count" });
  const todoHead = opener("hx-todo-head", "todo",
    tile("#34c759", "#1f9d43", svg(ICONS.check, 12, { stroke: 3 }), "xs"),
    h("span", { class: "hx-todo-name", text: "To-do" }), todoCount);
  const todoList = h("div", { class: "hx-todo-list" });
  const todo = h("div", { class: "hx-card hx-todo" }, todoHead, todoList);

  // Lyrr (user: "same thing with the weather"): the Weather card is gone from this tab too; Weather opens only when you ask Lyra about it.
  // Lyrr (user: Weather / Shazam / Chat leave the scroller and live on the Home tab): Chat + Recognize are quick buttons.
  // Houman (user: "too many tabs"): the row is now icon-only and also holds Camera, Stats, Record, Sounds and Translate (those leave the tab bar too, views/tabFolds.ts FOLDED_INTO).
  // Lyrr (user: "now also translate"): Translate has no icon here either; it opens only when you ask Lyra to translate.
  // Lyrr (user: "the Stats tab must be unreachable"): Stats has no icon here any more; it opens only when you ask Lyra about the PC.
  const QUICK_VIEWS: IslandViewName[] = ["prompt", "recognition", "camera", "record", "volume"];
  const quickBtns = QUICK_VIEWS.map((v) => {
    const d = openableFor(v)!;
    const b = opener("hx-quick-btn", v, svg(ICONS[d.icon], 15, d.stroke ? { stroke: d.stroke } : d.evenodd ? { evenodd: true } : {}));
    b.title = d.label;
    b.setAttribute("aria-label", d.label);
    b.style.setProperty("--tint", d.from);
    return b;
  });
  const quick = h("div", { class: "hx-quick" }, ...quickBtns);

  const hdr = buildTabHeader("Mochi");   // shared Timer-style header: name left, battery + date + time right (the card clock is hidden)
  const el = h("div", { class: "view hx-view tk" }, hdr.el, h("div", { class: "hx-body" }, mochiCard, h("div", { class: "hx-col" }, quick, todo)));

  // ── Painters ────────────────────────────────────────────────────────────────
  const paintClock = () => {
    const now = new Date();
    const parts = new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit" }).formatToParts(now);
    const time = parts.filter((p) => p.type !== "dayPeriod").map((p) => p.value).join("").trim();
    const period = parts.find((p) => p.type === "dayPeriod")?.value;
    const key = `${time}|${period ?? ""}`;
    if (clock.dataset.k !== key) {
      clock.dataset.k = key;
      clock.replaceChildren(time, ...(period ? [h("small", { text: period })] : []));
    }
    date.textContent = now.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
  };

  const SHOWN = 4;
  let lastTodoSig: string | null = null;
  const paintTodo = () => {
    const open = getTodos().filter((t) => !t.done);
    todoCount.textContent = open.length ? String(open.length) : "";
    // Every /todos or /timers poll repainted this list from scratch ("All clear" was destroyed and recreated each
    // time, which can flicker). Same visible content = nothing to do.
    const sig = `${open.length}|${open.slice(0, SHOWN).map((t) => t.text).join("\u0001")}`;
    if (sig === lastTodoSig) return;
    lastTodoSig = sig;
    todoList.replaceChildren();
    if (!open.length) {
      todoList.append(h("div", { class: "hx-todo-none", text: "All clear" }));
      return;
    }
    for (const t of open.slice(0, SHOWN)) {
      const row = h("div", { class: "hx-todo-item" },
        h("button", { class: "hx-check", type: "button", "aria-label": `Done: ${t.text}`, title: "Mark done",
          onclick: (e: Event) => { e.stopPropagation(); actions.blip(); void toggleTodo(t.text, true); } }, svg(ICONS.check, 9, { stroke: 3.4 })),
        h("span", { class: "hx-todo-text", text: t.text }));
      todoList.append(row);
    }
    if (open.length > SHOWN) todoList.append(h("div", { class: "hx-more", text: `+${open.length - SHOWN} more` }));
  };
  onTodos(paintTodo);

  let timer: VisiblePoll | null = null;
  let tick: number | null = null;
  const refresh = () => {
    void refreshTodos();
  };

  return {
    el,
    sync() {
      // Hide whatever the user switched off in Settings → Features.
      const show = (node: HTMLElement, view: IslandViewName) => { node.hidden = !State.viewAllowed(view); };
      show(todo, "todo");
      QUICK_VIEWS.forEach((v, i) => { quickBtns[i].hidden = !State.viewAllowed(v); });
      quick.hidden = quickBtns.every((b) => b.hidden);
      paintClock();
      paintTodo();
    },
    setActive(on) {
      tabOn = on;
      hdr.active(on);
      timer?.stop(); timer = null;
      if (tick != null) { window.clearInterval(tick); tick = null; }
      mochi.setActive?.(on);
      if (on) {
        claimMochi(host);                // the one Mochi lives in this card now (moved here, or flown here by tabs/mochiFlight.ts)
        // It arrives with the face the Chat tab left it in; Chat's working faces (thinking / focus / sad) are not this card's. A poke reaction (wave, anger ...) is kept.
        if (CHAT_FACES.has(mochiEmote())) mochi.setEmote("idle");
        void loadPrefs();
        refresh(); paintClock(); paintVibe(); aim();
        asleep = false; clicks = 0; armSleep();
        timer = visiblePoll(() => refresh(), { ms: 6000, runOnShow: false });   // cleared while hidden
        let n = 0;
        tick = window.setInterval(() => { if (!isReallyVisible()) return; aim(); if (++n % 4 === 0) paintClock(); }, 120);
      } else {
        // Leaving: the Mochi goes on as it is (the reaction that is playing finishes by its own timer, the anger cools down by itself), so the next tab gets the SAME Mochi.
        // Only a sleeping one is woken: nothing in the other tabs would.
        window.clearTimeout(sleepTimer);
        if (asleep) { asleep = false; mochi.setEmote("idle"); }
      }
    },
  };
}

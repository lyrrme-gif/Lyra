// Setup wizard: the input demo pages (Right Ctrl talk, Commands, Left Alt dictate, Circle to ask).
// Tidy 4 B2: moved out of setupWizard.ts, text unchanged except that a page is now `xPage(k: WizardKit)` and reads the
// helpers (main, title, holdKey ...) from the kit instead of from the closure of showSetupWizard.

import { h, clear } from "../../../shared/views/dom";
import { COMMANDS, DICTATION_PHRASE, ICON_MAIL, STEPS, bars, chip, desk, icon, key } from "./wizardData";
import type { WizardKit } from "./wizardKit";

export function talkPage(k: WizardKit): void {
  const { main, title, sub, hint, status, islandMock, holdKey } = k;
  const isl = islandMock("listen");
  const kb = key("Right Ctrl");
  const st = status("Try it: hold Right Ctrl.");
  main.append(
    title("Hold Right Ctrl and talk"), sub("Open apps, search the web, set reminders. It happens while you’re still talking."),
    desk(isl.el),
    hint("Hold", kb, "and speak. Let go when you’re done."), st);
  holdKey("ControlRight", "talk", () => { isl.set(true); kb.classList.add("on"); st.textContent = "Listening… let go when you’re done."; st.classList.remove("ok"); },
    () => { isl.set(false); kb.classList.remove("on"); st.textContent = "✓ That’s it. Lyra only listens while you hold the key."; st.classList.add("ok"); });
}

export function commandsPage(k: WizardKit): void {
  const { main, title, sub, spawn, onLeave } = k;
  const stage = h("div", { class: "wz-cmd-stage" });
  const phrase = h("span", { class: "wz-cmd-phrase" });
  const m = h("span", { class: "wz-isl-mochi" });
  const isl = h("div", { class: "wz-isl cmd" }, m, h("div", { class: "wz-cmd-say" }, bars(), phrase));
  spawn(m, 40);
  const result = h("div", { class: "wz-cmd-result" });
  stage.append(isl, result);
  const list = h("div", { class: "wz-cmd-list" });
  let idx = 0, timers: number[] = [];
  const items = COMMANDS.map((c, i) => {
    const b = h("button", { class: "wz-cmd-item", type: "button" }, h("strong", { text: `“${c.say}”` }), h("small", { text: c.short }));
    b.addEventListener("click", () => { play(i); schedule(); });
    list.append(b);
    return b;
  });
  const play = (i: number) => {
    timers.forEach((t) => window.clearTimeout(t)); timers = [];
    idx = i;
    items.forEach((b, j) => b.classList.toggle("on", j === i));
    const c = COMMANDS[i];
    isl.classList.add("live"); stage.classList.remove("done");
    clear(result); phrase.textContent = "";
    let n = 0;
    const typeNext = () => { n++; phrase.textContent = `“${c.say.slice(0, n)}${n < c.say.length ? "" : "”"}`; if (n < c.say.length) timers.push(window.setTimeout(typeNext, 34)); else timers.push(window.setTimeout(() => { isl.classList.remove("live"); result.append(c.scene()); stage.classList.add("done"); }, 380)); };
    typeNext();
  };
  let auto = 0;
  const schedule = () => { window.clearInterval(auto); auto = window.setInterval(() => play((idx + 1) % COMMANDS.length), 6400); };
  onLeave(() => { timers.forEach((t) => window.clearTimeout(t)); window.clearInterval(auto); });
  main.append(title("Just ask for it"), sub("Hold Right Ctrl and say it like you would to a person. Lyra does it and shows you the result."),
    h("div", { class: "wz-cmd" }, list, h("div", { class: "wz-cmd-side" }, h("div", { class: "wz-cmd-desk" }, stage))),
    h("p", { class: "wz-small", text: "These are a few of many. Ask in your own words." }));
  play(0); schedule();
}

export function dictatePage(k: WizardKit): void {
  const { main, title, sub, hint, status, islandMock, holdKey, onLeave } = k;
  const isl = islandMock("dictate");
  const keyTile = h("div", { class: "wz-bigkey" }, h("strong", { text: "Alt" }), h("small", { text: "Left" }));
  const body = h("div", { class: "wz-mail-body" });
  const mail = h("div", { class: "wz-mail" },
    h("div", { class: "wz-mail-head" }, icon(ICON_MAIL), h("span", { text: "New message" })),
    h("div", { class: "wz-mail-row" }, h("span", { text: "To" }), h("i", {})), body);
  const st = status("Try it: hold Left Alt and say a sentence.");
  main.append(
    title("Dictate into anything"), sub("Talk instead of type, in any app. Clean, punctuated text lands at your cursor."),
    h("div", { class: "wz-dict-top" }, isl.el, keyTile), mail,
    hint(key("Left Alt"), "hold, talk, let go ·", "say", chip("“comma”", "voice"), chip("“new line”", "voice")), st);
  let timer = 0;
  holdKey("AltLeft", "dictate", () => {
    isl.set(true); keyTile.classList.add("on"); body.textContent = ""; let i = 0;
    window.clearInterval(timer);
    timer = window.setInterval(() => { i = Math.min(DICTATION_PHRASE.length, i + 1); body.textContent = DICTATION_PHRASE.slice(0, i); if (i >= DICTATION_PHRASE.length) window.clearInterval(timer); }, 38);
    st.textContent = "Listening…"; st.classList.remove("ok");
  }, () => {
    isl.set(false); keyTile.classList.remove("on"); window.clearInterval(timer);
    body.textContent = DICTATION_PHRASE; st.textContent = "✓ That’s how it lands in the app you are using."; st.classList.add("ok");
  });
  onLeave(() => window.clearInterval(timer));
}

export function circlePage(k: WizardKit): void {
  const { main, title, sub, hint, status, islandMock, onLeave, state } = k;
  const isl = islandMock("circle");
  const st = status("Try it: tap Ctrl, then press it again and hold it. Draw a circle around the picture.");
  const trail = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
  trail.setAttribute("class", "wz-circ-trail");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "wz-circ-svg"); svg.setAttribute("viewBox", "0 0 100 100"); svg.setAttribute("preserveAspectRatio", "none");
  svg.append(trail);
  const pic = h("div", { class: "wz-circ-pic", html:
    `<svg viewBox="0 0 120 90" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="wzSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffb37a"/><stop offset=".55" stop-color="#ffd9a8"/><stop offset="1" stop-color="#bfe3ff"/></linearGradient></defs>
        <rect width="120" height="90" fill="url(#wzSky)"/><circle cx="92" cy="26" r="9" fill="#fff4cf" opacity=".9"/>
        <rect y="62" width="120" height="28" fill="#2f6fb5"/><path d="M0 70 Q15 66 30 70 T60 70 T90 70 T120 70 V90 H0Z" fill="#245a98"/>
        <path d="M22 90 L34 56 H72 L84 90Z" fill="#4b4f59"/>
        <path d="M48 56 L51 22 H61 L64 56Z" fill="#f4f4f6"/><path d="M49.4 44 H62.6 L63.4 50 H48.6Z M50.3 31 H61.7 L62.3 37 H49.7Z" fill="#d6453d"/>
        <rect x="50" y="15" width="12" height="7" fill="#ffe27a"/><path d="M48 15 H64 L56 8Z" fill="#d6453d"/></svg>` });
  const lines = h("div", { class: "wz-circ-lines" }, h("b", { style: "width:78%" }), h("b", { style: "width:92%" }), h("b", { style: "width:64%" }), h("b", { style: "width:84%" }), h("b", { style: "width:48%" }));
  const bubble = h("div", { class: "wz-circ-bubble" }, h("strong", { text: "Lyra" }), h("span", { text: "That’s a lighthouse on a rocky coast. It warns ships away from the rocks at night." }));
  const stage = h("div", { class: "wz-circ" }, isl.el, h("div", { class: "wz-circ-win" }, pic, lines), svg, bubble);

  let drawing = false, viaMouse = false, downAt = 0, lastTap = 0, pts: Array<[number, number]> = [];
  const reset = () => { pts = []; trail.setAttribute("points", ""); stage.classList.remove("drawing", "answered"); isl.set(false); };
  const pointAt = (e: PointerEvent): [number, number] => {
    const r = stage.getBoundingClientRect();
    return [Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)), Math.min(100, Math.max(0, ((e.clientY - r.top) / r.height) * 100))];
  };
  const begin = () => {
    drawing = true; reset(); stage.classList.add("drawing"); isl.set(true);
    st.textContent = "Listening… draw a circle around the picture, then let go."; st.classList.remove("ok");
  };
  const end = () => {
    if (!drawing) return;
    drawing = false; isl.set(false); stage.classList.remove("drawing");
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const big = pts.length > 8 && Math.max(...xs) - Math.min(...xs) > 14 && Math.max(...ys) - Math.min(...ys) > 20;
    if (big) {
      trail.setAttribute("points", [...pts, pts[0]].map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" "));
      stage.classList.add("answered");
      st.textContent = "✓ That’s Circle to ask. Lyra looks at what you circled and answers."; st.classList.add("ok");
    } else {
      reset(); st.textContent = "Draw a bigger circle around the picture. Tap Ctrl, press it again and hold."; st.classList.remove("ok");
    }
  };
  stage.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    const p = pointAt(e); pts.push(p);
    trail.setAttribute("points", pts.map((q) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(" "));
  });
  // No keyboard handy? Pressing and dragging the mouse on the picture does the same.
  stage.addEventListener("pointerdown", (e) => { if (drawing) return; viaMouse = true; begin(); pts.push(pointAt(e)); });
  const up = () => { if (drawing && viaMouse) { viaMouse = false; end(); } };
  window.addEventListener("pointerup", up);
  const isCtrl = (e: KeyboardEvent) => e.code === "ControlLeft" || e.code === "ControlRight";
  const kd = (e: KeyboardEvent) => {
    if (!isCtrl(e) || e.repeat || STEPS[state.step] !== "circle" || drawing) return;
    const now = performance.now();
    if (now - lastTap < 700) { lastTap = 0; viaMouse = false; begin(); } else downAt = now;
  };
  const ku = (e: KeyboardEvent) => {
    if (!isCtrl(e) || STEPS[state.step] !== "circle") return;
    if (drawing && !viaMouse) { end(); return; }
    if (!drawing && performance.now() - downAt < 400) { lastTap = performance.now(); st.textContent = "Good. Now press Ctrl again and hold it."; st.classList.remove("ok"); }
  };
  const blur = () => { if (drawing) { drawing = false; reset(); } };
  window.addEventListener("keydown", kd, true); window.addEventListener("keyup", ku, true); window.addEventListener("blur", blur);
  onLeave(() => { window.removeEventListener("keydown", kd, true); window.removeEventListener("keyup", ku, true); window.removeEventListener("blur", blur); window.removeEventListener("pointerup", up); });

  const on = h("div", { class: "wz-row" }, h("div", { class: "wz-row-copy" }, h("strong", { text: "Circle to ask" }), h("small", { text: "Works anywhere on your screen." })));
  main.append(
    title("Circle it, then ask"), sub("See something on your screen you want to know about? Circle it and Lyra tells you what it is."),
    stage,
    hint("Tap", key("Ctrl"), "then press", key("Ctrl"), "again and hold it while you circle. Let go to ask."), st,
    h("div", { class: "wz-list narrow" }, on));
}

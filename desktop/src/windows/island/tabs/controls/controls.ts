// Controls tab, rebuilt from zero: four quick switches (Wi-Fi, Bluetooth, Night light, Dark mode), the master volume and the power row
// (Lock, Sleep, Restart, Shut down). Data and actions come from the backend (engine/features/controls.py); polled only while the tab is on screen.
//
//   [ icon  ( o)]  [ icon  ( o)]  [ icon  ( o)]  [ icon  ( o)]     <- switches: tap anywhere on the tile (role=switch)
//   [ Wi-Fi On ]   [ Bluetooth ]  [ Night light] [ Dark mode ]
//   [mute] ━━━━━━━━━━━━●━━━━━━━━━━━━━━━━━━━━━━━━━━━  100%         <- master volume (same slider as the Sounds tab)
//   [ Lock ]   [ Sleep ]   [ Restart ]   [ Shut down ]            <- Restart / Shut down: tap twice, then 8 s countdown with Cancel
//
// Look: views/controlsTab.css (classes cc-*). The slider look comes from views/volumeMixer.css (vm-track / vm-fill / vm-thumb).

import "../volume/volumeMixer.css";
import "./controlsTab.css";
import { visiblePoll, type VisiblePoll } from "../../../../shared/core/visiblePoll";
import { h, svg } from "../../../../shared/views/dom";
import { ICONS } from "../../../../shared/views/icons";
import { makeSlider, throttled } from "../volume/volume";
import type { ViewHost } from "../../views/views";
import { buildTabHeader } from "../tabHeader";

const BASE = "http://127.0.0.1:8765";

type Key = "wifi" | "bluetooth" | "night" | "dark";
interface Snap {
  ok?: boolean; error?: string;
  wifi?: boolean | null; bluetooth?: boolean | null; night?: boolean | null; dark?: boolean | null;
  volume?: number | null; muted?: boolean | null; volume_error?: string;
}
interface PowerReply { ok?: boolean; message?: string; delay?: number }

const TILES: { key: Key; label: string; icon: keyof typeof ICONS }[] = [
  { key: "wifi", label: "Wi-Fi", icon: "wifi" },
  { key: "bluetooth", label: "Bluetooth", icon: "bluetooth" },
  { key: "night", label: "Night light", icon: "sunLow" },
  { key: "dark", label: "Dark mode", icon: "contrast" },
];
const POWER: { id: string; label: string; icon: keyof typeof ICONS; confirm: boolean }[] = [
  { id: "lock", label: "Lock", icon: "lock", confirm: false },
  { id: "sleep", label: "Sleep", icon: "moon", confirm: false },
  { id: "restart", label: "Restart", icon: "restart", confirm: true },
  { id: "shutdown", label: "Shut down", icon: "power", confirm: true },
];

async function call<T>(path: string, body?: object): Promise<T | null> {
  try {
    const res = await fetch(`${BASE}${path}`, body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : undefined);
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function buildControls(): ViewHost {
  let snap: Snap = {};
  let poll: VisiblePoll | null = null;
  let confirmTimer: number | null = null;
  let confirming: string | null = null;
  let countdown: number | null = null;

  // ── switches ────────────────────────────────────────────────────────────────
  const tiles = new Map<Key, HTMLButtonElement>();
  const tileEls = TILES.map((t) => {
    const btn = h("button", { class: "cc-tile na", type: "button", role: "switch", "aria-checked": "false", "aria-label": t.label, "data-key": t.key },
      h("span", { class: "cc-top" },
        h("span", { class: "cc-ico" }, svg(ICONS[t.icon], 19, { stroke: 1.9 })),
        h("span", { class: "cc-sw", "aria-hidden": "true" }, h("i", { class: "cc-knob" }))),
      h("span", { class: "cc-lbl", text: t.label }),
      h("span", { class: "cc-sub" }),
    ) as HTMLButtonElement;
    btn.addEventListener("pointerdown", (e) => e.stopPropagation());
    btn.addEventListener("click", (e) => { e.stopPropagation(); void flip(t.key); });
    tiles.set(t.key, btn);
    return btn;
  });

  // ── volume ──────────────────────────────────────────────────────────────────
  const muteBtn = h("button", { class: "cc-mute", type: "button", "aria-label": "Mute" }) as HTMLButtonElement;
  const pct = h("span", { class: "cc-pct", text: "--" });
  const sendVolume = throttled((v) => void call("/controls/volume", { level: v }), 110);
  const slider = makeSlider(
    "Volume",
    (v) => { snap = { ...snap, volume: v, muted: false }; paintVolume(); sendVolume(v); },
    (v) => void call("/controls/volume", { level: v }),
  );
  const volRow = h("div", { class: "cc-vol na" }, muteBtn, slider.el, pct);

  // ── power ───────────────────────────────────────────────────────────────────
  const powerBtns = new Map<string, HTMLButtonElement>();
  const powerEls = POWER.map((p) => {
    const btn = h("button", { class: `cc-pw${p.confirm ? " danger" : ""}`, type: "button", "data-id": p.id },
      svg(ICONS[p.icon], 20, { stroke: 1.9 }),
      h("span", { class: "cc-plbl", text: p.label }),
    ) as HTMLButtonElement;
    btn.addEventListener("pointerdown", (e) => e.stopPropagation());
    btn.addEventListener("click", (e) => { e.stopPropagation(); void press(p.id, p.confirm); });
    powerBtns.set(p.id, btn);
    return btn;
  });
  const bannerText = h("span", { class: "cc-btext" });
  const bannerBar = h("i", { class: "cc-bbar" });
  const cancelBtn = h("button", { class: "cc-cancel", type: "button", text: "Cancel" }) as HTMLButtonElement;
  const banner = h("div", { class: "cc-banner" }, bannerText, cancelBtn, bannerBar);
  const powerRow = h("div", { class: "cc-power" }, ...powerEls);

  const hdr = buildTabHeader("Controls");   // shared Timer-style header: name left, battery + date + time right
  const el = h("div", { class: "view cc-view tk" },
    hdr.el,
    h("div", { class: "cc-tiles" }, ...tileEls),
    volRow,
    h("div", { class: "cc-powerwrap" }, powerRow, banner),
  );

  // ── painting ────────────────────────────────────────────────────────────────
  function paintTiles(): void {
    for (const t of TILES) {
      const btn = tiles.get(t.key)!;
      const v = snap[t.key];
      btn.classList.toggle("na", v == null);
      btn.classList.toggle("on", v === true);
      btn.setAttribute("aria-checked", v === true ? "true" : "false");
      (btn.querySelector(".cc-sub") as HTMLElement).textContent = v == null ? "Unavailable" : v ? "On" : "Off";
    }
  }

  function paintVolume(): void {
    const vol = snap.volume;
    volRow.classList.toggle("na", vol == null);
    volRow.classList.toggle("muted", !!snap.muted);
    volRow.title = vol == null ? (snap.volume_error || "Volume isn't available on this PC") : "";
    slider.set(vol ?? 0);
    pct.textContent = vol == null ? "--" : snap.muted ? "Muted" : `${vol}%`;
    muteBtn.replaceChildren(svg(snap.muted || vol === 0 ? ICONS.volumeMute : ICONS.volumeWave, 18, { stroke: 1.8 }));
    muteBtn.title = snap.muted ? "Unmute" : "Mute";
    muteBtn.setAttribute("aria-label", muteBtn.title);
  }

  const paint = () => { paintTiles(); paintVolume(); };

  const flash = (btn: HTMLElement, msg: string) => {
    btn.classList.remove("err");
    void btn.offsetWidth;                         // restart the shake if it is already running
    btn.classList.add("err");
    btn.title = msg;
    window.setTimeout(() => { btn.classList.remove("err"); btn.title = ""; }, 2200);
  };

  const refresh = async () => {
    const s = await call<Snap>("/controls");
    if (s) { snap = s; paint(); }
  };

  // ── actions ─────────────────────────────────────────────────────────────────
  async function flip(key: Key) {
    const btn = tiles.get(key)!;
    const cur = snap[key];
    if (cur == null || btn.classList.contains("busy")) return;
    snap = { ...snap, [key]: !cur };              // show the change straight away
    paintTiles();
    btn.classList.add("busy");
    const res = await call<Snap>("/controls/toggle", { id: key, on: !cur });
    btn.classList.remove("busy");
    if (res) {
      snap = res;
      if (res.ok === false) flash(btn, res.error || "Couldn't change that");
    } else {
      snap = { ...snap, [key]: cur };
      flash(btn, "Lyra's backend isn't answering");
    }
    paintTiles();
  }

  const resetConfirm = () => {
    if (confirmTimer != null) { window.clearTimeout(confirmTimer); confirmTimer = null; }
    if (confirming) {
      const b = powerBtns.get(confirming);
      if (b) { b.classList.remove("confirm"); (b.querySelector(".cc-plbl") as HTMLElement).textContent = POWER.find((p) => p.id === confirming)!.label; }
    }
    confirming = null;
  };

  const showBanner = (text: string, seconds: number) => {
    bannerText.textContent = text;
    bannerBar.style.transition = "none";
    bannerBar.style.transform = "scaleX(1)";
    void bannerBar.offsetWidth;
    bannerBar.style.transition = `transform ${seconds}s linear`;
    bannerBar.style.transform = "scaleX(0)";
    el.classList.add("pending");
  };
  const hideBanner = () => {
    if (countdown != null) { window.clearInterval(countdown); countdown = null; }
    el.classList.remove("pending");
  };

  async function press(id: string, needsConfirm: boolean) {
    const btn = powerBtns.get(id)!;
    if (needsConfirm && confirming !== id) {      // first tap arms it, second tap does it
      resetConfirm();
      confirming = id;
      btn.classList.add("confirm");
      (btn.querySelector(".cc-plbl") as HTMLElement).textContent = "Tap to confirm";
      confirmTimer = window.setTimeout(resetConfirm, 3200);
      return;
    }
    resetConfirm();
    const res = await call<PowerReply>("/controls/power", { action: id });
    if (!res || res.ok === false) { flash(btn, res?.message || "Lyra's backend isn't answering"); return; }
    if (needsConfirm) {
      const total = res.delay ?? 8;
      let left = total;
      const verb = id === "restart" ? "Restarting" : "Shutting down";
      showBanner(`${verb} in ${left}s`, total);
      if (countdown != null) window.clearInterval(countdown);
      countdown = window.setInterval(() => {
        left -= 1;
        if (left <= 0) { hideBanner(); return; }
        bannerText.textContent = `${verb} in ${left}s`;
      }, 1000);
    } else {
      btn.classList.add("done");                  // Lock / Sleep: a quick "it worked" blink
      window.setTimeout(() => btn.classList.remove("done"), 900);
    }
  }

  cancelBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
  cancelBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    hideBanner();
    await call<PowerReply>("/controls/power", { action: "cancel" });
  });

  muteBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
  muteBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (snap.volume == null) return;
    snap = { ...snap, muted: !snap.muted };
    paintVolume();
    await call("/controls/mute", { on: !!snap.muted });
  });

  return {
    el,
    sync() { paint(); },
    warm() { void refresh(); },
    setActive(on) {
      hdr.active(on);
      poll?.stop(); poll = null;
      if (on) {
        poll = visiblePoll(() => { if (!slider.dragging) return refresh(); }, { ms: 3000 });   // runs at once; cleared while hidden
      } else {
        resetConfirm();
      }
    },
  };
}

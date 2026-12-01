// Discord tab (island "discord" view): the EXPANDED Discord island while you are in a call.
//
//   Discord · call title            ping 42 ms          [mute] [deafen] [leave]
//   (avatar)(avatar)(avatar)   <- who is in the call, a green ring around whoever talks, dimmed = muted / deafened; wraps to more rows (the island grows with them, discordSize())
//
// There is no chat here on purpose: Discord does not give Lyra's app the permission to read the call's messages (messages.read is refused).
//
// The data is the engine's `discord` event (shared/lyra/client.ts -> island.ts onDiscord -> setDiscordSnapshot below).
// Nothing is polled here. The buttons use the same POST /discord/control as the pill. Look: discordTab.css (classes dct-*).

import "./discordTab.css";
import { h } from "../../../../shared/views/dom";
import { BACKEND_URL } from "../../../../shared/lyra/backend";
import type { ViewHost } from "../../views/views";
import { buildTabHeader } from "../tabHeader";
import { BUTTONS, type DiscordMember, type DiscordSnap } from "../../discord/discordPill";

let current: DiscordSnap = {};
const listeners = new Set<() => void>();

// Size of the expanded Discord island (islandGeometry.ts sizeBase asks `discordSize()`; the tab is NOT Home-sized, see OWN_SIZE_VIEWS there).
// One row of people is the small card; every further row of people adds ROW_PITCH, so a big channel makes it taller. Keep in sync with discordTab.css:
// width 440, side padding 30 (people row = 388 px wide with its -8 px margin), a person is 46 px wide + 10 px gap = 7 per row, a row is 45 px (30 avatar + 3 + 12 name) + 10 px gap.
const TAB_W = 440;
const TAB_R = 36;
const ONE_ROW_H = 158;        // header + title row + one row of people + bottom padding (measured from the old 268 px card: content ended at ~142 px, + 16 padding)
const ROW_PITCH = 55;         // each extra row of people
const PER_ROW = 7;
export const MAX_ROWS = 5;   // more people than 5 x 7 scroll inside the people area (discordTab.css .dct-people max-height)
const IDLE_H = 120;           // "You are not in a Discord call."

/** How many rows of people the call needs (1..MAX_ROWS). */
export function peopleRows(count: number): number {
  return Math.min(MAX_ROWS, Math.max(1, Math.ceil(Math.max(0, count) / PER_ROW)));
}

/** The expanded Discord island's size for the call right now: small for a few people, taller for more. Pure (reads the last snapshot only). */
export function discordSize(): { w: number; h: number; r: number } {
  const inCall = !!(current.connected && current.inVoice);
  if (!inCall) return { w: TAB_W, h: IDLE_H, r: TAB_R };
  return { w: TAB_W, h: ONE_ROW_H + (peopleRows(current.members?.length ?? 0) - 1) * ROW_PITCH, r: TAB_R };
}

/** island.ts calls this with every `discord` event; an open Discord tab repaints from it. */
export function setDiscordSnapshot(s: DiscordSnap | null | undefined): void {
  current = s ?? {};
  for (const fn of listeners) fn();
}

/** Ping colour class: green up to 80 ms, amber up to 150 ms, red above. "" = not measured. */
export function pingClass(ms: number | null | undefined): "" | "good" | "ok" | "bad" {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "";
  return ms <= 80 ? "good" : ms <= 150 ? "ok" : "bad";
}

async function control(action: string): Promise<void> {
  try {
    await fetch(`${BACKEND_URL}/discord/control`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }),
    });
  } catch { /* offline: the next `discord` event shows the real state */ }
}

export function buildDiscord(): ViewHost {
  let active = false;
  const hdr = buildTabHeader("Discord");

  const title = h("span", { class: "dct-title" });
  const ping = h("span", { class: "dct-ping" });
  const btnEls = new Map<string, HTMLButtonElement>();
  const btns = h("span", { class: "dct-btns" });
  for (const b of BUTTONS) {
    const el = h("button", { class: `dc-btn dc-${b.action}`, type: "button", title: b.label, "aria-label": b.label }) as HTMLButtonElement;
    el.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${b.svg}${b.slash ? '<path class="dc-slash" d="M4 4l16 16"/>' : ""}</svg>`;
    el.addEventListener("click", (e) => { e.preventDefault(); void control(b.action); });
    btnEls.set(b.action, el);
    btns.appendChild(el);
  }
  const top = h("div", { class: "dct-top" }, title, ping, btns);

  const people = h("div", { class: "dct-people" });
  const personEls = new Map<string, HTMLElement>();
  const empty = h("div", { class: "dct-empty", text: "You are not in a Discord call." });

  const el = h("div", { class: "view discord-view tk" }, hdr.el, top, people, empty);

  function person(m: DiscordMember): HTMLElement {
    let p = personEls.get(m.id);
    if (!p) {
      p = h("span", { class: "dct-p" }, h("span", { class: "dct-av" }), h("span", { class: "dct-pn" }));
      personEls.set(m.id, p);
    }
    const av = p.firstElementChild as HTMLElement;
    const url = m.avatar && /^https:\/\//.test(m.avatar) ? m.avatar : "";
    if (av.dataset.src !== url) {
      av.dataset.src = url;
      av.style.backgroundImage = url ? `url("${url}")` : "";
    }
    av.textContent = url ? "" : (m.name || "?").trim().charAt(0).toUpperCase();
    (p.lastElementChild as HTMLElement).textContent = m.name;
    p.title = m.name;
    p.classList.toggle("speaking", !!m.speaking);
    p.classList.toggle("muted", !!(m.muted || m.deafened));
    return p;
  }

  function paint(): void {
    if (!active) return;
    const inCall = !!(current.connected && current.inVoice);
    el.classList.toggle("idle", !inCall);
    if (!inCall) return;
    title.textContent = current.title || current.channel || "Voice channel";
    const ms = current.connection?.ping ?? current.connection?.avgPing ?? null;
    ping.textContent = typeof ms === "number" ? `${ms} ms` : "";
    ping.className = `dct-ping ${pingClass(ms)}`.trim();
    const members = current.members ?? [];
    const keep = new Set(members.map((m) => m.id));
    for (const id of [...personEls.keys()]) if (!keep.has(id)) personEls.delete(id);
    people.replaceChildren(...members.map(person));
    for (const [action, on] of [["mute", !!current.selfMute], ["deafen", !!current.selfDeaf]] as const) {
      const b = btnEls.get(action);
      if (!b) continue;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    }
  }

  listeners.add(paint);
  return {
    el,
    setActive(on: boolean) { active = on; hdr.active(on); if (on) paint(); },
    sync() { paint(); },
  };
}

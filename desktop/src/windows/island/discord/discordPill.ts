// The Discord voice pill on the island. While the user is in a Discord voice channel
// and nothing else owns the notch, the notch shows the channel name, small avatars of who is in it, and a glowing ring
// around whoever is talking. The data is the engine's `discord` event (shared/lyra/client.ts); island.ts decides when the
// pill may show (compact notch, nothing else on it) and its size (islandGeometry.ts), this file only draws.

import { h } from "../../../shared/views/dom";
import { BACKEND_URL } from "../../../shared/lyra/backend";
import { trace } from "../../../shared/core/trace";
import { discordControl } from "../islandToasts";

/** The quick buttons (shown while the pointer is on the island): action name for POST /discord/control, label, icon, and whether a "off" slash is drawn when it is active. */
export const BUTTONS = [
  { action: "mute", label: "Mute", slash: true,
    svg: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M19 11a7 7 0 0 1-14 0M12 18v3"/>' },
  { action: "deafen", label: "Deafen", slash: true,
    svg: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/>' },
  { action: "leave", label: "Leave voice channel", slash: false,
    svg: '<path d="M3.5 15.5c4.7-4.4 12.3-4.4 17 0l-2.4 2.4-3.1-1.5v-2.2c-2-.6-3-.6-5 0v2.2l-3.1 1.5z"/>' },
] as const;

export interface DiscordMember { id: string; name: string; avatar?: string | null; muted?: boolean; deafened?: boolean; speaking?: boolean }
/** One chat line of the call's channel (engine rpc_client.py `_message`): oldest first in `DiscordSnap.messages`. */
export interface DiscordMessage { id: string; author: string; avatar?: string | null; text: string; ts?: string; mine?: boolean }
export interface DiscordSnap {
  connected?: boolean; inVoice?: boolean; channelId?: string | null; channel?: string | null;
  members?: DiscordMember[]; selfMute?: boolean; selfDeaf?: boolean; unread?: number;
  /** The call's name: the server channel, or the other people in a DM / group call. */
  title?: string | null;
  /** Discord channel type: 1 DM, 2 server voice, 3 group DM (0 / missing = unknown). */
  channelType?: number;
  /** Voice connection quality (ping in ms, null = not measured yet). */
  connection?: { state?: string; ping?: number | null; avgPing?: number | null };
  messages?: DiscordMessage[];
}

const MAX_AVATARS = 5;
/** Avatars on the satellite pill (the small one beside the music pill). */
const SAT_AVATARS = 3;

/** Draws one avatar circle (picture or initial, speaking ring, dimmed when muted). Shared by the main pill and the satellite. */
function paintAv(el: HTMLElement, m: DiscordMember): void {
  const url = m.avatar && /^https:\/\//.test(m.avatar) ? m.avatar : "";
  if (el.dataset.src !== url) {
    el.dataset.src = url;
    el.style.backgroundImage = url ? `url("${url}")` : "";
  }
  const initial = url ? "" : (m.name || "?").trim().charAt(0).toUpperCase();
  if (el.textContent !== initial) el.textContent = initial;
  el.title = m.name;
  el.classList.toggle("speaking", !!m.speaking);
  el.classList.toggle("muted", !!(m.muted || m.deafened));
}

let measureCtx: CanvasRenderingContext2D | null | undefined;
/** Width of a text in the pill's font (canvas, so it works while the pill is hidden or its label is swapped for the buttons on hover). */
function textWidth(text: string, font: string): number {
  if (!text) return 0;
  if (measureCtx === undefined) measureCtx = document.createElement("canvas").getContext("2d");
  if (!measureCtx) return text.length * 7;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}
const FONT_NAME = '600 12px system-ui, "Segoe UI", sans-serif';
const FONT_MORE = '600 10.5px system-ui, "Segoe UI", sans-serif';
const FONT_CHIP = '700 11px system-ui, "Segoe UI", sans-serif';

export class DiscordPill {
  readonly el: HTMLElement;
  private readonly avatars: HTMLElement;
  private readonly name: HTMLElement;
  private readonly more: HTMLElement;
  private readonly chip: HTMLButtonElement;
  private readonly rows = new Map<string, HTMLElement>();
  private readonly btns = new Map<string, HTMLButtonElement>();
  /** The satellite pill's own avatars and buttons (it is a second drawing of the same call, see fillSatellite). */
  private readonly satAv = new Map<string, HTMLElement>();
  private readonly satBtns = new Map<string, HTMLButtonElement>();
  private snap: DiscordSnap = {};

  constructor() {
    this.avatars = h("span", { class: "dc-avatars" });
    this.more = h("span", { class: "dc-more" });
    this.name = h("span", { class: "dc-name" });
    const buttons = h("span", { class: "dc-btns" }, ...BUTTONS.map((b) => this.button(b)));
    // Unread chip: count of Discord mentions / DMs. A click opens Discord and clears it (and its toast counter).
    this.chip = h("button", { class: "dc-unread", type: "button", title: "Open Discord", "aria-label": "Open Discord" }) as HTMLButtonElement;
    for (const t of ["mousedown", "mouseup", "click"] as const) this.chip.addEventListener(t, (e) => e.stopPropagation());
    this.chip.addEventListener("click", (e) => { e.preventDefault(); discordControl("open"); });
    this.el = h("div", { id: "island-discord", "aria-hidden": "true" }, this.avatars, this.more, this.name, buttons, this.chip);
  }

  /** Unread mentions + DMs (0 = no chip). */
  get unread(): number {
    return Math.max(0, Math.floor(Number(this.snap.unread) || 0));
  }

  /** The MAIN pill has something to show: the user is in a voice channel (island.ts asks this). Unread messages alone never take the notch: they ride beside it as a small badge (`badgeOnly`). */
  get active(): boolean {
    return this.inVoice;
  }

  /** Unread messages but no call: the small badge beside the island (the satellite slot, see fillSatellite), not the main pill. */
  get badgeOnly(): boolean {
    return !this.inVoice && this.unread > 0;
  }

  /** "3" / "99+": the count as the chip and the badge write it. */
  get unreadText(): string {
    return this.unread > 99 ? "99+" : String(this.unread);
  }

  /** One round quick button. The notch expands on mousedown, so the press must not reach it (same as the cover button in island.ts). */
  private button(b: (typeof BUTTONS)[number], reg: Map<string, HTMLButtonElement> = this.btns): HTMLButtonElement {
    const el = h("button", { class: `dc-btn dc-${b.action}`, type: "button", title: b.label, "aria-label": b.label }) as HTMLButtonElement;
    el.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${b.svg}${b.slash ? '<path class="dc-slash" d="M4 4l16 16"/>' : ""}</svg>`;
    for (const t of ["mousedown", "mouseup", "click"] as const) el.addEventListener(t, (e) => e.stopPropagation());
    el.addEventListener("mousedown", () => trace("discord", `button '${b.action}' pressed (reached the button)`));
    el.addEventListener("click", (e) => {
      e.preventDefault();
      trace("discord", `button '${b.action}' clicked`);
      void fetch(`${BACKEND_URL}/discord/control`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: b.action }),
      }).then(async (r) => {
        // The new state comes back as a `discord` event; this line only records the engine's answer (ok / message / HTTP status).
        const body = await r.text().catch(() => "");
        trace("discord", `button '${b.action}' -> HTTP ${r.status} ${body.slice(0, 160)}`);
      }).catch((err) => trace("discord", `button '${b.action}' failed: ${String(err)}`));
    });
    reg.set(b.action, el);
    return el;
  }

  /** True while the user sits in a voice channel (island.ts asks this to decide whether the pill may show). */
  get inVoice(): boolean {
    return !!(this.snap.connected && this.snap.inVoice);
  }

  /** How many avatars are drawn (islandGeometry.ts sizes the pill from it). */
  get shownCount(): number {
    return Math.min(MAX_AVATARS, this.snap.members?.length ?? 0);
  }

  /**
   * The pill's width for what it holds right now, so it is only as wide as its content (islandGeometry.ts asks this; the Mochi slot is added there).
   * Same numbers as discord.css: 16 px side padding, 8 px gaps, 20 px avatars 5 px apart, name max 110 px. While the pointer is on the island the
   * "+N" and the name give way to the 22 px quick buttons (BUTTONS.length of them), so `hover` sizes the pill for those instead.
   */
  fitWidth(hover: boolean): number {
    const n = this.shownCount;
    const avatars = n > 0 ? n * 20 + (n - 1) * 5 : 0;
    const extra = Math.max(0, (this.snap.members?.length ?? 0) - n);
    const label = (this.snap.title || this.snap.channel || "").trim();
    let w = 32 + avatars;
    if (hover) {
      w += (avatars ? 8 : 0) + BUTTONS.length * 22 + (BUTTONS.length - 1) * 5;
    } else {
      if (extra > 0) w += (avatars ? 8 : 0) + Math.ceil(textWidth(`+${extra}`, FONT_MORE));
    }
    if (label) w += 8 + Math.min(110, Math.ceil(textWidth(label, FONT_NAME)) + 2);   // the channel name stays visible with the buttons too
    if (this.unread > 0) w += 8 + Math.max(20, Math.ceil(textWidth(this.unreadText, FONT_CHIP)) + 14);
    return w;
  }

  /** New state from the engine. Returns true when the "in a voice channel" answer or the avatar count changed (island.ts re-syncs then). */
  setState(s: DiscordSnap | null | undefined): boolean {
    const key = () => `${this.active}:${this.badgeOnly}:${this.shownCount}:${this.fitWidth(false)}`;
    const was = key();
    this.snap = s ?? {};
    this.paint();
    return was !== key();
  }

  private avatar(m: DiscordMember): HTMLElement {
    let el = this.rows.get(m.id);
    if (!el) {
      el = h("span", { class: "dc-av" });
      this.rows.set(m.id, el);
    }
    paintAv(el, m);
    return el;
  }

  private paint(): void {
    const members = this.snap.members ?? [];
    const shown = members.slice(0, MAX_AVATARS);
    const keep = new Set(shown.map((m) => m.id));
    for (const id of [...this.rows.keys()]) if (!keep.has(id)) this.rows.delete(id);
    this.avatars.replaceChildren(...shown.map((m) => this.avatar(m)));
    const extra = members.length - shown.length;
    this.more.textContent = extra > 0 ? `+${extra}` : "";
    this.name.textContent = this.snap.title || this.snap.channel || "";
    this.el.classList.toggle("self-muted", !!(this.snap.selfMute || this.snap.selfDeaf));
    this.chip.textContent = this.unread > 0 ? this.unreadText : "";
    if (this.unread === 0) this.satSeen = 0;      // the badge was cleared: the next message plays its ring again
    this.setActive("mute", !!this.snap.selfMute);
    this.setActive("deafen", !!this.snap.selfDeaf);
  }

  /** A quick button that is "on" (you are muted / deafened) is drawn lit with its slash. */
  private setActive(action: string, on: boolean): void {
    for (const b of [this.btns.get(action), this.satBtns.get(action)]) {
      if (!b) continue;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    }
  }

  // ?? Satellite: the small pill beside the music pill ?????????????????????????????????????????????????????????
  // While you are in a call AND music owns the notch, the notch stays the music pill and the call rides next to it as a small
  // island (island.ts adds the `discord` activity, islandDownloads.ts paintSlot calls these three). Look: discord.css (.dcs-*).

  /** Changes when the satellite has to be rebuilt (who is shown, or the unread count: it changes the width), not when somebody just starts talking. */
  satelliteKey(): string {
    if (this.badgeOnly) return `badge|${this.unreadText}`;
    const members = this.snap.members ?? [];
    return `${members.slice(0, SAT_AVATARS).map((m) => m.id).join(",")}|${Math.max(0, members.length - SAT_AVATARS)}|${this.unread > 0 ? this.unreadText : ""}`;
  }

  /** Builds the satellite's content into `el`: overlapped avatars, "+N", three voice bars (only while somebody talks), the unread count (if any) and a mic button.
   *  Not in a call but with unread messages (`badgeOnly`): just a chat bubble and the count, the badge that sits beside the island. */
  fillSatellite(el: HTMLElement): void {
    this.satAv.clear();
    this.satBtns.clear();
    if (this.badgeOnly) {
      const bubble = h("span", { class: "dcs-bubble", "aria-hidden": "true" });
      bubble.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22z"/></svg>';
      el.replaceChildren(bubble, h("span", { class: "dcs-count", text: this.unreadText }));
      return;
    }
    const members = this.snap.members ?? [];
    const shown = members.slice(0, SAT_AVATARS);
    const stack = h("span", { class: "dcs-stack" });
    for (const m of shown) {
      const a = h("span", { class: "dc-av dcs-av" });
      this.satAv.set(m.id, a);
      stack.appendChild(a);
    }
    const extra = members.length - shown.length;
    const more = h("span", { class: "dcs-more", text: extra > 0 ? `+${extra}` : "" });
    const bars = h("span", { class: "dcs-bars", "aria-hidden": "true" }, h("i"), h("i"), h("i"));
    const unread = h("span", { class: "dcs-unread", text: this.unread > 0 ? this.unreadText : "" });
    const mic = this.button(BUTTONS[0], this.satBtns);
    el.replaceChildren(stack, more, bars, unread, mic);
  }

  /** The unread count the satellite last showed: a higher one plays the one-shot ring (a new message just came). */
  private satSeen = 0;

  /** Cheap in-place update (speaking rings, glow, mic state, the "new message" ring): called on every `discord` event while the satellite is up. */
  paintSatellite(el: HTMLElement): void {
    const members = this.snap.members ?? [];
    for (const m of members.slice(0, SAT_AVATARS)) {
      const a = this.satAv.get(m.id);
      if (a) paintAv(a, m);
    }
    el.classList.toggle("dcs-badge", this.badgeOnly);
    el.classList.toggle("dcs-talk", members.some((m) => m.speaking));
    el.classList.toggle("dcs-muted", !!(this.snap.selfMute || this.snap.selfDeaf));
    this.setActive("mute", !!this.snap.selfMute);
    this.setActive("deafen", !!this.snap.selfDeaf);
    const n = this.unread;
    if (n > this.satSeen) {
      el.classList.remove("dcs-new");
      void el.offsetWidth;                       // restart the one-shot animation when another message arrives right after
      el.classList.add("dcs-new");
      window.setTimeout(() => el.classList.remove("dcs-new"), 1700);
    }
    this.satSeen = n;
  }

  /** Show or hide the pill (island.ts decides). */
  show(on: boolean): void {
    this.el.classList.toggle("on", on);
    if (!on) this.setHot(false);
  }

  /** True while the cursor is REALLY on the pill (inside its rectangle, no margin: islandPointer.ts onCursor sets it). The quick buttons show AND the pill widens for them only then, both from this one flag (the old CSS `:hover` and the 6 px hit margin disagreed). */
  private hotOn = false;
  get hot(): boolean {
    return this.hotOn;
  }

  /** Returns true when the flag changed (the caller then re-runs the island's size). */
  setHot(on: boolean): boolean {
    if (on === this.hotOn) return false;
    this.hotOn = on;
    this.el.classList.toggle("hot", on);
    return true;
  }
}

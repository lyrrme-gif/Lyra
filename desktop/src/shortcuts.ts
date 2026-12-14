// shortcuts.ts: the SHORTCUT PILLS. Two small pills with round icon buttons, one on the left and one on the right of the CLOSED island. A button does one thing: starts Shazam listening, opens the island on a tab (Clipboard ...), starts / stops a recording, or opens an app, folder, file or link.
// When they show (setting "shortcutsMode"): "touch" = only while the cursor touches the closed island (and the pills), "always" = whenever the island is closed, "off" = never. They never show while the island is open, mini or hidden.
// What is on each side comes from the settings "shortcutsLeft" and "shortcutsRight" (words separated by |). The placement next to the island (beyond the activity side pills) is done by sidepills.ts, this file only builds the pills and says when they show.

// invoke = call a Rust command.
import { invoke } from "@tauri-apps/api/core";
// The settings: read now and hear about changes.
import { getSetting, onSettingChange } from "./settingsStore";
// The island's state (closed, open ...).
import { state } from "./state";
// Open the island.
import { openIsland } from "./notch";
// The tab chooser and the tab icons (the pills use the same icons as the dock).
import { setTab, tabIcon } from "./tabs/tabs";
// The two side pill helpers: hand over the groups, and ask for a new placement.
import { setShortcutBoxes, refreshSidePills, SIDE_HEIGHT } from "./sidepills";
// Record: start / stop (starts OBS when it is off), the link state, and the hold that keeps the OBS connection open.
import { launchAndRecord, recState, holdObs } from "./tabs/recordStore";

// Size of one round button and the space around and between buttons, in pixels. The pill is SIDE_HEIGHT tall, so 22 leaves 2 px above and below.
const BUTTON = 22;
const GAP = 2;
const PAD = 4;
// How long the pills stay after the cursor left the island and the pills (milliseconds). Long enough to travel from the island to a pill.
const HIDE_DELAY = 450;

// Icons on a 20 x 20 grid, drawn with the current colour. Round line ends, so the edges are soft.
export const SHAZAM_ICON = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="7" cy="14.5" r="2.4"/><path d="M9.4 14.5V4.5l5 1.6"/><path d="M13 10.5a3 3 0 0 1 0 4"/><path d="M15.5 9a5.2 5.2 0 0 1 0 7"/></svg>';
export const RECORD_ICON = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="10" cy="10" r="7"/><circle cx="10" cy="10" r="3.6" fill="#ff453a" stroke="none"/></svg>';

// What one button needs: a name for the tooltip, its icon (SVG text) or a letter, and what a click does.
type Item = { label: string; icon: string; letter?: string; run: () => void };

// The two pills and their button rows.
const boxes: { left: HTMLElement; right: HTMLElement } = { left: makeBox("left"), right: makeBox("right") };
// True while the cursor is on the island or on a pill (touch mode).
let touching = false;
// The waiting "hide" timer (undefined = none).
let hideTimer: number | undefined;

// Make one empty pill (its look is in shortcuts.css).
function makeBox(side: string): HTMLElement {
  const box = document.createElement("div");
  box.className = "sc-group";
  box.dataset.side = side;
  box.dataset.show = "false";
  return box;
}

// Wait a moment (used by the Record button while it waits for OBS).
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

// Open the island on a tab. A tab that does not exist or is switched off is ignored (setTab throws then).
function openTab(id: string): void {
  openIsland();
  try {
    setTab(id);
  } catch {
    // No such tab (or it is off): the island just opens.
  }
}

// Shazam: start listening (the Shazam pill then takes the island and shows the answer).
export function listen(): void {
  // The listening time is the same setting as the Home widget's.
  const seconds = Number(getSetting("shazamSeconds"));
  invoke("shazam_listen", { seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 10 }).catch(() => {});
}

// Record: start or stop. When OBS is off this starts OBS first. The OBS connection is only open while somebody holds it, so we hold it for the time this takes.
export async function record(): Promise<void> {
  holdObs("shortcut", true);
  try {
    // Give the connection a moment to find a running OBS (it starts as "connecting").
    for (let i = 0; i < 14 && recState().link === "connecting"; i++) await sleep(300);
    await launchAndRecord();
  } finally {
    // Let go (the recording itself goes on inside OBS).
    holdObs("shortcut", false);
  }
}

// A nice letter for an app, folder or link: the first letter of its name.
function letterOf(target: string): string {
  // A web link: the first letter of the site name.
  const site = target.match(/^https?:\/\/(?:www\.)?([^/]+)/i);
  if (site) return site[1][0].toUpperCase();
  // A path: the last part without its ending (C:\Games\Foo.exe -> Foo).
  const name = target.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
  const base = name.replace(/\.[^.]*$/, "") || name;
  return (base[0] ?? "?").toUpperCase();
}

// Turn one word of the setting into a button. Known words first, then tab names, then anything else = something to open.
function parseItem(word: string): Item | null {
  const text = word.trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  // Shazam.
  if (lower === "shazam") return { label: "Find the song", icon: SHAZAM_ICON, run: listen };
  // Record start / stop (the word "tab:record" opens the Record tab instead).
  if (lower === "record") return { label: "Start / stop recording", icon: RECORD_ICON, run: () => void record() };
  // A tab: "tab:music" or just "music".
  const tabId = lower.startsWith("tab:") ? lower.slice(4).trim() : lower;
  const icon = tabIcon(tabId);
  if (icon) return { label: `Open ${tabId}`, icon, run: () => openTab(tabId) };
  if (lower.startsWith("tab:")) return null;
  // Anything else: open it like a double click.
  return { label: text, icon: "", letter: letterOf(text), run: () => { invoke("shortcut_open", { target: text }).catch(() => {}); } };
}

// Fill one pill with the buttons of its setting.
function fill(side: "left" | "right"): void {
  const box = boxes[side];
  // The words of the setting.
  const items = String(getSetting(side === "left" ? "shortcutsLeft" : "shortcutsRight") ?? "")
    .split("|")
    .map(parseItem)
    .filter((item): item is Item => item !== null)
    .slice(0, 8);
  // One round button for each.
  const buttons = items.map((item) => {
    const button = document.createElement("button");
    button.className = "sc-btn";
    button.type = "button";
    button.title = item.label;
    button.setAttribute("aria-label", item.label);
    if (item.letter) {
      // An app: its letter in the button.
      const letter = document.createElement("span");
      letter.className = "sc-letter";
      letter.textContent = item.letter;
      button.append(letter);
    } else {
      button.innerHTML = item.icon;
    }
    // A click does its thing, then the pills tuck away (the island may change at once).
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      item.run();
      touching = false;
      update();
    });
    return button;
  });
  box.replaceChildren(...buttons);
  // The pill's size for sidepills.ts (an empty pill is 0 wide and never shows).
  const n = buttons.length;
  const width = n === 0 ? 0 : n * BUTTON + (n - 1) * GAP + PAD * 2;
  box.dataset.w = String(width);
  box.dataset.h = String(SIDE_HEIGHT);
  box.style.width = `${width}px`;
  box.style.height = `${SIDE_HEIGHT}px`;
}

// Should the pills show right now?
function wanted(): boolean {
  const mode = getSetting("shortcutsMode");
  // Switched off, or the island is not closed (open, mini or hidden): no.
  if (mode === "off" || state.mode !== "closed") return false;
  // The island is slid away (task 106: "Desktop only" inside an app, or hidden by a touch): no pills either.
  if (document.documentElement.dataset.away === "true" || document.documentElement.dataset.touched === "true") return false;
  // Always mode: yes. Touch mode: only while the cursor is on the island or a pill.
  return mode === "always" || touching;
}

// Show or hide the two pills (a pill with no buttons never shows) and place them.
function update(): void {
  const show = wanted();
  for (const box of [boxes.left, boxes.right]) {
    const on = show && box.children.length > 0;
    box.dataset.show = String(on);
    box.classList.toggle("in", on);
  }
  refreshSidePills();
}

// The cursor is on the island or on a pill: show them and cancel a waiting hide.
function enter(): void {
  window.clearTimeout(hideTimer);
  hideTimer = undefined;
  if (!touching) {
    touching = true;
    update();
  }
}

// The cursor left the island or a pill: hide a moment later (unless it comes back).
function leave(): void {
  window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    touching = false;
    update();
  }, HIDE_DELAY);
}

// Start the shortcut pills. main.ts calls this once, after the activity manager (which makes the side pill layer).
export function initShortcuts(): void {
  // Build both pills and hand them to the side pill layer.
  fill("left");
  fill("right");
  setShortcutBoxes(boxes.left, boxes.right);
  // The island and the pills tell us when the cursor is on them (the window takes mouse events there; the pills are inside the click area that sidepills.ts reports to Rust).
  const island = document.getElementById("notch");
  for (const el of [island, boxes.left, boxes.right]) {
    el?.addEventListener("mouseenter", enter);
    el?.addEventListener("mouseleave", leave);
  }
  // A touch-hide takes the island from under the cursor without a "mouseleave", so forget the touch (task 110).
  window.addEventListener("notch-reshaped", () => {
    // Only for a touch-hide.
    if (document.documentElement.dataset.touched === "true" || document.documentElement.dataset.away === "true") touching = false;
  });
  // The island opens, closes or goes mini: show or hide.
  window.addEventListener("notch-mode-changed", update);
  // The island slid away or came back (notch.ts sends "notch-reshaped" then): show or hide the pills too.
  window.addEventListener("notch-reshaped", update);
  // A setting changed (in the settings window too): rebuild the buttons or re-decide when to show.
  onSettingChange((id) => {
    if (id === "shortcutsLeft") fill("left");
    else if (id === "shortcutsRight") fill("right");
    else if (id !== "shortcutsMode" && !id.startsWith("tabOn_")) return;
    update();
  });
  // The first decision (the tabs may not exist yet when this runs, so the tab icons are looked up again once everything is built).
  window.setTimeout(() => {
    fill("left");
    fill("right");
    update();
  }, 0);
}

// copied.ts: the COPIED CHIP. When you copy something (text, files or a picture), the island grows a little and shows a green check and a short word ("Copied", "File copied", "Picture copied"). It has its own box and tells the activity manager (activities.ts) about itself. The news comes from Rust (clipboard.rs sends the message "clipboard-copied" for every new copy), so this file never reads the clipboard itself.

// "listen" hears the messages Rust sends.
import { listen } from "@tauri-apps/api/event";
// Bring in the activity manager: registerActivity tells it this chip exists, showActivity asks it to show the chip.
import { registerActivity, showActivity } from "../activities";
// Bring in getSetting: the chip reads its settings each time it is needed, so a change in the settings window works at once.
import { getSetting } from "../settingsStore";

// The width of the island while the chip shows, in pixels, for each word (so the chip is never wider than its content). The height is the same for all.
const CHIP_WIDTH: Record<string, number> = { "Copied": 112, "File copied": 138, "Picture copied": 158 };
// The height of the chip, in pixels.
const CHIP_HEIGHT = 36;

// The box of this chip. It is built here once and put into the island by the manager.
const box = document.createElement("div");
// Give it an id, so copied.css can style it.
box.id = "copied-popup";
// Its content: a green check (a line drawing on a 24 x 24 grid) and the word.
box.innerHTML = `
  <svg id="copied-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
  <span id="copied-name"></span>
`;

// The word next to the check.
const nameEl = box.querySelector<HTMLElement>("#copied-name")!;

// Tell the manager about this chip. priority 9: it is only a small "yes, got it", so every other pop-up (volume, power, music) is stronger. waits: false = if something stronger owns the island, this news is dropped (it would be out of date later). ms: the default time on screen; showCopied replaces it with the setting every time.
registerActivity({ id: "copied", priority: 9, waits: false, ms: 1500, element: box, size: () => ({ width: CHIP_WIDTH[nameEl.textContent ?? ""] ?? 112, height: CHIP_HEIGHT }) });

// What the chip says for each kind of copy.
function wordFor(kind: string): string {
  // Files (one or many) and pictures have their own words; everything else is text.
  if (kind === "files") return "File copied";
  if (kind === "image") return "Picture copied";
  return "Copied";
}

// Show the chip. kind is "text", "files" or "image". The console test uses this too.
export function showCopied(kind: string): void {
  // The setting "off" means: never show this chip.
  if (getSetting("copiedPillEnabled") === "off") return;
  // The word for this kind of copy.
  nameEl.textContent = wordFor(kind);
  // How long it stays on screen: the setting is in seconds, the manager wants milliseconds.
  showActivity("copied", Number(getSetting("copiedSeconds")) * 1000);
}

// Start listening to Rust. main.ts calls this once.
export function initCopied(): void {
  // Every new copy: Rust sends a small object with the kind, the title and the program. We only need the kind.
  listen<{ kind: string }>("clipboard-copied", (event) => {
    showCopied(event.payload.kind);
  }).catch(() => {
    // No Rust (for example a plain test browser): there is simply no copied chip.
  });
}

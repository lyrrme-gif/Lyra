// dropOpen.ts: DRAG A FILE ONTO THE PILL. While you drag a file over the island, it opens on the Clipboard tab so you can drop the file there (the Clipboard tab already keeps dropped files as cards, see tabs/clipboard.ts). If you drag the file away without dropping it, the island closes again and goes back to the tab it had. The setting "dropOpenEnabled" switches this off.

// Bring in the window's own drag-and-drop hook (Tauri tells us where the dragged files are, even over a transparent window).
import { getCurrentWebview } from "@tauri-apps/api/webview";
// Bring in the two island moves: open it, and close it again.
import { closeForDrop, openForDrop } from "./notch";
// Bring in the island's state (is it open, which tab is shown).
import { state } from "./state";
// Bring in the tab chooser.
import { setTab } from "./tabs/tabs";
// Bring in getSetting: the settings are read each time, so a change in the settings window works at once.
import { getSetting } from "./settingsStore";

// How far (in pixels) around the pill a dragged file still counts as "on the pill" while the island is closed. A little room makes the shoulders and the edges easy to hit.
const HIT_MARGIN = 14;
// How far (in pixels) outside the OPEN island the file must be dragged before the island closes again. Bigger than HIT_MARGIN, so the island never flickers open and shut at its edge.
const LEAVE_MARGIN = 40;

// true while the island is open ONLY because of this drag (so we may close it again when the drag leaves).
let openedByDrag = false;
// The tab the island showed before the drag, to go back to when it closes again.
let previousTab = "";

// Is the point (x, y) inside the island's box, with this much extra room around it?
function near(x: number, y: number, margin: number): boolean {
  // The island's box right now.
  const island = document.getElementById("notch");
  // Not there (a mistake in the page): say no.
  if (!island) return false;
  const box = island.getBoundingClientRect();
  return x >= box.left - margin && x <= box.right + margin && y >= box.top - margin && y <= box.bottom + margin;
}

// Choose the Clipboard tab. setTab throws when the tab does not exist, and a drag must never break the page, so any problem is ignored.
function chooseTab(id: string): void {
  try {
    setTab(id);
  } catch {
    // No such tab: leave the island as it is.
  }
}

// A file drag moved over the window ("enter" or "over"). x and y are in CSS pixels.
function dragMoved(x: number, y: number): void {
  // The feature is off, or there is no Clipboard tab to drop on: do nothing.
  if (getSetting("dropOpenEnabled") === "off" || getSetting("tabOn_clipboard") === "off") return;
  if (!openedByDrag) {
    // Not over the pill (or the open island): nothing to do.
    if (!near(x, y, HIT_MARGIN)) return;
    if (state.mode !== "open") {
      // A resting pill (closed, mini, hidden): open it on the Clipboard tab, and remember how it was.
      previousTab = state.tab;
      openedByDrag = true;
      openForDrop();
      chooseTab("clipboard");
    } else if (state.tab !== "clipboard") {
      // Already open on another tab: just switch to the Clipboard tab (the island was opened by the person, so it stays open).
      chooseTab("clipboard");
    }
    return;
  }
  // The island was opened by this drag and the file is now far away from it: close it and go back to the old tab.
  if (!near(x, y, LEAVE_MARGIN)) {
    openedByDrag = false;
    closeForDrop();
    if (previousTab) chooseTab(previousTab);
  }
}

// Start listening to the window's drag-and-drop events. main.ts calls this once.
export function initDropOpen(): void {
  // Asking for the webview can fail at once (a plain browser has no Tauri), so the whole thing is wrapped.
  try {
    getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type === "leave") {
          // The drag ended without a drop (Esc, or the file left the window): close the island if the drag opened it.
          if (openedByDrag) {
            openedByDrag = false;
            closeForDrop();
            if (previousTab) chooseTab(previousTab);
          }
          return;
        }
        if (payload.type === "drop") {
          // Dropped: the island stays open (the Clipboard tab keeps the file and shows its card), and it is the person's island from now on.
          openedByDrag = false;
          return;
        }
        // "enter" or "over": the position is in real screen dots, the page measures in CSS pixels.
        const ratio = window.devicePixelRatio || 1;
        dragMoved(payload.position.x / ratio, payload.position.y / ratio);
      })
      .catch(() => {
        // The hook is not available: dragging simply does not open the island.
      });
  } catch {
    // No Tauri here: nothing to hook.
  }
}

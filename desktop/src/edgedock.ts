// edgedock.ts: the EDGE DOCKS (LEFT = your apps, RIGHT = island functions). A tall black pill attached to the LEFT edge of the screen and another on the RIGHT edge. Each one hides off-screen and slides out when the mouse rests on the screen edge (in the height of the dock), or when you drag files toward that edge. LEFT dock = your Windows APPS (programs, folders, links: click = open it; drop a file, program or folder on it = it is added). RIGHT dock = ISLAND FUNCTIONS: Clipboard (click = open the Clipboard tab; DROP FILES on the dock = they are kept as clipboard cards), Shazam and Record.
// What is on each dock is chosen in Settings > Edge docks (edgeItems.ts saves it); a dock with no buttons does not show. Rust only needs to know where a SHOWN dock is, so clicks on it are not lost (command set_edge_rect); the cursor position comes from Rust's "cursor-pos" event.

// invoke = call a Rust command; listen = hear a Rust message (named listenEvent so it does not clash with Shazam's listen below).
import { invoke } from "@tauri-apps/api/core";
import { listen as listenEvent } from "@tauri-apps/api/event";
// The window's drag-and-drop hook (Tauri tells us where dragged files are, even over a transparent window).
import { getCurrentWebview } from "@tauri-apps/api/webview";
// The settings: read now, and hear about changes.
import { getSetting, onSettingChange } from "./settingsStore";
// The Edge docks settings turned into numbers (the preview in the settings window uses the same ones).
import { readLook, dockWidth, dockTop } from "./edgeLook";
// The lists of buttons.
import { loadItems, labelOf, storageKey, type Side, type Item } from "./edgeItems";
// Open the island, and choose a tab.
import { openIsland } from "./notch";
import { setTab, tabIcon } from "./tabs/tabs";
// The Shazam and Record actions and their icons are shared with the shortcut pills.
import { listen as startShazam, record, SHAZAM_ICON, RECORD_ICON } from "./shortcuts";

// The two sides.
const SIDES: Side[] = ["left", "right"];

// How far above and below the dock the cursor may be and still count as "at the dock" (pixels).
const BAND = 24;

// A clipboard icon for when the Clipboard tab (which owns the usual icon) is switched off.
const CLIPBOARD_FALLBACK = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="4" width="11" height="13" rx="2"/><path d="M8 4V3h4v1M7.5 9h5M7.5 12.5h5"/></svg>';
// Everything we keep for one dock.
type Dock = {
  side: Side;
  // The pill itself and the list of buttons inside it.
  el: HTMLElement;
  list: HTMLElement;
  // What is on this dock.
  items: Item[];
  // Is it slid out? Is a file being dragged near it?
  shown: boolean;
  dragging: boolean;
  // The waiting timers (undefined = none).
  dwell?: number;
  hide?: number;
};
const docks: Partial<Record<Side, Dock>> = {};

// The real icons of apps (a data URL), found by Rust the first time and remembered here. "" = Windows has none (a letter is shown instead).
const icons = new Map<string, string>();

// ---------- small helpers ----------

// Is this side switched on in the settings?
function enabled(side: Side): boolean {
  // A dock with no buttons stays away too.
  return getSetting(side === "left" ? "edgeLeft" : "edgeRight") !== "off" && (docks[side]?.items.length ?? 0) > 0;
}

// The dock's final place on screen (where it sits when it is shown), from its size.
function placeOf(dock: Dock): { x: number; y: number; width: number; height: number } {
  // The width it is GOING to have: offsetWidth could still be in the middle of the width animation.
  const width = dockWidth(readLook());
  const height = dock.el.offsetHeight;
  return { x: dock.side === "left" ? 0 : window.innerWidth - width, y: parseFloat(dock.el.style.top || "0"), width, height };
}

// Tell Rust where the dock is (0 x 0 when it is hidden, so it takes no clicks then).
function report(dock: Dock): void {
  if (!("__TAURI_INTERNALS__" in window)) return;
  const r = dock.shown ? placeOf(dock) : { x: 0, y: 0, width: 0, height: 0 };
  invoke("set_edge_rect", { slot: dock.side === "left" ? 0 : 1, x: r.x, y: r.y, width: r.width, height: r.height }).catch(() => {});
}

// Is the point inside the dock's final place, with this much room around it?
function near(dock: Dock, x: number, y: number, margin: number): boolean {
  const r = placeOf(dock);
  return x >= r.x - margin && x <= r.x + r.width + margin && y >= r.y - margin && y <= r.y + r.height + margin;
}

// ---------- building the dock ----------

// The icon of one item as HTML (a built-in picture, the app's real icon, or its first letter).
function iconOf(item: Item): string {
  if (item.kind === "shazam") return SHAZAM_ICON;
  if (item.kind === "record") return RECORD_ICON;
  if (item.kind === "clipboard") return tabIcon("clipboard") ?? CLIPBOARD_FALLBACK;
  // An app: the real icon when we have it, else a letter in a soft circle.
  const icon = icons.get(item.target);
  if (icon) return `<img class="ed-icon" alt="" draggable="false" src="${icon}">`;
  return `<span class="ed-letter"></span>`;
}

// Ask Rust for an app's real icon (once), then draw the dock again.
function fetchIcon(dock: Dock, target: string): void {
  if (icons.has(target) || !("__TAURI_INTERNALS__" in window)) return;
  // Mark it as asked (empty = none yet) so we never ask twice.
  icons.set(target, "");
  invoke<string | null>("shortcut_icon", { target })
    .then((url) => {
      if (url) {
        icons.set(target, url);
        render(dock);
      }
    })
    .catch(() => {});
}

// What a click on an item does.
function run(dock: Dock, item: Item): void {
  if (item.kind === "clipboard") {
    openIsland();
    try {
      setTab("clipboard");
    } catch {
      // The Clipboard tab is off: the island just opens.
    }
  } else if (item.kind === "shazam") startShazam();
  else if (item.kind === "record") void record();
  else invoke("shortcut_open", { target: item.target }).catch(() => {});
  // The dock tucks away after an action (unless the setting says to stay).
  if (readLook().closeAfter) hideNow(dock);
}

// Hand the look settings to the CSS (button size, corners, strength, slide time, width, names).
function applyLook(dock: Dock): void {
  const look = readLook();
  const style = dock.el.style;
  style.setProperty("--ed-btn", `${look.button}px`);
  style.setProperty("--ed-radius", `${look.radius}px`);
  style.setProperty("--ed-alpha", `${Math.round(look.alpha * 100)}%`);
  style.setProperty("--ed-speed", `${look.speed}ms`);
  style.setProperty("--ed-width", `${dockWidth(look)}px`);
  dock.el.classList.toggle("names", look.names);
}

// Draw the whole dock again from its list: the buttons, the size and the place.
function render(dock: Dock): void {
  applyLook(dock);
  // A dock with no buttons (or switched off) shows nothing at all, not even the thin hidden peek.
  dock.el.classList.toggle("away", !enabled(dock.side));
  // One row for each item.
  const rows = dock.items.map((item) => {
    const row = document.createElement("div");
    row.className = "ed-item";
    // The round button (icon).
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ed-btn";
    button.title = labelOf(item);
    button.setAttribute("aria-label", labelOf(item));
    button.innerHTML = iconOf(item);
    // An app without an icon yet: its first letter, and ask Rust for the icon.
    const letter = button.querySelector(".ed-letter");
    if (letter && item.kind === "app") {
      letter.textContent = (item.label[0] ?? "?").toUpperCase();
      fetchIcon(dock, item.target);
    }
    button.addEventListener("click", () => run(dock, item));
    // The name (shown when "Show names" is Always); a click on it runs the button too.
    const name = document.createElement("span");
    name.className = "ed-name";
    name.textContent = labelOf(item);
    name.addEventListener("click", () => run(dock, item));
    row.append(button, name);
    return row;
  });
  dock.list.replaceChildren(...rows);
  // The size depends on the items, so measure after drawing and put the dock at its height on the screen.
  layoutDock(dock);
}

// Put the dock at the chosen height of the screen edge and tell Rust where it is.
function layoutDock(dock: Dock): void {
  // Wait for the browser to apply the new width / content first.
  requestAnimationFrame(() => {
    const height = dock.el.offsetHeight;
    const percent = Number(getSetting(dock.side === "left" ? "edgeLeftPos" : "edgeRightPos"));
    dock.el.style.top = `${dockTop(percent, window.innerHeight, height)}px`;
    report(dock);
  });
}

// ---------- showing and hiding ----------

// Slide the dock out.
function show(dock: Dock): void {
  window.clearTimeout(dock.dwell);
  window.clearTimeout(dock.hide);
  dock.dwell = undefined;
  dock.hide = undefined;
  if (dock.shown || !enabled(dock.side)) return;
  dock.shown = true;
  // Shown: the "peek" look is over (the dock slides all the way out).
  dock.el.classList.remove("peek");
  dock.el.classList.add("show");
  layoutDock(dock);
}

// Slide the dock away now.
function hideNow(dock: Dock): void {
  window.clearTimeout(dock.dwell);
  window.clearTimeout(dock.hide);
  dock.dwell = undefined;
  dock.hide = undefined;
  if (!dock.shown) return;
  dock.shown = false;
  dock.dragging = false;
  dock.el.classList.remove("show", "drop");
  render(dock);
  report(dock);
}

// Slide the dock away a moment from now (unless the cursor comes back).
function hideSoon(dock: Dock): void {
  if (dock.hide !== undefined) return;
  dock.hide = window.setTimeout(() => hideNow(dock), readLook().hide);
}

// The cursor moved (page pixels). Decide for each dock: come out, stay, or go.
function pointer(x: number, y: number): void {
  // The touch zone, the wait and "where on the edge", read once per move.
  const look = readLook();
  for (const side of SIDES) {
    const dock = docks[side];
    if (!dock || !enabled(side)) continue;
    const r = placeOf(dock);
    // In the dock's height band (or anywhere, by setting), and touching the screen edge on its side.
    const inBand = look.wholeEdge || (y >= r.y - BAND && y <= r.y + r.height + BAND);
    const atEdge = side === "left" ? x <= look.zone : x >= window.innerWidth - look.zone - 1;
    if (!dock.shown) {
      // Resting on the edge long enough brings the dock out; leaving the spot cancels the wait.
      if (atEdge && inBand) {
        // While waiting, a bit more of the dock shows (like the hidden island does when the cursor touches the top edge).
        dock.el.classList.add("peek");
        if (dock.dwell === undefined) dock.dwell = window.setTimeout(() => show(dock), look.dwell);
      } else {
        // The cursor left the spot: back to the thin peek.
        dock.el.classList.remove("peek");
        window.clearTimeout(dock.dwell);
        dock.dwell = undefined;
      }
      continue;
    }
    // Shown: it stays while the cursor is on it or a file is being dragged near it.
    if (near(dock, x, y, 10) || (atEdge && inBand) || dock.dragging) {
      window.clearTimeout(dock.hide);
      dock.hide = undefined;
    } else {
      hideSoon(dock);
    }
  }
}

// ---------- dragging files ----------

// The window's drag-and-drop events: a file dragged to the RIGHT screen edge brings that dock out; dropping it on the dock keeps it as a clipboard card. The left (apps) dock takes no files.
function hookDrag(): void {
  try {
    getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type === "leave") {
          for (const side of SIDES) {
            const dock = docks[side];
            if (!dock) continue;
            dock.dragging = false;
            dock.el.classList.remove("drop");
            if (dock.shown) hideSoon(dock);
          }
          return;
        }
        // The position is in real screen dots; the page measures in CSS pixels.
        const ratio = window.devicePixelRatio || 1;
        const x = payload.position.x / ratio;
        const y = payload.position.y / ratio;
        for (const side of ["right"] as const) {
          const dock = docks[side];
          if (!dock || !enabled(side)) continue;
          const r = placeOf(dock);
          const look = readLook();
          const inBand = look.wholeEdge || (y >= r.y - BAND && y <= r.y + r.height + BAND);
          // Near the screen edge on this side (a little more room than for the mouse, a drag is less exact).
          const atEdge = x >= window.innerWidth - 29;
          const over = dock.shown && near(dock, x, y, 6);
          if (payload.type === "drop") {
            dock.dragging = false;
            dock.el.classList.remove("drop");
            if (!over) continue;
            // Dropped on the dock: the files are kept as clipboard cards.
            invoke("clipboard_add_files", { paths: payload.paths }).catch(() => {});
            // A short flash says "kept".
            dock.el.classList.add("kept");
            window.setTimeout(() => dock.el.classList.remove("kept"), 600);
            hideSoon(dock);
            continue;
          }
          // "enter" or "over": a file near the edge brings the dock out, and over the dock it lights up.
          // ("Come out when dragging a file" can be switched off.)
          if (atEdge && inBand && look.dragShow) {
            dock.dragging = true;
            show(dock);
          }
          dock.dragging = dock.shown && (over || (atEdge && inBand));
          dock.el.classList.toggle("drop", over);
        }
      })
      .catch(() => {
        // No hook (a plain browser): dragging simply does nothing here.
      });
  } catch {
    // No Tauri here.
  }
}

// ---------- start ----------

// Make the pill and its parts for one side.
function makeDock(side: Side): Dock {
  const el = document.createElement("div");
  el.className = "ed-dock";
  el.dataset.side = side;
  const list = document.createElement("div");
  list.className = "ed-list";
  el.append(list);
  const dock: Dock = { side, el, list, items: loadItems(side), shown: false, dragging: false };
  // When the width animation ends, place and report it once more.
  el.addEventListener("transitionend", (event) => {
    if (event.target === el && event.propertyName === "width") layoutDock(dock);
  });
  // The dock keeps itself open while the cursor is on it (the cursor event does this too; this is a second way, for a browser without Rust).
  el.addEventListener("mouseenter", () => {
    window.clearTimeout(dock.hide);
    dock.hide = undefined;
  });
  return dock;
}

// Start the edge docks. main.ts calls this once.
export function initEdgeDock(): void {
  for (const side of SIDES) {
    const dock = makeDock(side);
    docks[side] = dock;
    (document.querySelector("#app") ?? document.body).append(dock.el);
    render(dock);
  }
  // The cursor position comes from Rust (it also comes while the window ignores clicks, which is exactly when the dock is hidden).
  if ("__TAURI_INTERNALS__" in window) {
    listenEvent<[number, number]>("cursor-pos", (event) => pointer(event.payload[0], event.payload[1])).catch(() => {});
  }
  hookDrag();
  // An Edge docks setting changed: redraw with it at once; a side switched off goes away.
  onSettingChange((id) => {
    if (!id.startsWith("edge")) return;
    for (const side of SIDES) {
      const dock = docks[side];
      if (!dock) continue;
      if (!enabled(side)) hideNow(dock);
      // Always redraw (also when it was already hidden), so the "away" look follows the setting at once.
      render(dock);
    }
  });
  // The settings window changed what is on a dock (we hear it through the browser storage).
  window.addEventListener("storage", (event) => {
    for (const side of SIDES) {
      const dock = docks[side];
      if (!dock || event.key !== storageKey(side)) continue;
      dock.items = loadItems(side);
      if (!enabled(side)) hideNow(dock);
      render(dock);
    }
  });
  // The screen size changed: keep the docks at their height.
  window.addEventListener("resize", () => {
    for (const side of SIDES) {
      const dock = docks[side];
      if (dock) layoutDock(dock);
    }
  });
  // For the test page and the console: the cursor logic can be driven without Rust.
  (window as unknown as { __edgePointer?: typeof pointer }).__edgePointer = pointer;
}

// edgePreview.ts: the PREVIEW at the top of Settings > Edge docks. A small screen with the two docks on its edges, drawn with the same numbers as the real docks (edgeLook.ts). Drag a dock up or down to set its height on the screen.

// Bring in the store: read a setting, change one.
import { getSetting, setSetting } from "./settingsStore";
// Bring in the look numbers that the real docks use too.
import { readLook, dockWidth, dockHeight, dockTop, SCREEN_GAP, type EdgeLook } from "./edgeLook";
// What is on each dock.
import { loadItems, labelOf } from "./edgeItems";
// Bring in the small "make an element" helper of the music preview.
import { make } from "./musicPreview";

// Shared "the user is dragging something right now" flag (a slider or a preview dock). While it is true the settings window only updates values and does not rebuild the page, so the thing under the mouse is not replaced.
export const live = { busy: false };

// The height of the little screen (the same as .ep-screen in settingsWindow.css).
const SCREEN_H = 300;
// The biggest size the docks are drawn at, compared with their real size.
const SCALE = 0.65;

// Fill one miniature dock with its buttons.
function fill(dock: HTMLElement, names: string[], look: EdgeLook): void {
  // One row per item: a round button with the first letter, and the name when names are always shown.
  const rows = names.map((name) => {
    // The row.
    const row = make("div", "ep-row");
    // The round button.
    const button = make("span", "ep-btn", name.charAt(0).toUpperCase());
    // Its size.
    button.style.width = button.style.height = `${look.button}px`;
    // Into the row.
    row.append(button);
    // The name next to it.
    if (look.names) row.append(make("span", "ep-name", name));
    // Done.
    return row;
  });
  // Put them into the dock.
  dock.replaceChildren(...rows);
}

// Build the preview. Gives back the element and a function that redraws it from the current settings.
export function makeEdgePreview(): { element: HTMLElement; update: () => void } {
  // The panel box.
  const element = make("div", "ep");
  // The little screen.
  const screen = make("div", "ep-screen");
  // A hint in the middle of it.
  screen.append(make("div", "ep-hint", "Your screen · drag a dock up or down"));
  // The two docks, with the setting that remembers each one's height.
  const docks = (["left", "right"] as const).map((side) => {
    // The dock.
    const dock = make("div", "ep-dock");
    // Which edge.
    dock.dataset.side = side;
    // Into the screen.
    screen.append(dock);
    // Remember it with its settings.
    return { side, dock, pos: side === "left" ? "edgeLeftPos" : "edgeRightPos", on: side === "left" ? "edgeLeft" : "edgeRight", height: 0, scale: SCALE };
  });
  // Put the screen into the panel.
  element.append(screen);

  // Redraw both docks from the settings.
  const update = (): void => {
    // The numbers now.
    const look = readLook();
    // What is on each dock.
    const lists = docks.map((d) => loadItems(d.side).map(labelOf));
    // The real height of the taller dock.
    const tallest = Math.max(...lists.map((list) => dockHeight(look, list.length)));
    // Shrink more when a long dock would not fit on the little screen.
    const scale = Math.min(SCALE, (SCREEN_H - SCREEN_GAP * 2) / tallest);
    // Each dock.
    docks.forEach((d, index) => {
      // Its buttons.
      fill(d.dock, lists[index], look);
      // Its height on the little screen.
      d.scale = scale;
      d.height = dockHeight(look, lists[index].length) * scale;
      // Size, corners, strength.
      d.dock.style.width = `${dockWidth(look)}px`;
      d.dock.style.borderRadius = d.side === "left" ? `0 ${look.radius}px ${look.radius}px 0` : `${look.radius}px 0 0 ${look.radius}px`;
      d.dock.style.background = `rgb(0 0 0 / ${look.alpha})`;
      // Shrunk toward its own screen edge, then moved to the chosen height.
      d.dock.style.transform = `scale(${scale})`;
      d.dock.style.top = `${dockTop(Number(getSetting(d.pos)), SCREEN_H, d.height)}px`;
      // A dock with no buttons does not exist on the real screen either.
      d.dock.style.display = lists[index].length ? "" : "none";
      // A switched-off dock is shown faint.
      d.dock.classList.toggle("off", getSetting(d.on) === "off");
    });
  };

  // Dragging: the dock follows the mouse up and down, and the height setting follows the dock.
  for (const d of docks) {
    // The mouse goes down on a dock.
    d.dock.addEventListener("pointerdown", (down) => {
      // No text selection while dragging.
      down.preventDefault();
      // Where on the dock it was grabbed.
      const grab = down.clientY - d.dock.getBoundingClientRect().top;
      // Keep getting the mouse even when it leaves the dock.
      d.dock.setPointerCapture(down.pointerId);
      // Tell the page not to rebuild itself now.
      live.busy = true;
      // Every mouse move.
      const move = (event: PointerEvent): void => {
        // The wanted top of the dock on the little screen.
        const top = event.clientY - screen.getBoundingClientRect().top - grab;
        // How far a dock can move.
        const free = Math.max(1, SCREEN_H - d.height - SCREEN_GAP * 2);
        // As a percent (the store keeps it between 0 and 100).
        setSetting(d.pos, Math.round(((top - SCREEN_GAP) / free) * 100));
      };
      // The mouse is released.
      const up = (): void => {
        // Stop following.
        d.dock.removeEventListener("pointermove", move);
        d.dock.removeEventListener("lostpointercapture", up);
        // The page may rebuild again.
        live.busy = false;
      };
      // Listen until the release.
      d.dock.addEventListener("pointermove", move);
      d.dock.addEventListener("lostpointercapture", up);
    });
  }
  // First drawing.
  update();
  // Done.
  return { element, update };
}

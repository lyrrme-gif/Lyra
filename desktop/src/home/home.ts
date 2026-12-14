// home.ts: the Home tab. It is a FREE board of widget tiles: there is no grid. Every widget has its own place (x, y) and its own size (w, h) in pixels, so it can sit anywhere and be any size (layout.ts holds the numbers and saves them). The island grows wider when a widget reaches further right than the normal island, and glides back when it leaves. While a widget is resized its LOOK (small, medium or big) switches to the nearest one by itself (the widget's own CSS reads data-size). Every widget lives in its own file in this folder; a new widget = one new line in WIDGETS below. The look is in home.css.
// EDIT MODE (Droppy style): the "Edit" button (top right) turns it on. Then every tile gets a dashed outline and a red minus, and the SHELF takes the place of the dock under the island: one round icon per widget (a blue check on the ones already on Home), a round X (throw the changes away) and a round check (save). Tapping a shelf icon puts that widget at the right end and the island glides wider. A tile can be dragged ANYWHERE, and resized by its right edge, its bottom edge or its bottom-right corner. Widgets NEVER lie on top of each other: when a tile is dragged or resized onto others, those others are pushed sideways (left or right, see pushApart in layout.ts) and glide back when the tile moves away again during the same drag. NOTHING is saved until the check is pressed.

// Bring in the Tab type (what a tab must have) from the tab system.
import type { Tab } from "../tabs/tabs";
// Bring in the Widget type (what a widget must have) from the widget file.
import type { Widget } from "./widgets";
// Bring in the widgets.
import { clockWidget } from "./clock";
import { calendarWidget } from "./calendar";
import { musicWidget } from "./musicwidget";
// Bring in the To-do widget (its list is the same one the To-do tab shows).
import { todoWidget } from "./todowidget";
// Bring in the Weather widget (a widget only, there is no Weather tab).
import { weatherWidget } from "./weather";
// The Shazam widget (listens to the PC's sound and finds the song).
import { shazamWidget } from "./shazamwidget";
// The Timer widget (the same timer as the Timer tab) and the Record widget (remote control of OBS, like the Record tab).
import { timerWidget } from "./timerwidget";
// The Battery widget.
import { batteryWidget } from "./batterywidget";
import { recordWidget } from "./recordwidget";
// Bring in the layout tools: the gap, the column counts, the "fit inside" rule, the natural size of a widget, the size limits of a widget, loading, the look chooser, the overlap check, the sideways pushing (one widget, and a whole layout), saving, the used-width count, and the types.
import { GAP, MAX_COLS, MIN_COLS, fit, footprint, limitsFor, loadLayout, lookFor, overlaps, pushApart, saveLayout, separateAll, usedWidth, type Limits, type Metrics, type Placement } from "./layout";
// Bring in the island state (which tab is chosen), the function that makes the open island wider, and the settings reader.
import { state } from "../state";
import { setOpenExtraWidth } from "../notch";
// The fixed size of the open island.
import { OPEN_SIZE } from "../settings";

// Every widget that exists, in the order they are shown on the shelf.
const WIDGETS: Widget[] = [clockWidget, calendarWidget, musicWidget, todoWidget, weatherWidget, shazamWidget, timerWidget, recordWidget, batteryWidget];

// The space the tab page leaves left and right of the widget area, in pixels (22 on each side, see tabs.css).
const SIDE_PADDING = 44;
// The space the tab page leaves above and below the widget area, in pixels (30 on top and 16 at the bottom, see home.css).
const STAGE_VERTICAL = 36;

// The small red circle with a white minus (the remove button on a tile in edit mode). Drawn as SVG, so its edge is smooth.
const MINUS_ICON = `<svg viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="9" fill="#ff453a"/><path d="M5 9h8" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>`;
// The small white X (cancel button on the shelf) and the small white check (save button on the shelf), also SVG.
const CANCEL_ICON = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 6l8 8M14 6l-8 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
const SAVE_ICON = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10.5l3.4 3.4L15 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
// The tiny blue check on a shelf icon whose widget is already on Home.
const BADGE_ICON = `<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="6" fill="#0a84ff"/><path d="M3.3 6.2l1.8 1.8 3.6-3.8" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
// The picture on the round shelf icon of each widget (20 x 20 outline pictures; "currentColor" = the text colour). A widget that has no entry here gets the first letter of its name.
const SHELF_ICONS: Record<string, string> = {
  // A ring with two hands.
  clock: `<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 6v4l2.6 1.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  // A calendar sheet with a grid of dots.
  calendar: `<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.5" y="4.5" width="13" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 8.2h13" stroke="currentColor" stroke-width="1.6"/><g fill="currentColor"><circle cx="7" cy="11" r="0.9"/><circle cx="10" cy="11" r="0.9"/><circle cx="13" cy="11" r="0.9"/><circle cx="7" cy="13.8" r="0.9"/><circle cx="10" cy="13.8" r="0.9"/></g></svg>`,
  // A sun behind a cloud.
  weather: `<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="7.500" cy="7.500" r="2.600" fill="none" stroke="currentColor" stroke-width="1.500"/><path d="M7.500 2v1.200M2 7.500h1.200M3.600 3.600l.9.9M11.400 3.600l-.9.9" stroke="currentColor" stroke-width="1.500" stroke-linecap="round"/><path d="M7.500 16.500a3 3 0 010-6 4 4 0 017.600 1A2.600 2.600 0 0114.500 16.500z" fill="none" stroke="currentColor" stroke-width="1.600" stroke-linejoin="round"/></svg>`,
  // A rounded box with a check mark (the same picture as the To-do tab).
  todo: `<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M6.8 10.2l2.2 2.2 4.2-4.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  // A stopwatch (the same picture as the Timer tab).
  timer: `<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="11.2" r="6.4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 2.6h4M10 2.6v2.2M10 8v3.4l2 1.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  // A ring with a dot (the same picture as the Record tab).
  record: `<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6.6" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="10" cy="10" r="2.9" fill="currentColor"/></svg>`,
  // Sound-wave bars (Shazam).
  shazam: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.500 8.500v3M7 5.500v9M10.500 3v14M14 6.500v7M17 8.500v3" fill="none" stroke="currentColor" stroke-width="1.700" stroke-linecap="round"/></svg>`,
  // A battery.
  battery: `<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="6" width="13" height="8" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M17.5 8.8v2.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><rect x="4.8" y="8.2" width="6" height="3.6" rx="1" fill="currentColor"/></svg>`,
  // A music note.
  music: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 14.5V5l7-1.5v9.500" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6" cy="14.800" r="2.200" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="13" cy="13" r="2.200" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`,
};

// ---- State ----
// The boxes of the widgets. A widget is built ONE time, when it is first placed, and the box is kept (so removing and adding a widget again never builds it twice).
const boxes = new Map<string, HTMLElement>();
// Where each widget sits now and how big it is (filled in build()). The LAST one in the list is drawn on top.
let layout: Placement[] = [];
// The layout as it was when edit mode started (null = not editing). The X button and leaving Home put this back; the check button saves the new layout instead.
let snapshot: Placement[] | null = null;
// True while the Home tab is on screen (the island is open AND Home is chosen).
let homeOn = false;
// True while edit mode is on (dashed outlines, drag, resize, red minus, the shelf in the dock's place).
let editing = false;

// ---- The page parts (found once, in build()) ----
// The whole page (tabs.ts adds the class "tab-view" to it). It carries data-attributes that home.css reads.
let page: HTMLElement;
// The layer that holds the tiles (it covers the whole widget area).
let grid: HTMLElement;
// The Edit button at the top right (it hides while editing, because the shelf has the X and the check then).
let editButton: HTMLElement;
// The shelf: a box that is put INTO the dock the first time edit mode starts (null until then). The dock's glass, its place under the island and its click-through already work, so the shelf only has to fill it.
let shelf: HTMLElement | null = null;

// Find one element inside the page by its CSS selector. If it is missing the page was built wrong, so say so clearly.
function find<T extends Element>(selector: string): T {
  // Ask the page for it.
  const element = page.querySelector<T>(selector);
  // Not there: a mistake in the page text, stop with a clear message.
  if (!element) throw new Error(`home.ts: ${selector} is missing in the page`);
  // Give it back.
  return element;
}

// Give the box of a widget, building it first if this is the first time.
function boxFor(widget: Widget): HTMLElement {
  // Already built: use it.
  const old = boxes.get(widget.id);
  if (old) return old;
  // Not yet: build it and keep it.
  const box = widget.build();
  boxes.set(widget.id, box);
  return box;
}

// Find a widget by its id (undefined when there is none).
function widgetById(id: string): Widget | undefined {
  // Look in the list of all widgets.
  return WIDGETS.find((w) => w.id === id);
}

// The size limits (in pixels) of the widget with this id, for the island size as it is now. undefined when there is no such widget (then fit() uses the global limits).
function limitsOf(id: string): Limits | undefined {
  // The widget, if it exists.
  const widget = widgetById(id);
  // Its limits, or nothing.
  return widget ? limitsFor(widget, metrics()) : undefined;
}

// The numbers the layout tools need, worked out from the island size settings (NOT measured on screen, because the island is gliding while it opens and a measure then would be wrong). One reference cell is a quarter of the normal width and half of the normal height; the limits are the widest Home may become and the height of the widget area.
function metrics(): Metrics {
  // The width of one reference column at the normal island size: the open width, minus the page padding and the three gaps, divided by the four columns.
  const cellW = (OPEN_SIZE.width - SIDE_PADDING - (MIN_COLS - 1) * GAP) / MIN_COLS;
  // The height of the widget area, and from it the height of one of the two reference rows.
  const maxH = OPEN_SIZE.height - STAGE_VERTICAL;
  const cellH = (maxH - GAP) / 2;
  // The widest area: MAX_COLS columns with their gaps. Whole pixels.
  // Never wider than the screen (the screen, not the window: at start the window is still small). 120 px are left for the island's padding, shoulders and a margin.
  const widest = Math.round(MAX_COLS * cellW + (MAX_COLS - 1) * GAP);
  return { cellW, cellH, maxW: Math.min(widest, window.screen.availWidth - 120), maxH: Math.round(maxH) };
}

// Did Home make the island wider? Only then may Home make it narrow again (see applyWidth).
let grewIsland = false;

// Make the island as wide as the widgets need: the widest right edge of any widget, minus the width the normal island already has. Only the Home tab being CHOSEN counts (not "on screen"), so the island already has the right width when it opens; any other tab chosen = back to the normal width.
function applyWidth(): void {
  // The width of the widget area at the normal island size.
  const base = OPEN_SIZE.width - SIDE_PADDING;
  // The extra width, in whole pixels (so the island's edge never lands between two screen dots). Never negative.
  const extra = state.tab === "home" ? Math.max(0, Math.round(usedWidth(layout) - base)) : 0;
  // Home needs no extra width and never asked for any: leave the width alone. Another tab may have set it (the Music lyrics), and this function also runs while Home is hidden.
  if (extra === 0 && !grewIsland) return;
  // Remember whether the extra width on the island is Home's own.
  grewIsland = extra > 0;
  // Ask the island for this extra width (it glides there).
  setOpenExtraWidth(extra);
}

// Put a tile where its placement says (left, top, width, height) and give it and its widget box the look that fits its size (small, medium or big).
function positionTile(tile: HTMLElement, place: Placement, widget: Widget): void {
  // The place and size in pixels.
  tile.style.left = `${place.x}px`;
  tile.style.top = `${place.y}px`;
  tile.style.width = `${place.w}px`;
  tile.style.height = `${place.h}px`;
  // The look that is nearest to this size. It goes on the tile and on the widget's box (the widget's CSS reads it from its own box).
  const look = lookFor(widget, place.w, place.h, metrics());
  tile.dataset.size = look;
  boxFor(widget).dataset.size = look;
}

// Take the positions and sizes of a trial layout (made while dragging or resizing) over into the real layout, and move every tile to its new place. The real placement objects are kept (the drag code holds them), only their numbers change.
function applyPlacements(trial: Placement[]): void {
  for (const t of trial) {
    // The real placement and its widget.
    const place = layout.find((p) => p.id === t.id);
    const widget = widgetById(t.id);
    if (!place || !widget) continue;
    // Copy the numbers.
    place.x = t.x;
    place.y = t.y;
    place.w = t.w;
    place.h = t.h;
    // The tile that shows this widget (it is in the tile layer), moved to the new place.
    const tile = grid.querySelector<HTMLElement>(`[data-widget="${t.id}"]`);
    if (tile) positionTile(tile, place, widget);
  }
}

// Put a widget on Home. Sizes are tried in this order: its NORMAL (medium) size where it is free, then its SMALLEST size where that is free, then the normal size with the others pushed sideways, then the smallest size with the others pushed sideways. "at" (optional) is a point on the widget area, used when the widget is dropped there by hand: the widget is centred on that point. Without "at" the free spot is searched: right behind the rightmost widget first (the island glides wider), then anywhere (first free place from the top-left). Gives back the new placement, or null when there is no room at all. Nothing is saved here (the check button saves).
function addWidget(widget: Widget, at?: { x: number; y: number }): Placement | null {
  // Already on Home: nothing to add.
  if (layout.some((p) => p.id === widget.id)) return null;
  // The limits, and the two sizes to try: the normal one and the smallest the widget allows.
  const m = metrics();
  const lim = limitsFor(widget, m);
  const sizes = [footprint(widget, "medium", m), { w: lim.minW, h: lim.minH }];
  // A new placement of this widget in one of those sizes, kept inside the limits.
  const make = (size: { w: number; h: number }): Placement => {
    const place: Placement = { id: widget.id, x: 0, y: 0, w: size.w, h: size.h };
    fit(place, m, lim);
    return place;
  };
  // Is the box free of every placed widget?
  const isFree = (place: Placement): boolean => !layout.some((other) => overlaps(place, other));
  // Where "right behind the rightmost widget, centred up-down" is for a placement of this size.
  const rightEnd = usedWidth(layout);
  const x0 = rightEnd > 0 ? rightEnd + GAP : 0;
  // Look for a free spot for this placement and move it there. With "at": only the dropped point. Without: right end first, then the first free place (10 pixel steps).
  const freeSpot = (place: Placement): boolean => {
    if (at) {
      place.x = at.x - place.w / 2;
      place.y = at.y - place.h / 2;
      fit(place, m, lim);
      return isFree(place);
    }
    const y0 = Math.round((m.maxH - place.h) / 2);
    if (x0 + place.w <= m.maxW && isFree({ ...place, x: x0, y: y0 })) {
      place.x = x0;
      place.y = y0;
      return true;
    }
    for (let y = 0; y <= m.maxH - place.h; y += 10) {
      for (let x = 0; x <= m.maxW - place.w; x += 10) {
        if (isFree({ ...place, x, y })) {
          place.x = x;
          place.y = y;
          return true;
        }
      }
    }
    return false;
  };
  // 1 and 2: a free spot, normal size first, then the smallest size.
  for (const size of sizes) {
    const place = make(size);
    if (freeSpot(place)) {
      layout.push(place);
      render();
      return place;
    }
  }
  // 3 and 4: no free spot, so push the others sideways (at the dropped point, or at the right end), normal size first, then the smallest size.
  for (const size of sizes) {
    const place = make(size);
    if (at) {
      place.x = at.x - place.w / 2;
      place.y = at.y - place.h / 2;
    } else {
      place.x = x0;
      place.y = Math.round((m.maxH - place.h) / 2);
    }
    fit(place, m, lim);
    layout.push(place);
    if (pushApart(layout, place.id, m)) {
      render();
      return place;
    }
    // No room that way: take it out again.
    layout.pop();
  }
  // A drop point that did not work: try again without it (right end, or any free place).
  if (at) return addWidget(widget);
  // No room at all.
  return null;
}

// A click on a shelf icon adds the widget by itself (no drop point).
function addFromShelf(widget: Widget): void {
  addWidget(widget);
}
// Remove the widget with this id from Home (its box is kept, in case it is added again). Not saved until the check.
function removeWidget(id: string): void {
  // Keep every placement except this one.
  layout = layout.filter((p) => p.id !== id);
  // Draw again (render also tells the widget it is no longer on screen, and the island may get narrower).
  render();
}

// Start edit mode: remember the layout as it is now (a copy, so later changes cannot touch it).
function startEditing(): void {
  // Copy every placement.
  snapshot = layout.map((p) => ({ ...p }));
  editing = true;
  render();
}

// End edit mode. With save = true the new layout is kept (and stored); with save = false the old layout comes back.
function stopEditing(save: boolean): void {
  // Not editing: nothing to end.
  if (!editing) return;
  // Save the new layout, or go back to the copy made at the start.
  if (save) saveLayout(layout);
  else if (snapshot) layout = snapshot;
  // Edit mode is over; the copy is not needed any more.
  snapshot = null;
  editing = false;
  render();
}

// Bring a tile to the front: its placement goes to the end of the list (so it stays in front after the next draw) and its box goes to the end of the layer (so it is in front right now).
function bringToFront(place: Placement, tile: HTMLElement): void {
  // Same list without this placement, then this placement at the end.
  layout = layout.filter((p) => p !== place);
  layout.push(place);
  // Moving a box to the end of its parent puts it on top of its brothers.
  grid.appendChild(tile);
}

// Start dragging a tile. The tile follows the pointer exactly, wherever it goes (kept inside the widest area). The island glides wider while the tile is pushed to the right. Nothing is saved here (the check button saves).
function startDrag(down: PointerEvent, place: Placement, widget: Widget, tile: HTMLElement, grab?: { x: number; y: number }, leave?: { outside: (x: number, y: number) => boolean; onLeave: () => void }): void {
  // Only the main (left) button drags.
  if (down.button !== 0) return;
  // Do not let the press start a text selection.
  down.preventDefault();
  // The limits of the widget area.
  const m = metrics();
  // This widget's own size limits (a drag keeps the size, but fit() still wants them).
  const lim = limitsFor(widget, m);
  // Where the pointer holds the tile: the distance from the tile's top-left corner to the pointer. It is measured on the SCREEN against the widget area as it is right now. A tile dragged from the shelf passes its own grab point (its middle).
  const area = grid.getBoundingClientRect();
  const grabX = grab ? grab.x : down.clientX - (area.left + place.x);
  const grabY = grab ? grab.y : down.clientY - (area.top + place.y);
  // The last place of the pointer (it is moved by the pointer, and read again every frame while the island glides).
  let lastX = down.clientX;
  let lastY = down.clientY;
  // The frame loop that keeps the tile under the pointer even when the pointer stands still but the island glides wider (the widget area moves on the screen then).
  let frame = 0;
  // The touched tile comes to the front and looks "lifted" (home.css).
  bringToFront(place, tile);
  tile.classList.add("dragging");
  // Where EVERY widget was when the drag started. Each move is worked out from this (not from the last move), so the widgets that were pushed aside glide back when the tile leaves them.
  const base = layout.map((p) => ({ ...p }));
  // Put the tile under the pointer (at the last pointer place), kept inside the area; every widget it covers is pushed sideways; the island width follows.
  const follow = (): void => {
    // A drag that came from the shelf: when the pointer has left the widget area, the drag is over and the caller takes the widget off Home again (it turns back into a ghost under the pointer).
    if (leave && leave.outside(lastX, lastY)) {
      onEnd();
      leave.onLeave();
      return;
    }
    // A fresh copy of the start layout, with the dragged tile at its new spot.
    const trial = base.map((p) => ({ ...p }));
    const me = trial.find((p) => p.id === place.id);
    if (!me) return;
    // The widget area's place on the screen NOW (it moves when the island glides wider), so the tile stays under the pointer.
    const now = grid.getBoundingClientRect();
    me.x = lastX - now.left - grabX;
    me.y = lastY - now.top - grabY;
    fit(me, m, lim);
    // Push the others away. When that is not possible (no room), the tile simply stays at its last good spot.
    if (!pushApart(trial, place.id, m)) return;
    // Show it.
    applyPlacements(trial);
    applyWidth();
  };
  // The pointer moved: remember where it is and place the tile.
  const onMove = (move: PointerEvent): void => {
    lastX = move.clientX;
    lastY = move.clientY;
    follow();
  };
  // Every frame while the drag lasts, place the tile again (only matters while the island glides and the pointer stands still).
  // True once the drag has ended (the frame loop must not start again after it ended itself).
  let ended = false;
  const loop = (): void => {
    follow();
    if (!ended) frame = requestAnimationFrame(loop);
  };
  frame = requestAnimationFrame(loop);
  // The pointer is released or the press is cancelled: stop listening and drop the "lifted" look.
  const onEnd = (): void => {
    ended = true;
    cancelAnimationFrame(frame);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onEnd);
    window.removeEventListener("pointercancel", onEnd);
    tile.classList.remove("dragging");
  };
  // The listeners sit on the window, so they live on while the pointer leaves the tile.
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onEnd);
  window.addEventListener("pointercancel", onEnd);
}

// Start resizing a tile by one of its edges. axis "x" = the right edge (width only), "y" = the bottom edge (height only), "xy" = the bottom-right corner (both). The size follows the pointer exactly (in whole pixels), not smaller than the minimum and not past the edge of the widest area. While it changes, the widget switches its look to the nearest one, and the island grows or shrinks with it. Nothing is saved here (the check button saves).
function startResize(down: PointerEvent, place: Placement, widget: Widget, tile: HTMLElement, axis: "x" | "y" | "xy"): void {
  // Only the main (left) button resizes.
  if (down.button !== 0) return;
  // Do not let the press start a text selection or a tile drag.
  down.preventDefault();
  // The limits, the size the tile had and where the pointer was when it was pressed.
  const m = metrics();
  // This widget's own smallest and biggest size.
  const lim = limitsFor(widget, m);
  const startW = place.w;
  const startH = place.h;
  const pointerX = down.clientX;
  const pointerY = down.clientY;
  // The touched tile comes to the front.
  bringToFront(place, tile);
  // Where EVERY widget was when the resize started (each move is worked out from this, so pushed widgets glide back when the tile gets smaller again).
  const base = layout.map((p) => ({ ...p }));
  // While the pointer moves: the new width and / or height, kept between the minimum and the room that is left to the edge of the area. The widgets it now covers are pushed sideways; when that is not possible (no room) the size stays at its last good value.
  const onMove = (move: PointerEvent): void => {
    // A fresh copy of the start layout, with the tile at its new size.
    const trial = base.map((p) => ({ ...p }));
    const me = trial.find((p) => p.id === place.id);
    if (!me) return;
    // WIDTH: the pointer's travel added to the start width, kept between this widget's own minimum and maximum (and not wider than the whole area).
    if (axis !== "y") me.w = Math.round(Math.max(lim.minW, Math.min(lim.maxW, m.maxW, startW + (move.clientX - pointerX))));
    // HEIGHT: the same, with the height limits.
    if (axis !== "x") {
      me.h = Math.round(Math.max(lim.minH, Math.min(lim.maxH, m.maxH, startH + (move.clientY - pointerY))));
      // Not enough room below the tile (it sits at the bottom, or another wall is in the way): the tile grows UP instead, so its top edge moves up. The widgets that are then in its way (for example the one that was above it) are pushed LEFT or RIGHT by pushApart below. Without this the tile could not get taller and only got wider.
      if (me.y + me.h > m.maxH) me.y = m.maxH - me.h;
    }
    // Keep the whole box inside the area and inside the limits (when it got wider than the room to the right, this moves it left).
    fit(me, m, lim);
    if (!pushApart(trial, place.id, m)) return;
    // Show it (the look switch and the island width follow).
    applyPlacements(trial);
    applyWidth();
  };
  // The pointer is released or the press is cancelled: stop listening.
  const onEnd = (): void => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onEnd);
    window.removeEventListener("pointercancel", onEnd);
  };
  // The listeners sit on the window, so they live on while the pointer is outside the tile.
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onEnd);
  window.addEventListener("pointercancel", onEnd);
}

// Put the shelf into the dock (the first time it is needed) and fill it: one round icon per widget, then the X and the check.
function renderShelf(): void {
  // Not editing: nothing to draw (home.css hides the shelf and shows the dock again).
  if (!editing) return;
  // First time: make the shelf box and put it into the dock. A press on the shelf must not reach the dock's own press code (it would start the glass lens), so pointerdown stops here.
  if (!shelf) {
    const dock = document.getElementById("dock");
    // No dock in this page (should not happen): nothing to do.
    if (!dock) return;
    shelf = document.createElement("div");
    shelf.id = "home-shelf";
    shelf.addEventListener("pointerdown", onShelfDown);
    // One listener for all shelf buttons: it looks at which button was pressed.
    shelf.addEventListener("click", onShelfClick);
    dock.appendChild(shelf);
  }
  // One round icon per widget: its picture, its name under it, and the blue check badge when it is already on Home.
  const items = WIDGETS.map((w) => {
    // Already on Home?
    const placed = layout.some((p) => p.id === w.id);
    // The picture (or the first letter when the widget has none).
    const picture = SHELF_ICONS[w.id] ?? `<b>${w.label.charAt(0)}</b>`;
    // The button: round icon, optional badge, name.
    return `<button type="button" class="shelf-item" data-widget="${w.id}" data-placed="${placed}" title="${w.label}"><span class="shelf-icon">${picture}</span>${placed ? `<span class="shelf-badge">${BADGE_ICON}</span>` : ""}<span class="shelf-name">${w.label}</span></button>`;
  }).join("");
  // The shelf: the icons (they scroll sideways when there are many), then the X and the check.
  shelf.innerHTML = `<div class="shelf-items">${items}</div><div class="shelf-end"><button type="button" class="shelf-round" data-act="cancel" aria-label="Cancel and throw the changes away">${CANCEL_ICON}</button><button type="button" class="shelf-round" data-act="save" data-primary="true" aria-label="Save the changes">${SAVE_ICON}</button></div>`;
}

// True for a moment after a press on a shelf icon was handled by onShelfDown, so the click the browser sends afterwards does not add the widget a second time or act on a button.
let shelfDragged = false;

// The floating picture that hangs on the pointer while a widget is carried from the shelf (a small card with the widget's icon and name). It is made on the press, glides with the pointer, swings a little with the sideways speed, and is removed when the carry ends. Its outer box only moves (no transition); the inner card scales, fades and tilts (soft transitions).
function makeGhost(widget: Widget, item: HTMLElement): HTMLElement {
  // The outer box: fixed on the screen, never takes the pointer.
  const ghost = document.createElement("div");
  ghost.className = "shelf-ghost";
  // The card starts small and see-through ("new") and pops to full size on the next frame.
  ghost.dataset.state = "new";
  // The same picture the shelf icon shows.
  const icon = item.querySelector(".shelf-icon")?.innerHTML ?? "";
  ghost.innerHTML = `<div class="shelf-ghost-card"><span class="shelf-ghost-icon">${icon}</span><span class="shelf-ghost-name">${widget.label}</span></div>`;
  document.body.appendChild(ghost);
  return ghost;
}

// A press on the shelf. It must not reach the dock's own press code (it would start the glass lens). On the icon of a widget that is not on Home yet it starts a CARRY:
//  - at once a ghost card hangs under the pointer and follows it wherever it goes (also off the island: the window keeps the mouse while the button is held, see main.rs drag_hold);
//  - while the pointer is over the widget area the ghost melts away and the REAL widget is there instead: it sits under the pointer, pushes the other widgets aside and the island glides wider, until you let go where you want it;
//  - when the pointer leaves the widget area the widget fades off Home again and the ghost comes back;
//  - letting go over the area keeps the widget there; letting go anywhere else makes the ghost shrink away and nothing is added.
// A press that does not move is a plain click: the widget is added at the first free spot (like before).
function onShelfDown(event: PointerEvent): void {
  // Always stop the press here.
  event.stopPropagation();
  // Only the main button, and only on an icon whose widget is not placed yet.
  if (event.button !== 0) return;
  const item = (event.target as Element).closest<HTMLElement>(".shelf-item");
  const widget = item ? widgetById(item.dataset.widget ?? "") : undefined;
  if (!item || !widget || item.dataset.placed === "true") return;
  // No text selection while carrying.
  event.preventDefault();
  // The browser's click that follows this press is handled here, not by onShelfClick.
  shelfDragged = true;
  // The ghost, at the pointer. "ghost" = the ghost is what you see; "tile" = the real widget is on Home under the pointer.
  const ghost = makeGhost(widget, item);
  let mode: "ghost" | "tile" = "ghost";
  // The pointer: where it was pressed, where it is now, and the smoothed sideways speed that tilts the ghost.
  const startX = event.clientX;
  const startY = event.clientY;
  let x = startX;
  let y = startY;
  let tilt = 0;
  // Has the pointer moved far enough to count as a carry (and not as a click)?
  let moved = false;
  // Is the pointer over the widget area? "pad" widens the area (used to leave later than to enter, so the widget does not flicker on the border).
  const overArea = (px: number, py: number, pad: number): boolean => {
    const r = grid.getBoundingClientRect();
    return px >= r.left - pad && px <= r.right + pad && py >= r.top - pad && py <= r.bottom + pad;
  };
  // Put the ghost under the pointer, tilted a little with the sideways speed.
  const draw = (): void => {
    ghost.style.transform = `translate(${x}px, ${y}px)`;
    ghost.style.setProperty("--tilt", `${tilt.toFixed(1)}deg`);
  };
  // Show the ghost in one of its looks: "hold" (full), "docked" (melted into the real widget), "vanish" (shrinks away).
  const look = (state: "hold" | "docked" | "vanish"): void => {
    ghost.dataset.state = state;
  };
  // The widget leaves Home: a copy of its tile stays a moment and fades out, so it does not just blink away.
  const fadeTileOut = (): void => {
    // The tile as it is now (cloned BEFORE the widget is removed, because the redraw replaces every tile).
    const old = grid.querySelector<HTMLElement>(`[data-widget="${widget.id}"]`);
    const copy = old ? (old.cloneNode(true) as HTMLElement) : null;
    removeWidget(widget.id);
    if (copy) {
      copy.classList.add("tile-fade");
      grid.appendChild(copy);
      window.setTimeout(() => copy.remove(), 220);
    }
  };
  // Go from ghost to the real widget (the pointer is over the area). Gives false when there is no room at all (the ghost stays).
  const toTile = (): boolean => {
    const box = grid.getBoundingClientRect();
    const placed = addWidget(widget, { x: x - box.left, y: y - box.top });
    if (!placed) return false;
    mode = "tile";
    look("docked");
    // The new tile exists now (render made it): carry on as a normal tile drag, held by its middle. startDrag calls back when the pointer leaves the area.
    const tile = grid.querySelector<HTMLElement>(`[data-widget="${widget.id}"]`);
    if (!tile) return true;
    startDrag(
      { button: 0, clientX: x, clientY: y, preventDefault: () => {} } as unknown as PointerEvent,
      placed,
      widget,
      tile,
      { x: placed.w / 2, y: placed.h / 2 },
      {
        // Left the area (with a margin).
        outside: (px, py) => !overArea(px, py, 28),
        // The widget goes off Home again and the ghost is back under the pointer.
        onLeave: () => {
          fadeTileOut();
          mode = "ghost";
          look("hold");
        },
      },
    );
    return true;
  };
  // The pointer moves.
  const onMove = (move: PointerEvent): void => {
    // Sideways speed -> tilt (smoothed, at most 14 degrees).
    tilt = Math.max(-14, Math.min(14, tilt * 0.6 + (move.clientX - x) * 0.9));
    x = move.clientX;
    y = move.clientY;
    if (!moved && Math.hypot(x - startX, y - startY) > 4) moved = true;
    draw();
    // Over the area while still a ghost: become the real widget.
    if (mode === "ghost" && moved && overArea(x, y, 0)) toTile();
  };
  // The button is let go (or the press is cancelled).
  const onUp = (up: PointerEvent): void => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    window.clearInterval(settle);
    // The browser's click after the release must still be ignored for a moment.
    window.setTimeout(() => (shelfDragged = false), 400);
    if (!moved && up.type !== "pointercancel") {
      // A click: add the widget at the first free spot; the ghost melts away.
      look("docked");
      addFromShelf(widget);
    } else if (mode === "ghost") {
      // Let go off the island: the ghost shrinks away and nothing is added.
      look("vanish");
    } else {
      // Let go over the area with the real widget: the ghost is already gone.
      look("docked");
    }
    window.setTimeout(() => ghost.remove(), 260);
  };
  // The tilt swings back to upright when the pointer stands still.
  const settle = window.setInterval(() => {
    if (Math.abs(tilt) < 0.2) return;
    tilt *= 0.7;
    draw();
  }, 40);
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
  // Show the ghost under the pointer right now, and pop it to full size on the next frame.
  draw();
  requestAnimationFrame(() => look("hold"));
}


// A click somewhere on the shelf: the X, the check, or a widget icon.
function onShelfClick(event: Event): void {
  // A click that belongs to a drag from the shelf: ignore it.
  if (shelfDragged) return;
  // The button that was pressed (the picture inside can be the click target, so look for the button around it).
  const button = (event.target as Element).closest<HTMLElement>("button");
  if (!button) return;
  // X = back to the old layout, check = keep the new one.
  if (button.dataset.act === "cancel") return stopEditing(false);
  if (button.dataset.act === "save") return stopEditing(true);
  // A widget icon: add that widget.
  const widget = widgetById(button.dataset.widget ?? "");
  if (widget) addFromShelf(widget);
}

// Make one resize handle (a thin strip on an edge of the tile, or the corner). Pressing it starts a resize on that axis (stopPropagation: the press must not also start a tile drag).
function makeHandle(className: string, axis: "x" | "y" | "xy", place: Placement, widget: Widget, tile: HTMLElement): HTMLElement {
  // The strip, with its class (home.css gives it the cursor and the place).
  const handle = document.createElement("div");
  handle.className = className;
  handle.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    startResize(e, place, widget, tile, axis);
  });
  return handle;
}

// Draw everything: the tiles, the shelf, and the width of the island. Also tell every widget whether it is on screen now.
function render(): void {
  // The limits. Every placement is put inside them and inside its own widget's size limits (they change when the island size setting changes).
  const m = metrics();
  for (const place of layout) fit(place, m, limitsOf(place.id));
  // Nothing may lie on top of another widget: pull apart anything that does (for example after the island size setting changed).
  separateAll(layout, m);
  // The island gets the width the widgets need.
  applyWidth();
  // The new tiles, collected here and put into the layer in one go.
  const tiles: HTMLElement[] = [];
  // Walk through the placed widgets (the last one is drawn on top).
  for (const place of layout) {
    // The widget with this id (a widget that no longer exists is skipped).
    const widget = widgetById(place.id);
    if (!widget) continue;
    // The tile.
    const tile = document.createElement("div");
    // Its class, so home.css can style it.
    tile.className = "home-tile";
    // The widget's id as a data-attribute (handy for the CSS and for tests).
    tile.dataset.widget = widget.id;
    // Put the widget's own box into the tile.
    tile.appendChild(boxFor(widget));
    // Its place, its size and the look that fits it (also written on the box, the widget's CSS reads it from there).
    positionTile(tile, place, widget);
    // In edit mode the tile gets a remove button, the resize handles, and can be dragged.
    if (editing) {
      // The red minus button.
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "home-remove";
      remove.setAttribute("aria-label", `Remove ${widget.label}`);
      remove.innerHTML = MINUS_ICON;
      // A click removes the widget. (stopPropagation on pointerdown: the press must not also start a drag.)
      remove.addEventListener("click", () => removeWidget(widget.id));
      remove.addEventListener("pointerdown", (e) => e.stopPropagation());
      tile.appendChild(remove);
      // The three resize handles: the right edge (width), the bottom edge (height) and the corner (both).
      tile.appendChild(makeHandle("home-resize", "x", place, widget, tile));
      tile.appendChild(makeHandle("home-resize-b", "y", place, widget, tile));
      tile.appendChild(makeHandle("home-resize-c", "xy", place, widget, tile));
      // Pressing anywhere else on the tile starts a drag.
      tile.addEventListener("pointerdown", (e) => startDrag(e, place, widget, tile));
    }
    // Collect the tile.
    tiles.push(tile);
  }
  // Replace everything in the layer with the new tiles.
  grid.replaceChildren(...tiles);
  // Tell home.css what is going on: the edit look (dashed outlines, red minus, handles) is on while editing.
  page.dataset.edit = editing ? "on" : "off";
  // A click inside the page must not close the island while editing (tabs.ts looks for this attribute).
  page.toggleAttribute("data-keep-open", editing);
  // The Edit button only shows when not editing.
  editButton.hidden = editing;
  // Tell the whole page (home.css and clickthrough.ts read it) whether the shelf has taken the dock's place. Only while Home is really on screen.
  const shelfOn = editing && homeOn;
  const root = document.documentElement;
  // Only touch the page when the value really changes, so the click-through watcher is woken exactly once per change.
  if ((root.dataset.homeEdit === "on") !== shelfOn) {
    root.dataset.homeEdit = shelfOn ? "on" : "off";
    // The dock changed its size and content: tell clickthrough.ts to look at the dock's box again.
    window.dispatchEvent(new Event("notch-reshaped"));
  }
  // The shelf.
  renderShelf();
  // Tell every built widget: on screen (Home is on and it is placed) or not.
  for (const widget of WIDGETS) {
    // A widget that was never built has nothing running, so it is skipped.
    if (!boxes.has(widget.id)) continue;
    // True only when Home is on screen AND this widget has a place.
    widget.setActive?.(homeOn && layout.some((p) => p.id === widget.id));
  }
}

// The Home tab: its id, its name, its icon (a house, on a 20 x 20 grid) and the functions that build and run its page.
export const homeTab: Tab = {
  // The name for the code.
  id: "home",
  // The name people read.
  label: "Home",
  // The icon: a house outline. "currentColor" means "use the text colour", so the dock can make it white or blue.
  icon: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 9.2 10 3.6l6.5 5.6V16a.9.9 0 0 1-.9.9H12v-4.4H8v4.4H4.4a.9.9 0 0 1-.9-.9z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  // Builds the page once, at start.
  build: () => {
    // The page box.
    page = document.createElement("div");
    // Its class, so home.css can style it.
    page.className = "home";
    // The parts: a stage (the widget area; the tile layer lies exactly over it), and the Edit button at the top right.
    page.innerHTML = `
      <div class="home-stage">
        <div class="home-grid"></div>
      </div>
      <div class="home-bar">
        <button type="button" class="home-btn" data-act="edit">Edit</button>
      </div>`;
    // Find the parts and remember them.
    grid = find(".home-grid");
    editButton = find('[data-act="edit"]');
    // The Edit button starts edit mode.
    editButton.addEventListener("click", startEditing);
    // Load the saved layout (or the default one) and draw it.
    layout = loadLayout(WIDGETS, metrics());
    render();
    // Give the page back to tabs.ts.
    return page;
  },
  // Called by tabs.ts: true = Home is on screen, false = it is not. When it goes away, edit mode ends and the changes are thrown away (so edit mode never stays on by accident, and a half-done edit is never saved without the check).
  setActive: (on) => {
    // Remember it.
    homeOn = on;
    // Not built yet: nothing to update.
    if (!grid) return;
    // Leaving Home (or closing the island) while editing: back to the saved layout.
    if (!on && editing) {
      if (snapshot) layout = snapshot;
      snapshot = null;
      editing = false;
    }
    // Draw again, which also tells the widgets and gives the island the right width (the normal width when another tab is chosen).
    render();
  },
};

// layout.ts: WHERE each widget sits on the Home page and HOW BIG it is. There is NO grid any more: every widget has its own free place (x, y) and its own free size (w, h), all in pixels, measured from the top-left corner of the Home page. The layout is saved in the browser storage, so it is the same next start.

// Bring in the widget types: the Widget itself, the size names and the helper that finds one size of a widget.
import { SIZE_IDS, sizeOf, type SizeId, type Widget } from "./widgets";

// How many "normal" columns the open island shows (the normal island is 4 columns wide). It is only used to work out the reference sizes below, and to know how wide Home may grow.
export const MIN_COLS = 4;
// The widest Home may become, counted in the same columns (the island can grow up to this).
export const MAX_COLS = 12;
// The space between two columns / rows of the reference sizes, in pixels (the same space the widgets had when there was a grid).
export const GAP = 10;
// The smallest a widget may be made, in pixels (so it never disappears).
export const MIN_W = 50;
export const MIN_H = 40;

// One placed widget: which widget, its top-left corner (x, y) and its size (w, h), all in pixels.
export type Placement = { id: string; x: number; y: number; w: number; h: number };

// The numbers the page measures and hands in: the width and height of one reference cell, and the biggest width and height a widget may use. (Reference cells are only used for the "natural" size of a widget; nothing snaps to them.)
export type Metrics = { cellW: number; cellH: number; maxW: number; maxH: number };

// The name under which the layout is saved in the browser storage.
const KEY = "islet-home-layout";

// Widgets that were merged (2026-12-11): the OLD saved id on the left becomes the NEW widget on the right. The two clocks are one Clock now and the Date is the small form of the Calendar. When an old layout had two of them, only the first one is kept (a widget may only be placed once).
const OLD_IDS: Record<string, string> = { "clock-analog": "clock", "clock-digital": "clock", date: "calendar" };

// Keep a number between a low and a high value. When high is smaller than low (a tiny page), low wins.
function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

// The natural size of one of a widget's three looks, in pixels: its columns and rows (from the widget file) times the reference cell, plus the gaps between them.
export function footprint(widget: Widget, size: SizeId, m: Metrics): { w: number; h: number } {
  // The widget's columns and rows for this size.
  const s = sizeOf(widget, size);
  // Width and height, rounded to whole pixels.
  return { w: Math.round(s.cols * m.cellW + (s.cols - 1) * GAP), h: Math.round(s.rows * m.cellH + (s.rows - 1) * GAP) };
}

// Which of the widget's three looks (small, medium, big) fits a box of this width and height best? Only looks that really FIT are allowed: the box must be at least 70 percent of the look's natural width AND height (so the medium month calendar or the music cover + names never get squeezed into a one-column tile); the small look is always allowed. Of the allowed looks, the one whose natural size is NEAREST wins (the distance is measured in ratios, so "twice as wide" is as far as "half as wide"). This is how a widget changes its look by itself when it is made smaller or bigger.
export function lookFor(widget: Widget, w: number, h: number, m: Metrics): SizeId {
  // Start with the small look as the answer (it is always allowed).
  let best: SizeId = "small";
  let bestScore = Infinity;
  for (const id of SIZE_IDS) {
    // The natural size of this look.
    const ref = footprint(widget, id, m);
    // Too cramped for this look (less than 70 percent of its width or height)? Skip it, except the small look.
    if (id !== "small" && (w < ref.w * 0.7 || h < ref.h * 0.7)) continue;
    // How far the box is from it: the width ratio and the height ratio, as distances on a log scale.
    const score = Math.abs(Math.log(w / ref.w)) + Math.abs(Math.log(h / ref.h));
    // Closer than the best so far: take it (the first one wins a tie).
    if (score < bestScore) {
      bestScore = score;
      best = id;
    }
  }
  return best;
}

// The smallest and the biggest size one widget may have, in pixels (made from the widget's own limits by limitsFor).
export type Limits = { minW: number; minH: number; maxW: number; maxH: number };

// Turn a widget's limits (counted in reference cells) into pixels, with the same maths as footprint(). The result is also kept inside the global minimum (MIN_W, MIN_H) and inside the Home area (m.maxW, m.maxH), so a widget can never be told to be bigger than the page.
export function limitsFor(widget: Widget, m: Metrics): Limits {
  // The widget's limits in cells.
  const cells = widget.limits;
  // N cells (a fraction is fine) in pixels: N cells plus the gaps between them.
  const span = (n: number, cell: number): number => Math.round(n * cell + (n - 1) * GAP);
  return {
    minW: Math.max(MIN_W, span(cells.minCols, m.cellW)),
    minH: Math.max(MIN_H, span(cells.minRows, m.cellH)),
    maxW: Math.min(m.maxW, span(cells.maxCols, m.cellW)),
    maxH: Math.min(m.maxH, span(cells.maxRows, m.cellH)),
  };
}

// Put a placement inside the allowed area: not smaller than the minimum, not bigger than the maximum (the widget's own limits when they are given, else the global ones), and with its whole box inside the area. Whole pixels only, so edges never land between two screen dots. It changes the placement itself.
export function fit(p: Placement, m: Metrics, lim?: Limits): void {
  // The limits to use: the widget's own, or the global minimum and the whole area.
  const minW = lim?.minW ?? MIN_W;
  const minH = lim?.minH ?? MIN_H;
  const maxW = Math.min(lim?.maxW ?? m.maxW, m.maxW);
  const maxH = Math.min(lim?.maxH ?? m.maxH, m.maxH);
  // Size first (the position limits depend on it). When a minimum is bigger than a maximum (a tiny page) the minimum wins.
  p.w = Math.max(minW, Math.min(maxW, Math.round(p.w)));
  p.h = Math.max(minH, Math.min(maxH, Math.round(p.h)));
  // Then the position: the left / top edge is at 0 or more, the right / bottom edge is inside the area.
  p.x = clamp(Math.round(p.x), 0, m.maxW - p.w);
  p.y = clamp(Math.round(p.y), 0, m.maxH - p.h);
}

// Do two boxes cover some of the same space?
export function overlaps(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  // Two rectangles overlap when each starts before the other one ends, both sideways and up-down.
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

// One try at pushing the other widgets away from the "active" one (the one the user is dragging or resizing; it never moves here). bias says which way the pushed ones go: "auto" = each one goes to the side it is already more on (its centre is left or right of the active centre), "right" = all go right, "left" = all go left. A pushed widget moves ONLY sideways, just far enough to leave one gap between it and the one that pushed it; then it pushes ITS neighbours the same way (a chain). Gives back false when something would have to leave the allowed area (or the chain never ends). It changes the list it is given, so only hand it a copy.
function pushOnce(list: Placement[], activeId: string, m: Metrics, bias: "auto" | "right" | "left"): boolean {
  // The widget that stays where it is.
  const active = list.find((p) => p.id === activeId);
  // No such widget: nothing to push.
  if (!active) return true;
  // The widgets that must still be checked for neighbours: first the active one (direction 0 = "choose per neighbour"), then every widget that was pushed (with the direction it was pushed).
  const queue: Array<{ box: Placement; dir: number }> = [{ box: active, dir: 0 }];
  // A safety counter, so a mistake can never loop forever.
  let pushes = 0;
  while (queue.length > 0) {
    // Take the next widget that may have neighbours on top of it.
    const { box, dir } = queue.shift() as { box: Placement; dir: number };
    for (const other of list) {
      // A widget does not push itself, and the active widget is never pushed.
      if (other === box || other === active) continue;
      // Only widgets that really cover some of the same space are pushed.
      if (!overlaps(box, other)) continue;
      // Too many pushes: give up.
      if (++pushes > 200) return false;
      // The direction: the one the chain already has, or (for a neighbour of the active widget) the side it is already more on. When the neighbour sits in the SAME column as the active widget (one above the other, their centres almost equal), there is no "more on" side, so it goes to the side that has more free room.
      let way = dir;
      if (way === 0) {
        if (bias === "right") way = 1;
        else if (bias === "left") way = -1;
        else {
          // How far the neighbour's centre is right (+) or left (-) of the active widget's centre.
          const shift = other.x + other.w / 2 - (box.x + box.w / 2);
          // Almost the same centre: choose by free room (right room = space between the active's right edge and the wall; left room = the active's left edge).
          if (Math.abs(shift) <= GAP) way = m.maxW - (box.x + box.w) >= box.x ? 1 : -1;
          else way = shift > 0 ? 1 : -1;
        }
      }
      // Move it sideways until it sits one gap away from the widget that pushed it.
      other.x = way > 0 ? box.x + box.w + GAP : box.x - other.w - GAP;
      // It left the allowed area (past the left wall or past the widest Home): this try fails.
      if (other.x < 0 || other.x + other.w > m.maxW) return false;
      // It may now cover ITS neighbours, so it must be checked too.
      queue.push({ box: other, dir: way });
    }
  }
  // Everything is apart.
  return true;
}

// Push every widget that covers the active one (and the ones those then cover) out of the way, sideways. Three tries are made ("auto", everything right, everything left) and the one that WORKS and costs the least wins: the cost is how many pixels all widgets moved together, plus how much wider the whole Home became. So a widget goes left or right depending on the situation (the side that needs the least shifting). On a tie "auto" wins. Returns true and moves the widgets in the list (only their x changes); returns false and leaves the list exactly as it was when no way worked.
export function pushApart(list: Placement[], activeId: string, m: Metrics): boolean {
  // The best working try so far (its list and its cost).
  let best: Placement[] | null = null;
  let bestCost = Infinity;
  // The width the widgets use now (a try that makes Home wider pays for that).
  const widthBefore = usedWidth(list);
  for (const bias of ["auto", "right", "left"] as const) {
    // Work on a copy, so a failed try leaves nothing half moved.
    const trial = list.map((p) => ({ ...p }));
    // This way does not work: try the next one.
    if (!pushOnce(trial, activeId, m, bias)) continue;
    // The cost: all sideways distances added, plus the extra width.
    let cost = Math.max(0, usedWidth(trial) - widthBefore);
    list.forEach((p, i) => {
      cost += Math.abs(trial[i].x - p.x);
    });
    // Cheaper than the best so far: keep it (a tie keeps the earlier one).
    if (cost < bestCost) {
      best = trial;
      bestCost = cost;
    }
  }
  // Nothing worked.
  if (!best) return false;
  // Take over the new x of every widget (the list keeps the same objects, other code holds them).
  const winner = best;
  list.forEach((p, i) => {
    p.x = winner[i].x;
  });
  return true;
}

// Make a whole layout free of overlaps (used for a saved layout that was made when overlap was still allowed): every widget in turn is treated as the active one. A widget that cannot be separated is left where it is.
export function separateAll(list: Placement[], m: Metrics): void {
  for (const p of [...list]) pushApart(list, p.id, m);
}

// How many pixels the placed widgets use from the left: the right edge of the rightmost one. 0 when nothing is placed.
export function usedWidth(list: Placement[]): number {
  // Start with nothing used, then keep the biggest right edge.
  let used = 0;
  for (const place of list) used = Math.max(used, place.x + place.w);
  return used;
}

// The layout used the first time (and when the saved one is broken): the clock (analog face) on the left and the calendar (the month) on the right, both medium size.
export function defaultLayout(catalog: Widget[], m: Metrics): Placement[] {
  // One step from a column to the next, and from a row to the next.
  const stepX = m.cellW + GAP;
  const stepY = m.cellH + GAP;
  // The wanted spots: widget id, column, row (in reference cells).
  const wanted: Array<[string, number, number]> = [
    ["clock", 0, 0],
    ["calendar", 2, 0],
  ];
  const list: Placement[] = [];
  for (const [id, col, row] of wanted) {
    // Skip a widget that does not exist (should not happen).
    const widget = catalog.find((w) => w.id === id);
    if (!widget) continue;
    // Its medium size, at its spot.
    const { w, h } = footprint(widget, "medium", m);
    const place: Placement = { id, x: col * stepX, y: row * stepY, w, h };
    fit(place, m, limitsFor(widget, m));
    list.push(place);
  }
  return list;
}

// Read the saved layout. Nothing saved or unreadable = the default. A saved list is checked widget by widget (known id, no duplicate, real numbers) and bad entries are dropped, so a broken file can never break Home. An entry from the old GRID version (col, row and a size name) is turned into pixels, so nobody loses their layout. An empty saved list is allowed (the user removed everything).
export function loadLayout(catalog: Widget[], m: Metrics): Placement[] {
  try {
    // The saved text, if any.
    const text = localStorage.getItem(KEY);
    // Nothing saved yet: the default.
    if (text === null) return defaultLayout(catalog, m);
    // Turn the text back into data.
    const data: unknown = JSON.parse(text);
    // Not a list: the default.
    if (!Array.isArray(data)) return defaultLayout(catalog, m);
    // Build the good list one entry at a time.
    const good: Placement[] = [];
    for (const item of data) {
      // Each entry must be an object with an id.
      const p = item as Record<string, unknown> | null;
      if (!p || typeof p.id !== "string") continue;
      // An old id is turned into the widget that replaced it.
      const id: string = OLD_IDS[p.id] ?? p.id;
      // The widget must exist, and may only be placed once.
      const widget = catalog.find((w) => w.id === id);
      if (!widget || good.some((g) => g.id === id)) continue;
      let place: Placement | null = null;
      if ([p.x, p.y, p.w, p.h].every((n) => typeof n === "number" && Number.isFinite(n))) {
        // The new format: pixels.
        place = { id, x: p.x as number, y: p.y as number, w: p.w as number, h: p.h as number };
      } else if (Number.isInteger(p.col) && Number.isInteger(p.row)) {
        // The old grid format: column, row and a size name (no name = medium, as it was then). The pixel spot is the same spot the grid had.
        const size: SizeId = SIZE_IDS.includes(p.size as SizeId) ? (p.size as SizeId) : "medium";
        const { w, h } = footprint(widget, size, m);
        place = { id, x: (p.col as number) * (m.cellW + GAP), y: (p.row as number) * (m.cellH + GAP), w, h };
      }
      // Not readable in either format: drop it.
      if (!place) continue;
      // Put it inside the allowed area and this widget's own size limits, and keep it.
      fit(place, m, limitsFor(widget, m));
      good.push(place);
    }
    // A layout saved while overlap was still allowed is pulled apart now (sideways pushing), so nothing ever lies on top of another widget.
    separateAll(good, m);
    // The checked list.
    return good;
  } catch {
    // Storage blocked or the text is broken: the default.
    return defaultLayout(catalog, m);
  }
}

// Save the layout. A failure (storage full or blocked) is ignored: the layout still works for this run.
export function saveLayout(list: Placement[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Nothing to do.
  }
}

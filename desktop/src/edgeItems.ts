// edgeItems.ts: WHAT IS ON the edge docks. Settings > Edge docks writes these lists, the docks (edgedock.ts) and the preview (edgePreview.ts) read them.

// The two sides.
export type Side = "left" | "right";
// One button: a built-in island function (right dock) or an app / folder / link (left dock).
export type Item = { kind: "clipboard" } | { kind: "shazam" } | { kind: "record" } | { kind: "app"; target: string; label: string };
// The island functions, with their names, in the order they are offered.
export const BUILTIN: { value: "clipboard" | "shazam" | "record"; label: string }[] = [
  { value: "clipboard", label: "Clipboard" },
  { value: "shazam", label: "Shazam" },
  { value: "record", label: "Record" },
];
// The most buttons one dock holds.
export const MAX_ITEMS = 12;

// The key in the browser storage for one side (the backup file keeps these).
export const storageKey = (side: Side): string => `islet-edge-${side}`;

// A short name for an app, folder or link: the file name without its ending, or the site name.
export function nameOf(target: string): string {
  // A web link: the site name.
  const site = target.match(/^https?:\/\/(?:www\.)?([^/]+)/i);
  if (site) return site[1];
  // A path: the last part, without its ending.
  const name = target.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? target;
  return name.replace(/\.[^.]*$/, "") || name;
}

// The name of one item.
export function labelOf(item: Item): string {
  return item.kind === "app" ? item.label : BUILTIN.find((b) => b.value === item.kind)!.label;
}

// The list a side starts with: no apps on the left, the three functions on the right.
function defaultItems(side: Side): Item[] {
  return side === "right" ? BUILTIN.map((b) => ({ kind: b.value })) : [];
}

// Read the saved list of a side. Anything wrong with it = the default list.
export function loadItems(side: Side): Item[] {
  try {
    const text = localStorage.getItem(storageKey(side));
    // Nothing saved yet.
    if (text === null) return defaultItems(side);
    const data: unknown = JSON.parse(text);
    if (!Array.isArray(data)) return defaultItems(side);
    const items: Item[] = [];
    for (const entry of data) {
      if (typeof entry !== "object" || entry === null) continue;
      const { kind, target, label } = entry as { kind?: unknown; target?: unknown; label?: unknown };
      // The RIGHT dock only keeps island functions, the LEFT dock only keeps apps.
      if (side === "right" && (kind === "clipboard" || kind === "shazam" || kind === "record")) items.push({ kind });
      else if (side === "left" && kind === "app" && typeof target === "string" && target) items.push({ kind, target, label: typeof label === "string" && label ? label : nameOf(target) });
    }
    return items.slice(0, MAX_ITEMS);
  } catch {
    return defaultItems(side);
  }
}

// Save a side from plain words: a function name on the right, a path or link on the left.
export function saveValues(side: Side, values: string[]): void {
  const items: Item[] = values.map((value) => (side === "right" ? { kind: value as "clipboard" | "shazam" | "record" } : { kind: "app", target: value, label: nameOf(value) }));
  try {
    localStorage.setItem(storageKey(side), JSON.stringify(items));
  } catch {
    // Not saved this time.
  }
}

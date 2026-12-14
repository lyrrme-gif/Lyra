// widgets.ts: what a HOME WIDGET is. The Home tab (home.ts) shows a grid of widgets; every widget lives in its own file and only says what it is (this type). It is the same idea as a tab, one level down.

// The three size NAMES every widget has. "small" is the least room, "big" the most.
export type SizeId = "small" | "medium" | "big";

// All size names in order (small to big). The size button and the "Add widget" list walk through this list.
export const SIZE_IDS: SizeId[] = ["small", "medium", "big"];

// The name people read for each size (shown in the "Add widget" list).
export const SIZE_LABELS: Record<SizeId, string> = { small: "Small", medium: "Medium", big: "Big" };

// One size of a widget: how many grid columns and rows it covers. (The Home grid always has 2 rows; the number of columns grows with the widgets.)
export type WidgetSize = { id: SizeId; cols: number; rows: number };

// The smallest and the biggest a widget may be made by hand, counted in reference cells (the same cells the three sizes use; a number with a fraction, like 1.5, is allowed). The Home page turns these into pixels (limitsFor in layout.ts) and never lets a resize, a drag or a saved layout go outside them.
export type SizeLimits = { minCols: number; minRows: number; maxCols: number; maxRows: number };

// A widget: a name for the code, a name for people, its three sizes, its size limits, a function that builds its box once, and an optional switch that says "you are on screen now" or "you are not".
export type Widget = {
  // A short name for the code, for example "clock". It must be different for every widget.
  id: string;
  // The name people read (shown in the settings later).
  label: string;
  // Its three sizes: small, medium, big (in this order). The widget's own CSS reads the chosen size from the attribute data-size on its box (home.ts writes it), so one box can look different in each size.
  sizes: [WidgetSize, WidgetSize, WidgetSize];
  // The smallest and the biggest this widget may be (see SizeLimits). Every widget has its own.
  limits: SizeLimits;
  // Builds the box of this widget. It is called once, at start.
  build: () => HTMLElement;
  // Optional. Called with true when the Home tab is on screen (the island is open AND Home is chosen) and with false when it is not. A widget uses it to stop its own work (timers, animations) while nobody sees it.
  setActive?: (on: boolean) => void;
};

// Find one size of a widget by its name. An unknown name gives the medium size (so an old or broken saved layout still works).
export function sizeOf(widget: Widget, id: SizeId | string): WidgetSize {
  // Look for the size with this name; the middle one is the fallback.
  return widget.sizes.find((size) => size.id === id) ?? widget.sizes[1];
}

// activities.ts: the ACTIVITY MANAGER. An "activity" is a pop-up that takes the island for a moment: the volume bar, a notification, a download ... Each kind of activity lives in its OWN file with its OWN box (element) and tells this manager about itself. The manager is the only one that decides WHO gets the island, for how long, and how big the island is while it shows. Activities never call each other, so adding a new one never touches an old one.

// Bring in the island's state, to know if it is open (an open island has no room for pop-ups).
import { state } from "./state";
// Bring in setActivitySize: it makes the island glide to the size of the pop-up (and back when it is over).
import { setActivitySize } from "./notch";
// Bring in the side pills: the small pills beside the main pill (sidepills.ts draws them, we only say which ones should exist).
import { initSidePills, setSidePills } from "./sidepills";

// The size of the island while an activity shows, in pixels.
export type ActivitySize = { width: number; height: number };

// Everything the manager must know about ONE kind of activity. Each activity file fills this in about itself, so the manager never needs a list of names or priorities.
export type ActivityDef = {
  // Its unique name, for example "volume". showActivity and endActivity use it.
  id: string;
  // Who wins when two activities want the island at the same time: the bigger number wins. At the same number the newest one wins. It can be a FUNCTION, so the number follows the situation (a recording beats a timer, a timer in its last minute beats music ...); the activity calls updateActivity when the answer may have changed.
  priority: number | (() => number);
  // What happens when a stronger activity takes the island. true = this one waits its turn and comes back (a notification). false = it is dropped for good (a volume bar would be out of date by then).
  waits: boolean;
  // How long it stays on screen, in milliseconds, once it owns the island. null = until endActivity is called (a download that is still running).
  ms: number | null;
  // Its own box, with its content. The manager puts it inside the island and shows or hides it.
  element: HTMLElement;
  // The size the island needs for it. It is asked again every time something changes, so it may depend on the content.
  size: () => ActivitySize;
  // Optional: the SMALL form of this activity. While another activity owns the island, this one is shown as a SIDE PILL beside it (the box and the width of the pill). An activity with a small form always waits (it is never dropped), and it can be picked by a click on its side pill. An activity without one behaves as before and always wins over the ones that have one.
  side?: { element: HTMLElement; width: () => number; height?: () => number; tap?: (x: number, y: number) => boolean };
  // Optional: called when this activity ENDS (its time ran out, or endActivity was called). An activity that keeps a queue (notifications) uses it to show its next item. It is not called when the activity is only dropped because something stronger took the island.
  onEnd?: () => void;
};

// One activity that is alive right now (showing or waiting).
type Live = {
  // What kind of activity it is.
  def: ActivityDef;
  // A counter that grows with every showActivity call: a bigger number = shown more recently. It breaks ties between equal priorities.
  stamp: number;
  // How many milliseconds it still has to stay on screen. null = no limit.
  remaining: number | null;
  // The time (performance.now) when its timer started, to work out what is left when it is paused.
  startedAt: number;
  // The browser's number for its waiting timer, so we can cancel it. undefined = no timer is running.
  timer: number | undefined;
};

// Every kind of activity that was registered, by its name.
const defs = new Map<string, ActivityDef>();
// Every activity that is alive right now, by its name.
const live = new Map<string, Live>();
// The name of the activity that owns the island now, or null when the island is free.
let ownerId: string | null = null;
// The counter behind "stamp".
let counter = 0;
// The activity the person chose by clicking its side pill, or null. A pinned activity beats the others that have a small form until it ends.
let pinnedId: string | null = null;

// Find the island's box, where every activity box is placed.
function island(): HTMLElement {
  // Look it up by its id (see index.html).
  const box = document.querySelector<HTMLElement>("#notch");
  // If it is missing, index.html is wrong, so stop with a clear message.
  if (!box) throw new Error("Box #notch not found in index.html");
  // Give it back.
  return box;
}

// Stop the timer of an activity and remember how much time it still has. A timer that is not running stays as it is.
function pause(item: Live): void {
  // No timer running: nothing to pause.
  if (item.timer === undefined) return;
  // Cancel the waiting timer.
  window.clearTimeout(item.timer);
  // Forget its number.
  item.timer = undefined;
  // Take the time that already passed off what was left (never below 0).
  if (item.remaining !== null) item.remaining = Math.max(0, item.remaining - (performance.now() - item.startedAt));
}

// Start the timer of an activity: when the time is over it ends. Does nothing if it has no limit or its timer already runs.
function arm(item: Live): void {
  // No limit, or a timer is already running: nothing to do.
  if (item.remaining === null || item.timer !== undefined) return;
  // Remember when the timer started.
  item.startedAt = performance.now();
  // When the time is over, end this activity.
  item.timer = window.setTimeout(() => endActivity(item.def.id), item.remaining);
}

// Remove an activity for good: cancel its timer and forget it.
function drop(item: Live): void {
  // Cancel the timer (a missing one does nothing).
  window.clearTimeout(item.timer);
  // Forget it.
  live.delete(item.def.id);
  // If it was the one the person had chosen, the choice is over.
  if (pinnedId === item.def.id) pinnedId = null;
}

// The priority number of an activity right now (its own function is asked each time, so it follows the situation).
function prio(item: Live): number {
  // A function: ask it. A plain number: use it.
  const p = item.def.priority;
  return typeof p === "function" ? p() : p;
}

// How strong an activity is right now. One WITHOUT a small form is always stronger (1000 + priority), as before. One WITH a small form uses its priority, plus 500 when the person pinned it by clicking its side pill.
function rank(item: Live): number {
  // No small form: always above the ones that have one.
  if (!item.def.side) return 1000 + prio(item);
  // Small form: its own priority, and the pin on top.
  return (item.def.id === pinnedId ? 500 : 0) + prio(item);
}

// Choose the activity that should own the island: the highest priority, and the newest one when priorities are equal. Returns undefined when nothing is alive.
function pickBest(): Live | undefined {
  // The best one found so far.
  let best: Live | undefined;
  // Look at every activity that is alive.
  for (const item of live.values()) {
    // Take it if there is no best yet, or if it has a higher priority, or the same priority but is newer.
    if (!best || rank(item) > rank(best) || (rank(item) === rank(best) && item.stamp > best.stamp)) best = item;
  }
  // Give the winner back.
  return best;
}

// Make the island match the activities: the ONE function that does it, called after every change (show, end, update, the island opening or closing).
function render(): void {
  // An open island has no room for pop-ups.
  const open = state.mode === "open";
  // Drop the ones that do not wait when the island is open (they would be out of date when it closes).
  if (open) for (const item of [...live.values()]) if (!item.def.waits && !item.def.side) drop(item);
  // Choose the winner. None while the island is open.
  const best = open ? undefined : pickBest();
  // A stronger activity took the island: drop every other one that does not wait (the ones that wait stay alive and come back later).
  if (best) for (const item of [...live.values()]) if (item !== best && !item.def.waits && !item.def.side) drop(item);
  // The name of the winner, or null if there is none.
  const newId = best ? best.def.id : null;
  // The owner changed.
  if (newId !== ownerId) {
    // The old owner (if it is still alive) stops its timer and keeps what is left.
    const old = ownerId ? live.get(ownerId) : undefined;
    // Pause it.
    if (old) pause(old);
    // Hide the old owner's box (it works even when the old owner was dropped, because defs still knows it).
    if (ownerId) defs.get(ownerId)?.element.classList.remove("on");
    // Remember the new owner.
    ownerId = newId;
  }
  // The box of the island.
  const box = island();
  // There is a winner.
  if (best) {
    // Ask it for the size it needs now.
    const size = best.def.size();
    // Give its box exactly that size, so its content never squeezes while the island glides (the island cuts off what sticks out).
    best.def.element.style.width = `${size.width}px`;
    best.def.element.style.height = `${size.height}px`;
    // Also write the width as a CSS variable: style.css uses it to centre the box with plain layout maths (no transform), so the box does not jitter while the island glides.
    best.def.element.style.setProperty("--activity-w", `${size.width}px`);
    // Show its box.
    best.def.element.classList.add("on");
    // Write its name on the island, so style.css can hide the idle row.
    box.dataset.activity = best.def.id;
    // Make the island glide to its size.
    setActivitySize(size);
    // Start its timer (nothing happens if it already runs).
    arm(best);
  } else {
    // Nobody: remove the name from the island, so the idle row comes back.
    delete box.dataset.activity;
    // Make the island glide back to its own size.
    setActivitySize(null);
  }
  // The side pills: every other living activity that has a small form (the strongest first, no limit: they line up right, left, right, left ...). None while the island is open or free.
  const others = best ? [...live.values()].filter((item) => item !== best && item.def.side).sort((a, b) => rank(b) - rank(a) || b.stamp - a.stamp) : [];
  // A side pill's time keeps running while it waits beside the main pill (a 'No match' or a song chip must not stay for ever). Only the main pill's timer used to run, so a timed side pill never ended. arm() does nothing for ones with no limit or a timer that already runs.
  for (const item of others) arm(item);
  // Hand them to the side pills layer.
  setSidePills(others.map((item) => ({ id: item.def.id, element: item.def.side!.element, width: item.def.side!.width(), height: item.def.side!.height?.(), tap: item.def.side!.tap })));
}

// Tell the manager about a kind of activity. Every activity file calls this ONCE when it loads.
export function registerActivity(def: ActivityDef): void {
  // Two activities with the same name would fight, so refuse it.
  if (defs.has(def.id)) throw new Error(`Activity "${def.id}" is registered twice`);
  // Remember it.
  defs.set(def.id, def);
  // Mark its box as an activity box (style.css hides it until it is shown).
  def.element.classList.add("activity");
  // Put the box inside the island.
  island().append(def.element);
}

// Show an activity (or show it again: a new volume value replaces the old one in place, it does not restart the island). ms overrides how long it stays (null = until endActivity). Example: showActivity("volume").
export function showActivity(id: string, ms?: number | null): void {
  // Find what kind of activity this is.
  const def = defs.get(id);
  // An unknown name is a mistake in the code, so say so clearly.
  if (!def) throw new Error(`Activity "${id}" is not registered`);
  // The time it should stay: the given one, or its own default.
  const duration = ms === undefined ? def.ms : ms;
  // The activity may be alive already (shown again).
  let item = live.get(id);
  // If it is new, create its record.
  if (!item) {
    // Create the record (no timer yet).
    item = { def, stamp: 0, remaining: duration, startedAt: 0, timer: undefined };
    // Remember it.
    live.set(id, item);
  }
  // It is the newest now.
  item.stamp = ++counter;
  // Give it its full time again.
  item.remaining = duration;
  // Cancel the old timer, so render starts a fresh one if this activity owns the island.
  window.clearTimeout(item.timer);
  // Forget the old timer number.
  item.timer = undefined;
  // Update the island.
  render();
}

// End an activity now (its time is over, or the thing it showed is finished). Does nothing if it is not alive.
export function endActivity(id: string): void {
  // Find it among the living ones.
  const item = live.get(id);
  // Not alive: nothing to end.
  if (!item) return;
  // Remove it.
  drop(item);
  // Tell the activity it ended (a queue shows its next item here; it may call showActivity again).
  item.def.onEnd?.();
  // Update the island: the next activity (if any) takes over, or the island is free.
  render();
}

// Tell the manager that an activity's size changed (for example its text got longer). Does nothing if it is not alive.
export function updateActivity(id: string): void {
  // Only a living activity has a size on the island.
  if (live.has(id)) render();
}

// The person clicked a side pill: that activity becomes the main one, and the old main one becomes a side pill (it has a small form too, so it is not lost). Does nothing if the activity is not alive.
export function pinActivity(id: string): void {
  // Only a living activity can be chosen.
  const item = live.get(id);
  if (!item) return;
  // Remember the choice, and make it the newest.
  pinnedId = id;
  item.stamp = ++counter;
  // Update the island.
  render();
}

// Is this activity the one that owns the island (the main pill) right now? An activity with two forms uses it to know which form to fill.
export function isMainActivity(id: string): boolean {
  return ownerId === id;
}

// Start the manager. main.ts calls this once. From now on the island opening or closing updates the pop-ups (an open island hides them).
export function initActivities(): void {
  // notch.ts sends this message whenever the island's mode changes.
  window.addEventListener("notch-mode-changed", render);
  // Start the side pills; a click on one pins that activity.
  initSidePills(pinActivity);
}

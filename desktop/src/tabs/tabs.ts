// tabs.ts: the tab system. A tab is one page inside the OPEN island (Home, Timer, Clipboard ...). This file keeps the list of tabs, builds the dock (the capsule of icons under the island), and shows the chosen tab. Each tab lives in its own file and only says what it is (see the Tab type).
//
// The dock (task 100, from the user's picture):
//   - a small capsule with HOME and CLIPBOARD always in it, and a GRID button at the end,
//   - the chosen item sits on a lighter pill that slides to it; an item can carry a small number badge (the Clipboard shows how many cards it holds),
//   - the grid button UNFOLDS the capsule: the other tabs slide out next to the grid button, and the grid turns into a cross. Choosing one of them folds the capsule again, and the grid button then shows the icon of the tab you are on (in white, on the pill), so you always see where you are.

// (The look of the tab area and the dock is in src/tabs/tabs.css, loaded by a link in index.html. The capsule itself is drawn by glass.ts in the Glass and Frost themes.)
// Bring in the island's state: it remembers the mode (open / closed ...) and which tab is chosen.
import { state } from "../state";

// What a tab is: a name for the code, a name for people, an icon, a function that builds its page once, and an optional switch that says "you are on screen now" or "you are not".
export type Tab = {
  // A short name for the code, for example "home". It must be different for every tab.
  id: string;
  // The name people read (shown as a tooltip on the dock icon).
  label: string;
  // The icon, as the text of an SVG picture on a 20 x 20 grid.
  icon: string;
  // Builds the page of this tab. It is called once, at start.
  build: () => HTMLElement;
  // Optional. Called with true when this tab is on screen (the island is open AND this tab is chosen) and with false when it is not. A tab uses it to stop its own work (timers, animations) while nobody sees it.
  setActive?: (on: boolean) => void;
};

// The tabs that always stay in the capsule, in this order. All the other tabs hide behind the grid button.
const PINNED = ["home", "clipboard"];

// The grid picture (four rounded squares) of the "more" button, on the same 20 x 20 grid as the tab icons.
const GRID_ICON =
  '<svg viewBox="0 0 20 20" fill="currentColor"><rect x="3.2" y="3.2" width="5.6" height="5.6" rx="1.7"/><rect x="11.2" y="3.2" width="5.6" height="5.6" rx="1.7"/><rect x="3.2" y="11.2" width="5.6" height="5.6" rx="1.7"/><rect x="11.2" y="11.2" width="5.6" height="5.6" rx="1.7"/></svg>';
// The cross the grid button shows while the capsule is unfolded (it means "fold it again").
const CLOSE_ICON = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/></svg>';

// The tabs, in the order of the pages. Filled by initTabs.
let list: Tab[] = [];
// The page of every tab (built once), found by the tab's id.
const views = new Map<string, HTMLElement>();
// The real dock button of every tab, found by the tab's id.
const buttons = new Map<string, HTMLButtonElement>();
// The ids of the tabs that are switched OFF in the settings. Their dock items are hidden and the dock never picks them (see setTabOptions).
const off = new Set<string>();
// Does the island always open on the Home tab? (the setting "Open on Home every time"; setTabOptions fills it)
let homeOnOpen = true;
// Was the island open at the last mode change? It lets the code see the moment the island goes from not open to open.
let wasOpen = false;
// The little numbers on dock items (tab id -> how many). 0 or missing = no badge. Kept here so a number that arrives before the dock is built is not lost.
const badges = new Map<string, number>();
// The parts of the dock that the code moves: the dock box, the lighter pill behind the chosen item, and the grid ("more") button.
let dockEl: HTMLElement | null = null;
let pillEl: HTMLElement | null = null;
let moreBtn: HTMLButtonElement | null = null;
// Is the capsule unfolded (the other tabs are out)?
let unfolded = false;
// Is the pill-follow loop running (see trackPill)?
let tracking = false;
// The time (milliseconds, from performance.now) until which the pill-follow loop keeps running.
let trackEnd = 0;

// Is this tab one of the always-visible ones?
function isPinned(id: string): boolean {
  // Look the id up in the pinned list.
  return PINNED.includes(id);
}

// Tell every tab whether it is on screen right now. A tab is on screen only when the island is open AND it is the chosen tab.
function syncActive(): void {
  // Is the island open? Only then can anyone see a tab.
  const open = state.mode === "open";
  // Walk through the tabs and tell each one (tabs without a setActive are skipped by the "?.").
  for (const tab of list) if (!(open && tab.id === state.tab)) tab.setActive?.(false);
  // Then the one tab that is on screen.
  if (open) list.find((tab) => tab.id === state.tab)?.setActive?.(true);
}

// The button the pill must sit under: the chosen tab's own button, or the grid button when the chosen tab is hidden behind it (capsule folded and the tab is not a pinned one).
function pillTarget(): HTMLElement | null {
  // The chosen tab is out of sight: the grid button stands for it.
  if (!unfolded && !isPinned(state.tab)) return moreBtn;
  // Otherwise its own button.
  return buttons.get(state.tab) ?? null;
}

// Put the lighter pill behind the chosen item (it slides there, the CSS gives it the glide).
function placePill(): void {
  // The button to sit under. Without it (or without the pill) there is nothing to place.
  const target = pillTarget();
  if (!target || !pillEl) return;
  // The pill is exactly as wide as the item and starts at its left edge.
  pillEl.style.width = `${target.offsetWidth}px`;
  pillEl.style.transform = `translateX(${target.offsetLeft}px)`;
}

// Keep the pill glued to its item for a while. Items slide in and out when the capsule folds and unfolds, so their places change every frame for about half a second. (Calling it again just extends the time.)
function trackPill(ms = 600): void {
  // Run until this moment.
  trackEnd = performance.now() + ms;
  // The loop is already running: it will see the new end time by itself.
  if (tracking) return;
  // Mark the loop as running.
  tracking = true;
  // One frame of the loop.
  const tick = (): void => {
    // Put the pill where its item is right now.
    placePill();
    // Time is not over: do it again next frame. Otherwise stop.
    if (performance.now() < trackEnd) requestAnimationFrame(tick);
    else tracking = false;
  };
  // First frame.
  requestAnimationFrame(tick);
}

// Draw the grid button for the current state: a cross while unfolded, the chosen tab's icon (lit) while folded and that tab is hidden behind it, the grid otherwise.
function paintMore(): void {
  // No button yet (before initTabs): nothing to draw.
  if (!moreBtn) return;
  // The chosen tab when it is one of the hidden ones.
  const hidden = list.find((tab) => tab.id === state.tab && !isPinned(tab.id));
  // Which picture, which tooltip, and is it lit?
  let icon = GRID_ICON;
  let title = "More tabs";
  let lit = false;
  if (unfolded) {
    // Unfolded: the cross.
    icon = CLOSE_ICON;
    title = "Close";
  } else if (hidden) {
    // Folded, and you are on a hidden tab: show its icon, lit, so you see where you are.
    icon = hidden.icon;
    title = `${hidden.label} (more tabs)`;
    lit = true;
  }
  // Write the picture, the tooltip and the screen-reader state.
  moreBtn.innerHTML = `<span class="dock-icon">${icon}</span>`;
  moreBtn.title = title;
  moreBtn.setAttribute("aria-label", title);
  moreBtn.setAttribute("aria-expanded", String(unfolded));
  // The CSS lights the button when data-active is "true".
  moreBtn.dataset.active = String(lit);
}

// Fold or unfold the capsule. "open" says which; leave it out to flip.
function setUnfolded(open: boolean = !unfolded): void {
  // Nothing changes: stop.
  if (open === unfolded) return;
  // Remember it.
  unfolded = open;
  // The CSS slides the hidden items in or out by reading data-more on the dock.
  if (dockEl) dockEl.dataset.more = open ? "open" : "closed";
  // The grid button changes its picture.
  paintMore();
  // The pill follows its item while everything slides.
  trackPill();
  // The dock changes size: tell click-through so Rust always knows where the dock takes clicks.
  window.dispatchEvent(new Event("notch-reshaped"));
}

// The icon (SVG text) of a tab, or null when there is no such tab. The shortcut pills use it so they look like the dock.
export function tabIcon(id: string): string | null {
  // Look the tab up in the list.
  return list.find((tab) => tab.id === id)?.icon ?? null;
}

// Show a small number on a tab's dock item (the Clipboard uses it for its cards). 0 removes the badge.
export function setTabBadge(id: string, count: number): void {
  // Remember it (also when the dock is not built yet).
  badges.set(id, count);
  // The dock item of that tab (not built yet: nothing to draw now, initTabs draws every badge).
  const button = buttons.get(id);
  if (!button) return;
  // Draw it.
  paintBadge(button, count);
  // The item got wider or narrower, so the pill and the click rectangle must follow.
  trackPill(400);
  window.dispatchEvent(new Event("notch-reshaped"));
}

// Draw (or remove) the badge inside one dock button.
function paintBadge(button: HTMLButtonElement, count: number): void {
  // The old badge, if there is one.
  button.querySelector(".dock-badge")?.remove();
  // No number: the item goes back to the plain round size.
  if (count <= 0) {
    delete button.dataset.badge;
    return;
  }
  // A number: the item gets wider (the CSS reads data-badge) and shows the number in a small bubble. More than 99 is written 99+.
  button.dataset.badge = "true";
  const bubble = document.createElement("span");
  bubble.className = "dock-badge";
  bubble.textContent = count > 99 ? "99+" : String(count);
  button.append(bubble);
}

// Choose a tab by its id: show its page, light up its dock item, slide the pill, and tell the tabs who is on screen.
export function setTab(id: string): void {
  // An id that is not in the list is a mistake in the code, so say so clearly instead of showing nothing.
  if (!list.some((tab) => tab.id === id)) throw new Error(`setTab: there is no tab called "${id}"`);
  // Remember the choice.
  state.tab = id;
  // Show the chosen page and hide the others (tabs.css shows only the one with data-active="true").
  for (const [tabId, view] of views) view.dataset.active = String(tabId === id);
  // Light up the chosen dock item and dim the others.
  for (const [tabId, button] of buttons) {
    // The look reads data-active.
    button.dataset.active = String(tabId === id);
    // Screen readers read aria-pressed ("this button is on").
    button.setAttribute("aria-pressed", String(tabId === id));
  }
  // The grid button shows the chosen tab when that tab is hidden behind it.
  paintMore();
  // Slide the pill under the chosen item.
  placePill();
  // Tell the tabs who is on screen now.
  syncActive();
}

// A dock button was pressed (mouse or keyboard): choose that tab, then fold the capsule again (the choice is made).
function pick(id: string): void {
  // Choose the tab.
  setTab(id);
  // Fold the capsule (nothing happens when it is already folded).
  setUnfolded(false);
  // The grid button may now stand for the chosen tab, so the pill may need to move there while things slide.
  trackPill();
}

// Build one dock button: only the icon (the name becomes a tooltip).
function makeItem(icon: string, label: string): HTMLButtonElement {
  // A real button, so the keyboard can reach it too.
  const item = document.createElement("button");
  // A plain button (not a form button).
  item.type = "button";
  // The class for the item rules in tabs.css.
  item.className = "dock-item";
  // The icon in its own box.
  item.innerHTML = `<span class="dock-icon">${icon}</span>`;
  // The name is not drawn (icons only, like the reference), but people still get it as a tooltip and a screen reader says it.
  item.title = label;
  item.setAttribute("aria-label", label);
  // Give the item back.
  return item;
}

// Switch tabs on or off and the dock on or off (the Tabs settings). enabledIds = the tabs that stay on. The dock shows only when dockOn is true AND at least two tabs are on (one tab needs no bar to choose from). main.ts calls this once after initTabs and again whenever one of those settings changes.
// homeFirst = true: every time the island opens it shows the Home tab first (the setting "Open on Home every time").
export function setTabOptions(enabledIds: string[], dockOn: boolean, homeFirst = true): void {
  // Remember the choice (it is used when the island opens, see the notch-mode-changed listener below).
  homeOnOpen = homeFirst;
  // Before initTabs there is nothing to switch, so do nothing.
  if (list.length === 0) return;
  // Keep only the ids that really are tabs, in the list's order.
  const keep = list.filter((tab) => enabledIds.includes(tab.id)).map((tab) => tab.id);
  // If nothing is left, the first tab stays on, so there is always one tab to show.
  if (keep.length === 0) keep.push(list[0].id);
  // Forget the old "off" list and make it again from scratch.
  off.clear();
  // Walk through every tab: remember the ones that are off, and hide or show their dock items.
  for (const tab of list) {
    // Is this tab switched off?
    const isOff = !keep.includes(tab.id);
    // Remember it.
    if (isOff) off.add(tab.id);
    // tabs.css hides an item that carries data-off="true".
    buttons.get(tab.id)!.dataset.off = String(isOff);
  }
  // The grid button is only useful when at least one hidden-behind-it tab is on.
  const hasMore = keep.some((id) => !isPinned(id));
  if (moreBtn) moreBtn.dataset.off = String(!hasMore);
  // Nothing left behind the grid: fold the capsule (it would be empty).
  if (!hasMore) setUnfolded(false);
  // The dock bar itself: shown only with the setting on and two or more tabs on. It is written on the page's top element so tabs.css can hide the dock, and clickthrough.ts can stop reporting its rectangle.
  document.documentElement.dataset.dock = dockOn && keep.length > 1 ? "on" : "off";
  // If the chosen tab was switched off, go to the first tab that is on (setTab also puts the pill right). Otherwise only the pill needs a new place, because the items next to it may have moved.
  if (off.has(state.tab)) setTab(keep[0]);
  else {
    paintMore();
    placePill();
  }
  // Tell click-through that the dock may have changed (it watches this message and sends Rust the new dock rectangle).
  window.dispatchEvent(new Event("notch-reshaped"));
}

// Build the tab system. main.ts calls this once with the list of tabs, the area inside the island (where the pages go) and the dock box (where the items go).
export function initTabs(tabs: Tab[], area: HTMLElement, dock: HTMLElement): void {
  // Remember the list and the dock box. The dock starts folded.
  list = tabs;
  dockEl = dock;
  dock.dataset.more = "closed";
  // The lighter pill behind the chosen item (it sits under the items).
  pillEl = document.createElement("div");
  pillEl.className = "dock-pill";
  // The row that holds the items.
  const row = document.createElement("div");
  row.className = "dock-row";
  // Build every page first (in the list's order).
  for (const tab of tabs) {
    // Build the page of the tab and mark it with a class, so the CSS knows it is a tab page.
    const view = tab.build();
    // The class for the tab page rules in tabs.css.
    view.classList.add("tab-view");
    // Put the page into the island's tab area.
    area.appendChild(view);
    // Remember it by its id.
    views.set(tab.id, view);
  }
  // The dock order: the pinned tabs first (in PINNED's order), then all the others.
  const pinned = PINNED.map((id) => tabs.find((tab) => tab.id === id)).filter((tab): tab is Tab => tab !== undefined);
  const others = tabs.filter((tab) => !isPinned(tab.id));
  // Make one button for each.
  for (const tab of [...pinned, ...others]) {
    // The button with the tab's icon.
    const button = makeItem(tab.icon, tab.label);
    // The ones behind the grid button carry data-group="more": tabs.css slides them in and out.
    if (!isPinned(tab.id)) button.dataset.group = "more";
    // A press (mouse or keyboard) chooses the tab and folds the capsule.
    button.addEventListener("click", () => pick(tab.id));
    // Put the button into the row and remember it by its id.
    row.appendChild(button);
    buttons.set(tab.id, button);
    // A badge number that arrived early.
    paintBadge(button, badges.get(tab.id) ?? 0);
  }
  // The grid button at the end of the row: it folds and unfolds the capsule.
  moreBtn = makeItem(GRID_ICON, "More tabs");
  moreBtn.classList.add("dock-more");
  moreBtn.addEventListener("click", () => setUnfolded());
  row.appendChild(moreBtn);
  // Put the parts into the dock: pill first (lowest), then the row of items.
  dock.append(pillEl, row);
  // A click on a button or a field inside the tab area must NOT reach the island, because a click on the island closes it. A click on an empty part still closes it.
  area.addEventListener("click", (event) => {
    // Which thing was clicked.
    const target = event.target as HTMLElement;
    // If it is something you press or type in, keep the island open by stopping the click here.
    if (target.closest("button, input, select, textarea, a, [data-keep-open]")) event.stopPropagation();
  });
  // Choose the tab the state remembers (at the start it is the first one). If that id is unknown, fall back to the first tab.
  setTab(tabs.some((tab) => tab.id === state.tab) ? state.tab : tabs[0].id);
  // When the island opens or closes (notch.ts sends this message from setMode), tell the tabs again who is on screen, fold the capsule when the island is not open (it opens folded next time), and put the pill right (the dock has its real size by then).
  window.addEventListener("notch-mode-changed", () => {
    // Is the island open right now?
    const isOpen = state.mode === "open";
    // It has just gone from not open to open, the setting is on and the Home tab exists and is on: show Home first. Things that open the island FOR a tab (shortcut pills, the edge dock, a file drag) choose their tab AFTER opening, so they still win.
    if (isOpen && !wasOpen && homeOnOpen && list.some((tab) => tab.id === "home") && !off.has("home")) setTab("home");
    // Remember how it is now, for the next change.
    wasOpen = isOpen;
    syncActive();
    if (state.mode !== "open") setUnfolded(false);
    placePill();
  });
}

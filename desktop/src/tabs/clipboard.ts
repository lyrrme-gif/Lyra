// clipboard.ts: the Clipboard tab. A row of cards, newest first (pinned cards first of all): each card is a file you DROPPED on the tab (since 2026-12-12 copies get no card here; they only feed the Copied chip). Click a card = it goes back on the Windows clipboard, so Ctrl+V pastes it anywhere. Small buttons on a card: pin, open, show in Explorer, remove. "Clear" removes every card that is not pinned and not in a folder. You can also DROP files on the tab to keep them here.
// Since task 74 (user, 2026-12-12, from screenshots): chips on top (All / Images / Files / Folders), cards with a coloured header strip (kind + how long ago), and FOLDERS: "New folder" -> pick cards -> "Make folder"; a folder card opens to show its files, and files dropped while a folder is open go into it.
// The engine is Rust (src-tauri/src/clipboard.rs): it watches the clipboard and sends the whole list in the event "clipboard-items". This page only shows the list and sends the button presses back. Folders are only a page-side idea (localStorage): Rust does not know them. The files in a folder are PINNED by this page (so Clear and the item limit never remove them) and unpinned again when they leave the folder.
// Idea from Lyra's Clipboard tab (cards of text and files with copy, open, reveal, remove, clear), made better: pictures, pin, the program a copy came from, "time ago", folders.

// Bring in the Tab type, so the checker knows what a tab must have.
import { setTabBadge, type Tab } from "./tabs";
// invoke = call a Rust command; listen = hear a Rust event.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
// The window's own drag-and-drop hook (Tauri hands us the real file paths of dropped files).
import { getCurrentWebview } from "@tauri-apps/api/webview";
// The ghost chip that follows the mouse while files are dragged over the tab (all its looks and swinging live in clipboardGhost.ts).
import { ghostFollow, ghostHide, ghostSettle, setGhostFiles } from "./clipboardGhost";

// One card, as Rust sends it (the same names as ItemOut in clipboard.rs).
type Card = {
  // The number that says which card.
  id: number;
  // "text", "files" or "image".
  kind: string;
  // The start of the text (only for text).
  text: string;
  // How many letters the whole text has.
  text_len: number;
  // The file paths (our own copies) and their names and sizes.
  files: string[];
  names: string[];
  sizes: number[];
  // The short title.
  label: string;
  // "clip" (copied) or "drop" (dropped on the tab).
  source: string;
  // The program it was copied from ("Chrome"), or empty.
  app: string;
  // Is it pinned?
  pinned: boolean;
  // When, in milliseconds since 1970.
  ts: number;
  // The small preview picture as a data URL (only for pictures).
  thumb: string;
  // The picture's size in pixels.
  width: number;
  height: number;
};

// A folder made by the user. Its files are named by id AND time (the ids start from 1 again after a restart, the time tells an old card from a new one with the same id).
type Folder = {
  // A made-up name for the code (never shown).
  id: string;
  // The name people read (they can rename it).
  name: string;
  // When the folder was made (it sorts among the cards by this).
  ts: number;
  // The cards inside.
  items: { id: number; ts: number }[];
  // The ids of the cards that THIS PAGE pinned when they went in (so it can unpin them again when they leave; a card the user pinned himself stays pinned).
  pinnedByUs: number[];
};

// What the chips can show.
type Filter = "all" | "images" | "files" | "folders";
// One thing in the row: a card or a folder.
type Entry = { kind: "card"; card: Card } | { kind: "folder"; folder: Folder };

// Where the folders are saved (this window's own storage).
const FOLDERS_KEY = "islet-clipboard-folders";
// The chips, in order.
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "images", label: "Images" },
  { id: "files", label: "Files" },
  { id: "folders", label: "Folders" },
];
// File endings that count as pictures (for the Images chip and the green strip).
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "heic", "avif", "tif", "tiff", "ico"]);

// The cards on screen, in the order Rust sent them.
let cards: Card[] = [];
// The folders (kept in localStorage).
let folders: Folder[] = loadFolders();
// Which card ids are inside a folder right now (id -> folder id). Rebuilt whenever the cards or the folders change.
const inFolder = new Map<number, string>();
// The chip that is on.
let filter: Filter = "all";
// The id of the folder that is open (null = the normal row).
let openFolder: string | null = null;
// Are we picking cards for a new folder?
let selecting = false;
// The ids of the cards picked so far.
const selected = new Set<number>();
// The id of the folder whose name is being typed (null = none).
let renaming: string | null = null;
// A drop made while a folder was open: the new cards that Rust makes for it will be put into that folder.
let pending: { folderId: string; before: Set<number>; at: number } | null = null;
// Is the tab on screen right now? Only then does it paint (the list itself is always kept up to date).
let active = false;
// The page's parts. They are found once, in build().
let page: HTMLElement;
// The top bar (chips, buttons).
let head: HTMLElement;
// The box that holds the cards (it scrolls sideways).
let row: HTMLElement;
// The short message after a button press ("Copied").
let noteText: HTMLElement;
// The id of the timer that keeps the "time ago" texts fresh while the tab is on screen (0 = not running).
let tick = 0;
// The id of the timer that wipes the short message again.
let noteTimer = 0;

// The small icons (14 x 14 grid for buttons, 24 x 24 grid for the big ones), drawn in the text colour.
const ICONS = {
  // A pin.
  pin: `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M8.6 1.8l3.6 3.6-1.5.5-2 2 .3 2.4-.9.9-2.2-2.2-3.1 3.1-.6-.6 3.1-3.1L3 6.2l.9-.9 2.4.3 2-2z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`,
  // A box with an arrow out of it (open).
  open: `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M6 3H3.5a1 1 0 0 0-1 1v6.5a1 1 0 0 0 1 1H10a1 1 0 0 0 1-1V8M8 2.5h3.5V6M11.5 2.5L6.5 7.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  // A folder (show in Explorer).
  reveal: `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2 4.2a1 1 0 0 1 1-1h2.4l1.2 1.3H11a1 1 0 0 1 1 1V10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>`,
  // A cross (remove).
  remove: `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3.5 3.5l7 7M10.5 3.5l-7 7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  // A pencil (rename).
  pencil: `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2.6 11.4l.5-2.3 5.7-5.7a1 1 0 0 1 1.4 0l.4.4a1 1 0 0 1 0 1.4L4.9 10.9zM7.7 4.5l1.8 1.8" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  // An arrow up out of a tray (take out of the folder).
  out: `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 9V2.5M4.6 4.9L7 2.5l2.4 2.4M2.5 8.5v2a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1v-2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  // A tick (picked).
  check: `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3.4 7.4l2.5 2.5 4.7-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  // An arrow to the left (back out of a folder).
  back: `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M8.6 3L4.6 7l4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  // A page with a folded corner (a file).
  file: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.5h6.5L18 8v11a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 19V5A1.5 1.5 0 0 1 7 3.5z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M13.5 3.5V8H18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  // A picture in a frame (an image).
  image: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="9.5" cy="10" r="1.5" fill="currentColor"/><path d="M5 17l4.5-4.5 3 3 2.5-2.5L19 17" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  // A folder.
  folder: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 7.5a2 2 0 0 1 2-2h3.6l2 2.2h7.4a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  // Lines of text (a text copy, only used if text cards ever come back).
  text: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
};

// Make one element with a class and (maybe) a text. A short way to write document.createElement.
function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  // The element.
  const element = document.createElement(tag);
  // Its class, so the CSS can find it.
  if (className) element.className = className;
  // Its text (as plain text, never as HTML).
  if (text) element.textContent = text;
  return element;
}

// "2 min", "3 h", "yesterday": how long ago a moment was, in a few letters.
function ago(ts: number): string {
  // Seconds since then (never negative).
  const seconds = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  // Under a minute.
  if (seconds < 60) return "now";
  // Under an hour: minutes.
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  // Under a day: hours.
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h`;
  // Longer: days.
  return `${Math.floor(seconds / 86400)} d`;
}

// A file size in a few letters ("3.2 MB").
function sizeText(bytes: number): string {
  // Small sizes stay in bytes or KB.
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  // Bigger ones in MB or GB with one decimal.
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

// The ending of a file name in small letters ("Photo.PNG" -> "png"), or "" when there is none.
function extOf(name: string): string {
  // The last dot.
  const dot = name.lastIndexOf(".");
  // No dot: no ending.
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

// Which group a card belongs to: "images" (a copied picture, or files that are all pictures), "text" or "files".
function categoryOf(card: Card): "images" | "files" | "text" {
  // A picture from the clipboard.
  if (card.kind === "image") return "images";
  // Text.
  if (card.kind === "text") return "text";
  // Dropped files that are all pictures.
  if (card.names.length > 0 && card.names.every((name) => IMAGE_EXT.has(extOf(name)))) return "images";
  // Everything else.
  return "files";
}

// ---------------------------------------------------------------- folders (saved in this window's storage)

// Read the saved folders. Anything odd in the saved text is skipped, so a broken save can never break the tab.
function loadFolders(): Folder[] {
  try {
    // The saved text, or nothing.
    const raw = localStorage.getItem(FOLDERS_KEY);
    // Turn it into data.
    const list: unknown = raw ? JSON.parse(raw) : [];
    // Not a list: start empty.
    if (!Array.isArray(list)) return [];
    // Keep only entries that have every part with the right type.
    return list.filter(
      (f): f is Folder =>
        !!f && typeof f.id === "string" && typeof f.name === "string" && typeof f.ts === "number" && Array.isArray(f.items) && Array.isArray(f.pinnedByUs),
    );
  } catch {
    // Unreadable: start empty.
    return [];
  }
}

// Save the folders.
function saveFolders(): void {
  try {
    localStorage.setItem(FOLDERS_KEY, JSON.stringify(folders));
  } catch {
    // The storage is full or blocked: the folders just do not survive a restart.
  }
}

// The cards inside one folder (only the ones that still exist), newest first.
function folderCards(folder: Folder): Card[] {
  // Look the cards up by id.
  const byId = new Map(cards.map((card) => [card.id, card]));
  const list: Card[] = [];
  for (const ref of folder.items) {
    // The card must exist AND be the same one (same time), not a new card that got the old id.
    const card = byId.get(ref.id);
    if (card && card.ts === ref.ts) list.push(card);
  }
  // Newest first.
  return list.sort((a, b) => b.ts - a.ts);
}

// Rebuild the "which card is in which folder" table.
function rebuildIndex(): void {
  inFolder.clear();
  for (const folder of folders) {
    for (const card of folderCards(folder)) inFolder.set(card.id, folder.id);
  }
}

// The folder that is open (undefined = none).
function currentFolder(): Folder | undefined {
  return openFolder === null ? undefined : folders.find((folder) => folder.id === openFolder);
}

// Forget what no longer exists: cards that were removed leave their folder, a folder with nothing left disappears. An EMPTY list is ignored (it may only be the moment before Rust has loaded the kept cards).
function syncFolders(): void {
  // Nothing to compare with.
  if (cards.length === 0) return;
  // Did anything change (then it is saved)?
  let changed = false;
  const byId = new Map(cards.map((card) => [card.id, card]));
  for (const folder of folders) {
    // Keep the references whose card still exists and is the same card.
    const kept = folder.items.filter((ref) => byId.get(ref.id)?.ts === ref.ts);
    if (kept.length !== folder.items.length) {
      folder.items = kept;
      changed = true;
    }
    // The "pinned by us" list only names cards that are still inside.
    folder.pinnedByUs = folder.pinnedByUs.filter((id) => kept.some((ref) => ref.id === id));
  }
  // A folder with no cards left goes away.
  const alive = folders.filter((folder) => folder.items.length > 0);
  if (alive.length !== folders.length) {
    folders = alive;
    changed = true;
  }
  // The open folder may be gone now: back to the normal row.
  if (openFolder !== null && !folders.some((folder) => folder.id === openFolder)) openFolder = null;
  // Picked cards that vanished are forgotten.
  for (const id of [...selected]) if (!byId.has(id)) selected.delete(id);
  if (changed) saveFolders();
}

// Put a card on the "pinned" list or take it off, without any message (the folder code does this behind the scenes).
function togglePin(id: number): void {
  invoke("clipboard_action", { id, action: "pin" }).catch(() => {
    // No Rust (a plain browser): nothing to pin.
  });
}

// Files that were dropped while a folder was open: the new cards Rust made for them go into that folder.
function adoptDropped(): void {
  // No drop waiting.
  if (!pending) return;
  // Too long ago: forget it.
  if (Date.now() - pending.at > 5000) {
    pending = null;
    return;
  }
  // The cards that were not there before the drop.
  const before = pending.before;
  const fresh = cards.filter((card) => !before.has(card.id));
  // Rust has not answered yet.
  if (fresh.length === 0) return;
  // The folder (it may have been removed meanwhile).
  const folder = folders.find((item) => item.id === pending!.folderId);
  pending = null;
  if (!folder) return;
  // Put each new card in, and pin it so that Clear leaves it alone.
  for (const card of fresh) {
    folder.items.push({ id: card.id, ts: card.ts });
    if (!card.pinned) {
      folder.pinnedByUs.push(card.id);
      togglePin(card.id);
    }
  }
  saveFolders();
}


// Take in a new list from Rust: keep the dropped files, tidy the folders, then draw.
function receive(list: Card[]): void {
  // Only the files you DROPPED on this tab are shown (user, 2026-12-12).
  cards = list.filter((card) => card.source === "drop");
  // The number on the Clipboard's dock item is how many cards are kept (0 = no number).
  setTabBadge("clipboard", cards.length);
  // Forget what no longer exists.
  syncFolders();
  // Put freshly dropped cards into the open folder (if a drop is waiting).
  adoptDropped();
  // Refresh the "which card is in which folder" table.
  rebuildIndex();
  // Show it.
  paint();
}

// Show a short message in the header for a moment ("Copied", "Pinned" ...).
function note(text: string, bad = false): void {
  // Write it.
  noteText.textContent = text;
  // Red when it is an error.
  noteText.dataset.bad = String(bad);
  // Fade it in.
  noteText.dataset.show = "true";
  // A newer message restarts the wait.
  window.clearTimeout(noteTimer);
  // Fade it out after a moment.
  noteTimer = window.setTimeout(() => (noteText.dataset.show = "false"), 1600);
}

// Press a button of a card: ask Rust to do it and show its answer.
function act(card: Card, action: string): void {
  // The answer is a short message, or the reason it failed.
  invoke<string>("clipboard_action", { id: card.id, action })
    .then((message) => note(message))
    .catch((reason) => note(String(reason), true));
}

// Make one small round button of a card.
function toolButton(icon: string, label: string, onPress: () => void, on = false): HTMLButtonElement {
  // A real button, so the keyboard can reach it.
  const button = make("button", "cb-tool");
  // Not a form button.
  button.type = "button";
  // The tooltip.
  button.title = label;
  // The name for screen readers.
  button.setAttribute("aria-label", label);
  // Lit when it is "on" (for the pin).
  button.dataset.on = String(on);
  // Its icon (our own fixed text, safe as HTML).
  button.innerHTML = icon;
  // The press does its job and must not also count as a press on the card.
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    onPress();
  });
  return button;
}

// Make one pill button of the header ("New folder", "Clear" ...).
function headButton(label: string, onPress: () => void, className = "cb-btn"): HTMLButtonElement {
  // The button.
  const button = make("button", className, label);
  // Not a form button.
  button.type = "button";
  // What it does.
  button.addEventListener("click", onPress);
  return button;
}

// The coloured strip on top of a card: icon, kind, and how long ago.
function strip(icon: string, kind: string, ts: number): HTMLElement {
  // The strip.
  const bar = make("div", "cb-strip");
  // The small icon.
  const mark = make("span", "cb-stripicon");
  mark.innerHTML = icon;
  // The time, which knows its moment so it can be refreshed.
  const when = make("span", "cb-when", ago(ts));
  when.dataset.ts = String(ts);
  // Put them in a row.
  bar.append(mark, make("span", "cb-kind", kind), when);
  return bar;
}

// The big press area of a card.
function mainButton(title: string, onPress: () => void): HTMLButtonElement {
  // A button that fills the card.
  const main = make("button", "cb-main");
  // Not a form button.
  main.type = "button";
  // The tooltip.
  main.title = title;
  // What a press does.
  main.addEventListener("click", onPress);
  return main;
}

// The middle of a card: what you see of its content.
function previewOf(card: Card, category: string): HTMLElement {
  // The box.
  const box = make("div", "cb-preview");
  // A copied picture has a small preview: show it, cut to fill the box.
  if (card.thumb) {
    const image = make("img", "cb-img");
    image.src = card.thumb;
    image.alt = "";
    image.draggable = false;
    box.appendChild(image);
    return box;
  }
  // Otherwise a big icon, the first name, and "+N more" or the size.
  const icon = make("div", "cb-bigicon");
  icon.innerHTML = category === "images" ? ICONS.image : category === "text" ? ICONS.text : ICONS.file;
  // The name (plain text, so a strange file name can do no harm).
  const name = make("div", "cb-filename", card.names[0] || card.label);
  // Several files: how many more. One file: its size.
  const more = card.names.length > 1 ? `+${card.names.length - 1} more` : sizeText(card.sizes[0] || 0);
  box.append(icon, name, make("div", "cb-filemore", more));
  return box;
}

// Take a card out of its folder (and unpin it if it was the folder that pinned it).
function takeOut(folder: Folder, id: number): void {
  // Forget the card in this folder.
  folder.items = folder.items.filter((ref) => ref.id !== id);
  // Did we pin it?
  if (folder.pinnedByUs.includes(id)) togglePin(id);
  // Forget that too.
  folder.pinnedByUs = folder.pinnedByUs.filter((other) => other !== id);
  // An empty folder goes away and we return to the normal row.
  if (folder.items.length === 0) {
    folders = folders.filter((other) => other !== folder);
    openFolder = null;
  }
  // Keep it and draw it.
  saveFolders();
  rebuildIndex();
  paint();
}

// Undo a whole folder: its files stay as normal cards.
function unpack(folder: Folder): void {
  // Unpin what the folder pinned.
  for (const id of folder.pinnedByUs) togglePin(id);
  // Remove the folder.
  folders = folders.filter((other) => other !== folder);
  // Back to the normal row.
  openFolder = null;
  renaming = null;
  saveFolders();
  rebuildIndex();
  paint();
}

// Make a folder out of the picked cards.
function makeFolder(): void {
  // The picked cards that are still here.
  const picked = cards.filter((card) => selected.has(card.id));
  // Nothing picked: nothing to do.
  if (picked.length === 0) return;
  // The new folder.
  const folder: Folder = {
    id: `f${Date.now()}`,
    name: `Folder ${folders.length + 1}`,
    ts: Date.now(),
    items: picked.map((card) => ({ id: card.id, ts: card.ts })),
    // Only the ones that were not pinned already.
    pinnedByUs: picked.filter((card) => !card.pinned).map((card) => card.id),
  };
  // Pin them, so Clear and the limit leave them alone.
  for (const id of folder.pinnedByUs) togglePin(id);
  folders.push(folder);
  // Picking is over.
  selecting = false;
  selected.clear();
  saveFolders();
  rebuildIndex();
  paint();
  note("Folder made.");
}

// ---------------------------------------------------------------- dragging a card inside the tab (mouse events, because Tauri's file drop takes over the browser's own drag and drop)

// Put a card into a folder (taking it out of its old folder first).
function addToFolder(folder: Folder, card: Card): void {
  // The folder it is in now (if any).
  const old = folders.find((item) => item.id === inFolder.get(card.id));
  // Already there: nothing to do.
  if (old === folder) return;
  // Did this page pin it earlier? Then the new folder takes that over.
  let ours = false;
  if (old) {
    ours = old.pinnedByUs.includes(card.id);
    old.items = old.items.filter((ref) => ref.id !== card.id);
    old.pinnedByUs = old.pinnedByUs.filter((id) => id !== card.id);
    // An empty folder goes away.
    if (old.items.length === 0) folders = folders.filter((item) => item !== old);
  } else if (!card.pinned) {
    // A loose card gets pinned, so Clear leaves it alone.
    togglePin(card.id);
    ours = true;
  }
  folder.items.push({ id: card.id, ts: card.ts });
  if (ours) folder.pinnedByUs.push(card.id);
  // Keep the table right for a next move.
  rebuildIndex();
}

// A card was let go on another card or on a folder.
function dropCard(sourceId: number, target: HTMLElement): void {
  // The card that was dragged (it may be gone by now).
  const source = cards.find((card) => card.id === sourceId);
  if (!source) return;
  // The folder under the mouse, or the folder of the card under the mouse.
  const otherId = Number(target.dataset.card);
  const folderId = target.dataset.folder ?? inFolder.get(otherId);
  let folder = folders.find((item) => item.id === folderId);
  if (folder) {
    // Same folder already: nothing happens.
    if (inFolder.get(sourceId) === folder.id) return;
    addToFolder(folder, source);
    note(`Moved to ${folder.name}.`);
  } else {
    // Two loose cards: make a new folder of them.
    const other = cards.find((card) => card.id === otherId);
    if (!other) return;
    folder = { id: `f${Date.now()}`, name: `Folder ${folders.length + 1}`, ts: Date.now(), items: [], pinnedByUs: [] };
    folders.push(folder);
    addToFolder(folder, other);
    addToFolder(folder, source);
    note("Folder made.");
  }
  saveFolders();
  rebuildIndex();
  paint();
}

// The mouse went down on a file card: if it then moves, the card is being dragged.
function startCardDrag(event: PointerEvent, box: HTMLElement, id: number): void {
  // Left button only.
  if (event.button !== 0) return;
  // Where the press started, and where on the card.
  const startX = event.clientX;
  const startY = event.clientY;
  const rect = box.getBoundingClientRect();
  // The floating copy that follows the mouse (null until the mouse has really moved).
  let ghost: HTMLElement | null = null;
  // The card or folder under the mouse.
  let target: HTMLElement | null = null;
  const move = (e: PointerEvent) => {
    if (!ghost) {
      // A shaky click is not a drag.
      if (Math.hypot(e.clientX - startX, e.clientY - startY) < 6) return;
      ghost = box.cloneNode(true) as HTMLElement;
      ghost.classList.remove("new", "flash");
      ghost.classList.add("cb-drag");
      ghost.style.width = `${rect.width}px`;
      ghost.style.height = `${rect.height}px`;
      document.body.appendChild(ghost);
    }
    // Keep the copy under the same point of the mouse.
    ghost.style.left = `${e.clientX - (startX - rect.left)}px`;
    ghost.style.top = `${e.clientY - (startY - rect.top)}px`;
    // Near an end of the row: scroll, so cards further away can be reached.
    const edges = row.getBoundingClientRect();
    if (e.clientX < edges.left + 24) row.scrollLeft -= 10;
    if (e.clientX > edges.right - 24) row.scrollLeft += 10;
    // What is under the mouse (the copy itself lets the mouse through).
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".cb-row .cb-card") ?? null;
    // The card cannot be dropped on itself.
    const next = hit && hit.dataset.card !== String(id) ? hit : null;
    if (target !== next) {
      if (target) delete target.dataset.over;
      target = next;
      if (target) target.dataset.over = "true";
    }
  };
  const end = (e: PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    // It was only a click.
    if (!ghost) return;
    ghost.remove();
    // The browser sends a click after letting go: swallow it, or it would copy the card or close the island.
    const swallow = (click: Event) => click.stopPropagation();
    window.addEventListener("click", swallow, true);
    window.setTimeout(() => window.removeEventListener("click", swallow, true), 0);
    if (target && e.type === "pointerup") dropCard(id, target);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}

// Build the card of one file.
function makeCard(card: Card, fresh: boolean): HTMLElement {
  // Which group it belongs to (it decides the strip's colour).
  const category = categoryOf(card);
  // The card box.
  const box = make("div", `cb-card${fresh ? " new" : ""}`);
  box.dataset.cat = category;
  // Its id, so a drop can tell which card it landed on.
  box.dataset.card = String(card.id);
  // Dragging works in the normal row only (not while picking, not inside a folder).
  if (!selecting && !currentFolder()) box.addEventListener("pointerdown", (event) => startCardDrag(event, box, card.id));
  box.dataset.thumb = String(!!card.thumb);
  // The folder it is in (if any).
  const folderId = inFolder.get(card.id);
  // A folder pins its files by itself, so the orange pin ring is only for cards that are not in a folder.
  box.dataset.pinned = String(card.pinned && !folderId);
  // Picked for a new folder?
  box.dataset.picked = String(selecting && selected.has(card.id));
  // A press picks the card while picking, and copies it otherwise.
  const main = mainButton(selecting ? "Pick" : "Copy again", () => {
    if (selecting) {
      // Flip the pick.
      if (!selected.delete(card.id)) selected.add(card.id);
      paint();
      return;
    }
    act(card, "copy");
    // A short flash so you see it worked (reading offsetWidth restarts the animation).
    box.classList.remove("flash");
    void box.offsetWidth;
    box.classList.add("flash");
  });
  // The kind word on the strip.
  const kind = category === "images" ? "Image" : category === "text" ? "Text" : card.names.length > 1 ? "Files" : "File";
  main.append(strip(category === "images" ? ICONS.image : category === "text" ? ICONS.text : ICONS.file, kind, card.ts), previewOf(card, category));
  box.appendChild(main);
  // While picking there are no small buttons, only a tick.
  if (selecting) {
    const tick = make("span", "cb-pick");
    tick.innerHTML = ICONS.check;
    box.appendChild(tick);
    return box;
  }
  // The small buttons (they show when the mouse is over the card).
  const tools = make("div", "cb-tools");
  // The folder we are looking into.
  const open = currentFolder();
  // Inside a folder: "take out". Outside any folder: "pin".
  if (open) tools.appendChild(toolButton(ICONS.out, "Take out of the folder", () => takeOut(open, card.id)));
  else if (!folderId) tools.appendChild(toolButton(ICONS.pin, card.pinned ? "Unpin" : "Pin", () => act(card, "pin"), card.pinned));
  // Plain text cannot be opened.
  if (card.kind !== "text") {
    tools.appendChild(toolButton(ICONS.open, "Open", () => act(card, "open")));
    tools.appendChild(toolButton(ICONS.reveal, "Show in Explorer", () => act(card, "reveal")));
  }
  tools.appendChild(toolButton(ICONS.remove, "Remove", () => act(card, "remove")));
  box.appendChild(tools);
  return box;
}

// Build the card of one folder.
function makeFolderCard(folder: Folder): HTMLElement {
  // How many files are inside.
  const count = folderCards(folder).length;
  // The card box.
  const box = make("div", "cb-card");
  box.dataset.cat = "folder";
  // Its id, so a dragged card can be dropped on it.
  box.dataset.folder = folder.id;
  // A press opens the folder.
  const main = mainButton("Open the folder", () => {
    openFolder = folder.id;
    // Picking makes no sense inside.
    selecting = false;
    selected.clear();
    paint();
    // Start at the left end.
    row.scrollLeft = 0;
  });
  // The middle: a big folder, its name, and how many files.
  const preview = make("div", "cb-preview");
  const icon = make("div", "cb-bigicon");
  icon.innerHTML = ICONS.folder;
  preview.append(icon, make("div", "cb-filename", folder.name), make("div", "cb-filemore", count === 1 ? "1 item" : `${count} items`));
  main.append(strip(ICONS.folder, "Folder", folder.ts), preview);
  box.appendChild(main);
  return box;
}

// What the row shows right now.
function entries(): Entry[] {
  // A card as an entry.
  const asCard = (card: Card): Entry => ({ kind: "card", card });
  // A folder as an entry.
  const asFolder = (folder: Folder): Entry => ({ kind: "folder", folder });
  // Inside a folder: its files.
  const open = currentFolder();
  if (open) return folderCards(open).map(asCard);
  // Picking: only the files that are not in a folder yet.
  if (selecting) return cards.filter((card) => !inFolder.has(card.id)).map(asCard);
  // The folders that have something in them, newest first.
  const full = folders.filter((folder) => folderCards(folder).length > 0).sort((a, b) => b.ts - a.ts);
  // The chips.
  if (filter === "folders") return full.map(asFolder);
  if (filter !== "all") return cards.filter((card) => categoryOf(card) === filter).map(asCard);
  // All: pinned loose cards, then the folders, then the other loose cards.
  const loose = cards.filter((card) => !inFolder.has(card.id));
  return [...loose.filter((card) => card.pinned).map(asCard), ...full.map(asFolder), ...loose.filter((card) => !card.pinned).map(asCard)];
}

// Draw the top bar.
function paintHead(): void {
  // While a name is being typed the bar is left alone, so the typing is not interrupted.
  if (renaming !== null && head.querySelector(".cb-name")) return;
  // The parts, left to right.
  const parts: HTMLElement[] = [];
  const open = currentFolder();
  if (open) {
    // Back to the normal row.
    const back = headButton("", () => {
      openFolder = null;
      renaming = null;
      paint();
    }, "cb-btn cb-back");
    back.innerHTML = ICONS.back;
    back.title = "Back";
    back.setAttribute("aria-label", "Back");
    parts.push(back);
    if (renaming === open.id) {
      // The typing field for the name.
      const field = make("input", "cb-name");
      field.value = open.name;
      field.maxLength = 30;
      // Finish: keep the new name (an empty one keeps the old name).
      const finish = () => {
        if (renaming !== open.id) return;
        open.name = field.value.trim() || open.name;
        renaming = null;
        saveFolders();
        // Take the field away first, so the bar is drawn again.
        field.remove();
        paint();
      };
      // Enter or Esc ends the typing.
      field.addEventListener("keydown", (event) => {
        if (event.key === "Escape") field.value = open.name;
        if (event.key === "Enter" || event.key === "Escape") finish();
      });
      // So does clicking somewhere else.
      field.addEventListener("blur", finish);
      parts.push(field);
    } else {
      // The folder's name; a press starts renaming.
      const title = headButton(open.name, () => {
        renaming = open.id;
        paint();
        // Put the cursor in the field.
        head.querySelector<HTMLInputElement>(".cb-name")?.select();
      }, "cb-title");
      title.title = "Rename";
      const pencil = make("span", "cb-pencil");
      pencil.innerHTML = ICONS.pencil;
      title.appendChild(pencil);
      parts.push(title);
    }
  } else if (selecting) {
    // What to do now.
    parts.push(make("span", "cb-cap", "Pick files"));
  } else {
    // The chips.
    for (const item of FILTERS) {
      const chip = headButton(item.label, () => {
        filter = item.id;
        paint();
        row.scrollLeft = 0;
      }, "cb-chip");
      chip.dataset.on = String(filter === item.id);
      parts.push(chip);
    }
  }
  // The message sits in the free space.
  parts.push(noteText);
  // The buttons on the right.
  if (open) {
    parts.push(headButton("Unpack", () => unpack(open)));
  } else if (selecting) {
    parts.push(
      headButton("Cancel", () => {
        selecting = false;
        selected.clear();
        paint();
      }),
    );
    const done = headButton(selected.size ? `Make folder (${selected.size})` : "Make folder", makeFolder, "cb-btn cb-go");
    done.disabled = selected.size === 0;
    parts.push(done);
  } else {
    // "New folder" needs at least one loose file.
    if (cards.some((card) => !inFolder.has(card.id))) {
      parts.push(
        headButton("New folder", () => {
          selecting = true;
          selected.clear();
          filter = "all";
          paint();
        }),
      );
    }
    // "Clear" only exists while there is something it would remove.
    if (cards.some((card) => !card.pinned)) parts.push(headButton("Clear", () => void invoke("clipboard_clear")));
  }
  head.replaceChildren(...parts);
}

// The ids of the cards that were already known at the last paint, so a NEW card can pop in. null = nothing painted yet.
let seen: Set<number> | null = null;

// Show everything on the page.
function paint(): void {
  // Nothing to paint before the page is built or while the tab is hidden.
  if (!page || !active) return;
  // The top bar.
  paintHead();
  // What the row holds.
  const list = entries();
  if (list.length === 0) {
    // One friendly line.
    const text = cards.length === 0 ? "Drop files on this tab to keep them here." : filter === "folders" ? "No folders yet. Press New folder." : "Nothing here.";
    row.replaceChildren(make("div", "cb-none", text));
  } else {
    row.replaceChildren(
      ...list.map((entry) => (entry.kind === "folder" ? makeFolderCard(entry.folder) : makeCard(entry.card, seen !== null && !seen.has(entry.card.id)))),
    );
  }
  // Remember every card we know now (not only the shown ones, so changing chips does not pop them in).
  seen = new Set(cards.map((card) => card.id));
}

// Keep the "time ago" texts fresh.
function refreshTimes(): void {
  // Every time text knows its moment.
  for (const element of row.querySelectorAll<HTMLElement>(".cb-when")) element.textContent = ago(Number(element.dataset.ts));
}

// Find one element inside the page. If it is missing the page was built wrong, so say so clearly.
function find<T extends Element>(selector: string): T {
  // Ask the page for it.
  const element = page.querySelector<T>(selector);
  if (!element) throw new Error(`clipboard.ts: ${selector} is missing in the page`);
  return element;
}

// Is a point (in CSS pixels) inside the page?
function insidePage(x: number, y: number): boolean {
  // The page's box on the screen.
  const box = page.getBoundingClientRect();
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

// Listen for files dropped on the window. Only drops that land on this tab (while it is on screen) count.
function initDrop(): void {
  // A plain browser has no Tauri, so this is wrapped: dropping is a bonus, the tab must still be built.
  try {
    getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        // The file paths come only with "enter", so remember them even while the tab is hidden.
        if (payload.type === "enter") setGhostFiles(payload.paths);
        // Not on screen: ignore everything.
        if (!active) return;
        if (payload.type === "leave") {
          // The files left the window.
          ghostHide();
          page.dataset.drop = "false";
          return;
        }
        // The position is in real screen dots; the page measures in CSS pixels.
        const ratio = window.devicePixelRatio || 1;
        const over = insidePage(payload.position.x / ratio, payload.position.y / ratio);
        if (payload.type === "drop") {
          page.dataset.drop = "false";
          if (over && payload.paths.length > 0) {
            // A folder is open: the new cards belong in it.
            const open = currentFolder();
            if (open) pending = { folderId: open.id, before: new Set(cards.map((card) => card.id)), at: Date.now() };
            // Otherwise show "All", so the new card can be seen.
            else filter = "all";
            selecting = false;
            selected.clear();
            // Rust copies the files into its own folder and makes cards.
            invoke("clipboard_add_files", { paths: payload.paths });
            paint();
            // The ghost chip flies to where the new card appears.
            setGhostFiles(payload.paths);
            const rowBox = row.getBoundingClientRect();
            ghostSettle(rowBox.left + 70, rowBox.top + 8);
          } else {
            // Dropped beside the tab: the ghost just fades.
            ghostHide();
          }
        } else {
          // Still dragging: light up the page while the files are above it.
          page.dataset.drop = String(over);
          // The ghost chip follows the mouse while it is over the tab.
          if (over) ghostFollow(payload.position.x / ratio, payload.position.y / ratio);
          else ghostHide();
        }
      })
      .catch(() => {
        // The hook is not available: the tab still works without dropping.
      });
  } catch {
    // No Tauri here: nothing to hook.
  }
}

// The Clipboard tab: its id, name, icon and the functions that build and run its page.
export const clipboardTab: Tab = {
  // The name for the code (the setting is "tabOn_clipboard").
  id: "clipboard",
  // The name people read.
  label: "Clipboard",
  // The icon: a board with a clip on top and two lines of text.
  icon: `<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4" y="4.5" width="12" height="12.5" rx="2.6" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="7.4" y="2.6" width="5.2" height="3.4" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M7.2 10h5.6M7.2 13h3.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  // Builds the page once, at start.
  build: () => {
    // The box of the page.
    page = make("div", "cb");
    page.dataset.drop = "false";
    // The top bar, the row of cards and the drop message.
    page.innerHTML = `<div class="cb-head"></div><div class="cb-row"></div><div class="cb-dropmsg">Drop files to keep them here</div>`;
    head = find(".cb-head");
    row = find(".cb-row");
    // The message text is made once and moved into the bar by paintHead.
    noteText = make("div", "cb-note");
    noteText.dataset.show = "false";
    // The mouse wheel scrolls the row sideways.
    row.addEventListener(
      "wheel",
      (event) => {
        // Only turn an up / down wheel into a sideways move.
        if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
          row.scrollLeft += event.deltaY;
          event.preventDefault();
        }
      },
      { passive: false },
    );
    // Hear every change of the list, also while the tab is hidden.
    listen<Card[]>("clipboard-items", (event) => receive(event.payload));
    // The list that already exists at start.
    invoke<Card[]>("clipboard_snapshot")
      .then(receive)
      .catch(() => {
        // No Rust (a plain browser): the tab just stays empty.
      });
    // Dropped files.
    initDrop();
    return page;
  },
  // Called by tabs.ts: is the tab on screen?
  setActive: (on) => {
    // It is called again while already on (mode changes): do nothing then.
    if (on === active) return;
    active = on;
    // Stop the old time refresher.
    window.clearInterval(tick);
    tick = 0;
    if (on) {
      // Show the list as it is now, with nothing popping in.
      seen = null;
      paint();
      tick = window.setInterval(refreshTimes, 30000);
    } else {
      // Leaving: the ghost goes away, and picking or renaming is dropped.
      ghostHide();
      selecting = false;
      selected.clear();
      renaming = null;
    }
  },
};

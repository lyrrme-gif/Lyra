// wallpaperState.ts: what the Wallpaper tab remembers (task 101): which wallpaper was used last, which live video plays right now, and the favourites. Kept in the browser storage under its own name, so it survives a restart. The Wallpaper tab and wallpaperBoot.ts both use it.

// The name under which this is saved in the browser storage (not the settings name, so it never shows up in the settings window).
const STORAGE_KEY = "islet-wallpaper";

// What the last use was: a live "video", a "picture" set as the Windows wallpaper, or "none" (the live video was stopped).
export type LastKind = "video" | "picture" | "none";

// The saved data: the last wallpaper (kind + path) and the list of favourite paths.
type Saved = { kind: LastKind; path: string; favs: string[] };

// Read the saved data (called once when this file loads). Anything missing or broken becomes the empty start.
function load(): Saved {
  // The empty start: nothing used yet, no favourites.
  const empty: Saved = { kind: "none", path: "", favs: [] };
  // Reading and parsing can fail, so guard it.
  try {
    // The saved text, or null when nothing was saved yet.
    const text = localStorage.getItem(STORAGE_KEY);
    // Nothing saved: start empty.
    if (text === null) return empty;
    // Turn the text back into an object.
    const data = JSON.parse(text) as Partial<Saved> | null;
    // Not an object: start empty.
    if (typeof data !== "object" || data === null) return empty;
    // Keep only values of the right type, so a broken file can never cause trouble later.
    return {
      kind: data.kind === "video" || data.kind === "picture" ? data.kind : "none",
      path: typeof data.path === "string" ? data.path : "",
      favs: Array.isArray(data.favs) ? data.favs.filter((entry): entry is string => typeof entry === "string") : [],
    };
  } catch {
    // Broken text: start empty.
    return empty;
  }
}

// The current data in memory.
let saved: Saved = load();

// Write the data into the browser storage.
function save(): void {
  // Saving can fail (storage full or blocked); then it simply is not remembered this time.
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch {
    // Nothing to do.
  }
}

// The path of the live video that plays right now (empty = none). Only kept while the app runs: a restarted app has no live window until wallpaperBoot.ts starts one.
let live = "";

// Which live video plays right now (empty text = none).
export function getLive(): string {
  return live;
}

// Remember which live video plays right now (empty text = none).
export function setLive(path: string): void {
  live = path;
}

// The last wallpaper used: its kind and path.
export function getLast(): { kind: LastKind; path: string } {
  return { kind: saved.kind, path: saved.path };
}

// Remember the last wallpaper used (and save it).
export function setLast(kind: LastKind, path: string): void {
  saved.kind = kind;
  saved.path = path;
  save();
}

// Is this file a favourite?
export function isFavourite(path: string): boolean {
  return saved.favs.includes(path);
}

// Add the file to the favourites, or remove it when it already is one. Gives back true when it is a favourite now.
export function toggleFavourite(path: string): boolean {
  // Already a favourite: remove it.
  if (saved.favs.includes(path)) {
    saved.favs = saved.favs.filter((entry) => entry !== path);
    save();
    return false;
  }
  // Not yet: add it.
  saved.favs.push(path);
  save();
  return true;
}

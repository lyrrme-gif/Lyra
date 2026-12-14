// backup.ts: the page's side of the BACKUP FILE (the file itself is written by src-tauri/src/backup.rs).
// Two jobs:
//  1. startBackup(): whenever something of ours changes in the browser storage (settings, Home layout, to-dos, weather, clipboard folders ...), a copy of ALL our saved data is sent to Rust, which keeps it in %APPDATA%\Islet\backup.json.
//  2. restoreIfWiped(): at the very start, BEFORE anything reads its data, if the storage has none of the important data but the backup file has, the data is put back.
// Everything is best effort: a failing backup never stops the island.

// invoke = call a Rust command.
import { invoke } from "@tauri-apps/api/core";

// Every key of ours in the storage starts with this ("islet-settings", "islet.games" ...). Other things in the storage are not ours and are never copied.
const PREFIX = "islet";
// The keys that hold the user's own work. "Wiped" means none of these exists; a snapshot without any of them is never written (it would only replace a good backup with an empty picture).
const IMPORTANT = ["islet-settings", "islet-home-layout", "islet-todos"];
// After a change we wait this long for more changes before writing, so a burst of changes (dragging a widget) makes one write.
const DELAY_MS = 1500;

// The timer of the waiting write (undefined = none waiting).
let timer: number | undefined;
// The data of the last copy we sent (to skip a write when nothing changed).
let lastKeysText = "";

// The project was called Lyrrs-Notch before. This is how its saved keys started.
const OLD_PREFIX = "lyrrs-notch";

// Give an old key its new name (a new name stays as it is).
function newName(key: string): string {
  // Old start: swap it for the new start. Anything else: unchanged.
  return key.startsWith(OLD_PREFIX) ? PREFIX + key.slice(OLD_PREFIX.length) : key;
}

// Saved file paths may point into the old AppData folder: point them at the new one.
function newPaths(value: string): string {
  // Only the folder right after "Roaming" is touched, so your own texts stay as they are.
  return value.replace(/(Roaming[\\/]+)Lyrrs-Notch/g, "$1LyraIsland");
}

// One time: move everything saved under the old names to the new names. Must run before anything reads its data.
export function moveOldKeys(): void {
  // The storage can be blocked, so guard it.
  try {
    // List the old keys first (changing the storage while walking through it would skip some).
    const old = Object.keys(localStorage).filter((key) => key.startsWith(OLD_PREFIX));
    // Move them one by one.
    for (const key of old) {
      // The saved text.
      const value = localStorage.getItem(key);
      // Save it under the new name, unless something is already there.
      if (value !== null && localStorage.getItem(newName(key)) === null) localStorage.setItem(newName(key), newPaths(value));
      // The old name is not needed any more.
      localStorage.removeItem(key);
    }
  } catch {
    // Could not move: carry on, the next start tries again.
  }
}

// Is the Rust side there? (In a plain browser, for example in tests, it is not: then there is no backup at all.)
function hasRust(): boolean {
  // Tauri puts this object into every page of the desktop window.
  return "__TAURI_INTERNALS__" in window;
}

// Collect all our saved data into one object { key: text }. Null when the storage cannot be read.
function collect(): Record<string, string> | null {
  // The object we fill.
  const keys: Record<string, string> = {};
  // Reading the storage can fail (blocked), so guard it.
  try {
    // Walk through every key in the storage.
    for (let i = 0; i < localStorage.length; i++) {
      // The name of key number i.
      const key = localStorage.key(i);
      // Not ours (or gone): skip it.
      if (key === null || !key.startsWith(PREFIX)) continue;
      // Its saved text.
      const value = localStorage.getItem(key);
      // Keep it.
      if (value !== null) keys[key] = value;
    }
  } catch {
    // The storage cannot be read: no copy this time.
    return null;
  }
  // Give the collected data back.
  return keys;
}

// Send a copy to Rust now (when there is something worth saving and it changed since the last copy).
function flush(): void {
  // No timer is waiting any more.
  timer = undefined;
  // Collect our data.
  const keys = collect();
  // Unreadable, or none of the important data: do not write (do not replace a good backup with an empty one).
  if (!keys || !IMPORTANT.some((key) => key in keys)) return;
  // The data as one text, to compare with the last copy.
  const keysText = JSON.stringify(keys);
  // Nothing changed since the last copy: nothing to do.
  if (keysText === lastKeysText) return;
  // The whole backup text: a version number, the time, and the data.
  const text = JSON.stringify({ version: 1, savedAt: new Date().toISOString(), keys });
  // Send it; only when Rust says it is saved do we remember it (a failed write is tried again at the next change).
  invoke("backup_save", { text }).then(() => {
    // Remember what the file holds now.
    lastKeysText = keysText;
  }).catch(() => {
    // Could not write: ignore, the next change tries again.
  });
}

// Ask for a copy soon (restarts the wait, so a burst of changes becomes one write).
function schedule(): void {
  // A write is already waiting: push it back.
  if (timer !== undefined) window.clearTimeout(timer);
  // Wait a moment, then write.
  timer = window.setTimeout(flush, DELAY_MS);
}

// At the very start: if the storage was wiped, take the data back from the backup file. Must finish BEFORE any other file of the page reads its saved data.
export async function restoreIfWiped(): Promise<void> {
  // No Rust, no backup.
  if (!hasRust()) return;
  // Anything can fail here (storage blocked, file missing): then simply carry on without a restore.
  try {
    // The storage still has some of the important data: it is fine, nothing to restore.
    if (IMPORTANT.some((key) => localStorage.getItem(key) !== null)) return;
    // Ask Rust for the backup text (null = there is no backup).
    const text = await invoke<string | null>("backup_load");
    // No backup: a first start, nothing to restore.
    if (!text) return;
    // Turn the text back into an object.
    const data: unknown = JSON.parse(text);
    // The saved data inside it.
    const keys = (data as { keys?: Record<string, unknown> } | null)?.keys;
    // Not what we expect: leave it alone.
    if (typeof keys !== "object" || keys === null) return;
    // Put every saved key back that is still missing.
    for (const [oldKey, value] of Object.entries(keys)) {
      // The key under its new name.
      const key = newName(oldKey);
      // Only our own keys, and only plain texts.
      if (!key.startsWith(PREFIX) || typeof value !== "string") continue;
      // Do not overwrite anything that is already there.
      if (localStorage.getItem(key) === null) localStorage.setItem(key, newPaths(value));
    }
    // Say so in the console (for whoever looks).
    console.info("Islet: the saved data was empty, restored it from the backup file.");
  } catch {
    // No restore this time.
  }
}

// Start keeping the backup up to date. Called once at the start of the island page.
export function startBackup(): void {
  // No Rust, no backup.
  if (!hasRust()) return;
  // The browser's own storage functions, which we wrap so we hear about every change this page makes.
  const proto = Storage.prototype;
  const originalSet = proto.setItem;
  const originalRemove = proto.removeItem;
  // Saving a value: do it as always, then ask for a copy when it was one of our keys in the real local storage.
  proto.setItem = function (this: Storage, key: string, value: string): void {
    // The normal saving.
    originalSet.call(this, key, value);
    // One of ours in the local storage (not the session storage): schedule a copy.
    if (this === localStorage && String(key).startsWith(PREFIX)) schedule();
  };
  // Removing a value: the same.
  proto.removeItem = function (this: Storage, key: string): void {
    // The normal removing.
    originalRemove.call(this, key);
    // One of ours: schedule a copy.
    if (this === localStorage && String(key).startsWith(PREFIX)) schedule();
  };
  // The settings window is another page: when IT saves something, this page gets a "storage" event. (key null = the storage was cleared.)
  window.addEventListener("storage", (event) => {
    // One of ours (or everything cleared): schedule a copy.
    if (event.key === null || event.key.startsWith(PREFIX)) schedule();
  });
  // One copy shortly after the start, so a first backup exists even before anything is changed.
  schedule();
}

// musicList.ts: the list of every APP THAT EVER PLAYED something, and whether the music pill may show it. Kept in localStorage, so the island and the settings window share it.

// One app in the list: its Windows id, and whether the pill may show it.
export type MusicApp = { app: string; enabled: boolean };

// The name the list is saved under.
const KEY = "islet.music-apps";
// Functions to call when the list changes in THIS window.
const listeners = new Set<() => void>();

// Read the saved list; anything broken gives an empty list.
export function loadApps(): MusicApp[] {
  // Reading or parsing can fail.
  try {
    // The saved data (an empty list when nothing is saved).
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    // Keep only entries with a text id.
    return Array.isArray(raw) ? raw.filter((a): a is MusicApp => typeof a?.app === "string") : [];
  } catch {
    // Broken: start empty.
    return [];
  }
}

// Save the list and tell this window.
function save(list: MusicApp[]): void {
  // Writing can fail; then the change just does not stick.
  try {
    // Store it as text.
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Nothing to do.
  }
  // Tell the listeners.
  for (const listener of listeners) listener();
}

// Add apps we have not seen before, switched on.
export function rememberApps(ids: string[]): void {
  // The list now.
  const list = loadApps();
  // The new ids, each only once.
  const fresh = [...new Set(ids)].filter((id) => id !== "" && !list.some((a) => a.app === id));
  // Nothing new: do not save.
  if (fresh.length === 0) return;
  // Save the longer list.
  save([...list, ...fresh.map((app) => ({ app, enabled: true }))]);
}

// Switch one app on or off.
export function setAppEnabled(app: string, enabled: boolean): void {
  // Change only that entry.
  save(loadApps().map((a) => (a.app === app ? { app, enabled } : a)));
}

// Did the user switch this app off?
export function isAppOff(app: string): boolean {
  // Off only when it is in the list with enabled = false.
  return loadApps().some((a) => a.app === app && a.enabled === false);
}

// Is this app a web browser? (Firefox can show up as the code 308046B0AF4A39CB.)
export function isBrowser(app: string): boolean {
  // Look for the usual browser names inside the id.
  return /chrome|msedge|firefox|brave|opera|vivaldi|308046B0AF4A39CB/i.test(app);
}

// A readable name made from the id: "Spotify.exe" gives "Spotify", "io.github.x.riff" gives "Riff".
export function appName(app: string): string {
  // Take the part after "!" (Store apps), drop ".exe", take the last dotted piece.
  const last = app.split("!").pop()!.replace(/\.exe$/i, "").split(".").pop() || app;
  // Capital first letter.
  return last.charAt(0).toUpperCase() + last.slice(1);
}

// Call a function whenever the list changes, here or in the other window.
export function onAppsChange(listener: () => void): void {
  // Changes made in this window.
  listeners.add(listener);
  // Changes made in the other window.
  window.addEventListener("storage", (event) => {
    // Only our list (a null key = everything was cleared).
    if (event.key === KEY || event.key === null) listener();
  });
}

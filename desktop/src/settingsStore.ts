// THE SETTINGS STORE. It keeps the CURRENT value of every setting, hands them out, changes them safely, and saves them so they survive a restart.
// The list of settings itself (names, limits, defaults) lives in settings.ts. This file only holds and saves the values. Nothing visible changes yet.

// Bring in the helpers and types from the settings list.
import { SETTINGS, findSetting, defaultValues, cleanValue, type SettingValue } from "./settings";

// The name under which everything is saved in the browser storage. Changing it would make old saved values invisible.
const STORAGE_KEY = "islet-settings";

// The current values, for example { openWidth: 420, look: "attached", ... }. Only this file may change it.
let values: Record<string, SettingValue> = defaultValues();

// Everyone who wants to hear about changes (later: the island and the settings window). Each one is a function we call with the setting id and its new value.
const listeners: ((id: string, value: SettingValue) => void)[] = [];

// Write the current values into the browser storage as text.
function save(): void {
  // Saving can fail (storage full or blocked), so try and ignore a failure: the settings still work for this run.
  try {
    // Turn the values object into text and store it under our name.
    localStorage.setItem(STORAGE_KEY, JSON.stringify(values));
  } catch {
    // Nothing to do: we just could not save this time.
  }
}

// Read the saved values back (called once at start). Anything missing or broken falls back to the default.
export function loadSettings(): void {
  // Start from the defaults so a setting that was never saved still has a value.
  const fresh = defaultValues();
  // Reading and parsing can fail (nothing saved, broken text), so guard it.
  try {
    // Get the saved text, or null when nothing was saved yet.
    const text = localStorage.getItem(STORAGE_KEY);
    // Only continue when something was saved.
    if (text !== null) {
      // Turn the text back into an object.
      const saved: unknown = JSON.parse(text);
      // Only continue when it really is an object (not a number, not null).
      if (typeof saved === "object" && saved !== null) {
        // Go through every setting we know about.
        for (const setting of SETTINGS) {
          // Take the saved value (if any) and let cleanValue make it safe, so a broken value can never reach the island.
          fresh[setting.id] = cleanValue(setting, (saved as Record<string, unknown>)[setting.id]);
        }
      }
    }
  } catch {
    // Broken saved text: ignore it and keep the defaults.
  }
  // Make the checked values the current ones.
  values = fresh;
}

// Get the current value of one setting. Unknown ids give undefined.
export function getSetting(id: string): SettingValue | undefined {
  // Just look it up in the current values.
  return values[id];
}

// Get a copy of all current values (a copy, so nobody can change ours by accident).
export function getAllSettings(): Record<string, SettingValue> {
  // Copy the object.
  return { ...values };
}

// Change one setting. The value is made safe first (limits, allowed choices), then saved, then everyone listening is told.
export function setSetting(id: string, value: unknown): void {
  // Find the description of this setting.
  const setting = findSetting(id);
  // An id we do not know: do nothing.
  if (!setting) return;
  // Make the value safe for this setting.
  const clean = cleanValue(setting, value);
  // Same as before: nothing to save and nobody to tell.
  if (values[id] === clean) return;
  // Remember the new value.
  values[id] = clean;
  // Save to the browser storage.
  save();
  // Tell every listener what changed.
  for (const listener of listeners) listener(id, clean);
}

// Put one setting back to its default value (goes through setSetting, so it is saved and announced).
export function resetSetting(id: string): void {
  // Find the setting to know its default.
  const setting = findSetting(id);
  // Unknown id: nothing to do.
  if (!setting) return;
  // Set it to the default.
  setSetting(id, setting.default);
}

// Put EVERY setting back to its default.
export function resetAllSettings(): void {
  // Reset them one by one so each change is saved and announced.
  for (const setting of SETTINGS) resetSetting(setting.id);
}

// Ask to be told whenever a setting changes. Returns a function that stops the listening again.
export function onSettingChange(listener: (id: string, value: SettingValue) => void): () => void {
  // Remember the listener.
  listeners.push(listener);
  // Give back a "stop listening" function.
  return () => {
    // Find where the listener sits in the list.
    const index = listeners.indexOf(listener);
    // Remove it if it is still there.
    if (index >= 0) listeners.splice(index, 1);
  };
}

// The island and the settings window are two separate pages, so the listeners above only reach the page they live in. When ANOTHER page saves a setting, the browser sends this page a "storage" event. We use it to read the new values and tell our own listeners, so a change in the settings window reaches the island live (and the other way round).
window.addEventListener("storage", (event) => {
  // Only react to our own saved settings, not to anything else in the storage (the key is null when everything was cleared, which we ignore).
  if (event.key !== STORAGE_KEY) return;
  // Remember the values we had, to see which ones changed.
  const before = values;
  // Read the saved values again (this makes them the current ones, checked for safety).
  loadSettings();
  // Go through every setting we know about.
  for (const setting of SETTINGS) {
    // Same value as before: nothing to announce.
    if (before[setting.id] === values[setting.id]) continue;
    // Changed by the other page: tell every listener in this page, as setSetting would.
    for (const listener of listeners) listener(setting.id, values[setting.id]);
  }
});
// Settings: the window's own preferences (Settings object) and its saved "version" line, shared by every page.
// `settings` and `version` are live bindings: importers always see the current value, and only this file can replace them
// (setSettings / setVersion). Moved out of main.ts (Tidy 4, A1) with the code unchanged.

import { Bridge } from "../../shared/core/bridge";
import { DEFAULT_SETTINGS, type Settings } from "../../shared/core/state";
import { flashSaved } from "./pageKit";

export let settings: Settings = { ...DEFAULT_SETTINGS };
export let version = "";

export function setSettings(next: Settings): void {
  settings = next;
}

export function setVersion(v: string): void {
  version = v;
}

export async function save() {
  try {
    await Bridge.saveSettings(settings);
    flashSaved();
  } catch {
    flashSaved(false);
  }
}

let saveSoonTimer = 0;
export function saveSoon() {
  window.clearTimeout(saveSoonTimer);
  saveSoonTimer = window.setTimeout(() => void save(), 350);
}

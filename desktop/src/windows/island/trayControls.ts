// The tray menu's Show Mochi and Black / Frost / Glass items (src-tauri/src/tray.rs sends them as "tray" events).
// This file applies them the same way Settings does, and tells the tray what is really on (Bridge.traySync) so its checks
// stay right when Settings (or a voice command) changes the same thing.

import { Bridge } from "../../shared/core/bridge";
import { State, THEME_OF_MATERIAL, readExtras, writeExtras, type CompactStyle } from "../../shared/core/state";
import { announceFeaturesChanged, getFeatures, onFeatures, postFeatures } from "../../shared/core/featuresCache";

let mochiOn = false;
let lastSent = "";

/** Sends the tray its checks, only when something changed (State notifies many times a second). */
function sync(force = false): void {
  const material = State.extras.compactStyle;
  const key = `${mochiOn}|${material}`;
  if (!force && key === lastSent) return;
  lastSent = key;
  void Bridge.traySync(mochiOn, material);
}

/** Start-up: keep the tray's checks in step with the backend's Show Mochi and the island material. */
export function startTraySync(): void {
  onFeatures((f) => { mochiOn = f.feature_mascot === true; sync(); });
  State.subscribe(() => sync());
  sync();
  void getFeatures(0, true);
}

/** A tray click: "mochi:on" / "mochi:off" / "material:black|frost|glass". Returns false when it is not one of ours. */
export function handleTray(what: string): boolean {
  if (what === "mochi:on" || what === "mochi:off") { void setMochi(what === "mochi:on"); return true; }
  if (what.startsWith("material:")) {
    const m = what.slice("material:".length) as CompactStyle;
    if (m in THEME_OF_MATERIAL) State.setTheme(THEME_OF_MATERIAL[m]);   // writes the material and redraws the island at once
    sync(true);
    return true;
  }
  return false;
}

/** Same as Settings > Mochi > Show Mochi: the backend switch (and Mochi on screen goes off with it), then every window re-reads. */
async function setMochi(on: boolean): Promise<void> {
  const patch: Record<string, unknown> = { feature_mascot: on };
  if (!on) patch.feature_mascot_stay = false;   // no Mochi, nothing on screen
  const ok = await postFeatures(patch);
  if (ok) {
    mochiOn = on;
    writeExtras({ features: { ...readExtras().features, mascot: on, ...(on ? {} : { mascot_stay: false }) } });
    announceFeaturesChanged();
  }
  sync(true);   // the tray flipped its check itself: put it back if the backend did not take it
}

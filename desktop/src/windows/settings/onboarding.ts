// First-launch setup / tour glue: the "done" flag and what the wizard (setupWizard.ts) is handed to read and write.
// Tidy 4 A8: moved out of main.ts, text unchanged except that `showOnboarding` takes the Settings root element as its first argument
// (it used to read the module-level `root` of main.ts).

import { normalizeAutoHide } from "../../shared/core/autohide";
import type { Settings } from "../../shared/core/state";
import { LYRA } from "./pageKit";
import { settings, save } from "./settingsStore";
import { loadPrefs } from "./prefs";
import { readIslandTheme, readIslandPosition, writeIslandTheme, writeIslandPosition } from "./islandPrefs";
import { featureIsOn, applyFeature } from "./pages/featuresPage";
import { showSetupWizard } from "./setupWizard";

// The wizard itself lives in setupWizard.ts; this only hands it what it needs to read and write.
const ONBOARDING_KEY = "lyra-onboarding-complete";

export function onboardingDone(): boolean {
  try { return window.localStorage.getItem(ONBOARDING_KEY) === "1"; } catch { return false; }
}

function markOnboardingDone() {
  try { window.localStorage.setItem(ONBOARDING_KEY, "1"); } catch { /* ignore */ }
}

export async function showOnboarding(root: HTMLElement, opts: { replay?: boolean } = {}): Promise<void> {
  await showSetupWizard({
    root,
    replay: !!opts.replay,
    lyra: LYRA,
    loadPrefs,
    featureIsOn,
    applyFeature,
    theme: { read: readIslandTheme, write: writeIslandTheme },
    position: { read: readIslandPosition, write: writeIslandPosition },
    settings: {
      get islandAutoHide() { return normalizeAutoHide(settings.islandAutoHide); }, set islandAutoHide(v) { settings.islandAutoHide = v; },
      get screen() { return settings.screen; }, set screen(v: string) { settings.screen = v as Settings["screen"]; },
      get autostart() { return settings.autostart; }, set autostart(v: boolean) { settings.autostart = v; },
    },
    saveSettings: save,
    markDone: markOnboardingDone,
  });
}

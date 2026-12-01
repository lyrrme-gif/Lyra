// Settings > System: the three cards "Sound & startup", "Appearance" (white theme of this window) and "Performance" (Eco mode).
// Tidy 4 A6: moved out of main.ts, text unchanged. main.ts still builds the System page: `[appearanceCard(), soundCard(), ecoCard(featurePrefs, voicePrefs)]`.

import { h } from "../../../shared/views/dom";
import { readExtras, writeExtras } from "../../../shared/core/state";
import { setEco } from "../../../shared/core/eco";
import { card, item, toggle } from "../pageKit";
import { settings, save, saveSoon } from "../settingsStore";
import { type Prefs, prefToggle } from "../prefs";

export function soundCard(): HTMLElement {
  const volume = h("input", {
    type: "range",
    min: "0",
    max: "0.2",
    step: "0.01",
    value: String(settings.soundVolume),
  }) as HTMLInputElement;
  volume.addEventListener("input", () => {
    settings.soundVolume = Number(volume.value);
    saveSoon();
  });
  return card(
    "Sound",
    item(
      "Sound",
      "Sound effects played by the island. Use the slider for volume.",
      toggle(settings.soundEnabled, (v) => {
        settings.soundEnabled = v;
        void save();
      }),
      volume,
    ),
    item(
      "Island interaction sounds",
      "The little sounds the island makes when you click it, hover it, or it opens and closes. Switch off to keep it quiet; notification and activity sounds are not affected. The Mochi's own sounds have a separate switch on the Mochi page.",
      toggle(readExtras().uiSounds !== false, (v) => {
        writeExtras({ uiSounds: v });
      }),
    ),
  );
}

/** Settings > General > Startup: launch Lyra when Windows starts. */
export function startupCard(): HTMLElement {
  return card(
    "Startup",
    item(
      "Launch at startup",
      "Start Lyra's island when you sign in to Windows.",
      toggle(settings.autostart, (v) => {
        settings.autostart = v;
        void save();
      }),
    ),
  );
}

/** Settings > System > Appearance: the white theme of THIS window (UiExtras.settingsLight). It applies at once; design/boot.ts reads the same
 *  stored choice when the window starts. The island and every other window stay dark. */
export function appearanceCard(): HTMLElement {
  return card(
    "Appearance",
    item(
      "White theme",
      "Show this Settings window in white instead of dark. Only Settings changes: the island and Mochi look the same.",
      toggle(readExtras().settingsLight === true, (v) => {
        writeExtras({ settingsLight: v });
        document.documentElement.dataset.dTheme = v ? "light" : "dark";   // at once (boot.ts only runs when the window starts)
      }),
    ),
  );
}

/** Eco mode lives on System (not on the Features page). Changes apply at once in every window (core/eco.ts).
 *  Some backend polling intervals apply after the backend restarts. */
export function ecoCard(featPrefs: Prefs, voicePrefs: Prefs): HTMLElement {
  return card(
    "Performance",
    item(
      "Eco mode",
      "Lower CPU and GPU use: no shadows, blurs or filters; idle Mochi drops to a few FPS; eyes stop following the cursor; decorative animations pause; geometry and event polls slow down. Switch off to restore full 60 FPS visual quality.",
      toggle(featPrefs.data.feature_eco_mode === true, (v) => {
        setEco(v);                                    // instant in every open window
        featPrefs.set("feature_eco_mode", v);         // saved in the backend
      }),
    ),
    item(
      "Keep Lyra out of the way",
      "Runs Lyra's engine at below-normal priority, so games and other apps always get the processor first. Applies the next time the backend starts.",
      prefToggle(voicePrefs, "low_priority_backend"),
    ),
  );
}

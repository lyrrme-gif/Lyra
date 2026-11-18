// Runs first in every window (linked from each HTML file). It only sets attributes
// and CSS variables on <html>: theme, density, motion, and the accent hue that
// drives the tonal palette in tokens.css. It never touches the page's DOM.
//
// The look is fixed apart from one choice: the Settings window is dark, or white when Settings > System > "White theme" is on
// (UiExtras.settingsLight in localStorage "lyra-ui-extras"; the switch also sets data-d-theme itself, so it applies at once). The island and
// every other window are always dark, with the blue accent and Cozy spacing. Only reduced motion still varies, and it follows the Windows
// "show animations" setting by itself.

import { hueOf } from "./color";
import "../core/eco";
import "./eco.css";

const ACCENT = "#3b8cff";   // blue
const root = document.documentElement;
const isSettings = /settings/i.test(location.pathname) || document.body?.classList.contains("settings-window");
const reduceQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");

/** Settings only: is the white theme switched on? (Read straight from localStorage: this file must stay free of the app's own modules.) */
function settingsLight(): boolean {
  if (!isSettings) return false;
  try {
    return (JSON.parse(window.localStorage.getItem("lyra-ui-extras") || "{}") as { settingsLight?: unknown }).settingsLight === true;
  } catch {
    return false;   // hardened WebView / bad JSON: dark
  }
}

function applyAll(): void {
  if (isSettings && root.style.getPropertyValue("--accent") !== ACCENT) root.style.setProperty("--accent", ACCENT);
  root.dataset.dTheme = settingsLight() ? "light" : "dark";   // the island and every other window are always dark
  root.dataset.dDensity = "cozy";
  // Settings never animates (settings-still.css); every other window follows the system "reduce motion" setting
  if (isSettings || reduceQuery?.matches) root.dataset.dMotion = "reduce"; else delete root.dataset.dMotion;
  const hue = String(hueOf(ACCENT));
  if (hue !== root.style.getPropertyValue("--p4-h")) root.style.setProperty("--p4-h", hue);
}

applyAll();
reduceQuery?.addEventListener?.("change", applyAll);

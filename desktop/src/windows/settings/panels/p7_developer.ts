// Phase 7: Settings -> Advanced -> "Developer".
// A short, read-only reference for the switches that are meant for whoever builds or debugs Lyra. They are environment
// variables read when the backend starts, plus one test-mode key in settings.json (proactive_debug_seconds). None of them
// has an editable row on purpose: a normal user should never need them, and none can be changed (or reset) from here.
// Built with the same card / item helpers as every other page (handed in by main.ts). Nothing is stored or sent.

import { h } from "../../../shared/views/dom";
import type { Kit } from "./p9_common";

/** [row title, the name shown on the right, plain-words explanation] */
const ROWS: Array<[string, string, string]> = [
  [
    "How to set these",
    "environment variable",
    "Most of this card is Windows environment variables, read when the backend starts. In PowerShell, set one for the window you start Lyra from, for example $env:LYRA_TRACE = \"1\". To keep it, run setx LYRA_TRACE 1 and start Lyra again. Lyra does not read a .env file by itself.",
  ],
  [
    "Live trace",
    "LYRA_TRACE",
    "Off by default. Set it to 1 and Lyra writes [trace] lines to the log: key presses (never the letters themselves), clicks, a heartbeat and CPU/GPU use. Dictated words do appear in it, so read a log before you send it to anyone. LYRA_TRACE_RES is how often it measures, in seconds (default 5, 0 = never). LYRA_TRACE_PIDMAP=1 also matches windows to processes, which can freeze each window for a moment, so use it only when you need it. LYRA_QUIET (any value) stops the backend printing in its terminal window; the log file is still written.",
  ],
  [
    "Settings log",
    "LYRA_SETTINGS_LOG",
    "Works only while the live trace is on. It notes which Settings tab is loading and what that costs. LYRA_SETTINGS_LOG=0 turns off just this part. LYRA_SETTINGS_LOG_EVERY and LYRA_SETTINGS_LOG_GPU are how often it samples, in seconds (default 3 and 6).",
  ],
  [
    "Heads-up test mode",
    "proactive_debug_seconds",
    "A test mode for the proactive heads-ups (breaks, water, bedtime, busy PC). 0 is normal. A number above 0 (up to 3600) checks every heads-up you have switched on that often, in seconds, ignoring its usual limits; each one still waits out its own cooldown. It is not a variable and has no row on purpose: edit proactive_debug_seconds in settings.json in %APPDATA%\\Lyra, and put it back to 0 when you are done.",
  ],
  [
    "Other switches",
    "LYRA_NOTIFY",
    "LYRA_NOTIFY=0 turns off the notification watcher. LYRA_LYRICS_CACHE=0 turns off the lyrics cache on disk. LYRA_PRESENTMON is the path of PresentMon.exe for the FPS meter, for when it is not in engine\\bin or on the PATH. FFMPEG_BINARY is the path of an ffmpeg that Lyra uses for recordings instead of the one it brings.",
  ],
  [
    "Data folder and keys",
    "LYRA_DATA_DIR",
    "LYRA_DATA_DIR moves Lyra's data folder (normally %APPDATA%\\Lyra). LYRA_LEGACY_DIR is an old folder to copy files from, once. LYRA_SECRETS_BACKEND is auto, keyring or file: where keys are kept (default auto). LYRA_KEYRING_SERVICE is the name used in the keychain (default Lyra).",
  ],
  [
    "Set by Lyra, or only for one system",
    "LYRA_APP_VERSION",
    "LYRA_APP_VERSION is set by the app itself for the update check: do not set it. LYRA_LAYER_SHELL=0 (Linux only) turns off the layer-shell window. LYRA_BROWSER_SPIKE=<web address> is a test hook that opens the Browser tab five seconds after start.",
  ],
];

/** The "Developer" card for Settings -> Advanced. */
export function developerCards(kit: Kit): HTMLElement[] {
  return [
    kit.card(
      "Developer",
      ...ROWS.map(([label, name, hint]) => kit.item(label, hint, h("span", { class: "val", text: name }))),
    ),
  ];
}

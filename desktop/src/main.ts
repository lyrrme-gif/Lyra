// Bring in initNotch (makes the island work) and the functions that change its size, roundness, gap, idle delay and look, from notch.ts.
// Bring in setGlassTheme (draws the Glass and Frost themes, or stops them) from glass.ts.
import { setGlassTheme } from "./glass/glass";
import { initNotch, setSize, setIdleDelay, setAutoClose, setLook, setIdleLook, setEdgeTouch, setWakeDwell, islandTapFromRust } from "./notch";
// Bring in the list of every setting, so applyAllSettings can walk through all of them.
import { SETTINGS } from "./settings";
// Bring in the settings store: load the saved values, read one, change one, and hear about changes (also the ones made in the settings window).
import { loadSettings, getSetting, setSetting, onSettingChange } from "./settingsStore";
// Bring in "listen" from Tauri: it lets this page hear the messages (events) that the Rust side sends, for example from the tray menu.
import { listen } from "@tauri-apps/api/event";
// Bring in the type of the island's state, to know which look is on screen now.
import { state } from "./state";
// Bring in initIdle (fills the idle look with the real date, clock hands and battery level) from idle.ts.
import { initIdle } from "./idle";
// Bring in the activity manager: initActivities starts it, showActivity / endActivity / updateActivity are used by the pop-ups and by the console tests.
import { initActivities, registerActivity, showActivity, endActivity, updateActivity } from "./activities";
// Bring in the volume pop-up: importing the file registers it with the manager; initVolume starts listening to the speaker; showVolume is for the console tests.
import { initVolume, showVolume } from "./popups/volume";
// Bring in the brightness pop-up: initBrightness starts listening to the screen brightness; showBrightness is for the console tests.
import { initBrightness, showBrightness } from "./popups/brightness";
// Bring in the Bluetooth pop-up: initBluetooth starts listening to Bluetooth devices connecting and disconnecting; showBluetooth is for the console tests.
import { initBluetooth, showBluetooth } from "./popups/bluetooth";
// Bring in the Caps Lock pop-up: initLockKeys starts listening to Caps Lock; showLockKey is for the console tests.
import { initLockKeys, showLockKey } from "./popups/lockkeys";
// Bring in the notifications pop-up: initNotifications starts listening to Windows notifications; testNotification is for the console tests.
import { initNotifications, testNotification } from "./popups/notifications";
// Bring in the downloads pop-up: initDownloads starts listening to the Downloads folder watcher; testDownload is for the console tests.
import { initDownloads, testDownload } from "./popups/downloads";
// Bring in the timer pill: importing the file registers it with the manager; initTimerPill starts it (a running timer, pomodoro or stopwatch shows on the closed island).
import { initTimerPill } from "./popups/timer";
// Bring in the recording pill: importing the file registers it with the manager; initRecordPill starts it (a recording in OBS shows on the closed island: a red dot and the time, then a green "Saved" chip).
import { initRecordPill } from "./popups/record";
// Bring in the Shazam pill: importing the file registers it with the manager; initShazamPill starts it (a Shazam round shows on the closed island: dancing bars, then a song chip; a click on the chip opens the song).
import { initShazamPill } from "./popups/shazam";
// Bring in the power pop-up: initPower starts watching the charger and the charge; showPower is for the console tests.
import { initPower, showPower } from "./popups/power";
// Bring in the Wi-Fi pop-up: initWifi starts listening to wifi.rs; showWifi is for the console tests.
import { initWifi, showWifi } from "./popups/wifi";
// Bring in the to-do reminder: initTodoReminder watches the due times; testTodoReminder is for the console.
import { initTodoReminder, testTodoReminder } from "./popups/todoreminder";
// Bring in the drag-a-file-onto-the-pill helper: it opens the island on the Clipboard tab while a file is dragged over the pill.
import { initDropOpen } from "./dropOpen";
// The shortcut pills left and right of the closed island.
import { initShortcuts } from "./shortcuts";
// The island visibility rules: "Desktop only" and "hide when touched inside an app" (task 106).
import { initIslandVisibility } from "./islandVisibility";
// The two edge docks (tall pills on the left and right edge of the screen).
import { initEdgeDock } from "./edgedock";
// Bring in the Copied chip: initCopied listens for new copies; showCopied is for the console test.
import { initCopied, showCopied } from "./popups/copied";

// Bring in the game pill: initGameMode starts listening to game mode (which game runs, its FPS / CPU / GPU / RAM) and sends the list of games to Rust; testGameMode is for the console tests.
import { initGameMode, testGameMode } from "./popups/gamemode";
// Bring in the Discord part: initDiscord starts the Rust Discord service (voice channel watcher).
import { initDiscord, testDiscord } from "./popups/discord";
// Bring in the music part: initMusic listens to what every app plays (Rust media.rs) and shows the music pill.
import { initMusic, testMusic } from "./popups/music";
// The water effect in the black theme (task 50): the island edge swells toward the cursor. Setting "blackSwell".
import { initBlackSwell } from "./glass/blackSwell";

// Bring in the tab system (initTabs) and the tabs themselves (Home, Timer). New tabs are added to the list in the initTabs call below.
import { initTabs, setTabOptions } from "./tabs/tabs";
import { homeTab } from "./home/home";
import { timerTab } from "./tabs/timer";
// The To-do tab (a list with ticks; its list is kept in src/tabs/todoStore.ts).
import { todoTab } from "./tabs/todo";
// The Clipboard tab (cards of what you copied; the engine is src-tauri/src/clipboard.rs).
import { clipboardTab } from "./tabs/clipboard";
// The Record tab (remote control of OBS Studio; its helper is src-tauri/src/record.rs).
import { recordTab } from "./tabs/record";
// invoke = call a Rust command (used to tell the clipboard engine about the "keep" setting).
import { invoke } from "@tauri-apps/api/core";
// The Music tab.
import { musicTab } from "./tabs/music";
// The Controls tab (brightness, volume, Wi-Fi, Bluetooth, night light, focus, power mode; its engine is src-tauri/src/controls.rs).
import { controlsTab } from "./tabs/controls";
// The Wallpaper tab (live video wallpaper behind the desktop icons; its engine is src-tauri/src/wallpaper.rs).
import { wallpaperTab } from "./tabs/wallpaper";
// Starts the last live wallpaper again at launch.
import { initWallpaperBoot } from "./wallpaperBoot";
// Bring in the wallpaper music bridge: it tells the live wallpaper page which song plays (step 4a).
import { initWallpaperMusic } from "./wallpaperMusic";
// The album art on the Windows lock screen (task 101, step 6).
import { initLockscreenMusic } from "./lockscreenMusic";
// Every tab, in the order of the dock. It is defined HERE, above the settings code, because applySetting (below) already needs it while the saved settings are applied. A new tab = add it to this list and give it a "tabOn_<id>" switch in settings.ts.
const allTabs = [homeTab, musicTab, timerTab, todoTab, clipboardTab, recordTab, controlsTab, wallpaperTab];

// Bring in initClickThrough (tells Rust where the island is, so clicks pass through the empty parts of the window) from clickthrough.ts.
import { initClickThrough } from "./clickthrough";

// Find the container box (id "app") that index.html gave us.
const app = document.querySelector<HTMLDivElement>("#app");
// Find the dock box (id "dock") and the tab area (id "tab-area").
const dock = document.querySelector<HTMLDivElement>("#dock");
const tabArea = document.querySelector<HTMLDivElement>("#tab-area");
// Find the pill box (id "notch") inside it.
const notch = document.querySelector<HTMLDivElement>("#notch");

// If any box is missing, something is wrong with index.html, so stop with a clear message.
if (!app || !notch || !dock || !tabArea) throw new Error("Box #app, #notch, #dock or #tab-area not found in index.html");

// Read the saved settings first, so everything below starts with the values the user chose last time.
loadSettings();

// Read a number setting. The store keeps numbers and words in one place, so turn the value into a number here (settings.ts already made sure it is a sensible one).
function num(id: string): number {
  // Number() turns the stored value into a number.
  return Number(getSetting(id));
}

// Tell the tab system which tabs are on and whether the dock shows, from the settings. A tab is on unless its switch ("tabOn_" + its id) says off. Before initTabs has run this does nothing (tabs.ts ignores it); main.ts calls it once more right after initTabs.
function applyTabs(): void {
  // The ids of the tabs whose switch is not "off".
  const enabled = allTabs.filter((tab) => getSetting(`tabOn_${tab.id}`) !== "off").map((tab) => tab.id);
  // Hand them over together with the dock switch and the "open on Home every time" switch.
  setTabOptions(enabled, getSetting("tabsDock") !== "off", getSetting("tabStartHome") !== "off");
}

// Make the island use ONE setting, by its id. This is the one place that knows which setting drives which part of the island.
function applySetting(id: string): void {
  // The look: plain text, so check it is one of the two allowed words, and only redraw when it differs from what is on screen.
  if (id === "look") {
    // Read the current value of the "look" setting.
    const look = getSetting("look");
    // Apply it only when valid and new.
    if ((look === "attached" || look === "floating") && look !== state.look) setLook(look);
  }
  // The theme: write it on the page's top element as data-theme, so the CSS (and later the glass drawing) can follow it. Only the three known words are accepted.
  else if (id === "theme") {
    // Read the current value of the "theme" setting.
    const theme = getSetting("theme");
    // Apply it only when it is one of the three.
    if (theme === "default" || theme === "glass" || theme === "frost") {
      document.documentElement.dataset.theme = theme;
      // Start or stop the live glass drawing for this theme.
      setGlassTheme(theme);
    }
  }
  // The dock switch, the "open on Home every time" switch or one of the tab switches ("tabOn_home", "tabOn_timer" ...): work out again which tabs are on and whether the dock shows.
  else if (id === "tabsDock" || id === "tabStartHome" || id.startsWith("tabOn_")) applyTabs();
  // The Clipboard "keep" switch: tell the Rust clipboard engine (it saves the list to disk while this is on, and wipes it at the next start when it is off). If there is no Rust (a plain browser) the call fails, which is fine.
  else if (id === "clipboardKeep") invoke("clipboard_set_keep", { keep: getSetting("clipboardKeep") === "on" }).catch(() => {});
  // The idle delay: the setting is in seconds, setIdleDelay wants milliseconds (1 second = 1000 ms).
  // The hold time at the top edge: the setting is in seconds, setWakeDwell wants milliseconds.
  else if (id === "hiddenWakeSeconds") setWakeDwell(num("hiddenWakeSeconds") * 1000);
  else if (id === "idleSeconds") setIdleDelay(num("idleSeconds") * 1000);
  // The auto-close time of the open island: the setting is in seconds (0 = off), setAutoClose wants milliseconds.
  else if (id === "autoCloseSeconds") setAutoClose(num("autoCloseSeconds") * 1000);
  // The idle look: plain text, so check it is one of the two allowed words before using it.
  else if (id === "idleLook") {
    // Read the current value of the "idleLook" setting.
    const idleLook = getSetting("idleLook");
    // Apply it only when valid.
    if (idleLook === "mini" || idleLook === "hidden") setIdleLook(idleLook);
  }
}

// Make the island use EVERY setting, one after another. Used once at start.
function applyAllSettings(): void {
  // Walk through the whole settings list and apply each one.
  for (const setting of SETTINGS) applySetting(setting.id);
}

// Use all saved settings right now, BEFORE the island is started: the sizes are then already in place when it draws for the first time, so it does not glide from the default size at start.
applyAllSettings();
// Start the parts of the closed pill (clock, date, battery, weather) BEFORE the island, so the pill already knows its automatic width when it is drawn for the first time (no glide at start).
initIdle();
// Start the island: from now on a click opens and closes it.
initNotch(notch);
// Whenever a setting changes later (in the settings window, by the tray, or by the L key), apply just that one.
onSettingChange((id) => applySetting(id));
// The tray menu (Attached look / Floating look) sends the message "look-changed" with the word attached or floating. Save it as the setting, which also updates the island and the settings window. The ".catch" keeps a plain browser tab (no Tauri) from showing an error: there is simply no tray there.
listen<string>("look-changed", (event) => setSetting("look", event.payload)).catch(() => {});
// The tray menu's theme lines (Black / Glass / Frost) send "theme-changed" with the word default, glass or frost. Save it as the "theme" setting, which switches the island and updates the settings window. Same ".catch" reason as above.
listen<string>("theme-changed", (event) => setSetting("theme", event.payload)).catch(() => {});
// Rust sends "edge-touch" (true / false) when the cursor touches or leaves the middle of the top edge of the screen. A hidden island uses it: resting there brings it back. The ".catch" keeps a plain browser tab (no Tauri) from showing an error.
listen<boolean>("edge-touch", (event) => setEdgeTouch(event.payload)).catch(() => {});
// Rust sends "island-tap" when it saw a mouse press on the island that the page may have missed (the window was still letting clicks fall through for a moment). A closed island then opens, unless the normal click arrived after all.
listen("island-tap", () => islandTapFromRust()).catch(() => {});
// Start the tabs: builds the pages of the Clock and Timer tabs and the dock buttons under the island. They only show while the island is open.
// Choose the tab to start on (the "Start tab" setting). tabs.ts falls back to the first tab if this id does not exist.
state.tab = String(getSetting("tabStart"));
// Build all tabs and the dock.
initTabs(allTabs, tabArea, dock);
// Now switch off the tabs and the dock that the settings say are off (if the start tab is one of them, the first tab that is on is shown instead).
applyTabs();
// Start click-through: from now on Rust knows where the island is, and clicks next to it reach the apps below the window.
initClickThrough(notch);
// Start the last live wallpaper again (only when the setting is on and its video file still exists; wallpaperBoot.ts checks that). "void" = we do not wait for it.
void initWallpaperBoot();
// Wallpaper music mode (task 101, step 4a): once per second, tell the wallpaper page which song plays (only does work while the setting "Wallpaper: music mode" is on).
initWallpaperMusic();
initLockscreenMusic();
// Start the activity manager: from now on pop-ups can take the island (each pop-up file registers itself with it).
initActivities();
// Start the volume pop-up: from now on a change of the speaker volume or mute shows on the island.
initVolume();

// Start the brightness pop-up: from now on a change of the screen brightness shows on the island.
initBrightness();

// Start the Bluetooth pop-up: from now on a paired device connecting or disconnecting shows on the island.
initBluetooth();

// Start the Caps Lock pop-up: from now on pressing Caps Lock shows on the island.
initLockKeys();

// Start the notifications pop-up: from now on a notification from any app shows on the island.
initNotifications();

// Start the downloads pop-up: from now on a browser saving a file shows on the island (name, size, speed), then a check mark when it is finished.
initDownloads();

// Start the timer pill: from now on a running timer, pomodoro or stopwatch shows on the closed island, and "Time's up" plays a chime when a countdown ends.
initTimerPill();

// Start the recording pill: from now on a recording in OBS shows on the closed island (a red dot and the time), and a green "Saved" chip shows when the file is saved. It keeps a link to OBS open while its setting is On.
initRecordPill();

// Start the Shazam pill: from now on a Shazam round shows on the closed island (moving bars and "Listening", then the song with its cover; a click opens it in Spotify).
initShazamPill();

// Start the power pop-up: from now on plugging in or pulling out the charger, and a low battery, show on the island.
initPower();
// Start the Wi-Fi pop-up: from now on joining or losing a Wi-Fi network shows on the island.
initWifi();
// Start the to-do reminder: from now on a to-do reaching its due time shows on the island.
initTodoReminder();
// Start the drag-a-file-onto-the-pill helper (after the tabs exist, it only reacts to dragging, so it can start here).
// Start the shortcut pills (after the tabs exist, so their icons can be found).
initShortcuts();
// Start the island visibility rules (task 106): "Desktop only" and "hide when touched inside an app".
initIslandVisibility();
// Start the two edge docks (after the tabs exist, so the Clipboard icon can be found).
initEdgeDock();
initDropOpen();
// Start the Copied chip: from now on every new copy shows a small chip on the island.
initCopied();

// Start game mode: from now on, when one of your games is in front, the island becomes a slim pill with FPS, CPU, GPU and RAM. The first start also scans the PC for installed games.
initGameMode();
// Start the Discord service (it stays off until the id and secret are set in the settings).
initDiscord();
// Start the music pill (it shows by itself while any app plays something).
initMusic();
  initBlackSwell(); // the black theme's water edge (task 50)

// TEMPORARY look switch (Phase 6): pressing the L key flips the island between the attached notch and the floating pill. It now goes through the setting (so it is saved and the settings window follows); the real switch is the tray menu and the settings window.
window.addEventListener("keydown", (event) => {
  // Typing in a text field (the To-do tab's add field) must never trigger it: "l" is just a letter there.
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
  // Only react to the plain L key (any case), not to L together with Ctrl or Alt (those belong to the browser or Windows).
  if (event.key.toLowerCase() === "l" && !event.ctrlKey && !event.altKey && !event.metaKey) setSetting("look", state.look === "attached" ? "floating" : "attached");
});

// Developer helper: put setSize, setIdleDelay and setLook on the page's "window" under the name "notch", so you can type them in the browser console (press F12). Examples: notch.setSize("open", 600, 240), notch.setIdleDelay(5000) and notch.setLook("floating"). notch.activities holds the pop-up manager: register (add a kind of pop-up), show, end, update. Example: notch.activities.show("volume").
(window as unknown as { notch: { setSize: typeof setSize; setIdleDelay: typeof setIdleDelay; setLook: typeof setLook; setIdleLook: typeof setIdleLook; setEdgeTouch: typeof setEdgeTouch; activities: { register: typeof registerActivity; show: typeof showActivity; end: typeof endActivity; update: typeof updateActivity } } }).notch = { setSize, setIdleDelay, setLook, setIdleLook, setEdgeTouch, activities: { register: registerActivity, show: showActivity, end: endActivity, update: updateActivity } };
// Console test for the volume pop-up: notch.volume(0.4, false) shows 40 percent, notch.volume(0, true) shows mute. It is the same function the speaker event calls.
(window as unknown as { notch: Record<string, unknown> }).notch.volume = showVolume;
// Console test for the brightness pop-up: notch.brightness(0.6) shows 60 percent.
(window as unknown as { notch: Record<string, unknown> }).notch.brightness = showBrightness;
// Console test for the Bluetooth pop-up: notch.bluetooth("WH-1000XM5", true) shows "Connected", notch.bluetooth("WH-1000XM5", false) shows "Disconnected".
(window as unknown as { notch: Record<string, unknown> }).notch.bluetooth = showBluetooth;
// Console test for the power pop-up: notch.power("charging", 0.54), notch.power("battery", 0.54) or notch.power("low", 0.2).
(window as unknown as { notch: Record<string, unknown> }).notch.power = showPower;
// Console test for the Wi-Fi pop-up: notch.wifi("Home network", true) or notch.wifi("Home network", false).
(window as unknown as { notch: Record<string, unknown> }).notch.wifi = showWifi;
// Console test for the to-do reminder: notch.todoReminder("Call mum").
(window as unknown as { notch: Record<string, unknown> }).notch.todoReminder = testTodoReminder;
// Console test for the Copied chip: notch.copied("text"), notch.copied("files") or notch.copied("image").
(window as unknown as { notch: Record<string, unknown> }).notch.copied = showCopied;
// Console test for the Caps Lock pop-up: notch.lockkey(true) shows "Caps Lock On", notch.lockkey(false) shows "Caps Lock Off".
(window as unknown as { notch: Record<string, unknown> }).notch.lockkey = showLockKey;
// Console test for the notifications pop-up: notch.notification("Discord", "Mira", "Are we on tonight?") shows one. Call it several times quickly to see the line grow ("+N"). Add "call" or "reminder" as the last word for the other colours.
(window as unknown as { notch: Record<string, unknown> }).notch.notification = testNotification;

// Console test for the downloads pop-up: notch.download("video.mp4") shows a running download. Add a phase ("start", "progress", "done", "canceled", "stalled"), the bytes saved and the speed to try the rest, and a last number to run two at once.
(window as unknown as { notch: Record<string, unknown> }).notch.download = testDownload;
// Console test for the game pill: notch.gamemode() shows it with made-up numbers (FPS 144, CPU 38, GPU 76, RAM 54, 67 degrees). Give your own: notch.gamemode(fps, cpu, gpu, ram, gpuTemp). notch.gamemodeOff() hides it.
(window as unknown as { notch: Record<string, unknown> }).notch.gamemode = testGameMode;
// Hide the test pill again (it tells game mode that no game runs).
(window as unknown as { notch: Record<string, unknown> }).notch.gamemodeOff = () => window.dispatchEvent(new CustomEvent("gamemode-test-off"));
// Console test for the Discord pill: notch.discord() shows it with 4 made-up people (the first one speaks, the second one is muted). Give a number for more or fewer: notch.discord(7) shows 5 pictures and "+2". notch.discordOff() hides it.
(window as unknown as { notch: Record<string, unknown> }).notch.discord = testDiscord;
// Hide the test pill again (it tells the Discord part that you left the channel).
(window as unknown as { notch: Record<string, unknown> }).notch.discordOff = () => window.dispatchEvent(new CustomEvent("discord-test-off"));
// Console test for the music pill: notch.music() shows a made-up song that plays, notch.music("paused") the same song paused (the wave rests). notch.musicOff() hides it.
(window as unknown as { notch: Record<string, unknown> }).notch.music = testMusic;
// Hide the test song again (it tells the music part that nothing plays).
(window as unknown as { notch: Record<string, unknown> }).notch.musicOff = () => window.dispatchEvent(new CustomEvent("music-test-off"));

// THE SETTINGS LIST (the "registry"). Every setting of the island is written ONCE here. The settings window will draw its pages from this list, so a new setting later = one new entry here and no new window code.
// This file only DESCRIBES the settings. It does not change the island and it does not save anything yet (saving is step 2).

// The kinds of value a setting can hold: "number" = a number you can type or slide, "choice" = pick one from a short list, "text" = a short piece of text you type or paste (for example a Discord id).
export type SettingKind = "number" | "choice" | "text";

// What a setting's value can be: a number (for "number") or a piece of text (for "choice", for example "attached").
export type SettingValue = number | string;

// One section of the settings window = one entry in the left sidebar. "id" is the short name used in the code, "label" is what the user reads.
export type Section = { id: string; label: string };

// One setting = one row on a page on the right side of the settings window.
export type Setting = {
  // The short unique name used in the code and in the saved file (for example "openWidth"). Never change it later, or saved values get lost.
  id: string;
  // Which section (sidebar entry) this setting belongs to. Must be an id from SECTIONS below.
  section: string;
  // The text the user reads next to the control (for example "Open width").
  label: string;
  // "number", "choice" or "text" (see above).
  kind: SettingKind;
  // The value used when nothing is saved yet, and the value "reset to default" goes back to.
  default: SettingValue;
  // For numbers: the smallest value allowed (optional).
  min?: number;
  // For numbers: the biggest value allowed (optional).
  max?: number;
  // For numbers: how much one click on the arrows changes the value (optional).
  step?: number;
  // For numbers: the unit written after the number, for example "px" (optional).
  unit?: string;
  // For choices: the allowed values with the text to show for each one (optional, only choices have it).
  options?: { value: string; label: string }[];
  // For text settings: true = the box hides what is typed (a password).
  secret?: boolean;
  // A short plain explanation shown under the control (optional).
  help?: string;
  // A small heading shown above this row when it differs from the row before it (optional). Rows of one group should follow each other.
  group?: string;
  // How the settings window draws the control (optional). "segments" = a row of buttons for a choice, "toggle" = an on / off switch for a choice whose values are on and off, "slider" = a slider for a number (see also below). Without it: a drop-down or a number box.
  // "buttons" = a list of buttons chosen from options (shortcut pills), "folder" = a folder chosen in the Windows window.
  control?: "segments" | "toggle" | "slider" | "buttons" | "folder";
  // For text settings: the most characters kept (optional, 200 without it).
  maxLength?: number;
};

// The sidebar entries, in the order they appear from top to bottom. Island comes first, as the user asked.
export const SECTIONS: Section[] = [
  // The size, shape and look of the island.
  { id: "island", label: "Island" },
  // What the island does when you leave it alone.
  { id: "idle", label: "Idle" },
  // The small pop-ups that take the island for a moment (volume first, more later).
  { id: "popups", label: "Pop-ups" },
  // The game pill (FPS, CPU, GPU, RAM) and the list of games it reacts to.
  { id: "gamemode", label: "Game mode" },
  // The Discord voice pill (who is talking in your voice channel).
  { id: "discord", label: "Discord" },
  // The music pill (what is playing: album picture, title, wave; placement and styles come later).
  { id: "music", label: "Music" },
  // The Home tab: its widgets (clock, date, calendar ...) and their settings.
  { id: "home", label: "Home" },
  // The tabs of the open island (Home, Timer ...) and the dock under it.
  { id: "tabs", label: "Tabs" },
  // The shortcut pills: small buttons left and right of the closed island (Shazam, tabs, Record, apps).
  { id: "shortcuts", label: "Shortcuts" },
  // The edge docks: tall pills on the left and right edge of the screen (task 92).
  { id: "edge", label: "Edge docks" },
];

// The size of the open island in pixels (the same numbers as --notch-open-w / -h in style.css). The Home tab uses them to work out its widget grid.
export const OPEN_SIZE = { width: 420, height: 180 };

// Every setting, in the order they appear on their page (top to bottom). The defaults are the same numbers as the start values in style.css.
export const SETTINGS: Setting[] = [
  // ---- Island section ----
  // Which look the island has: stuck to the top edge (notch) or free with a gap (pill). The tray menu will have the same choice.
  { id: "look", section: "island", label: "Look", kind: "choice", default: "attached", options: [{ value: "attached", label: "Attached (notch)" }, { value: "floating", label: "Floating (pill)" }], help: "Attached sticks to the top edge. Floating hangs a little below it." },
  // The theme of the island: plain black (default), see-through glass that bends the desktop behind it, or frosted (only the bottom part bends the desktop). The glass pictures come from Rust (glassdxgi.rs).
  { id: "theme", section: "island", label: "Theme", kind: "choice", default: "default", options: [{ value: "default", label: "Default (black)" }, { value: "glass", label: "Glass" }, { value: "frost", label: "Frost" }], help: "Glass shows the desktop behind the island bent like a lens. Frost is blurred, and only its bottom part bends. While a glass theme is on, screen recorders do not see the island." },
  { id: "blackSwell", section: "island", label: "Water edge (black theme)", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "The black island swells toward the cursor like a drop of water. Glass and Frost always do this by themselves." }, // task 50: kept on the user's request, can be switched off
  // The island's sizes are NOT settings (user, 2026-12-12): they always stay at the defaults written in style.css.
  // Task 99: optional auto-close of the OPEN island. 0 = off (only a click closes it).
  { id: "autoCloseSeconds", section: "island", label: "Close automatically after", kind: "number", default: 0, min: 0, max: 600, step: 1, unit: "sec", help: "0 = off: only a click closes the open island. Any other number: the open island also closes by itself after that many seconds. The count only runs while the cursor is off the island, and typing in it starts the count again." },
  // Task 106: when is the island on screen at all? Always, or only while the desktop is in front (no app window on top).
  { id: "islandVisibility", section: "island", label: "Island visibility", kind: "choice", default: "always", options: [{ value: "always", label: "Always shown" }, { value: "desktop", label: "Desktop only" }], help: "Always shown: the island is there in every app. Desktop only: inside an app the island hides to a thin line (rest on the top edge to bring it out) and comes back on the desktop." },
  // Task 106: for "Always shown" only: hide the island when the cursor touches it inside an app, so the thing behind it can be clicked.
  // Task 111: in full screen (video, game, F11) the island hides whatever the other settings say.
  { id: "islandFullscreenHide", section: "island", label: "Hide in full screen", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "While a video, game or app fills the whole screen, the island hides to its thin line, whatever the idle look is. Touch the top edge and the line grows; rest there and it comes out." },
  { id: "islandAppHide", section: "island", label: "Hide when touched inside an app", kind: "choice", default: "off", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Only for Always shown. While an app is in front, the island slides away when the cursor reaches it, so you can click what is behind it. Hold the cursor on the same spot and it comes back out." },
  // Task 106: how long the cursor must be held on the hidden island's spot before it comes back out.
  { id: "islandHoldSeconds", section: "island", label: "Hold time to bring it back", kind: "number", default: 0.6, min: 0.1, max: 10, step: 0.1, unit: "sec", help: "Only for Hide when touched: how long the cursor must stay on the island's spot before it comes back out." },

  // ---- Idle section ----
  // How many minutes the closed island waits, untouched, before it shrinks to the mini pill.
  { id: "idleSeconds", section: "idle", label: "Go idle after", kind: "number", default: 180, min: 1, max: 3600, step: 1, unit: "sec", help: "After this time the island shrinks to the mini pill (or hides, see Idle look). The cursor touching the mini pill wakes it up again." },
  // What the island becomes when the idle time is over: the tiny empty pill, or nothing at all (hidden). A hidden island comes back when the cursor rests on the top edge of the screen.
  { id: "idleLook", section: "idle", label: "Idle look", kind: "choice", default: "mini", options: [{ value: "mini", label: "Small pill (mini)" }, { value: "hidden", label: "Hidden" }], help: "Hidden: hold the cursor on the top edge of the screen (middle) to bring the island back." },
  // How long the cursor must rest on the top edge before a hidden island slides out.
  { id: "hiddenWakeSeconds", section: "idle", label: "Hold time to bring it out", kind: "number", default: 0.6, min: 0.1, max: 10, step: 0.1, unit: "sec", help: "Only for the Hidden look: how long the cursor must stay on the top edge before the island comes out." },
  // The four parts of the closed pill (task 60). Each one sits left, in the middle, right, or is off; the pill gets exactly as wide as what is on it.
  { id: "idleClockPlace", section: "idle", label: "Clock", kind: "choice", default: "left", options: [{ value: "left", label: "Left" }, { value: "middle", label: "Middle" }, { value: "right", label: "Right" }, { value: "off", label: "Off" }], help: "Where the clock sits on the closed pill. The pill is as wide as the parts on it." },
  // How the clock looks.
  { id: "idleClockStyle", section: "idle", label: "Clock style", kind: "choice", default: "hands", options: [{ value: "hands", label: "Two hands" }, { value: "face", label: "Hands in a ring" }, { value: "digital", label: "Digital time" }], help: "The digital time follows 24-hour / 12-hour in Settings > Home." },
  // Where the date sits.
  { id: "idleDatePlace", section: "idle", label: "Date", kind: "choice", default: "middle", options: [{ value: "left", label: "Left" }, { value: "middle", label: "Middle" }, { value: "right", label: "Right" }, { value: "off", label: "Off" }] },
  // How the date is written.
  { id: "idleDateFormat", section: "idle", label: "Date format", kind: "choice", default: "wdm", options: [{ value: "wdm", label: "Wed 9 Dec" }, { value: "dm", label: "9 Dec" }, { value: "wd", label: "Wed 9" }, { value: "num", label: "09/12" }] },
  // Where the battery sits.
  { id: "idleBatteryPlace", section: "idle", label: "Battery", kind: "choice", default: "right", options: [{ value: "left", label: "Left" }, { value: "middle", label: "Middle" }, { value: "right", label: "Right" }, { value: "off", label: "Off" }], help: "A PC without a battery shows nothing here, and takes no room." },
  // How the battery looks.
  { id: "idleBatteryStyle", section: "idle", label: "Battery style", kind: "choice", default: "ring", options: [{ value: "ring", label: "Ring" }, { value: "bar", label: "Bar" }, { value: "percent", label: "Number (87%)" }] },
  // Where the weather sits (off by default).
  { id: "idleWeatherPlace", section: "idle", label: "Weather", kind: "choice", default: "off", options: [{ value: "left", label: "Left" }, { value: "middle", label: "Middle" }, { value: "right", label: "Right" }, { value: "off", label: "Off" }], help: "The temperature of the city set in Settings > Home (Weather: city). It takes no room until the weather is known." },
  // How the weather looks.
  { id: "idleWeatherStyle", section: "idle", label: "Weather style", kind: "choice", default: "both", options: [{ value: "both", label: "Picture + temperature" }, { value: "temp", label: "Temperature only" }, { value: "icon", label: "Picture only" }] },

  // ---- Pop-ups section ----
  // Whether changing the speaker volume (or mute) shows a pop-up on the island.
  { id: "volumeEnabled", section: "popups", label: "Volume pop-up", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] },
  // How many seconds the volume pop-up stays on the island after the last change.
  { id: "volumeSeconds", section: "popups", label: "Volume pop-up stays for", kind: "number", default: 1.5, min: 0.5, max: 10, step: 0.5, unit: "s" },
  // Whether changing the screen brightness shows a pop-up on the island.
  { id: "brightnessEnabled", section: "popups", label: "Brightness pop-up", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] },
  // How many seconds the brightness pop-up stays on the island after the last change.
  { id: "brightnessSeconds", section: "popups", label: "Brightness pop-up stays for", kind: "number", default: 1.5, min: 0.5, max: 10, step: 0.5, unit: "s" },
  // Whether a Bluetooth device connecting or disconnecting shows a pop-up on the island.
  { id: "bluetoothEnabled", section: "popups", label: "Bluetooth pop-up", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] },
  // How many seconds the Bluetooth pop-up stays on the island. A little longer than volume, because the person has to read a name.
  { id: "bluetoothSeconds", section: "popups", label: "Bluetooth pop-up stays for", kind: "number", default: 2.5, min: 0.5, max: 10, step: 0.5, unit: "s" },
  // Whether plugging in / pulling out the charger and a low battery show a pop-up on the island.
  { id: "powerPillEnabled", section: "popups", label: "Charger and low battery pop-up", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Shows Charging / On battery when the charger changes, and Low battery once when the charge falls to the limit below. Only on a PC with a battery." },
  // The charge (percent) at which the Low battery pop-up shows, once, while the PC is not charging.
  { id: "powerLowPercent", section: "popups", label: "Low battery at", kind: "number", default: 20, min: 5, max: 50, step: 5, unit: "%" },
  // How many seconds the power pop-up stays on the island.
  { id: "powerSeconds", section: "popups", label: "Power pop-up stays for", kind: "number", default: 3, min: 1, max: 10, step: 0.5, unit: "s" },
  // Whether connecting to or losing a Wi-Fi network shows a pop-up on the island.
  { id: "wifiPillEnabled", section: "popups", label: "Wi-Fi pop-up", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Shows the network name with Connected or Disconnected when the PC joins or loses a Wi-Fi network." },
  // How many seconds the Wi-Fi pop-up stays on the island.
  { id: "wifiSeconds", section: "popups", label: "Wi-Fi pop-up stays for", kind: "number", default: 2.5, min: 0.5, max: 10, step: 0.5, unit: "s" },
  // Whether a to-do reaching its due time shows a reminder on the island.
  { id: "todoReminderEnabled", section: "popups", label: "To-do reminder", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Shows the to-do and Due now when its due time arrives. Set a due time with the clock button next to the typing field on the To-do tab." },
  // How many seconds the to-do reminder stays on the island.
  { id: "todoReminderSeconds", section: "popups", label: "To-do reminder stays for", kind: "number", default: 5, min: 1, max: 20, step: 1, unit: "s" },
  // Whether copying something shows a small "Copied" chip on the island.
  { id: "copiedPillEnabled", section: "popups", label: "Copied chip", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "A small green check and the word Copied (File copied, Picture copied) when you copy something. Passwords copied from a password manager are skipped, like on the Clipboard tab." },
  // How many seconds the Copied chip stays on the island.
  { id: "copiedSeconds", section: "popups", label: "Copied chip stays for", kind: "number", default: 1.5, min: 0.5, max: 5, step: 0.5, unit: "s" },
  // Whether pressing Caps Lock shows a pop-up on the island.
  { id: "lockKeysEnabled", section: "popups", label: "Caps Lock pop-up", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] },
  // The small "Unlocked" pop-up on the island when the Windows lock screen is unlocked (task 101, step 5c). It uses the Caps Lock pop-up's time on screen.
  { id: "lockKeysUnlocked", section: "popups", label: "Unlocked pop-up", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] },
  // How many seconds the Caps Lock pop-up stays on the island after the last key press.
  { id: "lockKeysSeconds", section: "popups", label: "Caps Lock pop-up stays for", kind: "number", default: 1.5, min: 0.5, max: 10, step: 0.5, unit: "s" },
  // Whether a running timer, pomodoro or stopwatch shows on the closed island (a pill with a small ring and the time; when something else has the main pill it becomes a small side pill).
  { id: "timerPillEnabled", section: "popups", label: "Timer on the pill", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] },
  // Whether a chime plays when a timer or a pomodoro part reaches zero.
  { id: "timerSound", section: "popups", label: "Timer: sound at the end", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] },
  // How many seconds the "Time's up" message stays on the island after a timer reaches zero.
  { id: "timerAlertSeconds", section: "popups", label: "Timer: \"Time's up\" stays for", kind: "number", default: 6, min: 2, max: 30, step: 1, unit: "s" },
  // Whether a recording shows on the closed island (a red dot, the time and REC; a green "Saved" chip when the file is saved). It needs a link to OBS, so while this is On the app keeps that link open.
  { id: "recordPillEnabled", section: "popups", label: "Recording on the pill", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Needs OBS with its WebSocket server on (OBS > Tools > WebSocket Server Settings). While this is On the app keeps a link to OBS open and tries again every few seconds when OBS is closed. The address and password are in Settings > Tabs." },
  // How many seconds the green "Saved" chip stays on the island after OBS has saved a recording.
  { id: "recordSavedSeconds", section: "popups", label: "Record: \"Saved\" stays for", kind: "number", default: 2.5, min: 1, max: 10, step: 0.5, unit: "s" },
  // Whether a Shazam round shows on the closed island (dancing bars while listening, then a song chip with the cover, title and artist; a click opens the song in Spotify). The round itself is started by the Shazam widget on Home.
  { id: "shazamPillEnabled", section: "popups", label: "Shazam on the pill", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Start a round with the Shazam widget on Home (button or automatic mode). While it listens the pill shows moving bars, then the song." },
  // How many seconds the song chip stays on the island after Shazam found a song.
  { id: "shazamPillSeconds", section: "popups", label: "Shazam: song chip stays for", kind: "number", default: 6, min: 2, max: 20, step: 1, unit: "s" },
  // Whether a notification from any app shows on the island.
  { id: "notificationsEnabled", section: "popups", label: "Notifications", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Needs the app's notifications to be allowed in Windows (Settings > System > Notifications)." },
  // How many seconds each notification stays on the island. Several waiting ones are shown one after another.
  { id: "notificationsSeconds", section: "popups", label: "Each notification stays for", kind: "number", default: 4, min: 1, max: 20, step: 0.5, unit: "s" },
  // Whether a download shows on the island while a browser saves a file.
  { id: "downloadsEnabled", section: "popups", label: "Downloads", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Watches the Windows Downloads folder. While a download runs the island shows it; the finished (or cancelled) chip stays for the time below." },
  // How many seconds the "finished" or "canceled" chip stays on the island (a running download stays until it is over).
  { id: "downloadsSeconds", section: "popups", label: "Finished download stays for", kind: "number", default: 2.2, min: 0.5, max: 10, step: 0.1, unit: "s" },

  // ---- Game mode section ----
  // Whether game mode works at all: when one of your games is in front the island becomes a slim pill with its numbers. The list of games is under these settings.
  { id: "gameModeEnabled", section: "gamemode", label: "Game mode", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "While a game runs, Caps Lock watching is paused (some anti-cheat programs dislike keyboard hooks). Games are never found by full screen, only from the list below." },
  // Show the frames per second on the pill.
  { id: "gameModeFps", section: "gamemode", label: "Show FPS", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Counted from the game's DirectX 9 / 10 / 11 / 12 pictures. Games that only use OpenGL or Vulkan show a dash." },
  // Show the processor use on the pill.
  { id: "gameModeCpu", section: "gamemode", label: "Show CPU", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] },
  // Show the graphics card use (and its temperature, with an NVIDIA card) on the pill.
  { id: "gameModeGpu", section: "gamemode", label: "Show GPU (with temperature)", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "The temperature needs an NVIDIA card." },
  // Show the memory use on the pill.
  { id: "gameModeRam", section: "gamemode", label: "Show RAM", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] },
  // Switch the Discord voice pill on or off.
  { id: "discordPill", section: "discord", label: "Voice pill", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "While you are in a Discord voice channel the island shows who is there (green ring = speaking, dim = muted)." },
  // Show the mute / deafen / leave buttons when the cursor is on the Discord pill.
  { id: "discordButtons", section: "discord", label: "Hover buttons", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "With the cursor on the voice pill, the channel name makes room for mute, deafen and leave buttons." },
  // The Discord application id (the long number of your free developer app at discord.com/developers). Empty = the Discord pill stays off.
  { id: "discordClientId", section: "discord", label: "Application (client) ID", kind: "text", default: "", help: "From your free Discord developer app (discord.com/developers > your app > General Information). Add the redirect http://localhost under OAuth2." },
  // The secret of the same app. Saved on this PC only, in the same place as the other settings.
  { id: "discordClientSecret", section: "discord", label: "Client secret", kind: "text", default: "", help: "From OAuth2 > Client secret. Keep it private: it is saved on this PC only." },
  // ---- Music section ----
  // Switch the music pill on or off.
  { id: "musicPill", section: "music", label: "Music pill", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "While an app plays something the island shows the album picture, the song and a small wave. Works with every app that shows up in the Windows media controls." },
  // Where the album art sits in the music pill.
  { id: "musicArtPlace", section: "music", label: "Album art", kind: "choice", default: "left", options: [{ value: "left", label: "Left" }, { value: "middle", label: "Middle" }, { value: "right", label: "Right" }, { value: "off", label: "Off" }], help: "Where the album picture sits." },
  // Where the song name sits in the music pill.
  { id: "musicTextPlace", section: "music", label: "Song name", kind: "choice", default: "middle", options: [{ value: "left", label: "Left" }, { value: "middle", label: "Middle" }, { value: "right", label: "Right" }, { value: "off", label: "Off" }], help: "Where the title and artist sit." },
  // What the text part of the music pill shows.
  { id: "musicText", section: "music", label: "Text shows", kind: "choice", default: "song", options: [{ value: "song", label: "Song name" }, { value: "lyrics", label: "Lyrics" }], help: "Lyrics follow the song line by line. Between lines, or when none are found, the song name is shown." },
  // How lyric lines are animated.
  { id: "musicLyricStyle", section: "music", label: "Lyrics style", kind: "choice", default: "dim", options: [{ value: "line", label: "Whole line" }, { value: "words", label: "Word by word" }, { value: "dim", label: "Word by word, rest of the line dim" }, { value: "grow", label: "Word by word, pill grows" }], help: "Used when Text shows is Lyrics. Songs without word timing show the whole line unless guessing is on." },
  // Guess word times for lines that have none.
  { id: "musicLyricGuess", section: "music", label: "Guess word timing", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "For songs without word timing, spread the words over the line. It is a guess, so it can be a bit early or late. Off = show those lines whole." },
  // Where the wave sits in the music pill.
  { id: "musicWavePlace", section: "music", label: "Wave", kind: "choice", default: "right", options: [{ value: "left", label: "Left" }, { value: "middle", label: "Middle" }, { value: "right", label: "Right" }, { value: "off", label: "Off" }], help: "Where the moving bars sit." },
  // The look of the album picture in the music pill.
  { id: "musicArtStyle", section: "music", label: "Album art style", kind: "choice", default: "rounded", options: [{ value: "rounded", label: "Plain cover" }, { value: "sleeve", label: "Cover with a record sliding out" }, { value: "label", label: "Record with the cover as its label" }], help: "Sleeve: a square cover with a record behind it, like Lyra's (it turns while the song plays, a needle arm moves along with the song; on the Music tab you can hold the record and turn it to jump forward or back). Label: a round record that turns, with the cover in the middle." },
  // The look of the wave in the music pill.
  { id: "musicWaveStyle", section: "music", label: "Wave style", kind: "choice", default: "bars", options: [{ value: "bars", label: "Bars (from the middle)" }, { value: "equalizer", label: "Equalizer (from the bottom)" }, { value: "sine", label: "Flowing line" }, { value: "pulse", label: "Pulse (dot with ripples)" }], help: "How the moving part looks. Where it sits is set by dragging it in the preview above." },
  // Hide sessions that Windows calls a video.
  { id: "musicOnly", section: "music", label: "Music only", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Hides anything the app reports as a video. Some browsers report videos as music: switch browsers off below if that happens." },
  // Allow or ignore all web browsers at once.
  { id: "musicBrowsers", section: "music", label: "Show browsers", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Off = nothing playing in a web browser reaches the music pill." },
  // Music tab: button style.
  { id: "tabMusicButtons", section: "music", label: "Music tab: buttons", kind: "choice", default: "plain", options: [{ value: "plain", label: "Plain" }, { value: "circle", label: "Circles" }, { value: "solid", label: "White play button" }] },
  // Music tab: time line style.
  { id: "tabMusicLine", section: "music", label: "Music tab: time line", kind: "choice", default: "bar", options: [{ value: "bar", label: "Bar" }, { value: "dot", label: "Bar with knob" }, { value: "wavy", label: "Flowing wave" }, { value: "pixels", label: "Pixels" }, { value: "song", label: "Song shape" }, { value: "dots", label: "Dots" }, { value: "ticks", label: "Ticks" }, { value: "pulse", label: "Pulse" }] },
  { id: "tabMusicWave", section: "music", label: "Music tab: wave along the bottom edge", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] }, // a soft white mountain wave at the bottom of the island (user, 2026-12-11)
  { id: "tabMusicTilt", section: "music", label: "Music tab: cover leans toward the mouse", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] }, // the cover looks at the mouse (like Lyra)
  // ---- Tabs section ----
  // Show the dock (the bar of icons under the open island that switches tabs) or hide it. It also hides by itself when fewer than two tabs are on, because one tab needs no bar to choose from.
  { id: "tabsDock", section: "tabs", label: "Dock", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "The bar of icons under the open island. It hides by itself when only one tab is on." },
  // Whether the Home tab exists in the open island. (The id is "tabOn_" + the tab's id: main.ts finds the switch of every tab by that name, so a new tab = one new entry like this one.)
  { id: "tabOn_home", section: "tabs", label: "Home tab", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "At least one tab always stays on." },
  // Whether the Music tab exists.
  { id: "tabOn_music", section: "tabs", label: "Music tab", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] },
  // Whether the Timer tab exists in the open island.
  { id: "tabOn_timer", section: "tabs", label: "Timer tab", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] },
  // Whether the To-do tab exists in the open island.
  { id: "tabOn_todo", section: "tabs", label: "To-do tab", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] },
  // Whether the Clipboard tab exists in the open island (cards of the files you dropped on it).
  { id: "tabOn_clipboard", section: "tabs", label: "Clipboard tab", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] },
  // Keep the copied things after the app is closed. Off (the default) = the list starts empty every time and the saved copies of files and pictures are deleted at the start.
  // Whether dragging a file over the pill opens the island on the Clipboard tab so the file can be dropped there.
  { id: "dropOpenEnabled", section: "tabs", label: "Drag a file onto the pill", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "On: dragging a file over the pill opens the island on the Clipboard tab; drop it there to keep it. If you drag away without dropping, the island closes again. Needs the Clipboard tab to be on." },
  { id: "clipboardKeep", section: "tabs", label: "Clipboard: keep after restart", kind: "choice", default: "off", options: [{ value: "off", label: "Off" }, { value: "on", label: "On" }], help: "Off: the Clipboard tab starts empty every time. On: the files you dropped are kept on this PC until you remove them." },
  // Whether the Record tab exists in the open island (remote control of OBS Studio).
  { id: "tabOn_record", section: "tabs", label: "Record tab", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Needs OBS Studio 28 or newer with its WebSocket server switched on (OBS: Tools > WebSocket Server Settings > Enable)." },
  // The Controls tab (brightness and volume sliders, Wi-Fi, Bluetooth, night light, focus, mute, power mode).
  { id: "tabOn_controls", section: "tabs", label: "Controls tab", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Brightness and volume sliders, Wi-Fi, Bluetooth, night light, focus, mute and the power mode. A control this PC does not have is greyed out." },
  // The Wallpaper tab (live video wallpaper behind the desktop icons, task 101).
  { id: "tabOn_wallpaper", section: "tabs", label: "Wallpaper tab", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Plays a video as your desktop wallpaper, behind the icons. Pick a folder of videos (mp4, webm, mov)." },
  // The folder the Wallpaper tab lists its videos from.
  { id: "wallpaperFolder", section: "tabs", label: "Wallpaper videos folder", kind: "text", default: "", control: "folder", maxLength: 1000, help: "The Wallpaper tab shows the videos inside this folder." },
  // The folder the Wallpaper tab lists its pictures from (they become the normal Windows wallpaper). Empty = your Pictures\Wallpapers folder, or Pictures.
  { id: "wallpaperPicFolder", section: "tabs", label: "Wallpaper pictures folder", kind: "text", default: "", control: "folder", maxLength: 1000, help: "The Wallpaper tab shows the pictures (jpg, png, bmp) inside this folder. Empty = Pictures\\Wallpapers." },
  // Start the last live wallpaper again when the app starts (only if its file still exists).
  { id: "wallpaperAutoStart", section: "tabs", label: "Wallpaper: start at launch", kind: "choice", default: "on", control: "toggle", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "On: the live video you used last plays again when the app starts." },
  // How the live video fills the screen: "fill" crops the edges, "fit" shows the whole video with black bars.
  { id: "wallpaperFit", section: "tabs", label: "Wallpaper: video fit", kind: "choice", default: "fill", control: "segments", options: [{ value: "fill", label: "Fill" }, { value: "fit", label: "Fit" }], help: "Fill crops the edges so there are no bars. Fit shows the whole video." },
  // How blurred the live video is (0 = sharp).
  { id: "wallpaperBlur", section: "tabs", label: "Wallpaper: blur", kind: "number", default: 0, min: 0, max: 40, step: 1, unit: "px", control: "slider", help: "Softens the live video, so icons are easier to read." },
  // How much the live video is darkened (0 = not at all).
  { id: "wallpaperDim", section: "tabs", label: "Wallpaper: dim", kind: "number", default: 0, min: 0, max: 90, step: 5, unit: "%", control: "slider", help: "Darkens the live video." },
  // How fast the live video plays (1 = normal).
  { id: "wallpaperSpeed", section: "tabs", label: "Wallpaper: speed", kind: "number", default: 1, min: 0.25, max: 2, step: 0.25, unit: "x", control: "slider", help: "1 = normal speed. Lower is slow motion." },
  // Sound of the live video (a wallpaper is silent by default).
  { id: "wallpaperMute", section: "tabs", label: "Wallpaper: mute", kind: "choice", default: "on", control: "toggle", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "On: the live video is silent. Off: it plays its sound (Windows may block sound until you click once)." },
  // Whether the live video stops while the laptop runs on battery (saves power; it plays again when plugged in).
  { id: "wallpaperPauseBattery", section: "tabs", label: "Wallpaper: pause on battery", kind: "choice", default: "off", control: "toggle", options: [{ value: "off", label: "Off" }, { value: "on", label: "On" }], help: "On: the live video pauses while the charger is unplugged, and plays again when you plug it in. Saves battery." },
  // The most pictures per second the live video is drawn with (Auto = as the video itself is made).
  { id: "wallpaperFps", section: "tabs", label: "Wallpaper: frame-rate cap", kind: "choice", default: "auto", control: "segments", options: [{ value: "auto", label: "Auto" }, { value: "30", label: "30" }, { value: "15", label: "15" }], help: "Limits how often the live video is redrawn. 30 or 15 is lighter on the PC (the video looks a little less smooth). Auto = no limit." },
  // Whether the live video stops while one of your games runs (the games of Settings > Game mode).
  { id: "wallpaperPauseGame", section: "tabs", label: "Wallpaper: pause while gaming", kind: "choice", default: "on", control: "toggle", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "On: the live video pauses while a game from the Game mode list runs, so the game gets all the power. Full screen apps are not detected." },
  // Whether the live video stops while the screen is locked (nobody sees it).
  { id: "wallpaperPauseLock", section: "tabs", label: "Wallpaper: pause when locked", kind: "choice", default: "on", control: "toggle", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "On: the live video pauses while the screen is locked (Win + L)." },
  // Music mode of the live wallpaper (task 101, step 4): while a song plays, the wallpaper shows the cover, the title and the synced lyrics.
  { id: "wallpaperMusic", section: "tabs", label: "Wallpaper: music mode", kind: "choice", default: "off", control: "toggle", options: [{ value: "off", label: "Off" }, { value: "on", label: "On" }], help: "On: while a song plays, the wallpaper shows its cover, title and synced lyrics instead of the video. When the music stops, the video comes back. Needs a live video wallpaper." },
  { id: "wallpaperLockMusic", section: "tabs", label: "Lock screen: album art", kind: "choice", default: "off", control: "toggle", options: [{ value: "off", label: "Off" }, { value: "on", label: "On" }], help: "On: the Windows lock screen shows the cover of the song that plays (a still picture with the title and artist). It changes when the song changes. Use Restore lock in the Wallpaper tab to get your old lock screen back." },
  // Where OBS is. Almost always this PC.
  { id: "obsHost", section: "tabs", label: "OBS address", kind: "text", default: "127.0.0.1", help: "127.0.0.1 = OBS on this PC." },
  // The port of OBS' WebSocket server (OBS shows it in its settings).
  { id: "obsPort", section: "tabs", label: "OBS port", kind: "number", default: 4455, min: 1, max: 65535, step: 1 },
  // The password of OBS' WebSocket server, if it has one. Saved on this PC only.
  { id: "obsPassword", section: "tabs", label: "OBS password", kind: "text", secret: true, default: "", help: "Only needed if OBS asks for one. Kept on this PC." },
  // The folder the recordings are listed from. Empty = the folder OBS itself records into.
  { id: "recordFolder", section: "tabs", label: "Recordings folder", kind: "text", default: "", control: "folder", maxLength: 1000, help: "OBS records into this folder. Reset gives OBS its old folder back." },
  // Which tab is shown when the app starts.
  { id: "tabStart", section: "tabs", label: "Start tab", kind: "choice", default: "home", options: [{ value: "home", label: "Home" }, { value: "music", label: "Music" }, { value: "timer", label: "Timer" }, { value: "todo", label: "To-do" }, { value: "clipboard", label: "Clipboard" }, { value: "record", label: "Record" }, { value: "controls", label: "Controls" }, { value: "wallpaper", label: "Wallpaper" }], help: "The tab shown when the app starts. If that tab is switched off, the first tab that is on is shown." },
  // Does the island open on the Home tab every time (yes), or on the tab you used last (no)?
  { id: "tabStartHome", section: "tabs", label: "Open on Home every time", kind: "choice", default: "on", options: [{ value: "on", label: "Yes" }, { value: "off", label: "No, open on the last tab" }] },
  // Clock widgets (on the Home tab): 24-hour or 12-hour (with AM / PM).
  { id: "clockFormat", section: "home", label: "Clock: time format", kind: "choice", default: "24", options: [{ value: "24", label: "24-hour" }, { value: "12", label: "12-hour (AM / PM)" }] },
  // Clock widget: show the seconds (the digits and the second hand) or not.
  { id: "clockSeconds", section: "home", label: "Clock: seconds", kind: "choice", default: "on", options: [{ value: "on", label: "Show" }, { value: "off", label: "Hide" }] },
  // Clock widget: the face of the medium and big sizes.
  { id: "clockFace", section: "home", label: "Clock: face", kind: "choice", default: "card", options: [{ value: "card", label: "Big time" }, { value: "analog", label: "Analog" }] },
  // Clock widget: the second city shown under the time on the Big time face.
  { id: "clockCity", section: "home", label: "Clock: second city", kind: "choice", default: "Europe/London", options: [{ value: "off", label: "None" }, { value: "Europe/London", label: "London" }, { value: "Europe/Paris", label: "Paris" }, { value: "America/New_York", label: "New York" }, { value: "America/Los_Angeles", label: "Los Angeles" }, { value: "Asia/Dubai", label: "Dubai" }, { value: "Asia/Tokyo", label: "Tokyo" }] },
  // Weather widget (on the Home tab): the city (empty = found by the internet address, like Lyra) and the unit.
  { id: "weatherCity", section: "home", label: "Weather: city", kind: "text", default: "", help: "The city the Weather widget shows, for example Casablanca. Leave it empty to find the place automatically." },
  { id: "weatherUnit", section: "home", label: "Weather: unit", kind: "choice", default: "C", options: [{ value: "C", label: "Celsius (°C)" }, { value: "F", label: "Fahrenheit (°F)" }] },
  // Shazam widget (on the Home tab): manual = only the button; automatic = it finds each NEW song by itself (only while a song plays, at least 90 seconds apart).
  { id: "shazamAuto", section: "home", label: "Shazam: find songs", kind: "choice", default: "manual", options: [{ value: "manual", label: "Manual (button only)" }, { value: "automatic", label: "Automatic (each new song)" }], help: "Automatic only works while a music player reports the song, and never more than once every 90 seconds." },
  // Shazam widget: how long the PC listens when the player does not report the song (Shazam needs about 10 seconds to be sure).
  { id: "shazamSeconds", section: "home", label: "Shazam: listening time", kind: "number", default: 10, min: 5, max: 12, step: 1, unit: "sec" },
  // Timer tab: the length the timer starts with, and the length its round button goes back to. A timer you pick by hand (quick minutes or scroll) is not changed by this.
  { id: "timerMinutes", section: "tabs", label: "Timer: default length", kind: "number", default: 25, min: 1, max: 180, step: 1, unit: "min", help: "The length the Timer starts with, and the length its round button goes back to." },
  // Pomodoro mode of the Timer tab: the lengths of the three parts and how many focus rounds come before the long break.
  { id: "pomodoroFocus", section: "tabs", label: "Pomodoro: focus length", kind: "number", default: 25, min: 1, max: 180, step: 1, unit: "min" },
  { id: "pomodoroShort", section: "tabs", label: "Pomodoro: short break", kind: "number", default: 5, min: 1, max: 180, step: 1, unit: "min" },
  { id: "pomodoroLong", section: "tabs", label: "Pomodoro: long break", kind: "number", default: 15, min: 1, max: 180, step: 1, unit: "min" },
  { id: "pomodoroRounds", section: "tabs", label: "Pomodoro: rounds before the long break", kind: "number", default: 4, min: 1, max: 12, step: 1, help: "After this many focus rounds the break is the long one." },
  // ---- Shortcuts section (task 91) ----
  // When the shortcut pills show: only while the cursor touches the closed island (default), always while it is closed, or never.
  { id: "shortcutsMode", section: "shortcuts", label: "Show shortcut pills", kind: "choice", default: "touch", options: [{ value: "touch", label: "When the cursor touches the island" }, { value: "always", label: "Always (while closed)" }, { value: "off", label: "Never" }], help: "Small round buttons on the left and right of the closed island. They are never shown while the island is open, mini or hidden." },
  // The buttons on the right side, in order. Saved as words separated by | (chosen from a list in the settings window).
  { id: "shortcutsRight", section: "shortcuts", label: "Right side", kind: "text", default: "clipboard|record", control: "buttons", maxLength: 3000, help: "The buttons on the right of the island, from the inside out. Up to 8." },
  // The buttons on the left side.
  { id: "shortcutsLeft", section: "shortcuts", label: "Left side", kind: "text", default: "shazam", control: "buttons", maxLength: 3000, help: "The buttons on the left of the island. Up to 8." },
  // ---- Edge docks section (tasks 92 / 94) ----
  // The two docks: each one can be switched off.
  { id: "edgeLeft", section: "edge", group: "Docks", control: "toggle", label: "Left dock: Windows apps", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Your programs, folders and links. Choose them in Left dock buttons below. With none, this dock does not show." },
  { id: "edgeRight", section: "edge", group: "Docks", control: "toggle", label: "Right dock: island functions", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Clipboard, Shazam and Record, chosen in Right dock buttons below. Drop files on it to keep them in the Clipboard." },
  // How the docks look.
  { id: "edgeSize", section: "edge", group: "Look", control: "segments", label: "Button size", kind: "choice", default: "medium", options: [{ value: "small", label: "Small" }, { value: "medium", label: "Medium" }, { value: "large", label: "Large" }] },
  { id: "edgeRound", section: "edge", group: "Look", control: "segments", label: "Corners", kind: "choice", default: "soft", options: [{ value: "sharp", label: "Sharp" }, { value: "soft", label: "Soft" }, { value: "pill", label: "Pill" }] },
  { id: "edgeNames", section: "edge", group: "Look", control: "segments", label: "Show names", kind: "choice", default: "edit", options: [{ value: "edit", label: "Hidden" }, { value: "always", label: "Always" }], help: "Always = every button has its name next to it, so the dock is wider." },
  { id: "edgeOpacity", section: "edge", group: "Look", control: "slider", label: "Opacity", kind: "number", default: 100, min: 30, max: 100, step: 5, unit: "%" },
  // Where the docks sit on the screen edge.
  { id: "edgeLeftPos", section: "edge", group: "Position", control: "slider", label: "Left dock height", kind: "number", default: 50, min: 0, max: 100, step: 1, unit: "%", help: "0 = top of the screen, 50 = middle, 100 = bottom. You can also drag the docks in the preview." },
  { id: "edgeRightPos", section: "edge", group: "Position", control: "slider", label: "Right dock height", kind: "number", default: 50, min: 0, max: 100, step: 1, unit: "%" },
  // When and how the docks come out and go away.
  { id: "edgeDwell", section: "edge", group: "Behaviour", control: "slider", label: "Wait before it comes out", kind: "number", default: 250, min: 0, max: 1500, step: 50, unit: "ms", help: "How long the cursor must rest on the screen edge. 0 = at once." },
  { id: "edgeHide", section: "edge", group: "Behaviour", control: "slider", label: "Stay after the cursor leaves", kind: "number", default: 500, min: 100, max: 3000, step: 100, unit: "ms" },
  { id: "edgeZone", section: "edge", group: "Behaviour", control: "segments", label: "Edge touch zone", kind: "choice", default: "thin", options: [{ value: "thin", label: "Thin (2 px)" }, { value: "normal", label: "Normal (6 px)" }, { value: "wide", label: "Wide (12 px)" }], help: "How close to the very edge the cursor must be. Wide is easier to hit." },
  { id: "edgeBand", section: "edge", group: "Behaviour", control: "segments", label: "Where on the edge", kind: "choice", default: "dock", options: [{ value: "dock", label: "At the dock's height" }, { value: "edge", label: "Anywhere on the edge" }] },
  { id: "edgeSpeed", section: "edge", group: "Behaviour", control: "segments", label: "Slide speed", kind: "choice", default: "normal", options: [{ value: "fast", label: "Fast" }, { value: "normal", label: "Normal" }, { value: "slow", label: "Slow" }] },
  { id: "edgeDragShow", section: "edge", group: "Behaviour", control: "toggle", label: "Come out when dragging a file", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], help: "Drag a file toward the edge and the dock slides out to catch it." },
  { id: "edgeCloseAfter", section: "edge", group: "Behaviour", control: "toggle", label: "Close after using a button", kind: "choice", default: "on", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] },
];

// Look up one setting by its id. Returns undefined if there is no setting with that id.
export function findSetting(id: string): Setting | undefined {
  // Walk through the list and give back the first entry whose id matches.
  return SETTINGS.find((setting) => setting.id === id);
}

// All the settings of one section, in page order. The settings window uses this to fill the right side when you click a sidebar entry.
export function settingsOf(sectionId: string): Setting[] {
  // Keep only the entries that belong to this section.
  return SETTINGS.filter((setting) => setting.section === sectionId);
}

// A fresh object with every setting set to its default, for example { openWidth: 420, look: "attached", ... }. Used when nothing is saved yet and for "reset all".
export function defaultValues(): Record<string, SettingValue> {
  // Start with an empty object.
  const values: Record<string, SettingValue> = {};
  // Put every setting's default into it, under the setting's id.
  for (const setting of SETTINGS) values[setting.id] = setting.default;
  // Give the finished object back.
  return values;
}

// Check one value for one setting and return a safe value: numbers are kept inside min and max, choices must be one of the allowed options. Anything that makes no sense (wrong kind, not a number) becomes the default. Saved files and typed input go through this, so a broken value can never reach the island.
export function cleanValue(setting: Setting, value: unknown): SettingValue {
  // A number setting.
  if (setting.kind === "number") {
    // If it is not a real finite number, use the default.
    if (typeof value !== "number" || !Number.isFinite(value)) return setting.default;
    // Never below the minimum (when there is one).
    const atLeast = setting.min === undefined ? value : Math.max(setting.min, value);
    // Never above the maximum (when there is one).
    return setting.max === undefined ? atLeast : Math.min(setting.max, atLeast);
  }
  // A text setting: any piece of text is fine, but only the text itself (not a number), cut to 200 characters, with spaces at both ends removed (a pasted id often carries a stray space).
  if (setting.kind === "text") {
    // Not text: use the default.
    if (typeof value !== "string") return setting.default;
    // Trim the spaces and cut the length so a huge paste can never reach the saved file.
    return value.trim().slice(0, setting.maxLength ?? 200);
  }
  // A choice setting: the value must be text that matches one of the allowed options, otherwise use the default.
  const allowed = setting.options?.some((option) => option.value === value);
  // Give the value back when it is allowed, the default when it is not.
  return allowed ? (value as string) : setting.default;
}

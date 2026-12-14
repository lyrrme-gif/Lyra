# SETTINGS.md: the running list of settings

The settings menu is built together with the features, not at the end. Every time a feature adds a choice, the setting is added HERE first, then built in the same step as the feature.

## Principles (proposed, to confirm)
1. A feature and its settings are built in the same step.
2. A setting is written ONCE in a list (a "registry"): id, label, type (number / on-off / choice), default, min and max, and what to do when it changes. The menu is drawn from that list, so a new setting is one new entry, not new menu code.
3. Changes apply live (you see the island change while you move a slider). They are saved and restored on the next start. Every setting has "reset to default".

Status: NOW = already exists in the code as a fixed number, so it can become a setting at once. PLANNED = comes with a planned feature. IDEA = might be nice, not decided.

## Look and size
| Setting | Type | Default | Status |
|---|---|---|---|
| Open size (width, height) | two numbers | 420 x 180 | NOW (setSize already does it) |
| Closed size (width, height) | two numbers | 200 x 36 | NOW |
| Open corner roundness | number | 32 | NOW (--notch-open-r) |
| Gap from the top edge (floating look) | number | 10 | NOW (--notch-gap) |
| Look: attached notch / floating pill | choice | floating | PLANNED (Phase 6) |
| Island colour | colour | black | IDEA (--notch-bg) |

## Motion
| Setting | Type | Default | Status |
|---|---|---|---|
| Bounce amount (damping) | number | 26 | NOW |
| Speed (stiffness) | number | 300 | NOW |
| Reduce motion (no bounce, instant) | on / off | off | IDEA (accessibility) |

## Behaviour
| Setting | Type | Default | Status |
|---|---|---|---|
| Open with: click / hover | choice | click | IDEA |
| Close when clicking outside | on / off | off | IDEA |
| Close by itself after N seconds | number | never | IDEA |
| Keyboard shortcut to open / close | key | none | IDEA |

## Tabs
| Setting | Type | Default | Status |
|---|---|---|---|
| Which tabs are on (one switch per tab; at least one always stays on) | on / off each | all on | NOW (tabOn_home, tabOn_timer; setTabOptions in tabs.ts) |
| Dock on / off (it also hides by itself when fewer than two tabs are on) | choice | on | NOW (tabsDock; html data-dock in tabs.css, clickthrough.ts stops reporting its rectangle) |
| Tab order | order | Clock, Timer | IDEA |
| Start tab (the tab shown when the app starts; if it is off, the first tab that is on). "Last used" is not built | choice | home | NOW (tabStart; applied in main.ts before initTabs) |
| What the closed pill shows (nothing / time / active tab icon) | choice | to decide | PLANNED |

## Home tab: widgets (there is no Clock tab; the clocks are tiles on Home, settings in Settings > Home)
| Setting | Type | Default | Status |
|---|---|---|---|
| 12-hour / 24-hour (digital clock widget; the Timer's "Rings at" follows it) | choice | 24 | NOW (clockFormat) |
| Show seconds (digital clock digits and analog second hand) | on / off | on | NOW (clockSeconds) |
| Clock style (digits and face / digits only / face only) | - | - | REMOVED 2026-12-11: replaced by ONE Clock widget: small = digital time, medium / big = analog face |
| Which widgets are on Home and where (4 x 2 grid; Edit button: drag, red minus; "+ Add widget" list) | layout | clock, calendar | NOW (saved in localStorage "islet-home-layout", src/home/layout.ts; not a settings-window entry on purpose, it is edited on Home itself) |
| Widgets so far (2026-12-11, merged): Clock (small digital 1x1 / medium analog 2x2 / big analog + time and date 4x2), Calendar (small = date look 1x1 / medium month 2x2 / big month + today 4x2, Monday first), Music (small cover 1x1 / medium 2x2 / big 3x2; the time line look follows Settings > Music > Music tab: time line) | - | - | NOW |
| Calendar: week starts on Monday / Sunday | choice | Monday | IDEA |
| Date widget: format (weekday + day month) | choice | long | IDEA |
| Time zone | choice | this PC | IDEA |
| Reset Home layout to the default | button | - | IDEA |

## Timer tab
| Setting | Type | Default | Status |
|---|---|---|---|
| Default duration | number | 25 min | NOW (timerMinutes; the timer starts with it and the round button goes back to it) |
| Sound when it ends (on / off, which sound) | choice | on | PLANNED |
| Show a Windows notification when it ends | on / off | on | IDEA |
| Show the countdown on the closed pill while it runs | on / off | on | PLANNED |

## Window (from Phase 7)
| Setting | Type | Default | Status |
|---|---|---|---|
| Which monitor | choice | main | IDEA |
| Move left / right from the centre | number | 0 | IDEA |
| Always on top | on / off | on | IDEA |
| Start with Windows | on / off | off | IDEA |

## General and developer
| Setting | Type | Default | Status |
|---|---|---|---|
| Show the frame-rate readout (fps) | on / off | on in dev | NOW (the #fps box) |
| Reset one setting / reset all | button | | PLANNED |
| Export / import settings | button | | IDEA |
| Language | choice | English | IDEA |

## Open questions for the settings
- Where does the menu live: a tab inside the island, a panel under it, or its own window? (see PLAN.md, Open questions)
- Saved where: the browser's storage now, a file on disk later with Tauri.
## Idle looks (added 2026-12-09)
| Setting | Type | Default | Status |
|---|---|---|---|
| Minutes of idle before the island shrinks to the mini pill | number | 3 minutes | NOW (idleDelayMs in notch.ts, setIdleDelay) |
| Mini pill size (width, height) | two numbers | about 70 x 30 | NOW (--notch-mini-w / --notch-mini-h, setSize("mini", w, h)) |
| Wake the mini pill by: hover (fixed for now) | choice | hover | NOW (wake() in notch.ts) |
| Idle look: small pill (mini) or hidden (hold the cursor on the top edge to bring it back) | choice | mini | NOW (idleLook in settings.ts, setIdleLook / setEdgeTouch in notch.ts, "edge-touch" event from main.rs) |
| Click-through on the empty part of the window | on / off | on | IDEA (Phase 8 built it always on) |
| Idle-full parts: Clock, Date, Battery, Weather, each left / middle / right / off + its own style (pill width is automatic) | choices | clock left, date middle, battery right, weather off | NOW (idle.ts, settings.ts Idle section, setClosedAutoWidth in notch.ts) |
| Date format | choice | to decide | IDEA |
| Shrink to the mini pill at all | on / off | on | IDEA |

## Pop-ups (added 2026-12-09)
| Setting | Type | Default | Status |
|---|---|---|---|
| Volume pop-up on / off | choice | on | NOW (volumeEnabled, src/popups/volume.ts) |
| Volume pop-up stays for (seconds) | number | 1.5 | NOW (volumeSeconds) |
| Brightness pop-up on / off | choice | on | NOW (brightnessEnabled, src/popups/brightness.ts) |
| Brightness pop-up stays for (seconds) | number | 1.5 | NOW (brightnessSeconds) |
| Bluetooth pop-up on / off | choice | on | NOW (bluetoothEnabled, src/popups/bluetooth.ts) |
| Bluetooth pop-up stays for (seconds) | number | 2.5 | NOW (bluetoothSeconds) |
| Caps Lock pop-up on / off | choice | on | NOW (lockKeysEnabled, src/popups/lockkeys.ts) |
| Caps Lock pop-up stays for (seconds) | number | 1.5 | NOW (lockKeysSeconds) |
| Notifications on / off | choice | on | NOW (notificationsEnabled, src/popups/notifications.ts) |
| Each notification stays for (seconds) | number | 4 | NOW (notificationsSeconds) |
| Notification queue length / drop time (5 / 60 s, fixed for now) | numbers | 5 / 60 | IDEA |
| Which apps may show (per-app on / off) | list | all | IDEA |
| Downloads on / off | choice | on | NOW (downloadsEnabled, src/popups/downloads.ts) |
| Finished download stays for (seconds) | number | 2.2 | NOW (downloadsSeconds) |
| Extra folders to watch for downloads (besides Windows Downloads) | list | none | IDEA |
| Show the total size and percent (needs reading the browser's history) | on / off | off | IDEA (step H4) |
| Volume pop-up size / style | numbers | 250 x 40 | IDEA |


## Game mode (added 2026-12-09)
| Setting | Type | Default | Status |
|---|---|---|---|
| Game mode on / off (also pauses Caps Lock watching while a game runs) | choice | on | NOW (gameModeEnabled, src/popups/gamemode.ts) |
| Show FPS | choice | on | NOW (gameModeFps) |
| Show CPU | choice | on | NOW (gameModeCpu) |
| Show GPU (with temperature, NVIDIA only) | choice | on | NOW (gameModeGpu) |
| Show RAM | choice | on | NOW (gameModeRam) |
| The list of games: switch one off, remove one, add a program by hand | list | filled by the scan | NOW (src/gameList.ts, src/gamesPanel.ts) |
| Scan for games (first start runs it by itself; the button only adds new games) | button | | NOW (scan_games in gamescan.rs) |
| Colour steps (amber from 70, red from 90 percent; temperature 75 / 85) | numbers | 70 / 90 | IDEA (fixed for now) |
| Which part order / compact look | choice | FPS, CPU, GPU, RAM | IDEA |

## Discord (added 2026-12-10)
| Setting | Kind | Default | Status |
|---|---|---|---|
| Application (client) ID of your Discord developer app | text | empty | NOW (discordClientId; used from step J3b OAuth) |
| Client secret of the same app | text | empty | NOW (discordClientSecret; saved on this PC only) |
| Voice pill on / off | choice | on | NOW (discordPill; shows who is in your voice channel: green ring = speaking, dim = muted) |
| Hover buttons on / off | choice | on | NOW (discordButtons; with the cursor on the voice pill the channel name makes room for mute, deafen, leave) |
| Buttons (mute / deafen / leave), max avatars count | choice / number | | IDEA (J6) |

## Music (added 2026-12-10)
| Setting | Kind | Default | Status |
|---|---|---|---|
| Music pill on / off | choice | on | NOW (musicPill; album picture + "Title · Artist" + wave while any app plays) |
| Music only (hide videos) | choice | on | NOW (musicOnly) |
| Show browsers | choice | on | NOW (musicBrowsers) |
| Per-app list (every app that ever played, switch single apps off; browsers as a group) | list | all on | NOW (musicList.ts, musicPanel.ts) |
| Placement of art / wave / text: PREVIEW PILL in Settings > Music, drag the parts to left / middle / right or out to remove (no drop-downs) | drag and drop | art left, text middle, wave right | NOW (musicArtPlace, musicTextPlace, musicWavePlace) |
| Album art style: plain cover / cover with a record sliding out behind it (spins, slides back in when paused) / round record with the cover as its label (spins) | choice | plain cover | NOW (musicArtStyle = rounded / sleeve / label; pill reads data-art) |
| Wave style: bars (middle) / equalizer (bottom, thin, faster) / flowing sine line / pulse (breathing dot with ripples) | choice | bars | NOW (musicWaveStyle = bars / equalizer / sine / pulse; pill reads data-wave) |
| Center text = song name / lyrics / nothing; lyrics: whole line / word by word / word by word with dim line | choices | song name | PLANNED (M5) |
- Music > Text shows (musicText): Song name | Lyrics (built, M5e).
- Music > Lyrics style (musicLyricStyle): Whole line | Word by word | Word by word, dim line (built, M5f).
- Music > Lyrics style also has 'Word by word, pill grows'. Music > Guess word timing (musicLyricGuess): On | Off.

- Music > Wave along the bottom edge (tabMusicWave): On | Off (built, task 41). A soft white mountain wave at the bottom of the Music tab; it follows the speaker's real loudness. Ideas not built: wave in the cover's colour, wave height, wave on other tabs.
- Shazam widget (Home, task 62 step E, 2026-12-11): DONE = Settings > Home > 'Shazam: find songs' (manual / automatic: each new song once, at least 90 s apart, only while a player reports a playing song; Rust asks the media session first) and 'Shazam: listening time' (5 to 12 s, default 10). Ideas left: cover for session songs, history size.

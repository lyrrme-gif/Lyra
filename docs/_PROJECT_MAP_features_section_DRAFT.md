### `engine/features/`

One folder per feature (Phase 3). A new module goes into the folder of the tab / feature it belongs to; a new feature gets a new folder with an empty `__init__.py`. Import it as `from engine.features.<folder> import <module>`. Modules the engine loads BY NAME (strings in `actions/__init__.py`, `core/command_pipeline.py`, `core/game_mode.py` `_MODULE_PATHS`, `bridge/ui_bridge.py`, `lyra-backend.spec` hiddenimports) must use the full path `engine.features.<folder>.<module>`. Tests did not move (`engine/tests/features/`). Old path -> new path table: docs/MOVES.md.

Stay in `engine/features/` itself (shared by several features, not tied to one tab):

| File | What it does |
|---|---|
| `activity_log.py` | Activity log: what Lyra did for you, kept on this PC (data folder, activity_log.jsonl) |
| `messaging.py` | Lyra — send messages through desktop chat apps |
| `tab_sync.py` | Lyra - "ask about it, hear the answer AND see its tab" |
| `tab_wheel.py` | Lyra — Tab wheel shortcut |

`recording/` (Record tab)

| File | What it does |
|---|---|
| `screen_record.py` | Lyra — screen recording through OBS Studio (the island's Record tab, "Hey Lyra, start recording", the keyboard shortcuts) |
| `obs_control.py` | Lyra — remote control of OBS Studio (OBS 28 or newer has the WebSocket server built in) |
| `record_audio.py` | Lyra — the sound of a screen recording |
| `record_hotkey.py` | Lyra: keyboard shortcuts for screen recording (Settings -> Shortcuts) |
| `wgc_recorder.py` | Lyra — the built-in screen recorder (Settings -> Recordings -> Recorder: "Built-in", experimental) |

`screen/` (looking at / acting on the screen)

| File | What it does |
|---|---|
| `screen_capture.py` | Lyra — reusable screen capture service |
| `screen_watch.py` | Lyra — Phase 1 live screen watch |
| `circle_ask.py` | Lyra — Circle to ask |
| `circle_explain.py` | Lyra — circle to explain |
| `guide.py` | Lyra — guide mode (Step 3): the mascot walks around the screen and points while Lyra explains |
| `guide_act.py` | Lyra - screen guide that can ACT (builds on guide.py, which only looks) |

`music/` (Music tab, lyrics, Spotify)

| File | What it does |
|---|---|
| `lyrics.py` | Lyra — lyrics lookup for the island's Music tab |
| `lyrics_race.py` | Asks several lyrics sources at once and takes the first good answer |
| `lyrics_sources.py` | The individual lyrics providers |
| `lyrics_store.py` | Lyrics disk cache (turned off with `LYRA_LYRICS_CACHE=0`) |
| `media_control.py` | Windows Global System Media Transport Controls (optional verification). |
| `media_resolver.py` | Network-assisted media resolvers |
| `spotify_island.py` | Lyra — Spotify searches shown as song cards on the island |

Other feature folders

| Folder / file | What it does |
|---|---|
| `recognition/music_recognition.py` | Lyra — Shazam-like music recognition for system audio |
| `watch/yt_embed.py` | YouTube embed for the island's Watch view |
| `watch/yt_island.py` | Lyra — YouTube searches shown as video cards on the island |
| `web/web_card.py` | Lyra - knowledge card for web searches on the island |
| `web/web_island.py` | Lyra — web searches shown as result cards on the island |
| `weather/weather_widget.py` | Weather for the Home widget |
| `timer/timers.py` | Lyra — timers, stopwatch and Pomodoro |
| `schedule/scheduler.py` | Lyra - scheduled actions and routines |
| `schedule/schedule_parse.py` | Lyra - parsing for scheduled actions and routines (English, pure functions, no I/O) |
| `stats/sysstats.py` | Lyra — live PC stats for the island's Stats tab |
| `stats/status_watch.py` | Lyra — system status feed for the island: battery/charging and microphone use |
| `games/game_scan.py` | "Scan for games": reads the Steam, Epic, GOG, Ubisoft and "Games" folders |
| `games/fps_meter.py` | FPS meter for the game-mode pill (runs `engine/bin/PresentMon.exe`) |
| `downloads/downloads_watch.py` | Windows Downloads folder watcher for Lyra's Dynamic Island |
| `downloads/browser_downloads_watch.py` | Chromium download-history watcher for Lyra's Dynamic Island |
| `alerts/notifications.py` | Lyra — incoming notifications for the island's compact notch |
| `alerts/notification_history.py` | Small in-memory notification preview history for Lyra tools. |
| `alerts/proactive.py` | Proactive heads-ups: Lyra speaks up (as a quiet island notification) without being asked |
| `alerts/proactive_extra.py` | Proactive heads-ups 2.0: Lyra speaks up at the right moment (proactive.py is untouched) |
| `apps/app_scanner.py` | Lyra — Windows installed-application scanner and launcher |
| `apps/app_icons.py` | Windows HICON -> transparent PNG data URL |
| `files/file_index.py` | Lyra — search your own files |
| `translate/translate_mode.py` | Lyra - translation mode |
| `volume/app_volume.py` | Lyra — per-app volume: read and set each app's own Windows volume (what the Volume Mixer shows), and tell the island when one changes so it can show it in the volume HUD |
| `clipboard/clipboard_history.py` | Windows clipboard snapshot helpers for Lyra's session-only Clipboard tab. |
| `clipboard/clipboard_session.py` | Session-only clipboard: Windows clipboard history + files dropped on the Clipboard tab |
| `camera/camera_store.py` | Camera tab storage: the UI takes the picture / records the video in the page (getUserMedia + canvas + MediaRecorder) and POSTs the finished bytes here |
| `wallpapers/wallpaper.py` | Lyra — Wallpaper tab on the island |
| `power/controls.py` | Lyra — Controls + Power tab on the island |

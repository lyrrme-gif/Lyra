# Docs: PROJECT_MAP.md bridge rows + HANDOFF.md diet (Tidy 6, first half)

Docs only, no code touched.

- PROJECT_MAP.md `engine/bridge/`: intro rewritten (ui_bridge.py is a facade; the `routes_*` contract `get(h, parsed)` / `post(h, parsed, msg, length)`; patch `ui_events._push_event` to catch `push_*` events) and rows added for `settings_bundle.py`, `ui_events.py`, `http_base.py`, `routes_system / settings / voice / tabs / clipboard / record / apps / screen / music.py`, `bridge_boot.py`.
- HANDOFF.md cut from ~55 KB to ~100 lines: one-glance status, a free account board, open items for the user, next jobs, the rules and gotchas that are still true, a short Done log. The old long version is in git history (the commit before this one).
- Still open in Tidy 6: trim CHANGES.md (~110 KB) and MOVES.md (~66 KB). Tidy 5 (style.css) not started.

# Tidy 4, C3 + C4 + C5 WIRED: ui_bridge.py is now a facade (routes_*.py, http_base.py, bridge_boot.py)

No behaviour change except one bug fix (`POST /screen/analyze`, see the entry below). ui_bridge.py went from ~72 KB to ~12 KB.

- `class Handler(HandlerBase)`: the plumbing (`_cors`, `_json`, `_file`, `_note_slow`, the three raw uploads, `do_OPTIONS`) comes from `http_base.py`; `_own_origin` stays in Handler (it reads `_GUARDED` / `_OWN_ORIGINS`, which the api_* modules extend).
- `do_GET` / `do_POST` are two loops over `_ROUTES` = `routes_system, routes_settings, routes_voice, routes_tabs, routes_clipboard, routes_record, routes_apps, routes_screen, routes_music`. do_POST order is unchanged: origin check (403), the 3 raw uploads, JSON body (400 on bad json), `routes_system.post_early` (`/trace`, `/games/scan`, `/settings-log`: not traced), `ui_trace.http_in`, the modules, 404. Every old route was assigned to a module (GET 41 paths, POST ~75): checked against the old chain one by one.
- New this step: `routes_system.py`, `routes_settings.py`, `routes_voice.py`, `routes_tabs.py` (bodies copied 1:1, `h` instead of `self`, `ub = ui_bridge` looked up at call time).
- C5: `from engine.bridge.bridge_boot import _Server, _bind_server, _port_holder_is_lyra, _report_port_problem, _serve, start_bridge` in ui_bridge.py (`engine.core.main` still does `from engine.bridge.ui_bridge import start_bridge`). The api_* `register(...)` blocks stay where they were relative to the Handler (3 right after the class, 3 at the very end).
- Cleaned while moving: the duplicate `return` after `/lyrics` and `/notify`, the unused `import base64`, the stray blank block after `/volume/mute`.
- Not run (no shell). User: `scripts\check.ps1 -Only bridge`, `-Only routes_screen`, `-Only p8`, `-Only p2_api`, `-Only p3_stats`, `-Only secrets`, then the full `scripts\check.ps1`; start the engine and open Settings (every page), the island tabs (Timer, To-do, Weather, Stats, Controls, Clipboard, Record, Apps), Shazam, lyrics, a typed command, Esc. If a route answers 404: its path is missing in a `routes_*.py` (compare with `git show HEAD:engine/bridge/ui_bridge.py`).

# Tidy 4, C4 + C5 (first half, written by Gamer): route modules + start-up module, NOT WIRED YET

No behaviour change yet: these files exist beside `ui_bridge.py` but nothing imports them until the do_GET / do_POST swap (Chill's half of the job, see HANDOFF.md). The app works as before.

- Contract of every `engine/bridge/routes_*.py`: `get(h, parsed) -> bool` and `post(h, parsed, msg, length) -> bool` (`h` = the request handler; True = answered). Checked on the old code: every route is an exact path or a distinct prefix, so the order of the modules does not matter (`/voice/offline*` falls through when `tts_offline.dispatch` returns None, like before). Route bodies copied 1:1; `push_*` / `_push_event` are looked up on `engine.bridge.ui_bridge` at call time so tests that patch them there keep working.
- New: `routes_clipboard.py` (GET `/clipboard`, `/clipboard/file`, `/clipboard/session`; POST capture, capture-files, restore, clear, copy, keep), `routes_record.py` (`/record/*` + `/camera/reveal`, `/camera/privacy-settings`), `routes_apps.py` (`/plugins*`, `/apps*`, `/app/icon`), `routes_screen.py` (`/screen/*`, `/search`), `routes_music.py` (`/lyrics`, `/music/history`, `/music/recognize`, `/spotify/play`). The three raw-body uploads (`/clipboard/upload`, `/camera/upload`, `/apps/upload`) stay in `Handler.do_POST`, before the JSON body is read.
- BUG FIXED while moving: `POST /screen/analyze` always answered HTTP 500 (`screen_capture` was imported only in the `/screen/capture` branch, so `screen_capture.to_png_bytes` raised UnboundLocalError). `routes_screen.py` imports it. New test `tests/bridge/test_routes_screen.py` (3 tests, fake handler + fake screen / vision modules).
- New `bridge_boot.py` (C5): `_Server`, `_bind_server`, `_port_holder_is_lyra`, `_report_port_problem`, `_serve`, `start_bridge` (code copied 1:1). It reads `HOST`, `PORT`, `_started`, `Handler`, `_on_ui_event`, `_handle_chat_message`, `push_*` from `ui_bridge` at call time and calls `_bind_server` / `_report_port_problem` / `_serve` through `ui_bridge`; so `ui_bridge.py` must re-export `_Server, _bind_server, _port_holder_is_lyra, _report_port_problem, _serve, start_bridge` from it and keep `_started`.
- Still to do (Chill): C3 wiring, `routes_system / settings / voice / tabs`, the dispatch swap. Not run: `scripts\check.ps1 -Only routes_screen`.

# Tidy 4, C2: UI event bus + every push_* helper out of ui_bridge.py (bridge/ui_events.py)

No behaviour change; code moved (288 lines, diffed 1:1 against the old block: identical).

- New `engine/bridge/ui_events.py`: the ring buffer (`_events`, `_events_lock`, `_event_seq`, `_MAX_EVENTS`), `_push_event`, `_events_since`, `OPEN_VIEWS`, `ADDED_KINDS` and the 21 `push_*` helpers (`push_notification`, `push_added`, `push_search_results`, `push_activity` ...). It imports only `engine.bridge.ui` (for `log`), like `ui_bridge` did.
- `ui_bridge.py` re-imports every one of those names (`from engine.bridge.ui_events import (...)  # noqa: F401`), so `ui_bridge.push_x(...)`, `ui_bridge._push_event(...)`, `ui_bridge.OPEN_VIEWS` and the Handler's own bare `_push_event(...)` / `_events_since(...)` calls work as before. `engine.core.main` and every other module still talk to `ui_bridge`.
- Tests retargeted (never weakened): `tests/bridge/test_add_feedback.py` (2 tests) now patches `engine.bridge.ui_events._push_event`, because `push_added` looks `_push_event` up in its own module; `tests/core/test_hotkeys.py::test_open_actions_point_at_real_views` reads `OPEN_VIEWS` from `ui_events.py` (it was `ui_bridge.py`; the earlier note that named `test_p4_shortcuts.py` was wrong).
- Not run (no shell): user runs `scripts\check.ps1 -Only add_feedback`, `-Only hotkeys`, `-Only bridge`, then starts the engine and checks that the island still gets events (open a tab by voice, a notification, Shazam).

# Tidy 4, C1: settings export / import bundle out of ui_bridge.py (bridge/settings_bundle.py)

No behaviour change; code moved. First slice of the `engine/bridge/ui_bridge.py` split (Tidy 4 part C).

- New `engine/bridge/settings_bundle.py` (no imports at module level, so no cycle): `_SECRET_PREF_KEYS`, `_ollama_configured()`, `_export_bundle()`, `_import_bundle()`; bodies and comments copied 1:1.
- `ui_bridge.py` imports the 4 names back (`from engine.bridge.settings_bundle import ...  # noqa: F401`), so `ui_bridge._export_bundle()` (GET `/settings/export`, and a test), `ui_bridge._import_bundle()` (POST `/settings/import`) and `_ollama_configured()` (the `has_ollama` field of two routes) keep working unchanged: callers look the names up on the module at call time. No test, route or other module changed.
- Not run (no shell): user runs `scripts\check.ps1 -Only bridge` and `-Only secrets`, then opens Settings > Privacy & Memory > Backup (export, import) and Settings > AI (Ollama chip).

# Music tab lyrics: whole word by whole word, like the small pill (music.ts, musicLiner.css)

Behaviour change (look only). In the Music tab's lyrics view the current line used to fill each word smoothly from left to right (a gradient clipped to the text, `--p` 0..1), which looked like it was filling letter by letter ("ma" bright, "n" dim). Now a word lights up WHOLE the moment it is sung, exactly like the words of the small island pill.

What changed
- `tabs/music/music.ts`: `paintFill(pos)` counts the words whose sung start is <= position + `LYR_WORD_LEAD_MS` (40 ms, same lead as `LYRIC_WORD_LEAD_MS` in islandLyrics.ts) and toggles `.done` on those words; it only writes when that count changes. Removed: the `--p` fraction, `fillFrac`, the `fillAt` import, and the `reduceMotionQuery` constant (reduced motion now gets the same whole-word look plus no fade in CSS). Still real word timing only: a line without it stays line by line.
- `tabs/music/musicLiner.css`: `.lm-line.cur .lm-w` is now the dim colour (`--lm-unsung`) and `.done` is full colour with a 0.18 s colour fade (no `background-clip`, no gradient); the fade is switched off under `prefers-reduced-motion`. Header comment updated.
- Not touched: `lyricsFill.ts` (`fillAt` stays exported, unused by the UI), the small pill, the engine. `test_lyrics_sources_fixes.py` reads music.ts but only checks the re-ask logic (`if (pending) {`, `loadLyrics(attempt + 1)`), which did not change.
- Not run: user runs `npx tsc --noEmit` (watch for unused names in music.ts) and plays a Spotify song with word-by-word lyrics (Music tab > Lyrics): words must light up whole, no half-filled word; pause / seek still re-aim the line; Size 80 / 120.

# Tidy 4, B3 + B4 + B5: the rest of the wizard pages out of setupWizard.ts (wizard/pagesLook.ts, pagesApps.ts, pagesSetup.ts)

No behaviour change; code moved. Finishes the split of `windows/settings/setupWizard.ts` (760 -> 209 lines). Done in one go because the user asked for B3, B4 and B5 together.

What changed
- New `settings/wizard/pagesLook.ts` (B3): `lookPage`, `islandPage`, `repliesPage`, `mochiPage`, `wheelPage` (each `(k: WizardKit) => void`, body copied 1:1; they read `choices, ctx, watchers, onLeave, spawn, voicePrefs, featPrefs, state` from the kit).
- New `settings/wizard/pagesApps.ts` (B4): `featuresPage(k, group)` (the old `pageFeatures`), `recordPage`, `whatsappPage`; `notifDemo(k)` is a private function of that file (only the helpers group uses it).
- New `settings/wizard/pagesSetup.ts` (B5): `modelsPage`, `keysPage`, `privacyPage`, `readyPage`. In `readyPage` the local row helper's first parameter is called `kb` because `k` is the kit.
- `settings/wizard/wizardKit.ts`: the kit now also holds `canContinue()` and `syncKeysButton()` (with the private `hasKeyChoice`), moved 1:1 out of setupWizard.ts because the models and keys pages call them. Imports `PROVIDERS`.
- `setupWizard.ts`: now only the chrome (card, Continue, Back, Skip, dots), the choices, the loading block, the welcome page, `render()` (a table of `xPage(kit)` calls, same order and ids as before), `finish()` and the button handlers. Imports pruned to what is left (`h, clear, FEATURES, FeatureDef, CHAR_DEFS, readExtras, normalizeAutoHide, AutoHideMode, PROVIDERS, STEPS`).
- Checked by script on a copy: every line of the 13 old page bodies (483 lines) is found verbatim in the new files except the 2 intended changes (`notifDemo(k)`, `row(kb, t)`); `tsc --noUnusedLocals` on the 5 files = 0 unused names, no unknown name, no missing export (only the sandbox's unresolved project imports show up); all files LF.
- Tests: no test reads these files.
- Docs: PROJECT_MAP.md rows written.

Not built or run with the real project. Check: `npx tsc --noEmit` in `desktop/`, `scripts\check.ps1 -Fast`, then Settings > Features > Replay tour and click through ALL pages: Look (themes change the real island; Black / Frost / Glass), Island (Floating / Attached, screen cards, Auto-hide), Replies (click each: sound / voice / both), Mochi (poke, pick a character, the two switches), Wheel, the four feature pages (the Helpers page has the message pop-up demo), Record (the red pill demo, Recorder / Quality pickers, Check OBS, Change folder), WhatsApp (toggle, QR or Connect), Models (Download buttons, Continue stays locked on first setup until the speech model is ready), Keys (type a key: button flips Skip for now / Continue; Test), Privacy (microphone list), Ready / Finish. Undo before commit: `git restore desktop/src/windows/settings/setupWizard.ts desktop/src/windows/settings/wizard/wizardKit.ts docs/CHANGES.md PROJECT_MAP.md` and delete `settings/wizard/pagesLook.ts`, `pagesApps.ts`, `pagesSetup.ts`.

# Tidy 4, B2: the wizard kit + the input demo pages out of setupWizard.ts (wizard/wizardKit.ts, wizard/pagesKeys.ts)

No behaviour change; code moved. Second slice of splitting `windows/settings/setupWizard.ts`.

What changed
- New `settings/wizard/wizardKit.ts`: `WizardChoices` (the picks so far, typed), `WizardState` + `newWizardState()` (the flags that used to be loose `let`s inside `showSetupWizard`: `step`, `sttReady`, `hasSavedKey`, `micList`, `finishError`, `forceFinish`, plus the two never-reassigned objects `downloading` and `keyState`) and `createWizardKit(...)` which builds the helpers every page uses: `onLeave` + `leave()` (the cleanup list), `spawn` + `watchers` + `detachMouse()` (Mochis whose eyes follow the mouse), `holdKey`, `title`, `sub`, `hint`, `status`, `islandMock`. Their text is copied 1:1. `holdKey` now reads `STEPS[state.step]`.
- New `settings/wizard/pagesKeys.ts`: `talkPage`, `commandsPage`, `dictatePage`, `circlePage` (each `(k: WizardKit) => void`, body copied 1:1; in `talkPage` the local key element is called `kb` because `k` is the kit; `circlePage` reads `STEPS[state.step]`).
- `setupWizard.ts`: the 4 old page functions and the helper block are gone; it creates `state` and `kit` once, destructures `watchers, onLeave, spawn, title, sub, status` for the pages that are still inside it, and `render()` calls `talkPage(kit)` etc. Every `step`, `hasSavedKey`, `micList`, `finishError`, `forceFinish`, `sttReady` is now `state.x`; `downloading` / `keyState` keep their short names (destructured from `state`); the mouse listener is removed with `kit.detachMouse()` in `finish()`. `choices` is typed `WizardChoices`. Imports pruned (`gazeToward`, `ProviderId`, `StepId`, `COMMANDS`, `DICTATION_PHRASE`, `ICON_CURSOR / MAIL / RING`, `chip`, `bars`, `desk`).
- Checked by script on a copy: no leftover use of the moved names or of the old `let`s in setupWizard.ts, every remaining import is used, every name a page destructures from the kit is used, LF endings kept, setupWizard.ts 760 lines.
- Tests: no test reads these files.
- Docs: PROJECT_MAP.md rows written.

Not built or run. Check: `npx tsc --noEmit` in `desktop/`, `scripts\check.ps1 -Fast`, then Settings > Features > Replay tour and click through the whole wizard, especially: Talk (hold Right Ctrl: the island lights up, the key lights), Commands (the list types and plays the scenes), Dictate (hold Left Alt: the mail fills), Circle (tap Ctrl, press and hold, draw a circle; or drag with the mouse), then Look, Mochi (eyes still follow the mouse), Models, Keys (Test button, provider cards), Ready / Finish (no leftover error text). Undo before commit: `git restore desktop/src/windows/settings/setupWizard.ts docs/CHANGES.md PROJECT_MAP.md` and delete `settings/wizard/wizardKit.ts` + `settings/wizard/pagesKeys.ts`.

# Tidy 4, B1: setup wizard data + small builders out of setupWizard.ts (wizard/wizardData.ts)

No behaviour change; code moved. First slice of splitting `windows/settings/setupWizard.ts` (about 70 KB, one big `showSetupWizard` closure).

What changed
- New `settings/wizard/wizardData.ts` (all exported, text unchanged): `THEMES`, `MATERIALS`, `REPLY_MODES`, `PROVIDERS` + `ProviderId`, `StepId`, `STEPS`, `OWN_PAGE_IDS`, `DICTATION_PHRASE`, `Command` + `COMMANDS` (the little scenes of the Commands page), `ICON_CURSOR / MAIL / LINK / WAVE / RING / VOICE`, `icon`, `toggle`, `key`, `chip`, `bars`, `desk`, `mb`. None of them touches wizard state.
- `setupWizard.ts`: those blocks are gone, one import added; the `THEME_LOOKS` import moved with `THEMES` (`themePreview` stays). Every imported name is still used there (checked by reading the file; `noUnusedLocals` is on).
- Tests: no test reads setupWizard.ts.
- Docs: PROJECT_MAP.md row written.

Not built or run. Check: `npx tsc --noEmit` in `desktop/`, `scripts\check.ps1 -Fast`, then clear localStorage key `lyra-onboarding-complete` (or Settings > Features > Replay tour) and click through the whole wizard: Commands page scenes, Look / Island / Replies pages, Models, Keys (provider cards), Ready. Undo before commit: `git restore desktop/src/windows/settings/setupWizard.ts docs/CHANGES.md PROJECT_MAP.md` and delete `settings/wizard/`.

# Tidy 4, A9: the Settings shell out of main.ts (shell.ts)

No behaviour change; code moved. Ninth and last slice of splitting `windows/settings/main.ts` by page: main.ts is now only imports, the page list inside `main()`, the boot and the build queue.

What changed
- New `settings/shell.ts`: `TABS` (exported), `TAB_ALIASES`, `GLYPHS` (exported, as before), `ICON_OF`, `sideIcon`, `NAV_GROUPS`, `buildP2Panels` (`registerP2(TABS, NAV_GROUPS)`, still runs once when the file loads, before `buildShell`), `NAV_SHORT`, `areaOf`, `buildShell` (exported: sidebar, search, back / forward, title bar, close button, the island's "Set up in Settings" jump).
- ONE change: `ensureBuilt` / `ensureAll` were module `let`s in main.ts that `main()` filled in. They are now the fields of the shared object `shellHooks` (same idea as `status` in statusStrip.ts): `main()` sets `shellHooks.ensureBuilt = ...` / `shellHooks.ensureAll = ...`, `buildShell` calls `shellHooks.ensureBuilt(id)` / `shellHooks.ensureAll()`. `version`, `backendChip`, `llmChip`, `savedEl` are imported from settingsStore.ts, statusStrip.ts, pageKit.ts.
- `main.ts`: the shell block is gone; imports `TABS, buildP2Panels, buildShell, shellHooks` from `./shell`. Still has exactly 2 `phase-4` blocks (the import and `registerP4()`), `registerP2` is no longer imported there.
- Tests: no test reads these names (only `test_autohide.py` and `test_p4_design_files.py` read main.ts).
- Docs: PROJECT_MAP.md rows for A1..A9 written in the same pass.

Tidy 4 part A (settings/main.ts) is complete on the writing side. Not built or run. Check: `npx tsc --noEmit` in `desktop/`, `scripts\check.ps1 -Fast`, `scripts\check.ps1 -Only autohide`, then open Settings: the sidebar (every tab opens, icons, groups), back / forward arrows, search ("/" focuses it, Esc clears it, type "changed" and "bedtime", results show the crumb), the version in About, the top-bar chips, the close button, and the island's "Set up in Settings" link (it jumps to the right page). Undo before commit: `git restore desktop/src/windows/settings/main.ts docs/CHANGES.md docs/PROJECT_MAP.md` and delete `settings/shell.ts`.

# Tidy 4, A8: Features page + first-launch setup out of main.ts (pages/featuresPage.ts, onboarding.ts)

No behaviour change; code moved. Eighth slice of splitting `windows/settings/main.ts` by page.

What changed
- New `settings/pages/featuresPage.ts`: `featureIsOn`, `applyFeature` (both exported: the Mochi page in main.ts and the setup wizard use them), `MOCHI_FEATURE_IDS` (private) and `featuresCards` (the tour card, screen guide, Smart heads-ups, Game mode with the Scan for games button). ONE small change: `featuresCards(featPrefs, replayTour)` takes the "Replay tour" action as a parameter instead of calling `showOnboarding` itself, so featuresPage.ts and onboarding.ts do not import each other.
- New `settings/onboarding.ts`: `ONBOARDING_KEY`, `onboardingDone`, `markOnboardingDone` (private), `showOnboarding(root, opts)` (it used to read main.ts's module `root`, now it is the first argument).
- `main.ts`: both blocks gone; two import lines added; calls are now `showOnboarding(root)` (first start) and `featuresCards(featurePrefs, () => void showOnboarding(root, { replay: true }))`. Imports pruned (`noUnusedLocals` is on): the whole `shared/core/state` import (`readExtras`, `writeExtras`, `Settings`), `FeatureDef`, `readIslandTheme / readIslandPosition / writeIslandTheme` (main keeps `writeIslandPosition` for buildSpecs), `showSetupWizard`, `accessCards`, `normalizeAutoHide`, `gameListEditor / parseGames / serializeGames`, `Prefs` (type), `prefTime`, `prefRange`.
- Tests: no test reads these names; main.ts still has exactly 2 `phase-4` blocks.
- Docs: PROJECT_MAP.md rows deferred to the ONE docs pass after A9.

Not built or run. Check: `npx tsc --noEmit` in `desktop/`, `scripts\check.ps1 -Fast`, then open Settings > Features (Replay tour opens the wizard; screen guide cards; Smart heads-ups switches + sliders + Bedtime; Game mode: switch, Scan for games, game list, island preview), Mochi page (switches still work: they use featureIsOn / applyFeature), search for "bedtime" and "game", Advanced > Reset on Features. First start: clear localStorage key `lyra-onboarding-complete` and open Settings: the setup wizard shows. Undo before commit: `git restore desktop/src/windows/settings/main.ts docs/CHANGES.md` and delete `settings/pages/featuresPage.ts`, `settings/onboarding.ts`.

# Tidy 4, A7: Live Activities page out of main.ts (pages/livePage.ts)

No behaviour change; code moved, nothing rewritten. Seventh slice of splitting `windows/settings/main.ts` by page.

What changed
- New `settings/pages/livePage.ts`: `ACTIVITY_DEFS` (exported: main.ts hands it to `buildSpecs`, registry.ts) and `liveCards` (exported: card "Effects", card "Show on the notch", one card per activity with settings of its own). `Effect`, `NO_EFFECT`, `effectsCard`, `showOnNotchCard`, `activityCard`, `mutedAppsItem`, `lyricWordsItem`, `hideCompactItem`, `keepClipboardItem` moved with it and are private (nothing else used them).
- `main.ts`: the block is gone, one import line added (`ACTIVITY_DEFS, liveCards`). Imports pruned (`noUnusedLocals` is on): `LIVE_ACTIVITIES`, `LiveActivity`, `UiExtras` (state), `prefPick` (panelKit), `replaySound`, `testSound`, `IslandStage` (livePreview), `prefNumber` (prefs). Still used there: `readExtras` / `writeExtras` (applyFeature), `islandStage`, `previewFeaturesChanged`, `prefRange`, `prefTime`, `flashSaved`, `LYRA`.
- Tests: no test reads these names (only `test_autohide.py` and `test_p4_design_files.py` read main.ts; its 2 `phase-4` blocks are untouched).
- Docs: PROJECT_MAP.md rows deferred to the ONE docs pass after A9.

Not built or run. Check: `npx tsc --noEmit` in `desktop/`, `scripts\check.ps1 -Fast`, then open Settings > Live Activities: island bar at the top; Effects (Glow / Sound / Mochi reacts switch every activity, Test sound plays); Show on the notch (each switch + Test plays on the island bar, an activity switched off says so); Now Playing card (Hide while music plays, Lyrics on the small island), Timers (Pomodoro sliders, Alarm sound), Messages (Pop-up duration, All other apps, Muted apps, Only calls, Quiet hours), Song recognition (mode), Clipboard (Keep clipboard), Reminders; search for "quiet" and "glow" (rows still found); Advanced > Reset on the Live Activities page. Undo before commit: `git restore desktop/src/windows/settings/main.ts docs/CHANGES.md` and delete `settings/pages/livePage.ts`.

# Tidy 4, A6: System + Look pages out of main.ts (pages/systemPage.ts, pages/lookPage.ts)

No behaviour change; code moved, nothing rewritten. Sixth slice of splitting `windows/settings/main.ts` by page. main.ts is now about 836 lines (was 2057 before Tidy 4).

What changed
- New `settings/pages/systemPage.ts`: `soundCard` (Sound & startup), `appearanceCard` (white theme of Settings), `ecoCard` (Performance: Eco mode + Keep Lyra out of the way), all exported. main.ts still builds the System page from them.
- New `settings/pages/lookPage.ts`: `islandCard` ("Island behaviour": auto-close, small island hides after, auto-hide, pointer dodge, display, keep chat, position picker) and `displayCards` ("Your island": preview buttons, shape, material, size, open size, tab navigation), both exported. `previewTile`, `radioTiles`, `SPEAKER_ICON` and `GLOW_ICON` moved with them and are private (nothing else used them).
- `main.ts`: the blocks are gone, two import lines added. Imports pruned (`noUnusedLocals` is on): `DEFAULT_EXTRAS`, `DEFAULT_SETTINGS`, `navScreen` (screenPreview), `lookPreview`, `AUTOHIDE_HINT`, `AUTOHIDE_MODES`, `setEco`, `saveSoon`, `prefToggle`. Checked with a script on a copy of main.ts: 101 named imports, none unused, no duplicate definitions, still exactly 2 `phase-4` blocks.
- Test: `engine/tests/desktop/test_autohide.py::test_settings_row_backup_and_reset` now reads the `item("Auto-hide"` row and the `for (const m of AUTOHIDE_MODES)` loop from `pages/lookPage.ts` (they live in `islandCard`). Nothing weakened; the `UI_KEYS` assertion (pages/backup.ts) and the registry assertion are untouched.
- Docs: PROJECT_MAP.md rows deferred to the ONE docs pass after A9.

Not built or run. Check: `npx tsc --noEmit` in `desktop/`, `scripts\check.ps1 -Fast`, `scripts\check.ps1 -Only autohide`, then open Settings: Look (island bar at the top; Preview buttons; Shape / Material / Tab navigation tiles switch and the bar follows; Size + Open size sliders; Island behaviour: Auto-close, Small island hides after, Auto-hide, Pointer dodge, Island lives on, Keep chat, position follows Shape), System (White theme switches the window at once, Sound slider + switches, Launch at startup, Eco mode, Keep Lyra out of the way), search for "auto-hide" and "eco" (the rows are still found), Advanced > Reset on the Look and System pages. Undo before commit: `git restore desktop/src/windows/settings/main.ts engine/tests/desktop/test_autohide.py docs/CHANGES.md` and delete `settings/pages/systemPage.ts`, `settings/pages/lookPage.ts`.

# Tidy 4, A5: Privacy & Memory page out of main.ts (pages/privacyPage.ts)

No behaviour change; code moved, nothing rewritten. Fifth slice of splitting `windows/settings/main.ts` by page.

What changed
- New `settings/pages/privacyPage.ts`: `memoryHost` (the memory list: Refresh, Clear all memory, Forget per item; loads when the card is first visible) and `privacyCards` (cards "Confirmations" + "Your data"), both exported, with the private types `MemItem` / `MemSnapshot`.
- `main.ts`: the block is gone, one import added; the `whenVisible` import (`./lazy`) was removed because only `memoryHost` used it (`noUnusedLocals` is on). The Privacy page is still built there from `privacyCards`, `privacyExtraCards` (panels/privacy.ts), `memoryHost` and `backupCard`.
- Tests: none reads these pieces; main.ts still has exactly 2 `phase-4` blocks.
- Docs: PROJECT_MAP.md rows deferred to the ONE docs pass after A9.

Not built or run. Check: `npx tsc --noEmit` in `desktop/`, `scripts\check.ps1 -Fast`, open Settings > Privacy & Memory (Confirm before clicking switch, "Local" row, Memory card: Refresh, Forget on an item, Clear all memory asks twice; search for "memory" finds the rows; Backup card still there). Undo before commit: `git restore desktop/src/windows/settings/main.ts docs/CHANGES.md` and delete `settings/pages/privacyPage.ts`.

# Tidy 4, A4: Voice page out of main.ts (pages/voicePage.ts)

No behaviour change; code moved, nothing rewritten. Fourth slice of splitting `windows/settings/main.ts` by page.

What changed
- New `settings/pages/voicePage.ts`: `VoiceDevices` (type), `voiceCards` (Devices, Push-to-talk, Speech incl. the offline voice download + poll, Name, Speech recognition), `IDLE_CHOICES`, `wakeNameInput`, plus `shortRepliesCard` (shown on the Mochi page) and `dictationBasicsCard` (shown on the Dictation page). `VoiceDevices`, `voiceCards`, `shortRepliesCard` and `dictationBasicsCard` are exported; main.ts still builds the three pages from them.
- `main.ts`: the block is gone, one import added; `settingKeyButton` and `prefSelect` are no longer imported there and `VisiblePoll` (type) was dropped from the `visiblePoll` import (nothing in main.ts uses them any more; `noUnusedLocals` is on).
- Tests: none reads these pieces; main.ts still has exactly 2 `phase-4` blocks.
- Docs: PROJECT_MAP.md rows deferred to the ONE docs pass after A9.

Not built or run. Check: `npx tsc --noEmit` in `desktop/`, `scripts\check.ps1 -Fast`, open Settings > Voice (mic + speaker pickers, talk key button, voice engine; Download / Remove offline voice shows progress; Test voice; Name you say; Speech recognition pickers), Mochi (Short replies card) and Dictation (Basics card with the 3 switches). Undo before commit: `git restore desktop/src/windows/settings/main.ts docs/CHANGES.md` and delete `settings/pages/voicePage.ts`.

# Tidy 4, A3: About + Advanced + Backup + island prefs out of main.ts (islandPrefs.ts, pages/advancedPage.ts, pages/backup.ts)

No behaviour change; code moved, nothing rewritten. Third slice of splitting `windows/settings/main.ts` by page (started by Houman, finished by Chill). main.ts is now about 81 KB (was about 115 KB before Tidy 4).

What changed
- New `settings/islandPrefs.ts`: `readIslandTheme`, `writeIslandTheme`, `readIslandPosition`, `writeIslandPosition`. The Backup page, the Look page (`islandCard`, `displayCards`), the setup wizard glue and the Reset registry all use them, so they had to leave main.ts first (this was the "tiny move first" the A6 plan asked for).
- New `settings/pages/advancedPage.ts`: `aboutCard` and `advancedCards(a, getResetUi)`. The only difference to the old code: the Advanced page no longer reads the `resetUi` variable of main.ts (it is created later, in `main()`), it gets a getter `() => resetUi` instead. "Restart backend" sets `status.backendUp = false` (statusStrip.ts, A2).
- New `settings/pages/backup.ts`: `backupCard` (export / import of the settings file) with `UI_KEYS`, `exportableUi`, `applyUiImport`, `EXTRA_KEYS`, `exportableExtras`, `applyExtrasImport`. `applyUiImport` uses `settings` / `setSettings` / `save` from settingsStore.ts (A1).
- `main.ts` imports the three files; the old copies are gone. The unused `status` import (left over from A2) was removed, because `noUnusedLocals` is on.
- Test: `engine/tests/desktop/test_autohide.py::test_settings_row_backup_and_reset` now reads the `UI_KEYS = [... "islandAutoHide"` assertion from `pages/backup.ts`; the other two assertions (the "Auto-hide" row and the `AUTOHIDE_MODES` loop) still read main.ts, they move with the Look page in A6 and the test will follow then. No assertion was weakened. `test_p4_design_files` is untouched (main.ts still has exactly 2 `phase-4` blocks).
- Docs: PROJECT_MAP.md rows are deferred to the ONE docs pass after A9 (see HANDOFF.md).

Not built or run. Check: `npx tsc --noEmit` in `desktop/`, `scripts\check.ps1 -Fast`, `scripts\check.ps1 -Only autohide`, then open Settings: About (version, backend, system, uptime, log file), Advanced (Log level, Open log folder, Check for problems, Restart backend: the chip goes "Backend offline", Reset to defaults), Privacy & Memory > Backup (Export creates lyra-settings.json; Import a file: warning + "Apply import", settings reload; the island look, Live Activity choices and island position come back), Look (Shape: Notch / Dynamic Island still switches the island position), the setup wizard (Settings > Features > Replay tour: theme and position steps). Undo before commit: `git restore desktop/src/windows/settings/main.ts engine/tests/desktop/test_autohide.py docs/CHANGES.md` and delete `settings/islandPrefs.ts`, `settings/pages/advancedPage.ts`, `settings/pages/backup.ts`.

# Tidy 4, A2: status strip + AI page out of main.ts (statusStrip.ts, pages/aiPage.ts)

No behaviour change; code moved, nothing rewritten. Second slice of splitting `windows/settings/main.ts` by page (main.ts: about 2057 -> 1691 lines).

What changed
- New `settings/statusStrip.ts`: `LlmInfo` (type), `hasKey`, `backendChip` / `llmChip`, `renderStatus`, `pollBackend`, and ONE shared object `status` = `{ llmInfo, backendUp, refreshLlmUi, onProviderChanged }`. These four used to be module-level `let` variables in main.ts; a bare `export let` cannot be assigned from another file, so every file now reads and writes `status.x`.
- New `settings/pages/aiPage.ts` (first file in the new `settings/pages/` folder): `llmSection` (provider, key, model, test) with `PROVIDERS`, `MODELS`, `keyFieldFor`, `modelFieldFor`, `placeholderFor`, and `aiCards` (fallback, replies, chat memory). The `phase-0` marker block (`p0KeyStatus(section)`) moved with `llmSection`.
- `main.ts` imports `{ LlmInfo, status, renderStatus, pollBackend, backendChip, llmChip }` and `{ llmSection, aiCards }`; the Advanced page's "Restart backend" now sets `status.backendUp = false`. The `p0KeyStatus` and `statusDot` imports were removed from main.ts (nothing there uses them any more).
- Tests: none reads these pieces (`test_autohide` and `test_p4_design_files` look at strings that did not move; main.ts still has exactly 2 `phase-4` blocks).
- Docs: PROJECT_MAP.md rows are deferred to the ONE docs pass after A9 (see HANDOFF.md).

Not built or run. Check: `npx tsc --noEmit` in `desktop/`, `scripts\check.ps1 -Fast`, open Settings: the two chips in the top bar ("Backend running", "LLM key OK"), the AI page (switch provider: model list + key row follow; Save key; Remove key; Test connection; the Fallback list drops the main provider and warns when its key is missing), Advanced (Restart backend: the chip goes "Backend offline"). Undo before commit: `git restore desktop/src/windows/settings/main.ts docs/CHANGES.md` and delete `settings/statusStrip.ts` + `settings/pages/`.

# Tidy 4, A1: Settings foundation out of main.ts (pageKit.ts, settingsStore.ts, prefs.ts)

No behaviour change; code moved, nothing rewritten. First slice of splitting `windows/settings/main.ts` by page. The shared pieces every page needs now live in three files, so later slices can move one page each without importing from `main.ts`.

What changed
- New `settings/pageKit.ts`: `LYRA` (backend URL), `Kid`, `savedEl` + `flashSaved`, `toggle`, `statusDot`, `lyra()`, `confirmButton`, `item`, `card`, `panel`.
- New `settings/settingsStore.ts`: `settings` and `version` as live bindings (importers always see the current value; only `setSettings()` / `setVersion()` replace them), plus `save()` and `saveSoon()`. The three places that used to reassign `settings` (boot in `main()`, the `setSetting` hook of `buildSpecs`, `applyUiImport`) now call `setSettings(...)`.
- New `settings/prefs.ts`: `PrefVal`, `Prefs`, `PREF_DEFAULTS`, `loadPrefs`, `prefToggle`, `prefNumber`, `prefTime`, `prefSelect`, `prefRange`.
- `main.ts` imports them; the old copies are gone (about 200 lines). `BACKEND_URL` is no longer imported there.
- No test reads these pieces (the two tests that read `main.ts`, `test_autohide` and `test_p4_design_files`, look at strings that did not move).

Not built or run. Check: `npx tsc --noEmit` in `desktop/`, `scripts\check.ps1 -Fast`, open Settings and look at Look, Voice, AI, Privacy and Advanced (change a switch: "Saved" must flash; Advanced > Reset to defaults still works; export / import a settings file). Undo before commit: `git restore desktop/src/windows/settings/main.ts docs/CHANGES.md` and delete the three new files.

# Tidy 3, slices 2-8: the rest of the island.ts split (compact music, pulse, file drop, pointer, wheel, timers, Lyra's turn)

No behaviour change; code moved, nothing rewritten. island.ts went from about 167 KB to about 108 KB. Same pattern as slice 1: each new class gets the `Island` in its constructor (type-only import), the state fields stay on `Island` (other files read them), and island.ts keeps one-line public delegates for every method other code calls, so no outside importer changed.

What changed
- Slice 2, compact music: new `islandCompactMusic.ts` (`IslandCompactMusic`): `sourceDisplayName`, `sourceIconFor`, `loadSourceIcons`, `syncSpotifyCompact`, `playThemeSwitchAnim`, `playColorSwitchAnim`, `applyCompactCoverTheme`, `clearCompactCoverTheme` + its fields (`srcIcons`, `srcIconAt`, `glowArtKey`). `isSpotifyMediaActive` / `isSpotifyCompactActive` stay in island.ts (used everywhere). A dead empty `if (...) { }` block in `syncSpotifyCompact` was dropped.
- Slice 3, "added" pulse: new `islandPulse.ts` (`IslandPulse`): `showPulse`, `playPulse`, `setPulseColor`, `armPulseTimer`, `endPulse`; the constants `PULSE_MS` / `SONG_MS` / `PLAY_MS` are exported from it and `Island.PULSE_MS / SONG_MS / PLAY_MS` alias them. The `pulse*` state fields stay on the Island.
- Slice 4, file drop: new `islandDrop.ts` (`IslandDrop`): `closeDragOpenedClipboard`, `openClipboardForFileDrag`, `wireHtmlFileDrag`, `onDragDrop`, `swallow`, `captureClipboardFiles`. `FileDropFx` is no longer imported in island.ts (the upload tick in `stepSequence` stays there).
- Slice 5, pointer: new `islandPointer.ts` (`IslandPointer`): `followPageCursor`, `onCursor`, `tryDodge`, `inDodgeZone`, `clearDodgeTimer`, `dodgeHold`, `resetWakeGesture`, `wakeGesture` and ALL pointer tunables (`HIT_MARGIN`, `PANEL_MARGIN`, `WAKE_*`, `AUTOHIDE_DWELL_MS`, `DODGE_*`). The code text is identical (a `private get fsm()` keeps the `this.fsm...` strings). The dodge / wake state fields stay on the Island. `syncHover` is now public (the pointer code calls it).
- Slice 6, tab wheel: new `islandWheel.ts` (`IslandWheel`): `openWheel`, `closeWheel`, `toggleWheel`, `onWheelPick`, `onWheelClosed`, `onWheel`. `wheelUp` stays on the Island; `browserSkinPicked` stays and is now public (setView and the Browser open path read it).
- Slice 7, timers + recording: new `islandTimers.ts` (`IslandTimers`): `onTimers`, `checkReminders`, `onRecord`, `recElapsedMs`, `recPaused`, `onCallRecord`, `applyRecording`, `syncRecordingFromBackend`, `timerCountdownTick`, `syncAmbientFx`, `syncTimerChip`. State fields stay on the Island: `timerChip`, `timerTicker`, `timerSeen`, `timerTickSec`, `lastAlarmAt`, `recordingSince`, `screenSince`, `callSince`, `recordTicker`, `screenPausedMs`, `ambientKey`. `Island.LIVE_REC_CLOCK` stays for outside readers; the new file imports the constant from `islandConstants.ts`. `refreshActivities` stays in island.ts (not timer-only). A stray misplaced comment above `timerCountdownTick` was dropped.
- Slice 8, Lyra's turn: new `islandVoice.ts` (`IslandVoice`): `setThinking`, `onTypedCommand`, `onTypedReply`, `endTypedTurn`, `syncTypedReturn`, `returnToChat`, `syncLyraStatus`, `applyLyraStatus`, `onLiveText`, `onDictationPill`, `onCirclePill`, `startDictLinger`, `feedWave`, `setListening`, `setSpeaking`. State fields stay on the Island (`lyraSpeaking`, `lyraListening`, `lyraThinking`, `typed*`, `lyraStatusKind`, `lyraStatusQueued`, `dict*`, `circleState`): `fsm.activityLive`, `islandGeometry.ts`, `client.ts` and the CSS hooks read them. `armChatAutoClose` and `syncKeepCompact` changed from private to public (islandVoice calls them). `onDictationResult` and `armChatIdle` stay in island.ts.
- Test: `engine/tests/desktop/test_autohide.py` (class `IslandWiring`) now reads `island.ts` + `islandPointer.ts`, because the pinned pointer strings moved; no assertion changed. No other engine test reads the moved names.
- Docs: `PROJECT_MAP.md` (one row per new file), `HANDOFF.md`.

Checked statically only (no shell): island.ts was grepped for leftovers of every moved method, every named import in island.ts is still used, and the new files use only public Island members.

Not built or run. To check: `npx tsc --noEmit` in `desktop/` (send me any error: it is a missing public member or an import path), `scripts\check.ps1 -Fast`, `scripts\check.ps1 -Only autohide`. Then try: a song found by Shazam / a to-do added by voice (pulse banner), dragging a file onto the island and onto Clipboard, the pointer dodge + hold-to-wake with Auto-hide on, right-click wheel + Ctrl+CapsLock wheel, a timer (chip, last 3 s ticks, finish burst), a reminder, the red recording pill + clock (screen recording and a call), Lyra listening / thinking / speaking in the notch and in an open tab, a command typed in the Chat tab (island folds, comes back), dictation (Left Alt), Circle to ask. Commit: `git add -A` + `git commit -m "Tidy 3.2-3.8: island split"` (or one commit per slice). Undo before the commit: `git restore desktop/src/windows/island/island.ts engine/tests/desktop/test_autohide.py PROJECT_MAP.md docs/CHANGES.md` and delete the new `island/island{CompactMusic,Pulse,Drop,Pointer,Wheel,Timers,Voice}.ts`.

# Tidy 3, slice 1: lyric pill moved out of island.ts into islandLyrics.ts

No behaviour change; code moved, nothing rewritten.

What changed
- New `desktop/src/windows/island/islandLyrics.ts`: class `IslandLyrics` (gets the `Island` in its constructor, type-only import, same pattern as `islandHud` / `islandToasts`). It now holds all lyric-pill state and logic of the small Spotify island: `currentLyricLine`, `currentLyric`, `setLyricText`, `paintLyricWords`, `visibleLyricText`, `syncLyricWordTimer`, `paintArtistLine`, `measureLyric`, `syncLyricTicker`, plus the fields (`artistShown`, `lyricMode`, `lyricBox`, `lyricTimer`, the word spans / timers / mode) and the constants `LYRIC_PILL_MAX_W` (720) and `LYRIC_WORD_LEAD_MS` (40).
- `island.ts`: creates `this.lyricPill = new IslandLyrics(this)` in the constructor and keeps thin delegates `paintArtistLine()`, `syncLyricTicker()`, `currentLyricLine()`, `currentLyric()` plus the getters `lyricMode` and `lyricBox` (read by `islandGeometry.ts`), so no outside caller changed. The old method block, the old fields, the two constants and the imports only the block used are gone from island.ts.
- Checked statically (grep of all desktop/src ts + engine tests): no other file uses the removed fields; the only test that reads island.ts (`test_autohide.py`) looks at other strings.

Not built or run. To check: `npx tsc --noEmit` in `desktop/`, `scripts\check.ps1 -Fast`, then play a Spotify song with synced lyrics: line-by-line and word-by-word (Settings > Live Activities > Now Playing: "Words appear" / "Whole line, words light up" / "Whole line at once"), a very long line (pill wraps to 2-3 rows), pause / seek, Size 80 / 100 / 120 / 150, a song without lyrics (artist line comes back). Commit: `git add -A` + `git commit -m "Tidy 3.1: island lyrics"`. Undo before the commit: `git restore desktop/src/windows/island/island.ts PROJECT_MAP.md docs/CHANGES.md` and delete `island/islandLyrics.ts`.

# Tidy 2: readable file names (settings panels + bridge routes)

No behaviour change; file names, imports and comments only.

What changed
- `desktop/src/windows/settings/panels/`: 19 files renamed from `p0..p9_*` to what they do (`keyStatus`, `voiceEngine`, `panelBasics`, `dictation`, `writingStyle`, `contentKeys`, `statistics`, `statisticsFormat` (+ its `.test.mjs`), `pageExtras`, `developer`, `updates`, `panelKit`, `dictionary`, `meetings`, `plugins`, `privacy`, `voiceShortcuts`, and `p9.css` -> `panelsExtra.css`). Importers fixed: `settings/main.ts`, `registry.ts`, `quickTools.ts`, `shortcutList.ts`, the panels, `shared/design/skin-settings.css` comment.
- `engine/bridge/`: `api_p0` -> `api_keys`, `api_p1` -> `api_voice_engine`, `api_p2` -> `api_dictation`, `api_p3` -> `api_dictation_stats`, `api_p7` -> `api_notetaker`, `api_p8` -> `api_updates`, `api_p9` -> `api_settings_extras`. Importers fixed: `ui_bridge.py` (9 import lines) and 7 test files (`test_p8_api`, `test_p7_notetaker`, `test_p3_stats`, `test_p1_engines`, `test_p2_api`, `test_content_keys`, `test_secrets_hooks`). Two logger names follow the file (`lyra.api_voice_engine`, `lyra.api_notetaker`). Stale comments fixed in `panels/updates.ts`, `quickTools.ts`, `src-tauri/src/updater.rs`.
- Docs: `MOVES.md` (new Tidy 2 section), `PROJECT_MAP.md` (bridge, panels and css rows), `ENGINE_README.md`.

On purpose NOT renamed (saved data, URLs or tested names): URL prefixes `/p0/`..`/p9/`, setting keys (`p2_output`, `p7_summarize`, ...), CSS classes `.p4-*` / `.p9-*`, symbols (`registerP2`, `P2Kit`), the page id `p2_dictation`, the test file names `test_p1_*..test_p8_*`, and the old one-shot `scripts/apply_phase5_patch.py`.

Not built or run. To check: `npx tsc --noEmit` in `desktop/`, `scripts\check.ps1`, then open every Settings page (Dictation, Writing style, Statistics, Voice engine, AI keys, Privacy, Shortcuts, Plugins, Meetings, Dictionary, About > Updates, Advanced > Developer). Commit: `git add -A` + `git commit -m "Tidy 2: readable panel + api names"`. Undo before the commit: `git restore .` then `git clean -fd` on the renamed targets if they show as untracked.

# Phase 3b (continued): Settings > Recordings and Settings > Mochi panels moved beside their tabs

No behaviour change; paths and imports only.

What changed
- `settings/recordingsPanel.ts` -> `island/tabs/record/settings/` (2 imports fixed).
- `settings/mochiPanel.ts`, `mochiLive.ts`, `mochiPic.ts`, `mochiImages.ts`, `mochiMoods.css` -> `island/tabs/mochi/settings/`. In them only the `shared/` imports changed (`../../../../../shared/...`); `./mochiMoods.css`, `./mochiLive` and `./mochiImages` stay `./` because they moved together. `mochiImages.ts` has no imports.
- Importers fixed: `settings/main.ts` (mochiPanel, recordingsPanel), `featureScenes.ts`, `lookPreview.ts`, `screenPreview.ts` (`staticMochi` from mochiPic), `setupWizard.ts`, `themePreview.ts` (`mochiIn` from mochiLive).
- `mochiPic` and `mochiLive` are used by other Settings pages too (previews, wizard); they live in the Mochi tab folder because they draw the Mochi. Nothing in `shared/mascot/` was touched.
- No Python test, Rust file or vite / tauri config mentions any of these paths (checked).

# Phase 3b: Settings > Apps panel moved beside the Apps tab

Done by hand (`git mv`, so history follows), nothing else changed.

What changed
- `settings/appsPanel.ts`, `appsPanel.css` and `whatsappIcon.ts` now live in `island/tabs/apps/settings/` (a `settings/` sub-folder, so island code never imports a Settings file by accident).
- `appsPanel.ts`: its 5 imports of `shared/` are now `../../../../../shared/...`; `./appsPanel.css` and `./whatsappIcon` stay as they were.
- `settings/main.ts` is the only importer: `appsCards` and `WHATSAPP_BG` / `WHATSAPP_GLYPH` now come from `../island/tabs/apps/settings/`. `registry.ts` does not import them.
- Behaviour is the same. Next in the plan: Record (`recordingsPanel.ts`), then Mochi.

# Phase 3: engine/features split into one folder per feature

Done by `scripts/phase3_split_features.py` (git mv, so history follows).

What changed
- 47 modules moved from `engine/features/` into 21 feature folders (recording, screen, music, recognition, watch, web, weather, timer, schedule, stats, games, downloads, alerts, apps, files, translate, volume, clipboard, camera, wallpapers, power); each folder has an empty `__init__.py`.
- Every reference was rewritten: `from engine.features import x` -> `from engine.features.<folder> import x`, `engine.features.x` -> `engine.features.<folder>.x` (imports, strings loaded by name, mock.patch, sys.modules stubs, lyra-backend.spec hiddenimports).
- Three depth fixes: `fps_meter.py` (finds `engine/bin/PresentMon.exe`: one more dirname), `circle_explain.py` (`engine/debug_explain`: one more `.parent`), `tests/features/test_obs_recording.py` (reads the recorder files from `features/recording/`).
- Group names never equal a module name on purpose: a missed old reference is an ImportError, not a silent wrong import.
- New modules: put them in the folder of the tab / feature they belong to; add a folder + `__init__.py` for a new feature.

# In-tab strip for ALL Live Activities (like Lyra's voice strip): steps 2b, 3, 4, 6, 7 (docs written afterwards by Luffy from Chill's notes)

Edited files (desktop/src/windows/island/, written by Chill)
- tabStrip.ts: the ONE shared strip. `TAB_STRIP_ROOM` = 60 px (same as `VOICE_ROOM` in islandGeometry.ts and lyraStatus.ts, so one strip can take over from the other without a jump), kinds `"" | "toast" | "hud" | "pulse"`, CSS that moves `#content` down by the strip and lays the toast / HUD / pulse banner out as a full-width strip (z-index 60, above full-bleed tabs)
- island.ts: state `tabStripKind`, `syncTabStrip()`, `wantedStrip()`, `canStrip()` (expanded + Lyra's strip not up), `tabCanHoldVoice()` (expanded only; the old `NO_VOICE_STRIP` list is deleted)
- islandGeometry.ts: `targetSize()` / `voiceNeedsTall()` add the strip room; the island is tall on EVERY tab while a strip is up
- islandToasts.ts, islandHud.ts, islandDownloads.ts: notifications, HUD and downloads ask for a strip instead of replacing the tab. lyraStatus.ts: Lyra's own voice strip on every tab
- settings/lookPreview.ts + lookPreview.css: Look Shape / Material previews rebuilt (step 7; later redone by Imad, see HANDOFF Done log)

What changed
- Step 2b (user: "no exceptions"): the strip works on EVERY tab. `showHud` no longer skips tabs. Step 3: download progress as a strip. Step 4: the pulse banner (song found / Playing / added) is kind `"pulse"`. Step 6: while Lyra listens / thinks / talks her strip shows on every open tab (the tab no longer folds). Lyra's own strip always wins over every other kind.
- On purpose: volume events do NOT show the strip on the Sounds tab (`onSoundsTab()` in islandHud.ts, MrSohaib's request). Do not remove it.
- Not built or run (no shell here). Please run `npx tsc --noEmit` in desktop/, then test Shazam + Ctrl, Record, Camera, Watch, Browser (phone card 580 + 60 px may cut the dock; the page hides ~160 ms while the card moves), plus a notification, a volume key press, a download and Lyra talking on a few tabs (also attached + Size 80 / 120). Possible follow-ups: lyraStatus.ts CSS per tab (Camera / Record / Watch / Browser / Recognition may need their own `top` rule), a Browser page / Watch player under the strip, side islands (timer / music / record) with a strip. Undo before committing: `git restore .` only if nothing else is uncommitted, else restore the files above one by one.

# Dead CSS: last leftovers removed (old Timer / Home-widget names, `--widget-h`)

Edited files (desktop/src/)
- shared/design/perf.css: `.w-m-eq i` removed from the equalizer `will-change` list
- shared/design/skin-island.css: `.tm-readout` and `.w-title` removed from the display-font list (`h1, h2, h3, .temp, .big` stay)
- windows/island/styles/tokens.css: unused token `--widget-h: 84px` deleted
- windows/island/island.ts: comment only (`views/musicSwitchFx.ts` -> `tabs/music/musicSwitchFx.ts`)

What changed
- Nothing visible: none of these names is used by any TS file (packed + grepped all of desktop/src), so no element ever matched them.
- The old `vol-*` mixer family (`.vol-list`, `.vol-row`, `.vol-name` ...) and its two "VOLUME" override blocks were ALREADY gone from styles/style.css when checked (the Sounds tab is `.volume-view` + `vm-*` in tabs/volume/volumeMixer.css). Nothing left to delete there.
- KEPT on purpose: `lm-vol-*` (the Music volume pop, live), `#island[data-view="volume"] ...` selectors in style.css (live, shared lists with Recognition / Clipboard), `--surface-widget` / `--surface-widget-hover` (used by `button.hx-card`).
- Not built or run. CSS only, so `tsc` is not needed. Please look at the Music equalizer bars, the island headings (font) and every tab once. Undo before committing (only these 3 CSS files, so Houman's uncommitted tab-order change stays): `git restore desktop/src/shared/design/perf.css desktop/src/shared/design/skin-island.css desktop/src/windows/island/styles/tokens.css`.

# Tab ORDER list moved next to the dock (views/dock.ts)

Edited files (desktop/src/windows/island/)
- views/dock.ts: NEW exports `TAB_ORDER` (the same 16 view names, same order) and `tabSlideDirection(from, to)` -> "back" | "fwd"
- island.ts: the local `const ORDER = [...]` + the `a` / `b` index lines in syncDom() replaced by `this.islandEl.dataset.nav = tabSlideDirection(previousView, State.view)`; one new import from "./views/dock"

What changed
- Nothing visible: same list, same rule (a tab earlier in the list slides in from the left, everything else from the right). Views that are not in the list (apps, browser, watch ...) still always slide "fwd": adding them is a behaviour change, left for the user to decide.
- `onTodos()` stays in island.ts on purpose (one of many `onX` handlers of the Island class).
- Not built or run. Please run `npx tsc --noEmit` in desktop/, switch between tabs (e.g. Music -> Chat -> Music) and check the slide direction. Undo before committing: `git restore desktop/src/windows/island/island.ts desktop/src/windows/island/views/dock.ts docs/CHANGES.md`.

# Island lyric pill: wider maximum (560 -> 720) now that the native window is 1200 wide

Edited files (desktop/src/windows/island/)
- island.ts: `LYRIC_PILL_MAX_W` 560 -> 720 (the Mochi slot still adds 40, so the pill is at most 760 px before the Size factor; at Size 120% that is 912 px, at 150% 1140 px, both inside the 1200 px window). Two comments that still said "720 wide" / "720×320 window" now say 1200

What changed
- The cut-off lyric pill at Size 120% was fixed by the wider window (layout.ts `PANEL_W` 1200, island.rs, ETU / Lyrr). This step only lets long lyric lines use the extra room: fewer wrapped rows. No new window size, no full-screen layer (GPU / game-guard / click-through risk, see Lyrr's notes).
- Not built or run. Please run `npx tsc --noEmit` in desktop/, then play a song with long lyrics and check the lyrics-only pill at Size 80% / 100% / 120% / 150%: nothing cut at the sides, long lines wrap onto at most 3 rows, the Mochi slot is not squeezed. Undo before committing: `git restore desktop/src/windows/island/island.ts docs/CHANGES.md`.
- Not touched: the stale comment "720×320 window" in islandGeometry.ts (~l.336, Chill / FlIpPy edit that file), the `BROWSER_W` / `DRAG_ZONE_W` names (not found in island.ts, layout.ts or islandConstants.ts: Lyrr's note about them may be outdated).

# Folder split, Phase 2 (b), ALL tabs: every tab's size config moved into tabs/<tab>/<tab>Config.ts

Edited files (desktop/src/)
- NEW windows/island/tabs/tabSize.ts: the `TabSize` type ({ layout, minScale, compactCard, tallCard, extraCardH, attachedRoom, voiceTall, peek, fitHeight, lyricsMinScale, voiceTallWhenLyrics }) + `TabViewName`. Types only
- NEW windows/island/tabs/tabSizes.ts: the registry `TAB_SIZES: Record<TabViewName, TabSize>`, one line per tab (a new tab without a config is a tsc error)
- NEW one config per tab (constants only, no runtime imports): tabs/todo/todoConfig.ts (earlier), weather/weatherConfig.ts, calendar/calendarConfig.ts, stats/statsConfig.ts, recognition/recognitionConfig.ts, music/musicConfig.ts, controls/controlsConfig.ts, volume/volumeConfig.ts, timer/timerConfig.ts, camera/cameraConfig.ts, watch/watchConfig.ts, record/recordConfig.ts, translate/translateConfig.ts, apps/appsConfig.ts, browser/browserConfig.ts, clipboard/clipboardConfig.ts, wallpaper/wallpaperConfig.ts, mochi/mochiConfig.ts (view "overview"), chat/chatConfig.ts (view "prompt")
- shared/core/layout.ts: every tab row of `VIEW_LAYOUTS` is `TAB_SIZES.<view>.layout`; `PEEK_SIZES` is built from each config's `peek` (Music, Weather, Recognition, Stats). Non-tab rows (empty, upload, choose, mail, searching, result, note, settings, screen) stay in the file
- windows/island/islandConstants.ts: `ATTACHED_ROOM_VIEWS` is built from `attachedRoom` in the configs
- windows/island/islandGeometry.ts: `viewMinScale()` reads `minScale` (Music: `lyricsMinScale` while the lyrics are open); the compact-card block reads `compactCard` / `tallCard` / `extraCardH` (the non-tab compact views are the small `NON_TAB_COMPACT_VIEWS` set); Controls' height fit reads `fitHeight`; `VOICE_TALL_VIEWS` is built from `voiceTall`; Music's lyrics case reads `voiceTallWhenLyrics`. New helper `tabSizeOf(view)`
- NOT touched on purpose: island.ts (Chill / Lyrr), the special card sizes computed in code (watchSize(), browserSize(), translateSize(), Record 340 x 84, Apps chat size, Chat composer / answer / search deck, Music 400 x 176 and the 580 x 268 lyrics card), `wantsTall()` (Chat, Watch, Browser, open Apps chat), the `[data-view=...]` selectors in style.css

What changed
- No behaviour change intended: every number is the same as before, only where it lives changed. Each tab's old values were copied from layout.ts / islandGeometry.ts / islandConstants.ts: Size floors Music 0.88 (lyrics 0.9), Watch 0.88, Browser 0.88, Calendar / Stats / Controls / Apps / Recognition 0.86, Mochi / Chat / Camera / Wallpaper / To-do 0.84, Weather / Timer / Clipboard / Volume / Translate 0.82, Record 0.8; compact card: Volume, Recognition, Clipboard, Timer, Weather (+30 px), Calendar, Camera, To-do; tall card: Recognition, Camera, To-do; attached +10 px: Mochi, Music, Recognition, Timer, Weather, Calendar, Stats, Controls, Wallpaper, Record, Volume, Clipboard, To-do; voice strip tall window: Mochi, Stats, Controls, Apps, Weather (+ Music with the lyrics open).
- Not built or run (no shell here). Please run `npx tsc --noEmit` in desktop/ first. Likely trouble spots if it fails: the `Object.entries(TAB_SIZES)` calls (needs an ES2017+ `lib`), the type-only import cycle layout.ts <-> tabSize.ts (it is erased at build, should be fine). Then open EVERY tab in the normal size, at Size 80% and 120%, in the attached position, with a notification strip and while Lyra talks, and check Music with the lyrics open, Weather (taller card), Controls at Size < 100%, and the Peek of Music / Weather / Recognition / Stats. Commit: `git add -A` then `git commit -m "Phase 2b: all tab configs"`. Undo before committing: `git restore .` and delete the new tabs/*/*Config.ts, tabSize.ts, tabSizes.ts.

# Folder split, Phase 2 (b), tab 1: To-do size config moved into tabs/todo/todoConfig.ts

Edited files (desktop/src/)
- NEW windows/island/tabs/todo/todoConfig.ts: `TODO_SIZE` = { layout (height 220), minScale 0.84, compactCard, tallCard, attachedRoom }. Constants only, no runtime imports (it has a type-only import of `ViewLayout`), so no import cycle
- shared/core/layout.ts: `todo:` in VIEW_LAYOUTS is now `TODO_SIZE.layout` (+ one import)
- windows/island/islandGeometry.ts: To-do left the 0.84 min-scale group (`if (v === "todo") return TODO_SIZE.minScale`), the `compactViews` list and the `tall` check now read `TODO_SIZE`
- windows/island/islandConstants.ts: "todo" left ATTACHED_ROOM_VIEWS (added from `TODO_SIZE.attachedRoom`)
- NOT touched on purpose (island.ts is also edited by Chill / Lyrr): the tab ORDER list and `onTodos()` in island.ts, the dock / wheel / activities lists, the `[data-view="todo"]` selectors in style.css

What changed
- No behaviour change intended: every value is the same as before (To-do: 220 px high, Size floor 0.84, 400 px wide tall card, +10 px attached). Only where the number lives changed.
- Not built or run. Please run `npx tsc --noEmit` in desktop/, then open the To-do tab: normal, Size 80% / 120%, attached position, and with a notification strip. Commit: `git add -A` then `git commit -m "Phase 2b: todo config"`. Undo before committing: `git restore .` and delete tabs/todo/todoConfig.ts.

Older entries: docs/archive/CHANGES_old.md

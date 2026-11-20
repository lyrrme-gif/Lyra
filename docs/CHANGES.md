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

# Folder split, Phase 2 (dead CSS): legacy Home widgets, old Timer and old Volume body rules deleted

Edited files (desktop/src/windows/island/styles/)
- home.css: DELETED the legacy Home-widget CSS (`.home-view`, `.home-grid`, `.home-agent`, `.widget*`, `.w-*` incl. `.w-m-*` / `.w-count`, `.home-gear`, `.app-tile`, the grid / grow / ghost leftovers). Kept: dock, scroller, notify, download ring, drop flow, volume HUD (`#volume-hud`), `.up2*`, `.sec-ring` / `.sec-dl-text`, `lyraEqScale`, the Music `.m-head .m-music-wave` / `.m-controls` lines
- apple.css: DELETED the Home grid for the Sounds / Camera tiles and the old Timer block (`.tm-*`, `faceIn` keyframes, `--tm-accent`). KEPT `.timer-view { color: #fff }` on purpose (the live `.timer-view.lt` may inherit it)
- tokens.css: DELETED the `#island .timer-view ... .tm-setup` grid rules
- style.css: DELETED `.volume-view .vol-body` (8 lines)
- Kept on purpose: `.widget-ghost { display:none !important }` in tabs/mochi/homex.css

What changed
- No behaviour change intended. Before each delete, the class family was checked with a whole-project pack grep: no TS / html builds it (the Mochi tab uses `hx-*`, the Timer tab is `.timer-view.lt`, the Sounds tab is `.volume-view` + `vm-*`).
- STILL THERE, dead too, NOT touched (interleaved with shared theme lists in style.css, your call): the rest of the old `vol-*` mixer family (`.vol-list`, `.vol-row`, `.vol-empty`, `.vol-ic`, `.vol-mute`, `.vol-name`, `.vol-meta`, `#island[data-view="volume"] .vol-*`, two later "VOLUME" override blocks), the names `.tm-readout` / `.w-title` / `.w-m-eq` inside shared `:is()` lists (style.css, perf css), and the `--widget-h` / `--surface-widget*` tokens (`--surface-widget-hover` is still used by `button.hx-card:hover`: keep).
- Not built or run. Please run `npx tsc --noEmit` in desktop/, then open EVERY tab (Mochi, Music, Timer, Sounds, Camera, To-do, Weather, Calendar, Apps, Chat) in dark, Frost and Glass and look for lost spacing / colours, plus the dock and the volume HUD. Commit: `git add -A` then `git commit -m "Phase 2: dead css"`. Undo before committing: `git restore .`

# Folder split, Phase 2 (CSS): each tab's own stylesheet moved into its tab folder

Edited files (desktop/src/windows/island/)
- NEW tabs/todo/todo.css, tabs/weather/weather.css, tabs/calendar/calendar.css, tabs/recognition/recognition.css, tabs/clipboard/clipboard.css, tabs/apps/apps.css (blocks cut out of styles/home.css; each imported from its tab's .ts)
- MOVED whole files out of styles/: messages-apple.css -> tabs/apps/appsMessages.css, stats.css -> tabs/stats/stats.css, wallpaper.css -> tabs/wallpaper/wallpaper.css, homex.css -> tabs/mochi/homex.css, home-apple.css -> tabs/mochi/homeApple.css (their imports left main.ts + preview.ts and went into the tab's .ts)
- Chat: the 9 chat blocks of styles/home.css now sit at the TOP of tabs/chat/chatExtra.css
- DELETED dead rules from styles/home.css: the old Timer `.tm-*` / `.timer-view` blocks (3) and the old Sounds `.snd-*` block (+ its `.volume-view { color }`, already overridden by tabs/volume/volumeMixer.css). The Sounds tab is `.volume-view` + `vm-*`, the Timer tab is `.timer-view.lt`; no TS builds the old classes
- styles/home.css keeps only the dock, scroller, notify, download ring, drop flow, volume HUD and the legacy Home-widget rules

What changed
- No behaviour change intended. Cascade: main.ts loads styles/*.css first and the tab css after (via views.ts), so a moved block loads later than before; it was checked per tab that no other file has the same selector at the same specificity, and a moved block goes at the TOP of an existing tab css to keep its old order.
- NOT moved on purpose: `.chat-*` / `.recognition-*` / `.clipboard-*` rules inside shared theme lists in styles/style.css (order-dependent). Dead leftovers NOT deleted (shared files, your call): old `.tm-*` / `.timer-view` rules in styles/apple.css + tokens.css, `.volume-view .vol-body` in style.css, the legacy Home grid (`.home-view`, `.home-grid`, `.widget*`, `.w-*`, `.home-gear`, `.app-tile`) in styles/home.css and styles/style.css: nothing in TS builds those classes (the Mochi tab uses `hx-*`).
- Not built or run. Please run `npx tsc --noEmit` in desktop/, then open EVERY tab (To-do, Weather, Calendar, Recognition, Clipboard, Apps + Messages, Stats, Wallpaper, Mochi, Chat, Sounds, Timer) in dark, Frost and Glass and look for lost spacing / colours. Commit: `git add -A` then `git commit -m "Phase 2: tab css"`.

# Folder split, Phase 1: Music tab moved to its own folder (tabs/music/)

Edited files
- MOVED into desktop/src/windows/island/tabs/music/: views/music.ts, musicTheme.ts, musicTint.ts, musicSwitchFx.ts + .css, lyricsFill.ts, coverBlur.ts, coverPalette.ts, coverTheme.ts, musicLiner.css, musicShoulders.css, and island/lyricsLine.ts
- Importers: island.ts (4 imports), islandDownloads.ts (1), views/views.ts (`buildMusic`), views/peek.ts (3), docs/MOVES.md, PROJECT_MAP.md, HANDOFF.md

What changed
- Pure move, no behaviour change. Imports inside the moved files: `shared/` paths now `../../../../shared/`, `type ViewHost` from `../../views/views`, `musicTheme.ts` reads `../../pulse`, the rest are siblings. `peekMusic` stays in peek.ts (like `peekWeather`).
- `npx tsc --noEmit` = 0 errors. Still to test by hand: Music tab + lyrics, cover click (flip + colour wipe), small lyric pill, Music peek card. Commit: `git add -A` then `git commit -m "Move Music tab"`.

# Folder split, Phase 1 (bulk): 15 more island tabs moved to their own folders

Edited files (desktop/src/windows/island/)
- MOVED from views/ to tabs/<tab>/ (each tab's .ts plus the css that was next to it): stats, calendar, wallpaper, recognition, apps, record (+record.css), camera (+camera.css), clipboard (+clipboardMochi.ts/css), volume (+volumeMixer.css), controls (+controlsTab.css), watch (+watch.css), browser (+browser.css), timer (+timerLyra.css), chat (chat.ts, chatExtra.css, searchDeck.ts + .css), mochi (views/home.ts -> tabs/mochi/home.ts, + mochiPlay.css)
- Importers fixed: views/views.ts (all), island.ts, islandToasts.ts, islandGeometry.ts, views/searchDeck.ts (-> ../watch/watch), docs/MOVES.md, PROJECT_MAP.md, HANDOFF.md

What changed
- Pure move, no behaviour change. Rewrite rule inside a moved file: `../../../shared` -> `../../../../shared`, `./sibling` -> `../../views/sibling`, `./views` -> `../../views/views`; a css that moved with it stays `./x.css`. Importers were found with a whole-project pack (nothing but comments mentions the old paths; no Python / Rust / script does).
- `npx tsc --noEmit` = 0 errors, user tested and committed (e46c92a "Move 13 tabs", later commits for timer, chat, mochi).

# Folder split, Phase 1, tab 3: Weather tab moved to its own folder

Edited files
- MOVED desktop/src/windows/island/views/weather.ts to desktop/src/windows/island/tabs/weather/weather.ts (content unchanged except the 3 import paths)
- desktop/src/windows/island/views/home.ts, peek.ts, views.ts (1 import each), docs/MOVES.md, PROJECT_MAP.md, HANDOFF.md

What changed
- Pure move, no behaviour change. weather.ts now imports `../../../../shared/views/{dom,icons}` and `type ViewHost` from `../../views/views`. Importers: home.ts (Mochi tab weather card), peek.ts (`peekWeather`, stays in peek.ts for now), views.ts (`buildWeather`). The tab has no CSS file of its own (`.wx-*` and `.hx-wx-*` live in styles/, Phase 2).
- Not built or run: `npx tsc --noEmit` in desktop/, then open Weather (peek + full tab) and the Mochi tab weather card. Commit: `git add -A` then `git commit -m "Move Weather tab"`.

# Folder split, Phase 1, tab 2: To-do tab moved to its own folder

Edited files
- MOVED desktop/src/windows/island/views/todo.ts to desktop/src/windows/island/tabs/todo/todo.ts (content unchanged except the 5 import paths)
- desktop/src/windows/island/views/views.ts (1 import), docs/MOVES.md, PROJECT_MAP.md, HANDOFF.md

What changed
- Pure move, no behaviour change. todo.ts now imports `../../../../shared/...` (dom, icons, todoStore), `type ViewHost` from `../../views/views` and `fxAdded` from `../../views/addedFx` (addedFx stays in views/, other tabs may use it).
- Only importer: views.ts `buildTodo`. No Python test, Rust file or script mentions the old path (whole-project search). The tab has no CSS file of its own: its `.todo-*` rules are in styles/style.css (Phase 2). `shared/core/todoStore.ts` stays in shared (the engine, Lyra and Settings also use the list).
- Not built or run: `npx tsc --noEmit` in desktop/, then open the To-do tab, add one, tick it, delete it. Commit: `git add -A` then `git commit -m "Move Todo tab"`.

# Folder split, Phase 1, pilot: Translate tab moved to its own folder

Edited files
- MOVED desktop/src/windows/island/views/translate.ts and translate.css to desktop/src/windows/island/tabs/translate/ (same file names, content unchanged except the import paths inside translate.ts)
- desktop/src/windows/island/views/views.ts (1 import), desktop/src/windows/island/islandGeometry.ts (1 import), desktop/src/shared/lyra/client.ts (1 import)
- docs/MOVES.md, PROJECT_MAP.md, HANDOFF.md

What changed
- User: "lets go to phase 1" (plan in HANDOFF.md, "Folder split"). Pure move, no behaviour change. translate.ts now imports `../../../../shared/...` (one folder deeper) and `type ViewHost` from `../../views/views`; `./translate.css` is unchanged (it moved next to it).
- Importers found by a whole-project search (desktop/src, src-tauri, engine incl. tests, scripts, docs): views.ts `buildTranslate`, islandGeometry.ts `translateSize`, client.ts `setTranslatePrefill`. No Python test, Rust file or build script mentions these paths. Old entries in this file keep the old path on purpose (history).
- Not built or run: `npx tsc --noEmit` in desktop/ (an unresolved import means a missed importer), then open the Translate tab and say "translate hello to French" once (pill + tab). If fine: `git add -A` then `git commit -m "Move Translate tab"` (plain `commit -am` would skip the moved files, they are new paths for git); undo = `git restore .` plus deleting desktop/src/windows/island/tabs/.

# Island window: clicks on other apps' buttons under the wide window work again

Edited files
- desktop/src-tauri/src/island.rs (cursor poll thread only)

What changed
- User (screenshot: Minimize / Maximize of a cmd window under the island): "the clicking is working around the island surface but those buttons like minimize maximize and close aren't working". Cause: the native island window is now 1200 x 320 (was 720) and lies over other apps' title-bar buttons. The poll's `dragging` test ("a button is held anywhere over the panel -> the whole panel takes the mouse", made for file drops) turned the window interactive on every PRESS, so the mouse-down went to the other app and the mouse-up to the island: the click was lost. Hovering still worked (tooltip showed), only pressing did not.
- Now `dragging` needs a real drag: the button was already held when the cursor entered the window (a file dragged in), or the held pointer has moved more than 6 px since the press (a file dragged out of an Explorer window under the panel, a slider dragged outside the island's shape). A plain click outside the island's shapes never takes the mouse. New poll state: `press_tracked`, `press_origin`, `press_from_outside`. Hit shapes, margins and the collapsed wake strip (it already used the same "arrived from outside" rule) are unchanged.
- Not built or run: `cargo check` in desktop/src-tauri, restart the app, then click Minimize / Maximize / Close of a window under the island area (also while a lyric pill / tab is open), click the island and its tabs, drag a slider and drag it outside the island, drop a file on the Clipboard tab from Explorer (also from an Explorer window that sits under the panel).

# Wake gesture "Instant" removed

Edited files
- desktop/src/shared/core/state.ts, desktop/src/windows/island/island.ts, desktop/src/windows/settings/main.ts, desktop/src/windows/settings/registry.ts, desktop/src/windows/settings/setupWizard.ts, desktop/src/windows/settings/setupWizard.css (comment), desktop/src-tauri/src/settings.rs, engine/tests/desktop/test_autohide.py

What changed
- User (screenshot of Settings > Look > Wake gesture): "remove this Instant, keep only the hold option, delete everything about the instant, every code or file". The "Instant (any hover)" wake gesture is gone. With only "Hold the pointer on the top edge" left there is nothing to choose, so the whole Wake gesture setting is removed (Settings > Look row, the same row in the setup wizard's Island page, the registry entry for Reset / changed dot, the backup export / import key, `Settings.wakeMode` in state.ts, `wake_mode` in settings.rs + its normalize step). Holding the pointer on the top edge is now the only (hard-wired) way to call the hidden island: `Island.wakeGesture()` has no instant branch, the strip's mouseenter / mousemove handler only resumes sound.
- An old ui-settings.json or backup that still has `wakeMode` loads fine: the field is ignored and dropped on the next save.
- test_autohide.py: the one assertion that read `State.settings.wakeMode` now checks the dwell line (`const dwellMs = this.fsm.suppressed ? AUTOHIDE_DWELL_MS : WAKE_DWELL_MS;`), same intent.
- Verified by packing the whole project and grepping (`wakeMode`, `wake_mode`, `instant`, `any hover`, `Wake gesture`): nothing left except the history lines in this file.
- Not built or run: `npx tsc --noEmit` in desktop/ (an unused `pick` helper in setupWizard.ts was removed too), `cargo check` in desktop/src-tauri, `python -m pytest engine/tests/desktop/test_autohide.py`; then restart the app, auto-hide the island, hold the pointer on the top centre (it comes back), hover the top strip without holding (it must not), open Settings > Look (no Wake gesture row) and the setup wizard's Island page (only Auto-hide).

# Settings: Home page deleted

Edited files
- desktop/src/windows/settings/main.ts, desktop/src/windows/settings/panels/p9.css, desktop/src/windows/settings/panels/p9_common.ts, desktop/src/windows/settings/lyra/icons.ts, PROJECT_MAP.md
- MOVED out of the build to `_removed/p9_home.ts` (no delete tool was available: delete that file by hand)

What changed
- User (screenshot of Settings > Home): "delete immediately this home page, don't leave any code or file". The whole Settings Home page is gone: its tiles (Backend, AI, Voice, Dictation, Recording, Apps, Shortcuts, Privacy), Quick actions (Run the check, Replay the tour, Refresh the tiles) and "Did you know". In main.ts: the `homeCards` import, the `home` entries of TABS / ICON_OF / NAV_GROUPS (the sidebar now starts with the Island group, no un-headed first group), `panels.home`, the idle `fill("home")`, and two event listeners that only Home used (`lyra-settings-goto`, `lyra-settings-tour`). The tour is still reachable: Features has its own "Replay tour" button. Settings now opens on Look (`active` / `history`). p9.css lost the Home block (`.p9-hero*`, `.p9-grid`, `.p9-tile*`, `.p9-tip-text`; `.p9-pad` stays, other panels use it). The `home` line icon in lyra/icons.ts was only used by this sidebar item and is gone. PROJECT_MAP.md rows and two comments updated.
- Kept on purpose: shared helpers Home used but others use too (`prettyKey`, `StatusPill`, `Tone`, `whenVisible`); the engine `/diagnostics` route (also called from main.ts); the island's own Home / Mochi tab, its comments in shared/core/features.ts ("Home tiles", "Home tray") and wheelHome.ts: a different feature.
- Not built or run: restart Settings: it should open on Look, the sidebar starts with ISLAND, search / back / forward / Ctrl+K still work, the setup wizard and Features > Replay tour still open. Verified by packing the whole project and grepping (`p9_home`, `homeCards`, `p9-hero|grid|tile`, `lyra-settings-goto|tour`, "Home page / panel / tiles"): nothing left except the island-Home comments above. Not checked: a Vite / tsc build, docs/CHANGES.md history lines (left as history), a user's saved "last page = home" (none found in the code).

# Settings: Undo toast + switch animations back, Mochi-only Look tiles

Edited files
- desktop/src/windows/settings/settings-still.css (new block "Brought back" at the end)
- desktop/src/windows/settings/lookPreview.ts, desktop/src/windows/settings/lookPreview.css

What changed
- User (screenshot of a switch with the check mark + the Look tiles): "add back the undo and also toggle animations". Two of the frozen Settings animations are on again, as exceptions at the end of settings-still.css (`!important` and more specific than the freeze, same values the original CSS had, only `transition` / `animation` are set): (1) the Undo toast: pop-in (`.cz-toast`), Undo button hover / press (`button.cz-toast-undo`), the 6 s countdown line (`.cz-toast-bar`, keyframes `czbar` in controls-v2.css; it was stuck at full width while frozen); (2) switches: knob slide + stretch, track colour / glow, and the check mark pop (`.switch`, and `.content button.switch` with `::before` / `::after`). Everything else in Settings stays frozen; delete a block to freeze it again.
- Look > Shape / Material tiles: the island now shows ONLY the Mochi, centred (no "Ask Lyra" text, no mic), like the tab-navigation tiles. The pill is narrower (46 x 19 cqw) so the white patch still shows through its left half and the blue patch through its right half (Frost / Glass vs Black). `MIC` and `.lp-text` / `.lp-mic` removed.
- Not built or run: restart Settings; flip a switch (knob slides, check pops), change any option and watch the Undo toast (slides up, the line shrinks over 6 s, Undo hover / press); open Look and check the 5 tiles in white + dark. Not checked: animations started from TypeScript (uiKit.ts / choiceKit.ts), e.g. whether the toast removal timer is 6 s as the line assumes; other `.switch` users outside Settings pages (wizard). The grey look of the unselected tiles is the existing `.ptile-scene` dimming in settings-mac.css, not a bug.

# Settings: Look Shape / Material tiles, Windows-style white-blue wallpaper

Edited files
- desktop/src/windows/settings/lookPreview.ts (label "Ask Lyra" instead of the bare line, taskbar strip element)
- desktop/src/windows/settings/lookPreview.css (wallpaper, island size, label, taskbar, Glass fill)

What changed
- User (screenshot of the white Settings > Look tiles): "make these previews better and also a white-blue background like a Windows one". Wallpaper is now a Windows-11-style "bloom": pale white-blue paper, a deep blue flower on the right (two tilted blurred petals as `.lp::before` / `::after` + radial gradients), a lighter blue petal low on the left. A white patch sits behind the left half of the island and a deep-blue patch behind the right half, so Glass and Frost's translucent lower half show light AND dark through them. Same wallpaper in the dark and the white theme (it is a picture of the desktop).
- Island a little bigger (68 x 23 cqw), shows the Mochi + the text "Ask Lyra" + the mic (was a bare grey line), softer blue-tinted drop shadow so it floats on the pale wallpaper. A slim frosted taskbar with the 4-pane start logo and three app dots sits at the bottom edge (`.lp-bar`; remove that element in lookPreview.ts for a bare wallpaper). Glass smoke fill .34 -> .46 and its label gets a small shadow: on a bright wallpaper the old fill was too light for white text. Notch / Dynamic Island shapes unchanged (`top: 0` vs `top: 9cqw`).
- Not built or run: restart Settings, Look: check Shape (Notch / Dynamic Island) and Material (Black / Frost / Glass) in the white AND the dark theme; the selected tile ring is unchanged. Tune: `.lp` gradients, `.lp-blob.a/.b/.c`, `.lp.glass` fill. Not checked: the Glass look here is a copy, not the real island (apple.css `--glass-fill`); `lookPreview` is also used only by settings/main.ts (Shape / Material rows).

# Settings: island preview bar in the White theme (black block + washed-out Preview pill)

Edited files
- desktop/src/windows/settings/livePreview.css (`.lp-frame { color-scheme: dark }`)
- desktop/src/windows/settings/settings-light.css (`button.lp-replay` override now `!important`)

What changed
- User (screenshots, white vs dark Settings > Look): in the white theme the island preview bar had a black block across the middle and a washed-out "Preview" pill. Two causes. (1) design/tokens.css sets `color-scheme: light` on `:root[data-d-theme="light"]`; the island-preview.html page inside the iframe is always dark. When an iframe's colour scheme differs from its page's, the browser paints an opaque canvas behind it, so the transparent island got a black rectangle. Fatiha's earlier fix only removed her own `color-scheme` line; this one comes from the shared tokens. The iframe element now says `color-scheme: dark` itself, so it matches the island page and stays transparent. (2) The generic button rule in settings-lyra-shell.css (`html body.settings-window button:not(...)...`, specificity about 0,13,4) paints `background-color: var(--cb-card-2)` = #f3f4f9 in white and beat the `button.lp-replay` override (0,4,2): near-white pill, white label. The override now uses `!important`. Dark theme unchanged.
- Not built or run: restart the app / Vite, Settings > System > White theme on, open Look: the preview bar should show the blue-pink gradient with the small island on it (like dark) and a dark "Preview" pill. Also look at Live Activities (same stage) and Features > Game mode in white. Not checked: other iframes or `color-scheme` uses inside the Settings window (setupWizard, featureScenes); tokens.css untouched on purpose (it is shared by every window).

# Settings: White theme (Settings > System > Appearance)

Edited files
- desktop/src/shared/core/state.ts (`UiExtras.settingsLight`, default false, checked in `readExtras`), desktop/src/shared/design/boot.ts (Settings window only: `data-d-theme` light / dark from `lyra-ui-extras`; the island and every other window stay dark)
- desktop/src/windows/settings/main.ts (`appearanceCard()` = card "Appearance" with the switch "White theme", first card of the System page; `settingsLight` in the backup export / import; `import "./settings-light.css"` as the last import)
- NEW desktop/src/windows/settings/settings-light.css
- desktop/src/windows/settings/registry.ts (`extra("system", "White theme", "settingsLight", "Appearance", ...)`: "Reset to defaults" and the changed dot cover it, a reset turns the window dark at once)

What changed
- User (screenshot of Settings > System): add a white theme for Settings. The light palette already existed (design/tokens.css `:root[data-d-theme="light"]`, skin-settings.css, settings-lyra-shell.css `--cb-*`), only boot.ts forced dark. Now a switch on System turns it on; it applies at once (the switch sets `data-d-theme` itself) and is remembered (boot.ts reads it on the next start). Only the Settings window changes.
- settings-light.css fixes what settings-lyra.css paints with fixed white-alpha / black-alpha colours (made for the dark window): scrollbars (+ `color-scheme: light`), account chip, row hover, selected tab shadow, switch off / hover (was white on white), buttons, time / text inputs, chips, dropdown open / focus / menu, colour swatches, the Mochi page text boxes (status pill, power row, chips). The small dark pictures on the Mochi page (stage, scenes, notch) and the island previews stay dark on purpose, they are pictures of the island.
- Not built or run: `npx tsc --noEmit` in desktop/, then Settings > System > White theme on / off (no restart needed), look at EVERY page once (Look, Live Activities, Mochi, System, AI, Voice, Shortcuts, Advanced, About) for a dark leftover or unreadable text, restart Settings (it keeps the choice), Reset to defaults (back to dark), export + import a backup. Tune in settings-light.css (`--sl-fill`, `--sl-fill-hi`, `--sl-line`). Not checked: other settings CSS (settings-mac.css, settings.css, appsPanel.css, gameList.css, mochiMoods.css, lookPreview.css, setupWizard.css) for fixed dark colours; the engine tests in engine/tests/desktop/ (they read these files; one might check the System page subtitle, now "This window's look, sound, startup and performance.").

# Mochi moods: Idle, Thinking, Talking, Listening and Surprised now have life, each character in its own way

Edited files
- NEW desktop/src/shared/mascot/moodsKit.ts, moodsA.ts (cloud, fox, cat), moodsB.ts (bunny, panda), moodsC.ts (knight, hornet, lantern, grimm), moods.ts (imports them)
- desktop/src/shared/mascot/characters.ts (Look: `rest` / `talk` / `surprise`; `MoodCtx` / `MoodMove` / `MoodStyle`; `CharDef.mood`; fox ears + tail read rest / surprise), mochiBot.ts (mood amounts, `mood` / `speech`, hooks in update / draw / lookCtx, imports moods.ts), character.ts (`bot.mood`, `bot.speech`, Surprised gasps again every 4.2 s)

What changed
- User: the boring moods (idle, thinking, talking, listening, surprised) only stared with two dots; give them more life on all 9 Mochis, each its own way, not identical. New mood layer: each CharDef gets `mood` = body language (`move`: tilt / squash / hop / eye size) plus extra drawing (`behind` / `base` / `front`). Nothing else changed: happy, sad, hello, celebrate, rage, dizzy ... are untouched. The layer stays out of the way while rage / dizzy / hello play, and with Windows reduced motion the idle decorations switch off.
- Idle: Cloud = a baby cloud drifts round it + now and then it puffs up; Fox = ear flicks, twitching whiskers, tiny hop; Cat = kitten eyes, loaf-squish, cheek twinkle; Bunny = hops on the spot, munching cheeks; Panda = big slow breaths, a bamboo leaf drifts past, dark pupils in its white eyes; Knight = soul motes rise, a formal bow; Hornet = a silk thread sways, quick head turn; Lantern = the light breathes, a lumafly wanders; Grimm = embers rise.
- Thinking: Cloud = static sparks; Fox = scratches its chin with a socked paw; Cat = bats a ball of yarn; Bunny = nibbles a carrot; Panda = bamboo crumbs fly; Knight = gathers a soul orb; Hornet = red silk cat's cradle; Lantern = lumaflies circle the lantern; Grimm = a ring of little flames turns at his feet (all on top of what they already did).
- Talking: mouths for Cloud / Fox / Cat / Bunny / Panda (opens with the speech level, plus puffs or sound arcs); the masked four have none, so: Knight = soul ripples, Hornet = red slashes of sound, Lantern = the lantern flares with the voice, Grimm = flames flare + red rings.
- Listening: head tilt, bigger eyes with highlights, sound arcs closing in (Cloud keeps its own waves); Panda cups a paw behind its ear.
- Surprised: squash / stretch, wide eyes, a "!" in the character's colour, plus: Cloud flash, Cat / Knight / Hornet shock lines, Lantern + Grimm light / flame burst, Fox ears + tail shoot up, Panda tiny pupils.
- Not built or run: `npx tsc --noEmit` in desktop/, then Settings > Mochi > Mochi moods: pick each of the 9 characters and watch Idle, Thinking, Talking, Listening, Surprised. Tune sizes / positions in moodsA/B/C.ts (all in units of R, `exclaim` heights, habit timings `habit(t, every, len)`). Check the island notch Mochi too (idle now animates at the 20 fps idle rate).

# Pointer dodge fired at the wrong spot: the UI still thought the island window was 720 px wide

Edited files
- desktop/src/shared/core/layout.ts (`PANEL_W` 720 -> 1200), desktop/src/windows/island/island.ts (2 conditions)

What changed
- User: "the pointer dodge is not working correctly anymore". Cause: the wider island window job (lyric pill cut at Size 120%) was only half applied: src-tauri/src/island.rs already has `PANEL_W = 1200`, but layout.ts still said 720. The island is centred in the window, so `islandRect()`, `pushHitShapes()` and the side pills were computed 240 px to the left of the real notch: touching the real notch did not count as "on the island" (no dodge, wrong hover), and the dodge fired on an empty spot left of it. layout.ts now matches island.rs (1200). fsm.ts and the dodge code in island.ts (`tryDodge`, `dodgeHold`, `inDodgeZone`) were correct and are unchanged.
- Two `forcePetit()` calls did not check `fsm.dodging` and ended a dodge early: the Spotify block in the player state handler (a track starting) and `syncTimerChip` (a timer / recording starting). Both now wait: the notch comes back by itself when the pointer leaves the dodge area (`fsm.endDodge`). Toasts, volume HUD and Lyra's turn still bring it back at once (`reveal`), on purpose.
- Not built or run: `npx tsc --noEmit` in desktop/, restart the app (Rust + TS), then touch the notch (it steps aside), hold 1.5 s (comes back), leave and touch again after 0.5 s. Also click the notch and the open tabs once: every hit test used the same wrong offset. `python -m pytest engine/tests/desktop/test_autohide.py` (static checks).
- Still open from that job (Lyrr's notes): island.ts `LYRIC_PILL_MAX_W` 560 -> 720, comments, docs entry.

# Controls tab: more space around the bottom buttons (Lock / Sleep / Restart / Shut down)

Edited files
- desktop/src/windows/island/views/controlsTab.css, desktop/src/windows/island/islandGeometry.ts (`sizeBase()`, new `controls` branch)

What changed
- User (screenshot): the bottom buttons on the Controls tab look cramped. Cause: at Size < 100% `targetSize()` scales the island (Controls floor 0.86, so 250 px became ~215 px) but the rows inside have fixed pixel heights (~220 px needed), so the power row was squeezed to its 54 px minimum and touched the bottom edge.
- `sizeBase()` divides the Controls height by the shrink factor (same idea as Translate / the lyric pill): the card keeps its full 250 px height at any Size, the width still follows Size. At 100% nothing changes.
- Spacing in controlsTab.css: gap between the rows and between the tiles / buttons 8 -> 10 px, bottom padding 14 -> 16 px, power row minimum 54 -> 62 px, icon-to-label gap in the power buttons 5 -> 8 px. At 100% Size the power row is now ~78 px tall (was 84 with tighter gaps).
- Not built or run: open Controls at Size 100% and at the smallest Size (power row has room above and below, nothing touches the bottom edge); tap Restart once ("Tap to confirm" still fits the button).

# Controls tab rebuilt from zero; Translate, Sounds, Watch and Controls are always tabs (Settings switches removed)

Edited files
- desktop/src/windows/island/views/controls.ts (REWRITTEN), views/controlsTab.css (NEW, classes `cc-*`), views/volume.ts (`makeSlider`, `throttled`, `Slider` now exported)
- desktop/src/windows/island/styles/controls.css (now an empty stub; still imported by island/main.ts + island/preview.ts, delete it with those two imports)
- desktop/src/shared/core/destinations.ts (`tabsWith` always returns every tab; comments)
- desktop/src/windows/settings/main.ts ("Extra tabs" card + `extraTabsCard()` + hints removed, `PAGES` import dropped), settings/registry.ts (the 4 specs + import removed)

What changed
- User (screenshots): "recreate the controls tab from zero, a better one, then remove all of them from the settings, they should always be enabled". The old tab was a 4-tile grid + a native range input + power row that got clipped at the bottom.
- New Controls tab (same backend: /controls, /controls/toggle, /controls/volume, /controls/mute, /controls/power): 4 switch tiles (icon circle + a real mini switch, tinted per switch: blue Wi-Fi / Bluetooth, orange Night light, indigo Dark mode, `role=switch`, busy pulse, shake on error, "Unavailable" dimmed), a master volume capsule with the SAME slider as the Sounds tab (drag, wheel, arrow keys; mute button; big %), and the power row (Lock, Sleep, Restart, Shut down). Restart now needs a second tap like Shut down ("Tap to confirm", 3.2 s), then the row is replaced by a red "Restarting / Shutting down in Ns" banner with a shrinking bar and Cancel. Lock / Sleep blink green when done. 600 x 250 layout kept, nothing clipped.
- Translate, Sounds, Watch and Controls are tabs on the wheel, dock and scroller ALWAYS: `tabsWith()` ignores the old `UiExtras.optionalTabs` switches (kept in state.ts / backup keys so old backups still load, value unused). Settings > Look has no "Extra tabs" card any more and Reset / changed dots no longer list them. Wheel groups: Talk 3, Media 4, Time 3, Info 3 (with Settings), Capture 3, Desk 4 (limit 4, `check-constellation.mjs` reads DESTINATIONS only, unchanged).

# Sounds tab: no volume pop-up strip on top of it

Edited files
- desktop/src/windows/island/islandHud.ts (`onSoundsTab()`; `onVolume` + `onAppVolume` return early on the Sounds tab)

What changed
- User (screenshot): dragging the master slider on the Sounds tab also showed the "Speakers" volume strip above it. The tab has its own sliders, so the volume activity (strip, glow, sound) is now off while the open island shows the Sounds tab. Both the master volume and a single app's volume are covered. Brightness / battery / Bluetooth still show there. This is the one exception to the "strip on every tab" rule from the in-tab strip work.

# Sounds tab no longer closes too fast: 8 s idle, never while you are using it

Edited files
- desktop/src/windows/island/island.ts (`perView.volume` 2 -> 8; import + `volumeHoldsOpen()` in `fsm.holdOpen`)
- desktop/src/windows/island/views/volume.ts (`volumeHoldsOpen()`, `touch()`, drag counter)

What changed
- User: "the sound tab closes too fast, it should only close when it's idle". The Sounds tab had a 2 s idle time (copied from the system volume HUD), counted from the moment the pointer left, so it folded almost at once.
- Now 8 s (scaled by Settings > Island > Auto-close like every tab), and the tab is held open by `volumeHoldsOpen()` while a slider is being dragged and for 4 s after the last touch (drag, mouse wheel, arrow key, any mute button). Same mechanism as Watch / Browser (`fsm.holdOpen`, which re-checks before folding). Tunables: `perView.volume` in island.ts, `HOLD_AFTER_TOUCH_MS` in volume.ts.

# Sounds tab (volume mixer): the missing stylesheet written, the tab loads again

Edited files
- desktop/src/windows/island/views/volumeMixer.css (NEW)

What changed
- Cause of the error `Failed to resolve import "./volumeMixer.css" from views/volume.ts`: volume.ts was rebuilt from scratch (master slider + one row per app, classes `vm-*`) but the job was cut off before the stylesheet it imports was written, so Vite could not load the Sounds tab at all (red overlay in `npm run tauri:dev`).
- volumeMixer.css now styles every class volume.ts builds, in the same glass look as the Controls tab: master card (mute button, "All sound" caption, slider, big %), "APPS" header with a count, a scrolling list (fades at the bottom) with one 36 px row per app (icon tile, name, tiny equaliser while it makes sound, slider, %, mute button), and the "Nothing is playing" state (`.none`). Sliders are div tracks with a fill and a thumb (no `<input type=range>`); fill and thumb follow the pointer exactly while dragging (`.drag`), easing otherwise. Fits the 600 x 176 card, no layout change.
- Only transform / opacity / width / left are animated; `prefers-reduced-motion` turns the animations off.

# Live Activities in an open tab: the island grows by a strip, like Lyra's voice (notifications, volume HUD)

Edited files
- desktop/src/windows/island/tabStrip.ts (NEW: `TAB_STRIP_ROOM`, `TabStripKind`, the strip's CSS)
- desktop/src/windows/island/island.ts (`tabStripKind`, `stripInTab`, `canStrip()`, `wantedStrip()`, `syncTabStrip()`; hold-open, `syncDom`, `applyLyraStatus`, `setMode`)
- desktop/src/windows/island/islandToasts.ts (`pumpToast` gate; `syncTabStrip()` in pump / suspend / end)
- desktop/src/windows/island/islandHud.ts (`showHud` allowed in an open tab; `syncTabStrip()` in show / end)
- desktop/src/windows/island/islandGeometry.ts (`targetSize`, `voiceNeedsTall`)

What changed
- User: "when Lyra talks / listens / thinks and you are in a tab, the island gets bigger and then goes back to its normal form. I want this for all the other live activities." Lyra's voice already did this (strip of 60 px at the top of the tab). There is now ONE shared strip for the other activities, the same size, drawn by the same rule: grow, show the activity, shrink back.
- Before, on an open island a notification waited in a queue until the island closed, and the volume / brightness / battery / Bluetooth pop-up was thrown away. Now: a message, call, reminder or dictation offer shows in the strip (click and the call buttons work as before); the volume HUD (keys, mixer), brightness, battery and Bluetooth show in the strip too. The HUD wins over a notification (the notification waits and comes back), as on the small notch.
- Lyra's own strip always wins: if she starts while an activity strip is up, the activity goes (a notification goes back to the queue and comes out when her turn is over). Both strips are 60 px, so there is no jump.
- Not strip tabs (old behaviour kept): Camera, Record, Watch, Browser, Recognition and an open search card (the same list as the voice strip, `tabCanHoldVoice()`). The volume HUD is also skipped on Volume, Controls and Music (they have their own sliders), so it does not pop up while you drag one.
- The island does not auto-close while a strip shows, and gets a full delay again afterwards. The taller tabs use the tall native window meanwhile (the voice strip's rule).
- Not built or run: `npx tsc --noEmit` in desktop/, then open Music (lyrics), Weather and Timer, send yourself a notification / press a volume key, and look at: the tab moves down, the island grows and shrinks back, nothing is cut at the Size settings 80% and 120%, Frost / Glass / attached + floating.
- Not done yet (in HANDOFF): downloads, the "added" pulse (it still covers the whole tab as a banner), song-found banner.

# Settings: "Lyrics on the small island" now resets

Edited files
- desktop/src/windows/settings/registry.ts (one line)

What changed
- The option (Settings > Live Activities > Now Playing) was missing from the reset table, so "Reset to defaults" did not reset it and it showed no "changed" dot. It is now listed like "Hide while music plays". Default stays "Words appear, island grows".
- Not built or run: change the option, look for the dot, press Reset.

# Wheel: Time group is back (Calendar, Timer, To-do)

Edited files
- desktop/src/shared/core/destinations.ts (`PAGES`, `DESTINATIONS`, `OPTIONAL_TABS`, comments)

What changed
- User (screenshot of the launcher wheel): the Timer and Calendar tabs were not on the wheel. The earlier over-deletion had also removed the Time group from the registry, so the wheel, dock and scroller had no Time group. Now `PAGES` has 6 groups again: Talk, Media, Time, Info, Capture, Desk. Calendar and Timer are in `DESTINATIONS` (page 2) and no longer in `HIDDEN_DESTINATIONS`; the group pages after Time moved by one (Info 3, Capture 4, Desk 5) and the optional `controls` tab is on page 5.
- User: "add the todo into the time group". To-do moved from Info to Time. Groups now: Talk 2, Media 2, Time 3 (Calendar, Timer, To-do), Info 2 (Weather, Stats), Capture 3, Desk 3. Still 15 tabs, 6 groups, 2-4 per group, as scripts/check-constellation.mjs expects.
- Not built or run: `npx tsc --noEmit` in desktop/, `node scripts/check-constellation.mjs`, then open the wheel (Time must show Calendar, Timer, To-do; Info only Weather, Stats). Not checked: any saved tab order in settings (UiExtras) that could still hide the Time group; if the wheel looks unchanged after a rebuild, look there.

# Timer + Calendar: no middle (peek) card, the tabs stay

Edited files
- desktop/src/windows/island/views/views.ts (Timer and Calendar no longer wrapped in `withPeek`, imports)
- desktop/src/windows/island/views/peek.ts (`peekTimer` and `peekCalendar` deleted + their imports)
- desktop/src/shared/core/layout.ts (`timer` and `calendar` removed from `PEEK_SIZES`)

What changed
- User: Mohamed was told to delete only the MIDDLE view (the small card that shows before you enter the Timer / Calendar tab: the week strip with "Nothing planned today", and the ring + clock "Timer" pill) and not the tabs themselves. The Timer and Calendar tabs are NOT removed: they are still in the dock / Home / Settings, and they now open straight to the full tab (the same sizes as before: Timer 176, Calendar 200).
- Music, Weather, Recognize and Stats keep their small peek card, untouched.
- Checked before editing: the tab files (views/timer.ts, timerLyra.css, views/calendar.ts, calendarStore.ts, timerChip.ts), the registrations (views.ts, dock.ts, home, Settings destinations, island.ts) were all still there; nothing from the earlier "remove both tabs" job was found in the files. If a tab is still missing on your screen, it comes from an old build: rebuild.
- Left on purpose (dead, harmless): the `.pk-timer`, `.pk-ring`, `.pk-cal`, `.pk-days`... CSS rules in peek.css / timerLyra.css. Can be deleted later.
- Not built or run: `npx tsc --noEmit` in desktop/, then open Timer and Calendar once (they must open at full size, no small card, no "make smaller" arrow).

# Side islands (timer, recording...): odd edge fixed

Edited files
- desktop/src/windows/island/styles/tokens.css (one rule after the `.isl-sec[data-compact=...]` block)

What changed
- User (screenshots of the recording and timer pills beside the notch): "on the sides the edge is kinda weird". Cause: the side islands (`.isl-sec`) have a 1px border and a gradient fill (Frost black-to-grey, Glass highlight, album colours). A background is painted from the PADDING box by default, so the border strip showed the gradient tiled once more: the bright bottom colour as a light rim along the TOP edge, the dark top colour along the BOTTOM edge, and a patchy edge at the two round ends. Only the album-gradient case had `background-origin: border-box` already.
- Fix: `.isl-sec { background-origin: border-box !important; background-clip: border-box !important; }` for every material (Black, Frost, Glass, album colours). `!important` because the material rules and the inline album gradient use the `background` shorthand, which resets origin and clip. Shape, size, shadow and colours are unchanged.
- Not built or run. Look at the timer / recording pill once in Frost and Glass. Not touched: the main small island may have the same effect on its own border (it paints its fill with `!important` rules in apple.css); tell me if its edge looks odd too.

# Live Activities: one Glow, one Sound, one Mochi switch (and the page works again)

Edited files
- desktop/src/windows/settings/main.ts (`liveCards`, `effectsCard`, `showOnNotchCard`, `activityCard`, the `live` panel text)
- desktop/src/windows/settings/registry.ts (Live Activities specs)

What changed
- User: "on the live activities we got lots of sections, each with volume and each glow... merge them into one glow toggle, one sound toggle, merge stuff as max as possible". Settings > Live Activities now has: (1) card "Effects" = ONE Glow, ONE Sound (with a Test sound button) and ONE Mochi reacts switch for every activity; (2) card "Show on the notch" = one row per activity (switch + Test button that plays it on the island bar at the top, with its sound); (3) a card only for the activities that have settings of their own: Now Playing, Timers, Clipboard, Messages, Song recognition, Reminders. Volume, Brightness, Connected devices, Downloads, Listening and Calls no longer have a card of their own (they only have their row in "Show on the notch").
- The island is untouched: it still reads one flag per activity (UiExtras `glow` / `sound` / `mochi`). The three switches write that value into every activity, so old settings and backups keep working. A switch looks ON while at least one activity still has the effect on (Clipboard has no glow and no Mochi reaction, Listening has no Mochi reaction: they do not count).
- registry.ts: "Reset to defaults" and the "changed" dots follow the new rows (cards "Effects" and "Show on the notch"); resetting an effect clears it for every activity.
- Bug fixed on the way: the page was EMPTY (only the intro line) because `activityCard()` was half rewritten by an earlier account and still used `stage`, `isOn` and `flip`, which no longer exist; building the page threw an error and no card was added.
- Not built or run. Look at it once: Settings > Live Activities (Effects, Show on the notch, Test buttons), then Reset to defaults.

# Translate tab: no Mochi in the voice strip

Edited files
- desktop/src/windows/island/lyraStatus.ts (CSS: 2 lines, `mochiWanted()`, new `onTranslateTab()`, the 400 ms tick)

What changed
- User: "here on the translation remove the mochi" (the strip above the Translate tab showed the Mochi + the white wave). In the Translate tab the strip is now only the wave (while she speaks) or her words / "Listening" / "Thinking", no face.
- Only the OPEN Translate tab (`data-mode="expanded"` + `data-view="translate"`). The small pill, every other tab and the floating Mochi keep their Mochi. (`data-view` stays "translate" while the island is small, so the mode check matters.)
- Hidden twice on purpose: CSS hides it the instant the tab shows, and `mochiWanted()` is false there, so the existing `no-mochi` state also stops drawing / animating it (no hidden Mochi running). The 400 ms tick re-decides, so it also works when Translate opens DURING her turn ("translate hello").
- The voice wave is centred on the whole strip (not on the Mochi), so it does not move. Text starts at 20 px from the left instead of after the Mochi.
- Left alone: Chill's Translate eye fix in `aim()` is now unreachable (no Mochi to aim there), harmless.
- Not built or run.

# Listening: the rings that leave the island are back

Edited files
- desktop/src/shared/activityFx/activityFx.css (Listening block at the end)

What changed
- Cause (user: "it used to be more than just a glow, it used to be circles going out of the island as well"): the Listening override at the end of activityFx.css had `.afx-wave { display: none; animation: none }`, left from the "calm pink -> blue rim" redo that dropped the rings as "stray lines". The rim + bloom were still drawn, the rings never showed. Nothing else hides them (checked style.css, perf.css, activityFx.ts: the 3 `.afx-wave` elements are still built, the compact island is `overflow: visible` while a glow is on).
- Now the three rings play again (the shared rule: 1.8 s, infinite, 0 / .6 s / 1.2 s apart, growing 1.16 x 1.95 and fading) and match the new look: 2 px, one colour of the rim's gradient each (pink `#ff4fa8`, violet `#9a72e0`, blue `#4f8dff`). The pink -> blue rim and the breathing bloom are unchanged.
- Same CSS is used by Settings > Live Activities > Listening preview, so it shows the rings too. The Listening glow switch and Eco mode still turn all of it off.
- Tunable: ring speed / spread = the `afx-wave` keyframes and the `.afx.on[data-fx="listening"] .afx-wave` rules higher up in the same file; colours = the three `.afx-wave.w1/.w2/.w3` lines.
- Not built or run: look at it once (small pill, Lyra listening). If the rings feel too busy, drop `.w3` with `display: none`.

# Small island: the Mochi may stick out again

Edited files
- desktop/src/windows/island/styles/mochiSlot.css (last rule), desktop/src/windows/island/lyraStatus.ts (`aim()`, one condition)

What changed
- While the small island wears the album colours (`.cover-themed`), style.css clips it with `overflow: hidden !important`, so the Mochi's ears / antenna were cut flat at the pill's edge (user: "it's fine if some of the Mochi is out of the island, it makes it cool"). A new rule in mochiSlot.css sets `overflow: visible` for `.cover-themed.mochi-ok` on the small island, so the Mochi pokes out like on the other materials. The colour layer has its own rounded corners, so it still stays inside the pill.
- The Translate-tab eye fix now also requires the island to be OPEN (`data-mode="expanded"`): `data-view` stays "translate" while the island is small, so it could leak into the small pill.
- Not built or run.

# Glass: activity glow back + Translate Mochi eyes

Edited files
- desktop/src/windows/island/styles/apple.css (Glass small-island shadow rule)
- desktop/src/windows/island/lyraStatus.ts (`aim()`)

What changed
- Glow (my regression from the Glass redo, user: Glass has no glow for music / listening / thinking): the resting shadow of the small Glass island was `!important` with a doubled `#island`, which beat every activity glow (they are `box-shadow ... !important` on `.afx-host[data-afx=...]` and `.music-glow`). It now applies only `:not(.afx-host):not(.music-glow)`, so the glows win again; the glass fill rule is unchanged.
- Translate tab Mochi (voice strip): its eyes were pushed into the bottom-right corner of the face (right eye half off the white plate). Cause: the cursor is far from the small strip Mochi, so `gazeToward` saturates at +-1. In the Translate tab the strip Mochi now looks straight ahead (`lyraStatus.ts aim()`), all other tabs and the idle / activity Mochi are unchanged.
- Not built or run.

# Glass theme redone (one material for the small island, the open island and the side islands)

Edited files
- desktop/src/windows/island/styles/apple.css (Glass block: new `--glass-fill` / `--glass-glow`, expanded + compact + `.isl-sec` use it)
- desktop/src/windows/settings/screenPreview.css (`.sp-isl.glass`), desktop/src/windows/settings/themePreview.ts (Glass card)

What changed
- Cause of the dull look: the window is transparent and perf.css turns backdrop-filter off, so Glass never blurred anything. The open island was only a flat white wash (16 -> 6 %) and the small island a flat DARK smoke `rgba(22,24,30,.34)` (style.css), so the two did not even match (the user's screenshots: grey pill, light open island).
- Now the glass is painted by the fill: cool smoke `rgba(16,24,44,.30)` underneath (text stays readable on bright wallpapers), a vertical light gradient (bright top, clear middle, a little light at the bottom) and a soft top-left highlight. Same recipe everywhere. No border, no hairlines (kept the earlier "one quiet edge" decision), only a soft inner glow.
- The small island rule uses a doubled `#island#island` and `:not(.cover-themed)` so it beats the old rule in style.css (which is now dead for Glass) and the album-colour state is untouched. Old style.css Glass rules left in place on purpose.
- Tunable in one place: `--glass-fill` in apple.css (smoke strength = last layer, highlight = first layer).
- Not built or run. Not touched: the Glass dock (`#tab-dock`) still has its own lighter gradient.

# Frost is now a black frost (neutral, no brown)

Edited files
- desktop/src/windows/island/styles/apple.css (Frost expanded gradient: the three lower stops were warm brown, now neutral dark grey/black; Frost COMPACT island was flat #000, now the same gradient, keep both equal)

# Music tab: no mixed look when you switch back to the island theme

Edited files
- desktop/src/windows/island/views/music.ts (`applyTheme`, the `!t` branch)
- desktop/src/windows/island/views/musicSwitchFx.css (old snapshot gets a growing hole)

What changed
- Main cause (user's screenshot: black top, album-brown bottom): during the colour wipe the OLD snapshot (album colours) stayed fully visible under the NEW one, and the new island theme (Frost) is translucent in its lower half, so the old brown showed through it. `::view-transition-old(root)` now has a mask with a hole that grows with the same circle, duration and easing as the reveal (`--vt-hole`, registered with `@property`), so the old look is gone wherever the new one is shown.
- Smaller cause (also fixed): clicking the cover to go back to the default (island) theme removed the album tint from the island at once, while the two album-colour layers (`.lm-bg`) were still fading out for 0.7 s on top of the island base. Now the colour layers switch off at the same instant (transition disabled for that one change, then restored).
- Earlier guesses are reverted: the `.lm-veil` dark ramp (musicLiner.css, musicShoulders.css) and the Frost solid-black rule. Frost stays translucent at the bottom, as designed.

# Lyra talking inside an open tab: the tab stays (voice strip on top)

Edited files
- desktop/src/shared/lyra/client.ts (1 condition in `applyState`)
- desktop/src/windows/island/island.ts (`tabCanHoldVoice` is public)
- desktop/src/windows/island/lyraStatus.ts (CSS: attached-island override, Mochi 4 px lower in the strip)

What changed
- Cause of "when Lyra talks it goes to the small island and I have to open the tab again": `applyState` in client.ts called `island.collapse("Lyra started speaking")` for every open tab except Chat. It now folds only the tabs that cannot carry the voice strip (camera, record, watch, browser, recognition, an open search card); every other tab stays open, grows by the strip at its top while she listens / thinks / speaks, and shrinks back when she is done (this is the work Gamer started: holdOpen, voiceInTab getter, strip CSS, Translate's own wave row removed).
- Attached island: style.css pins `#content` to top 0 / 10 px with a more specific selector, so the tab would have sat under the strip; lyraStatus.ts now overrides it (`!important`) for the voice turn.
- The Mochi in the strip is 4 px lower (its ears were cut by the island's top edge in the video).
- Video t=2.4: clicking the small music pill flashed the old Record card ("Recording with OBS - tap to stop") over the opening Music card. The island keeps its last tab while it is the small notch, so opening on another tab played that old tab's 200 ms leave slide. island.ts `syncDom` now animates a tab change only when the island was already open (`lastSyncedExpanded` / `wasOpen`); opening from the notch just shows the new tab.

NOT checked: not built or run. To test (dev): open Music (then lyrics), hold Right Ctrl, say something Lyra answers aloud; also Timer, Weather, Translate, Chat (Chat has its own top wave row and may now show two). Camera / Record / Watch / Browser / Recognition still fold to the notch on purpose.

# Island auto-hide: parity test added (no code change)

Edited files
- engine/tests/desktop/test_autohide.py (NEW)

What changed
- Auto-hide itself was already complete (Settings > Look > Auto-hide: Always show / Only on desktop; hides automatically while you share your screen). It had no test, so this adds static checks (no build, no browser) that keep the TypeScript and Rust sides in step:
  - `autoHidden()` (shared/core/autohide.ts) and `hidden()` (src-tauri/src/autohide.rs) apply the same rule, and screen sharing wins in every mode.
  - The context fields (desktop / covering / sharing), the Rust bit flags and the "nothing hides before the first look" defaults agree.
  - lib.rs registers `autohide::context` and starts the watcher; the event goes to the island window only when the context changes.
  - The setting `islandAutoHide` exists in settings.rs, state.ts, the Settings row, backup keys and the Reset registry, and only "always" / "desktop" survive.
  - The island FSM keeps `suppressed` / `peek` / `dodge` / `endDodge`; island.ts subscribes with `watchContext`, uses the 450 ms dwell while auto-hidden, and keeps the pointer-dodge tunables.

NOT checked: run once on your PC: `python -m pytest engine/tests/desktop/test_autohide.py`. A dry run against copies of the files passed (28 checks, `unittest`). Not built; no Lyra code was changed. Note: `covering` (full-screen app) is reported but no mode uses it yet.

---

# Translate: side-by-side tab, voice pill that never cuts words, wave + translation together

Edited files
- desktop/src/windows/island/views/translate.ts (rewritten: two-column tab, one-row pill with a limit, tab for long text, own voice-wave row; new exports `translateSize`, `translateSpeaking`, `translateFeedWave`; `translatePillActive` / `translatePillSize` removed)
- desktop/src/windows/island/views/translate.css (rewritten to match)
- desktop/src/windows/island/islandGeometry.ts (import + the translate line only)
- desktop/src/windows/island/island.ts (import + one call in `setSpeaking()` + one in `feedWave()`)
- desktop/src/shared/core/layout.ts (VIEW_LAYOUTS.translate height 176 -> 232)

What changed
- Translate tab: your text is on the LEFT, the translation on the RIGHT (language detected above the input, target language above the answer, an arrow between). Bigger: 560 x 232 instead of 440 x 176.
- Voice translation ("translate hello to French"): the small pill showed "h... -> bo...". Cause: the whole island is scaled by Settings > Size (down to 82% on this tab) but the pill's text keeps its size, so the scaled pill was narrower than its words. `islandGeometry.ts` now divides the size by the shrink factor (the same fix the lyric pill got), and the pill's text can no longer shrink or show "...".
- The pill grows to hold the whole text on one row, up to `PILL.maxW` (520). A longer translation (or one with a line break) no longer wraps inside the pill: the Translate tab opens with it instead (input left, translation right), and does not take the keyboard focus.
- While Lyra speaks a voice translation, her voice wave (the same `VoiceWave` as the notch) sits in a row under the translation and the island grows by `WAVE_ROW` (34 px) to hold both; it shrinks back when she stops. The wave only shows for a voice translation, never for the typed one.
- Tunable in translate.ts: `PILL.maxW`, `TAB`, `WAVE_ROW`.

NOT checked: not built or run. Try: "translate good morning to French" (pill + wave), a long sentence (opens the tab), Settings > Size at 85% (no "..."), and typing in the tab.
Not touched on purpose: `lyra-voice-tab` (island.ts toggles that class but no CSS uses it, so the in-tab voice strip of other tabs is unfinished; not part of this task).

---

# Start-up animation removed

Edited files
- desktop/src/windows/island/startup.ts (new `STARTUP_ENABLED = false`; `run()` returns at once when it is false)

What changed
- The 1.5 s start-up sequence (glow behind the pill, light sweep, Mochi waking up with a ripple) no longer plays when Lyra launches. The island comes up exactly as it does with reduced motion on. Nothing else was touched: the sequence code stays in the file, set `STARTUP_ENABLED = true` to bring it back.

NOT checked: not built or run. Restart Lyra: no glow / ripple at launch.

---

# Music tab: volume speaker moved out of the controls row, progress line is white

Edited files
- desktop/src/windows/island/views/music.ts (`volWrap` is now a child of `.lm-left`, no longer of `.lm-controls`; `placeVol`)
- desktop/src/windows/island/views/musicLiner.css (`.lm-left > .lm-vol` placement, popover opens to the left, hidden when nothing plays, dimmed when paused; `.lm-bar i` white)

What changed
- The speaker was the 6th button in the controls row, so Play was no longer centred. The row is back to five buttons (Lyrics, Previous, Play, Next, Shuffle), Play in the middle. The speaker now sits at the right end of the cover / title row, under the small "make smaller" arrow. Click it: the volume slider pops open to its left (same slider, mouse wheel and 1.2 s auto-close as before).
- The song progress line is white (it followed the accent, blue on the island theme). The soft drifting shimmer stays, now white on white.
- Unchanged: the Lyrics view (volume slider left of the cover, speaker mutes / unmutes) and the volume slider's own blue fill.

NOT checked: not built or run. To test: open the Music tab with a song: Play is centred, speaker under the arrow, popover opens to the left and does not clip. Open Lyrics: volume still left of the cover.

---

# Small island: clicking the cover switches the colours at once (no more old colours staying for a second)

Edited files
- desktop/src/windows/island/views/musicSwitchFx.ts (`switchMusicTheme` got `opts.wipe`; `wipe: false` skips the View Transition)
- desktop/src/windows/island/island.ts (cover click on the small pill passes `{ wipe: false }`)

What changed
- Bug (seen in the screen video): after clicking the album cover on the small island, the old colours stayed for about a second, and for one frame the recording pill and the lyric pill showed doubled. Cause: the colour wipe is a page-wide View Transition. It waits up to 250 ms for the cover theme, then freezes a snapshot of the whole (tiny, transparent) island window for 0.62 s, so the old look stays up and the live parts (timer, bars) are frozen.
- Now the small pill switches colours immediately (flip of the cover + the usual short brightness pulse). The circular colour wipe is unchanged in the full Music tab and the peek card.

NOT checked: not built or run. To test: play a Spotify song, click the cover on the small island: the colours must change at once, no ghost pill. Also click it from the Music tab: the wipe still plays.

---

# Notifications: old toasts no longer replay, and the Discord / WhatsApp / Telegram switches are gone

Edited files
- engine/features/notifications.py (`Watcher.run`, new `Watcher._already` + `_handled`, `should_show`)
- engine/core/settings_voice.py (`NOTIFY`: only reminders left)
- engine/tests/core/test_settings_voice.py (`test_notifications`: the Discord/WhatsApp lines now check the reminder switch on and off)
- desktop/src/windows/settings/main.ts (3 rows, 3 defaults, Messages subtitle), desktop/src/windows/settings/registry.ts (3 Reset entries)

What changed
- Bug: old notifications showed again with new ones. Cause: Windows removes a toast from its database when it is dismissed or expires. When the NEWEST stored toast went, the highest row id dropped, the watcher took that for a database reset and re-read everything from row 0, replaying every older toast still stored (each with a fresh timestamp, so the island could not tell). Now it only re-baselines to the new highest id and never emits the same stored toast (row id + content) twice (`_already`, last 500 kept).
- Removed Settings > Live Activities > Messages: "Discord messages", "WhatsApp messages", "Telegram messages". These three apps now always show (still subject to Only calls, Quiet hours and the Messages activity switch; Muted apps and All other apps never applied to them). They were the PC apps' Windows toasts, not Lyra's own WhatsApp link (Apps tab), which is unaffected. "All other apps", "Muted apps", "Only calls", "Quiet hours" and the reminders switch stay. The voice commands "turn off discord/whatsapp/telegram notifications" are gone too.
- Left on purpose: the keys `notify_discord` / `notify_whatsapp` / `notify_telegram` still exist in engine/core/settings_store.py (default true, unused, harmless). A saved `false` is now ignored, so nothing stays hidden with no switch to bring it back.

NOT checked: not built or run. To test: python -m pytest engine/tests/core/test_settings_voice.py. Then get a Discord/WhatsApp toast, dismiss it in Windows, get a new one: only the new one may show.

---

# Island: pointer dodge no longer re-hides the notch, and it has an on/off switch

Edited files
- desktop/src/windows/island/island.ts (`onCursor` re-arm line; first line of `tryDodge`)
- desktop/src/shared/core/state.ts (`UiExtras.pointerDodge`, default true, plus its sanitizer in `readExtras`)
- desktop/src/windows/settings/main.ts ("Pointer dodge" toggle in Look > Island behaviour, backup export/import)
- desktop/src/windows/settings/registry.ts (Reset to defaults covers it)

What changed
- Bug: when the pointer was held on the notch it stepped aside, then came back after `DODGE_HOLD_MS`. A small mouse move right after that hid it again. Cause: the dodge was re-armed as soon as the pointer was outside the notch rectangle, which can be true for a moment while the notch grows back. Now it re-arms only once the pointer has left the spot where the notch was (`inDodgeZone`), so the notch stays when you nudge the mouse.
- New switch: Settings > Look > Island behaviour > "Pointer dodge" (default on). Off = the notch never steps aside. `DODGE_ENABLED` in island.ts is still a hard kill switch.
- Follow-up (user: it still vanished when the pointer left and touched it again at once): after the pointer leaves the notch it must stay away `DODGE_REARM_MS` (500 ms, island.ts) before the notch may dodge again (`dodgeLeftAt`). Touching it sooner does nothing. Tunable: `DODGE_REARM_MS`.

NOT checked: not built or run. To test: hold the pointer on the small island until it returns, then move the mouse a few pixels: it must stay. Move off and back on: it dodges again. Turn the switch off: it never dodges.

---

# Island: lyrics word by word in the music pill

Edited files
- desktop/src/windows/island/lyricsLine.ts (keeps the per-line `words` the engine sends; `CurrentLine` now has `t` + `words`; while the engine says `words_pending` it quietly asks again every 7 s and does not cache, so word timing switches on by itself as soon as it exists)
- desktop/src/windows/island/island.ts (`currentLyricLine`, `setLyricText`, `paintLyricWords`, `syncLyricWordTimer`, `paintArtistLine`; 6 small fields + `LYRIC_WORD_LEAD_MS`)
- desktop/src/windows/island/styles/style.css (`.lw` / `.lw.on` next to `.lyric-only`)

What changed
- When the song has REAL word timing (NetEase word-by-word lyrics, the same data the Music tab fills from), the lyric in the compact pill is built word by word: each word fades from dim to white when it is sung, until the line ends, then the next line comes in. Songs without word timing keep showing the whole line, nothing is guessed.
- The pill follows the words said so far, so it grows with each word (measured per word in island.ts `visibleLyricText` / `measureLyric`). A 50 ms timer (Eco 120 ms) runs only while a timed line is up, the song plays and the notch is on screen; paused songs stop it.
- Unsung words are NOT shown at all (`.lw { display: none }`, no ghost); each word fades in (0.18 s) when sung. Tunable: `LYRIC_WORD_LEAD_MS` 40 in island.ts.
- Two styles + off, chosen in Settings > Live Activities > Now Playing > "Lyrics on the small island" (`UiExtras.lyricWords` in shared/core/state.ts, default `grow`): `grow` = words appear one by one and the island grows; `ghost` = the whole line is there, dim (0.3), each word lights up, pill keeps the full-line size (`.lw-ghost` in style.css); `off` = whole line at once. Also edited: shared/core/state.ts, windows/settings/main.ts (`lyricWordsItem`).

NOT checked: not built or run. To test: play a Spotify song that has word-by-word lyrics in the Music tab, then stay on the small island: words should light up one by one; a song with line-by-line lyrics only should show the whole line as before; pause = words freeze.

# Island: tab motion blur removed (it made opening tabs lag)

Edited files
- desktop/src/windows/island/island.ts (`syncDom`: the tab-change Web Animation no longer has any `filter: blur()` and no stretch/smear scale; it is a plain slide + fade, 200 ms out / 360 ms in)
- desktop/src/windows/island/styles/apple.css (unused `@keyframes viewIn` with `blur(9px)` removed, comments updated)
- desktop/src/windows/island/styles/style.css (`will-change` on `.is-entering/.is-leaving` no longer lists `filter`)
- desktop/src/shared/design/perf.css (`#island .view { filter: none !important }` for every tab, the is-entering/is-leaving exception is gone)

What changed
- Opening or switching tabs no longer blurs the whole panel, which forced a GPU blur pass on a full-size layer every frame. The slide + fade stays (opacity and transform only, cheap). If you want NO tab animation at all, remove the two `animate(...)` calls in `syncDom` and keep the `else` branch.
- Left alone on purpose: `faceIn` (a small 5px blur on the Timer face only), the `backdrop-filter` glass blurs, and the Settings-side previews.

NOT checked: not built or run, and only island.ts / apple.css / style.css / perf.css were searched for blur code on tab changes. To test: switch between tabs quickly (no lag, no blur left on screen, no stuck half-faded tab), Home <-> Music <-> Chat, and with Eco mode on.

---

# Island: no more big gap between the lyric and the EQ bars

Edited files
- desktop/src/windows/island/islandGeometry.ts (`sizeBase()`: lyric pill no longer floored at the resting width `COMPACT_W` 274; new `LYRIC_PILL_MIN_W = 200`)
- desktop/src/windows/island/island.ts (`measureLyric`: `CHROME` 108 -> 100, the 8 px "spare" is gone)
- desktop/src/windows/island/styles/style.css (`.lyric-only` text centred)

What changed
- A short line (e.g. "It's always different") needs ~257 px but the pill was forced to at least 274 px, and the text sat on the left, so the extra space piled up next to the EQ bars. The pill now fits the line (minimum 200 px) and the text is centred in the little slack left. Long lines wrap exactly as before.

NOT checked: not built or run. To test: short, medium and very long lines, the song name before the first line, Size 95% / 100% / 120% (no "..." anywhere). If a line gets cut, raise the safety margin in `measureLyric` (factor 1.06 / +4).

---

# Island: lyric text in the lyrics-only pill now looks exactly like the notification toast title

Edited files
- desktop/src/windows/island/styles/style.css (`.lyric-only #spotify-compact-artist`: `font: 700 12.5px var(--font)`, white, no stroke / extra shadow / letter-spacing, the same as `#notify-toast-sender`)
- desktop/src/windows/island/island.ts (`measureLyric`: canvas font 700 12.5px, safety factor back to 1.06 + 4, also in the wrap loop)

What changed
- The first try (900 / 14px + stroke) was not what was wanted. The lyric and the centred song name now use the same font as the title of the notification toast (e.g. "New Quest Detected!"). The pill width follows the new font.

NOT checked: not built or run. To test: a short and a long line, the song name before the first line, Size 95% / 100% / 120%, a wrapped line, next to a toast.

---

# Island: the dodging notch waits longer (1.5 s) before coming back under a held pointer

Edited files
- desktop/src/windows/island/island.ts (`DODGE_HOLD_MS` 700 -> 1500)

What changed
- When the pointer touches the small island it steps aside; holding the pointer there now brings it back after 1.5 s instead of 0.7 s (it came back too fast). Tune it with `DODGE_HOLD_MS` in island.ts. Moving the pointer away still brings it back at once, as before.

NOT checked: not built or run.

---

# Island: the lyrics-only pill no longer cuts the line with "..." when Size is below 100%

Edited files
- desktop/src/windows/island/islandGeometry.ts (`sizeBase()`: the lyric box is divided by the shrink factor `Math.min(1, userScale())`)

What changed
- The lyric text is a fixed 13px, but the whole pill is multiplied by the Size / Open size scale. Below 100% (e.g. 95%) the pill came out narrower than the measured line, so it showed "...". The measured width and height are now divided by the shrink factor first, so after scaling the pill still fits the full line (or its 2-3 wrapped rows). At 100% and above nothing changes.

NOT checked: not built or run. To test: Size 95% / 80% with a long synced Spotify lyric line (full line, no "..."), then 100% and 120% (same look as before), and a very long line that wraps.

---

# Island: the compact notch steps aside when the pointer touches it (all Auto-hide modes)

Edited files
- desktop/src/windows/island/fsm.ts (new `dodging` flag, `dodge()`, `endDodge()`; `peek()` also works while dodging)
- desktop/src/windows/island/island.ts (constants `DODGE_ENABLED` / `DODGE_HOLD_MS`, `tryDodge` / `dodgeHold` + small guards in `onCursor`, the "hidden" transition, the wake-strip hover and `syncKeepCompact`)

What changed
- The pointer touching the small island makes it slide up out of the way, so whatever is behind it can be clicked. It works with "Always show" and with "Only on desktop" (before, "Always show" could never hide the notch).
- Hold the pointer on that spot for 0.7 s and the notch comes back under it (then it can be clicked as before). Move the pointer away instead and it comes back by itself ("Always show") or stays hidden ("Only on desktop" when an app is in front, as before).
- It does not dodge while something live is on the notch (volume bar, toast, Lyra answering), while a file is being dropped on it, or while the Mochi is being carried. A notch that came back under a held pointer does not dodge again until the pointer has left it.
- Change the hold time with `DODGE_HOLD_MS`; `DODGE_ENABLED = false` turns it off. No new setting, no Rust change.

NOT checked: not built or run (no TypeScript check was possible here). To test: both Auto-hide modes; touch the notch (it should go up), hold ~0.7 s (it returns), touch and move away (it returns / stays hidden), with music playing, and while a volume change shows on the notch (no dodge). Known limit: touching the notch means a plain click on it no longer opens the panel in one go; hold it for 0.7 s first, then click.

# Island: tab-change motion blur fixed (it stayed on screen and never cleared)

Edited files
- desktop/src/windows/island/styles/apple.css (removed the `.view.on` viewIn animation rule and the static `.is-entering { filter: blur(9px) !important }` rule)
- desktop/src/shared/design/perf.css (`filter: none !important` and `content-visibility: hidden` no longer apply to a tab that is entering or leaving)
- desktop/src/windows/island/island.ts (`syncDom` only: the transition counter and the blur amounts)

What was wrong
- The motion blur added in island.ts (Web Animation) was fought by a CSS rule that forced `blur(9px) !important` on the new tab for as long as it had the `is-entering` class. That class was only removed by a 640 ms timer, and the timer gave up whenever `syncDom()` ran again (the counter was bumped on every call, not only on a tab change). Result: the opened tab stayed blurred, with hard clipped edges, until the island closed.
- perf.css also forced `filter: none` on tabs (so the blur could never play as intended) and hid the leaving tab at once (`content-visibility`).

What changed
- The counter now changes only when a real tab change starts, so the cleanup always runs and removes `is-entering` / `is-leaving`.
- The blur is only allowed while a tab change runs; at rest every tab still has `filter: none`. Eco mode still removes all filters (eco.css).
- Blur amounts lowered: new tab 6px -> 1px -> 0, old tab 3px -> 6px (was 10 / 1.5 and 4 / 9). Change them in the two `.animate()` calls in `syncDom`.

NOT checked: not built or run. To test: open the island, switch tabs both directions and quickly several times; the blur must be gone ~0.6 s after each switch; check Eco mode (no blur, still slides) and prefers-reduced-motion (no motion).

# Settings: live Mochi in every Mochi preview (no more picture Mochis there)

Edited files
- desktop/src/windows/settings/mochiLive.ts, mochiMoods.css (new, written earlier by another chat), mochiPanel.ts (live hero, size, character and mood tiles, written earlier)
- desktop/src/windows/settings/themePreview.ts, setupWizard.ts (only the Mochi lines + import)

What changed
- `mochiIn()` (mochiLive.ts) is the real Mochi engine in a preview: it never follows the mouse, plays only the mood it is given, and is only created once its spot is on screen (IntersectionObserver).
- Settings -> Mochi: the hero, the 3 size tiles, the character tiles and a new "Mochi moods" card (all 27 moods, playing live, in the chosen character) use it.
- The island theme cards (themePreview.ts, used by Settings -> Island theme and the setup) and the setup's Floating / Attached cards and Mochi picker now show a live Mochi instead of a picture.
- Not changed on purpose: `screenPreview.ts` and `featureScenes.ts` still use the picture Mochi (their scenes are meant to be still pictures, see the comment in screenPreview.ts); mochiPic.ts and mochiImages.ts stay because those two files still import them.

NOT checked: nothing was built or run. To test: Settings -> Mochi (tiles move, moods play, no eyes following the mouse), Settings -> Island theme cards, and the setup (Position cards, Mochi picker); check idle CPU stays low with the Settings window open.

# Settings: real animated island previews (no more pictures)

Edited files
- desktop/src/windows/settings/livePreview.ts, livePreview.css (rewritten)
- desktop/src/windows/settings/main.ts (Live Activities page + Features game stage; the Look page bar was added on top of this by another chat)
- desktop/src/windows/settings/activityShots.ts: moved to _removed/settings-previews/ (nothing imports it any more; safe to delete)

What changed
- Settings -> Live Activities: a sticky island bar at the top of the page shows the REAL island (island-preview.html in an iframe). Every activity card has a "Test" button that plays that activity on the bar, with its sound; the glow, Mochi and "Show on the notch" switches are the real ones, so a switched-off activity shows nothing and says so next to the button.
- The screenshot at the top of every Live Activities card is gone.
- Cost: the island is only loaded when something is previewed and is unloaded ~25 s after the last preview (looks like the game pill / open island go back to rest after 12 s). Nothing runs while you are on other pages. If the preview page does not report ready within 8 s the bar says so and unloads.
- The Features game pill now loads the same way (first time it scrolls into view, plus a "Preview" button).
- Not touched: the option tiles on Look (still small scene pictures, they are the controls), the first-run wizard scenes (featureScenes.ts) and everything Mochi.

NOT checked: nothing was built or run. To test: Settings -> Live Activities, press Test on a few cards (calls, timer, clipboard) and watch the bar; wait ~30 s and check the island iframe is gone from DevTools.

# Music cover click: album-art flip + colour wipe

Edited files
- desktop/src/windows/island/views/musicSwitchFx.ts, musicSwitchFx.css (new)
- desktop/src/windows/island/views/music.ts, peek.ts, island.ts (only the cover-click code)

What changed
- Clicking the album cover (full Music tab, peek card, compact pill) now flips it: it turns to the left until edge-on and comes back (~0.55 s, transform only).
- The switch between album colours and the island theme is now a colour wipe: the new look spreads as a circle out of the clicked cover over the old one (View Transition, ~0.65 s). The toggle code is unchanged, it just runs inside `switchMusicTheme()`.
- Eco mode (or a WebView without View Transitions) skips the wipe and only flips; the old brightness pulse (`.color-anim`) is skipped while the wipe plays (`themeSwitchBusy()`), and still plays when the theme is changed from Settings.

NOT checked: nothing was built or run. To test: Spotify playing, click the cover on each of the three surfaces. If the wipe leaves a black rectangle in the transparent island window, set `typeof doc.startViewTransition !== "function"` to always true in musicSwitchFx.ts to turn the wipe off (the flip stays).

# Island: lyrics-only music pill (Spotify with synced lyrics)

Edited files
- desktop/src/windows/island/lyricsLine.ts, island.ts, islandGeometry.ts, styles/style.css

What changed
- While Spotify plays a song with time-synced lyrics, the compact music pill shows only the current lyric line: white, extra bold (800, 15px), no song name.
- The pill is as wide as that line (never narrower than the resting pill, at most 560 px). A line too long for that wraps onto 2-3 rows and the pill gets taller, so no lyric is cut off.
- Before the first lyric line the pill shows only the song name (no artist), centred, bold, white.
- Unchanged: no lyrics found, a lyrics lookup that failed, YouTube or any other non-Spotify source keep the title + artist pill exactly as before.
- Code: LyricsLine.has(trackKey); Island.lyricMode, paintArtistLine(), measureLyric() / lyricBox (measures the text with a canvas, once per line); IslandGeometry.sizeBase() takes width and height from lyricBox; the classes `lyric-only` / `lyric-intro` and the variable `--lyric-lines` on #spotify-compact.

NOT checked: nothing was built or run. The 800 / 15px in style.css and in lyricPillWidth() must stay equal. Pause, a toast or a pulse on top of the pill keep their own sizes.

# Phase 7: PROJECT_MAP refresh, environment variables documented, Developer card

Edited files
- PROJECT_MAP.md, engine/.env.example, docs/ENGINE_README.md, docs/CHANGES.md
- desktop/src/windows/settings/panels/p7_developer.ts (new), desktop/src/windows/settings/main.ts
- desktop/src-tauri/src/platform/windows.rs, desktop/src-tauri/src/platform/linux.rs

What changed
- PROJECT_MAP.md refreshed: content_keys.py and runtime_prefs.py in engine/core; tauriGuard.ts, p3_content_keys.ts and p7_developer.ts; the CSS files that were missing
  (gameHud, onePiece, musicLiner, musicShoulders, timerLyra, watch, browser, settings-still, p9); island-preview.html, _removed/ and the two apply_phase*.py scripts in the layout
  block; the docs line now lists ANSWERS.md and CLEAN_BUILD_NOTES.md instead of the missing GOOGLE_SETUP.md; the Mochi has 9 characters (28 sounds each) in the overview and Assets;
  the activityShots.ts row no longer names the two files it replaced.
- Environment variables documented: new "Environment variables" section in docs/ENGINE_README.md and the rest added (commented out) to engine/.env.example.
  Both say first that Lyra does NOT read a .env file, and mark every variable "also in Settings" or "env only".
- Settings -> System -> Advanced -> Developer: a read-only card that lists the developer-only variables (p7_developer.ts, wired into settings/main.ts).
- Removed the dead `fullscreen_app_in_foreground` from platform/windows.rs AND platform/linux.rs.

Kept on purpose
- `proactive_debug_seconds` has no Settings row (it is a settings.json test key, described on the Developer card).
- `ha_token`, `ntfy_token` and `ha_url` stay in _DEFAULTS only.
- Cargo `Win32_UI_Shell` feature untouched.
- The pre-existing unused-import and dead-code cargo warnings are left alone.

NOT checked: variable names were compared with engine/core/config.py, content_keys.py, dbg.py, settings_log.py and paths.py. LYRA_QUIET, LYRA_NOTIFY, LYRA_LYRICS_CACHE,
LYRA_PRESENTMON, FFMPEG_BINARY, LYRA_SECRETS_BACKEND, LYRA_KEYRING_SERVICE, LYRA_APP_VERSION, LYRA_LAYER_SHELL and LYRA_BROWSER_SPIKE live in other files: a search of engine/*/*.py and
desktop/src-tauri/src finds all ten names, but their defaults and behaviour were not read.
Nothing was built or run by me. Afterwards you ran: pytest engine/tests/desktop (10 passed), tsc --noEmit (no errors), cargo check (OK, only the old warnings).

# Phase 6: last dead settings removed

Edited files
- engine/core/settings_store.py, engine/bridge/ui_bridge.py, engine/core/main.py, engine/features/screen_watch.py, engine/bridge/api_p0.py
- desktop/src/windows/settings/main.ts, desktop/src/windows/settings/setupWizard.ts, desktop/src/shared/core/state.ts, desktop/src/shared/core/features.ts, desktop/src-tauri/src/settings.rs

What changed
- Removed `screen_watch_mode`, `screen_watch_interval`, `screen_watch_change_threshold` and the legacy `screen_watch_enabled`: screen_watch.set_mode() always
  ends in "ask" (no background watching), the threshold was a fixed constant, and Settings had no row for them. The voice commands still work and
  still say Lyra only looks when asked. Old settings.json files that contain these keys load fine (unknown keys are ignored).
- Removed the "Home Assistant token" and "ntfy token" entries from the key status list in api_p0.py: nothing reads them. They stay in the secret key sets,
  so an old stored token stays in the keychain and never goes into an export.
- Removed `model` ("claude-opus-5") from the UI Settings type and defaults. The Rust field stays as an inert field with its default so an old ui-settings.json round-trips.
- Removed the `soon` flag from Coding helper and Plans (and the `soon` field): both are built and always on, so the first-run tour now lists them.

Kept on purpose
- `proactive_debug_seconds`: a working developer test mode (engine/features/proactive_extra.py), with no normal Settings row. Planned for the Phase 7 Developer card.

NOT checked: nothing was built or run. See the commands in the reply.

# Phase 2: dead settings removed, defaults aligned, PROJECT_MAP brought up to date

Edited files (same paths as in the project):
- desktop/src-tauri/src/settings.rs, desktop/src/shared/core/state.ts, desktop/src/windows/settings/main.ts, desktop/src/windows/settings/registry.ts
- engine/core/settings_store.py, engine/actions/apps.py, engine/.env.example, desktop/src/shared/core/features.ts, PROJECT_MAP.md

What changed
- Removed `absenceInterval` and `alwaysShowNotch`: nothing read them. Removed from the Rust Settings struct (`absence_interval` had no serde default,
  so it had to go from Rust and TypeScript together), from state.ts, from settings export/import and from "Reset all".
  Old ui-settings.json files that still contain them are fine: serde ignores unknown fields.
- Removed `game_mode_fullscreen` (default, validator, registry default): the "also in full-screen programs" behaviour was never built.
- `.env.example` and the OpenRouter vision default in engine/actions/apps.py now say google/gemini-3.8-flash, like config.py and settings_store.py.
- features.ts: the comment on `soon` said "Coming soon, switch disabled"; it only keeps Coding helper and Plans out of the first-run tour. Comment fixed, behaviour unchanged.
- PROJECT_MAP.md: added every file it was missing, removed activityPreviews/activitySnapshots, Mochi cast is 9.

Not changed on purpose
- `screen_watch_mode` / `_interval` / `_change_threshold`, `ha_token`, `ntfy_token`, `proactive_debug_seconds`: kept (screen watch still validates them, the others are reserved or developer-only).
- `Settings.model` ("claude-opus-5"): kept, the Rust struct has a default for it and I could not confirm nothing uses it.
- `_removed/settings-previews/`: still there, nothing imports it. Delete it by hand when you are happy.

NOT checked: nothing was built or run. Please run `cargo check` in desktop/src-tauri, `npx tsc --noEmit` in desktop, and `python -m pytest engine/tests/core/test_features_always_on.py` and `engine/tests/core/test_settings_voice.py` (one file per process).

# Cleanup 2: study removed, agent leftovers removed, pipeline in stages

Edited files: see the zip (same paths as in the project, copy over). DELETE by hand (a zip cannot delete):
- backend/study.py, backend/study_math.py, backend/tests/test_study_math.py
- ui/src/views/study.ts, ui/src/study.css, ui/src/study/ (whole folder)

What changed
- Study tab and everything it had is gone (backend, routes, settings keys, UI, katex). "Focus timer" keeps the Pomodoro sliders.
- Bugs from the file split fixed: command_helpers.py never imported `actions` (confirming a text action always failed),
  tts.py called `_fix_heard` which only existed in voice.py (barge-in broke), island.ts used `DL_C` without importing it.
- command_pipeline.py: process_command_chain is now ~30 small stage functions instead of one 660-line loop.
- Rust: settings no longer has hooks_installed / active_integrations (the UI stopped sending them), dead commands removed.
- Tests updated for tts.py / command_helpers.py; settings-log tests turn the trace on explicitly.

# Simple Settings menu: banner and sidebar Mochi removed

Edited files (same paths as in the project, copy over):
- ui/src/settings/main.ts
- ui/src/settings/settings-lyra-shell.css

DELETE this file by hand (a zip cannot delete):
- ui/src/settings/lyra/hero.ts

What changed
- The top banner (starfield canvas + 3 Mochis) is gone: no createHero(), no hero element in the page.
- The Mochi in the top-left logo is gone: the sidebar shows just the LYRA wordmark. (It is no longer a button.)
- The page title now shows in the top bar and the page description under it again (the CSS that hid both
  "because the banner carries them" is removed). Search results show the title "Search results".
- Unused imports/helpers removed (createCharacter, gazeToward, onMochiShape, groupOf, subOf); banner + .hm CSS removed.

Not touched (still used elsewhere): the Mochi page, "Your island" preview, Features/Screen previews, setup wizard.
Those still draw Mochis when you are on those pages.

Checked: tsc (noUnusedLocals on) gives the same 72 errors before and after in the sandbox (they come from
missing node_modules there); injecting a bad import raises it, so the check does detect mistakes.
NOT checked: I did not run the app, so the new look of the top bar is untested on screen.

## Update: Mochi page preview no longer follows the mouse
- ui/src/settings/mochiPanel.ts: removed the window "pointermove" listener that made the big Mochi's eyes follow the cursor
  (and the now-unused gazeToward import). The preview still reacts to the "Try a mood" buttons.
- Files in this zip: main.ts, settings-lyra-shell.css, mochiPanel.ts. Still delete ui/src/settings/lyra/hero.ts by hand.

## Update: animations at 60 fps
- ui/src/core/fps.ts: FRAME_MS 30 -> 15. This is the one gate every Mochi/canvas draw loop uses.
  Effective rate (simulated with the same gate logic as mascot/character.ts): 60 Hz -> 60 fps, 120 Hz -> 60, 144 Hz -> 72.
- Side effect: with a 15 ms gate the character loop always uses requestAnimationFrame (before, the 28 ms wait went
  through setTimeout), so a covered or minimised window pauses its drawing like a normal page.
- Costs more CPU/GPU than 30 fps while a Mochi is visible. To go back, set FRAME_MS to 30.
- Files in this zip: main.ts, settings-lyra-shell.css, mochiPanel.ts, fps.ts. Still delete ui/src/settings/lyra/hero.ts by hand.

## Update: Live Activities sound + light (merged onto this version)
- New: ui/src/core/activitySounds.ts, ui/src/island/activityFx.ts, ui/src/island/activityFx.css
- Edited: core/sound.ts, island/island.ts, settings/main.ts, settings/activityPreviews.ts/.css, views/clipboard.ts
- Previews replay the same effect and have a speaker button. See BUILD.md for the overview.

## Update: Eco mode drops the Live Activities light show; voice model is required in first setup
- island/activityFx.ts/.css: in Eco mode no light show (island and Settings previews); sounds keep playing.
- settings/setupWizard.ts: the voice-model page now comes right after "Meet Lyra" (before the Right Ctrl page). On first setup
  Continue stays disabled until speech recognition is downloaded; Skip and Finish send you back to it. The offline voice stays optional.
  Replaying the tour from Settings is not blocked. If the speech package is missing (app falls back to Whisper) it does not trap you.

## Update: the timer grows with the island on hover
- ui/src/island/invite.css: the timer chip now fills the island's height (stays centred) and, while the pointer rests on the notch,
  its clock goes 15 -> 18 px, the ring scales up and the side margins widen, in step with the swell.

## Update: the voice model is required (no delete, no engine choice)
- ui/src/settings/panels/p1_voice_engine.ts: "Delete model" and the Auto / Parakeet / Whisper picker are gone from Settings → Voice.
- backend/stt_engines/__init__.py: mode() is always "parakeet"; set_engine() keeps it there; delete_model() refuses.
  settings_store.py default is now "parakeet". Whisper is still the automatic safety net for a language Parakeet cannot do or if it fails to load.
- tests/test_p1_engines.py updated for the fixed engine (2 other tests in that file already failed before this change).

## Update: "How should short replies sound?" now plays real previews
- Mochi sounds: the Mochi sound. Speak: Lyra says "Opening Spotify" with her real voice. Both: the Mochi sound, then the voice 0.65 s later.
  The island on the card you clicked pops and its badge pulses while it plays.
- backend/ui_bridge.py: POST /voice/test accepts an optional "text" (plain, max 80 chars); empty body still speaks the usual sample line.
- ui/src/settings/setupWizard.ts + setupWizard.css.

## Update: WhatsApp mic = dictation; recorder requirements bundled
- WhatsApp mic (reply bar and chat search): no longer "talk to Lyra". It focuses the box and starts Lyra's dictation, so what you say is
  written there. Click again (or 8 s of silence) to finish. New POST /dictation/toggle in backend/ui_bridge.py (action: toggle | stop | status).
  ui/src/views/apps.ts, ui/src/messages-apple.css (the mic lights red while dictating).
- Recording: backend/requirements.txt now lists windows-capture (imageio-ffmpeg and pyaudiowpatch were there). lyra-backend.spec bundles
  windows_capture and imageio_ffmpeg (its ffmpeg.exe) and the recorder modules. build_backend.ps1 always runs
  pip install -r requirements.txt in the venv first, so an older venv gets the new package.

## Update: performance (idle RAM / CPU)
- Speech models give their memory back: Parakeet and the streaming (sherpa) model unload after `speech_idle_unload_min` idle minutes
  (default 5, 0 = never; Whisper keeps its own `whisper_idle_unload_min`). Never while dictating or holding the voice key. They load
  again by themselves: Parakeet on the next sentence; the streaming model on the next dictation (it loads on the hotkey thread) or in
  the background after a voice turn (that one turn ends on silence instead of early end-of-speech).
  backend/stt_engines/__init__.py (unload_idle, start_idle_unloader), parakeet.py (last_use), streaming_stt.py (unload, lazy reload),
  dictation.py, main.py, settings_store.py. New tests: tests/test_speech_idle.py.
- Startup no longer loads Whisper when Parakeet is installed (Whisper is only the fallback and loads on demand).
- Rust (not compiled here, please build once): caption.rs cursor thread is adaptive (60 Hz only while the cursor moves or the chat bar
  is open, ~10 Hz when still; the window queries it makes are UI-thread round trips). wheel.rs/lib.rs: the wheel window is built on first
  use and destroyed after 90 s closed (no idle WebView2 process); a quick tap's commit/stay command is queued during the first load.
- Already in place and left alone: blur removed everywhere (design/perf.css), settings/mascot windows destroyed when closed, island
  frame loop stops when idle or hidden, hidden/parked windows stop their loops, Eco mode.

## Update: idle CPU fixes (from your log) + wake-word cleanup
- downloads_watch.py: the 12-15 % idle core. _snapshot() walked the WHOLE Downloads tree (rglob + is_file + stat per file) every 0.35 s.
  It now uses os.scandir on the folder and one level of sub-folders (194 ms -> 0.3 ms per scan on a 2,400-file test tree) and checks once
  a second while nothing is downloading, in every mode (not only Light). New test: tests/test_downloads_snapshot.py.
- browser_downloads_watch.py: skips copying/reading the browser History when it has not changed, in every mode (was Light mode only); 2 s idle.
- dbg.py: the live trace (nvidia-smi + resource sampler every 5 s, key/mouse hook logging) is OFF in the built exe, ON from source.
  LYRA_TRACE=1 turns it on in the exe, LYRA_TRACE=0 off from source.
- app_volume.py: polls half as often after ~30 s without a mixer change.
- Wake word removed for good: config.py (openWakeWord constants; WAKE_CHUNK_SIZE/WAKE_SAMPLE_RATE are now MIC_CHUNK_SIZE/MIC_SAMPLE_RATE),
  model_setup.py (openWakeWord downloader), settings_store.py (wake_sensitivity, voice_activation_mode, the "jarvis" phrases),
  the Settings/wizard defaults for them, dictation.py (renamed constants), tests/test_light_mode.py stubs. The assistant's NAME
  ("hey Lyra", wake_name) stays: spoken commands may still start with it.

## Update: faster start, less RAM (from your importtime log)
Measured with `python -X importtime main.py`; cumulative import cost, one run on your PC:
openai 0.89 s, faster_whisper stack ~0.14 s (+ av/ctranslate2/tokenizers), edge_tts + aiohttp ~0.14 s.
- New backend/lazy_imports.py: OpenAI(...) and LazyClient. brain.py, router.py, actions/apps.py no longer import openai at launch
  (brain._llm_client / router._router_client are LazyClients; the BadRequestError except became a type-name check).
  main.py imports it in the background warm-up thread after the speech models, so the first LLM command is not delayed.
- stt.py: WhisperModel is a small shim that imports faster_whisper when Whisper is first needed (it is only the fallback now).
- voice.py: edge_tts is imported the first time Lyra speaks with the online voice.
- sysstats.py: the 1 Hz CPU sampler thread no longer starts at import; it starts with the first Stats request and ends after 30 s idle.
- Tests: tests/test_lazy_imports.py. Full suite: same failures as your zip (missing dependencies in the test sandbox), no new ones.
- Not trusted from the log: the big "self" times of study / actions.apps / sysstats are mixed with other threads' imports (note the
  negative numbers). Profile those in isolation before touching them.

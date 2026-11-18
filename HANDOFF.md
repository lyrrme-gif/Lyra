# Lyra Handoff

> **Instructions for Claude (read first):**
> My usage limit can cut you off at any moment with no warning, so this file must always be current.
> - I run several accounts in parallel. I will tell you your account name. Edit ONLY your own row in "Account board" and your own task notes. Never delete other accounts' rows.
> - Update this file after EVERY completed step, before starting the next one. Re-read the file right before editing it (another account may have changed it).
> - When a task is finished: set its row to "free", remove it from "Task notes", add ONE line to the "Done log".
> - Keep this file short (max ~100 lines). Trim old Done log entries if needed.
> - In your Task notes always write: files you changed, what is done, and the exact next step.
> - Do not redo anything in the Done log. For structure, read PROJECT_MAP.md instead of exploring folders (the tree is huge).
> - Before touching a file, check "Task notes" to see if another account is already editing it.

Project folder: `D:\App\Download\Lyra` (also accessible: `D:\App\Download\Lyra-Updates`, not inspected yet)
Last updated: 2026-11-18 by Claude as Imad (Phase 2 (b) step 1 To-do size config written, NOT built yet: user runs tsc + tests To-do + commits; dead-CSS cleanup is committed 20ba5bb)

---

## Account board
"Free at" = when that account's limit resets (times as the user wrote them). Progress is unknown for tasks cut off mid-way: verify in the files before continuing.

| Account | Free at | Task | Status |
|---|---|---|---|
| Gamer | unknown | Restore the Time group on the wheel. | DONE (finished by Houman, see Done log). Do not repeat |
| Lyrr | free now | Island window too small: the lyric pill at Size 120% (600 x 1.2 = 720 px) fills the whole 720 px native window and gets cut. User: "give it more like the whole screen, why not? if there is a reason tell me". | IN PROGRESS, still paused (see Task notes: Lyrr). `LYRIC_PILL_MAX_W` is still in island.ts: re-read it before editing |
| Houman | 7:10 | (none) | free: Weather + whole Phase 1 bulk run DONE and committed. Close-out pass + To-do into the Time group DONE. Do not repeat |
| Chill | 6:00 (written "6") | Voice-strip behaviour for ALL Live Activities (island grows in an open tab while Lyra listens / thinks / talks / any activity, then returns). | IN PROGRESS (see Task notes: Chill). Tabs now live in island/tabs/<tab>/ and Phase 2 css is committed: re-read island.ts / islandGeometry.ts / styles/style.css right before you edit them |
| Luffy | free now | (none) | free: Phase 1 Music move DONE + committed 9cbb53d; Live Activities merge + island Mochi shape DONE; Phase 2 css step started it, finished + committed 52b7d06. Do not repeat |
| MrSohaib | 7:20 | (none) | free: Phase 2 css bulk run DONE (committed 52b7d06). Controls tab rebuild + always-on tabs DONE. Do not repeat |
| ETU | unknown | (none) | free: Phase 2 css run DONE (52b7d06). Settings white theme, pointer dodge fix, Controls spacing, Live Activities merge all DONE. Do not repeat |
| Fatiha | unknown | (none) | free: Phase 2 css run finished + docs written, committed 52b7d06. Settings white theme DONE. Mochi moods job was DONE by FlIpPy. Do not repeat |
| FlIpPy | 8:00pm | Continue the folder split: Phase 2 step (b) planning / next step after 52b7d06 (see Task notes: Folder split). | IN PROGRESS: waiting for the user to choose between the dead-CSS cleanup and Phase 2 (b) (see Task notes). Earlier: Mochi moods DONE (see Done log) |
| Mohamed | unknown | (none) | free: Timer + Calendar job superseded and fixed (see Done log). Do not continue. Notifications job DONE, do not repeat |
| MohamedSon | unknown | (none) | free: middle-view removal DONE (verified by Gamer, see Done log). Do not repeat |
| Imad | unknown | Phase 2 (b) of the Folder split (took over from FlIpPy): move each tab's sizes / auto-close / peek config out of the shared files into tabs/<tab>/, To-do first, one tab per commit. | IN PROGRESS: To-do size config written, waiting for tsc + test + commit (see Task notes: Folder split). Dead-CSS cleanup DONE + committed 20ba5bb. Earlier: Settings Home page DELETED (delete `_removed/p9_home.ts` by hand). Undo toast + switch animations back, Mochi-only Look tiles, Look tiles wallpaper, Look preview bar in white: all DONE |
| Unnamed chat (no account name) | free now | Split the island / Lyra into one folder per tab (and later by feature). | Phase 0 + Phase 1 + Phase 2 step (a) DONE and committed; continued by FlIpPy (see Task notes: Folder split). Earlier job: Wake gesture "Instant" removed + island window click fix, DONE (see Done log) |

## Task notes (one block per active task; owner edits only their block)

### Folder split: one folder per island tab (owner now FlIpPy; user: "we get island/tabs/mochi tab, music player tab, translate tab... each tab holds EVERYTHING it has... do this to the whole lyra")
- Phase 0 DONE: git installed, `core.autocrlf false`, tag `builds-clean`. Commit per chunk: `git add -A` then `git commit -m "..."` (plain `commit -am` skips new/moved files). UNDO (`git restore .` + delete the new folders) works ONLY BEFORE a commit; once a user deleted the folder after committing and had to `git restore .`.
- Phase 1 DONE (all 19 tabs in `desktop/src/windows/island/tabs/<tab>/`: apps, browser, calendar, camera, chat, clipboard, controls, mochi, music, recognition, record, stats, timer, todo, translate, volume, wallpaper, watch, weather; last = Music 9cbb53d; tsc 0 errors). Move rule for a moved file: `../../../shared` -> `../../../../shared`, `./sibling` -> `../../views/sibling`, a CSS moving with it stays `./x.css`. Docs written: CHANGES.md, MOVES.md Notes, PROJECT_MAP.md.
- Phase 2 step (a) DONE, tested + committed 52b7d06 "Phase 2: tab css" (tsc 0 errors, 26 files): each tab's own CSS left styles/*.css and lives in its tab folder: todo/todo.css, weather/weather.css, calendar/calendar.css, recognition/recognition.css, clipboard/clipboard.css, apps/apps.css + apps/appsMessages.css (was styles/messages-apple.css), stats/stats.css, wallpaper/wallpaper.css, mochi/homex.css + homeApple.css (were styles/homex.css, home-apple.css), chat blocks at the top of chat/chatExtra.css; dead Timer `.tm-*` blocks and dead Sounds `.snd-*` block deleted from styles/home.css. Docs: CHANGES.md, MOVES.md, PROJECT_MAP.md written.
- CASCADE RULE (keep): main.ts imports styles/*.css FIRST, tab css loads AFTER (via island.ts -> views.ts). A block moved out of a styles file now loads later: safe only if no other file has the same selector at the same specificity; put a moved block at the TOP of an existing tab css. style.css rules inside shared theme lists (`#island[data-theme] ...`, `.no-rounded-surfaces ...`: `.chat-*`, `.recognition-*`, `.clipboard-*`, attached `[data-view="todo"]` selector list) are order-dependent: NOT moved on purpose.
- OPEN DECISIONS for the user (nothing done, all dead code, low risk, needs `tsc` + a look at every tab): (1) delete the dead legacy Home-widget CSS in styles/home.css (`.home-view`, `.home-grid`, `.widget*`, `.w-*`, `.home-gear`, `.home-agent`, `.app-tile`, "4-column widget grid", "To-do: Home tile") and its dead copy in styles/style.css ("Home: Sounds and Camera share the last column"); (2) dead `.tm-*` / `.timer-view` block in styles/apple.css (~l.200-290) and `#island .timer-view ... .tm-setup` at the end of styles/tokens.css; (3) dead `.volume-view .vol-body` in style.css. LIVE and must stay in home.css: dock (`#lyra-dock`, `.dock-*`, `.ds-*`), `.up2*`, notify call actions, `#volume-hud`, `.sec-ring` / `.sec-dl-text`, `lyraEqScale`, the Music `.m-head .m-music-wave` / `.m-controls` lines.
- NEXT = Phase 2 step (b), only after the user says go (touches island.ts / islandGeometry.ts / shared/core/layout.ts; Chill and Lyrr also edit island.ts: re-read right before editing, ask the user first): move each tab's sizes / auto-close / peek config out of the shared files into tabs/<tab>/ (e.g. To-do: layout.ts `todo: { height: 220 }`, islandGeometry.ts scale 0.84 + tall list + `State.view === "todo"`, island.ts tab ORDER list + `onTodos`), smallest tab first (todo), one tab per commit. Then Phase 3 (optional, riskier): engine by feature (engine/features/music/ ...; the engine loads modules by STRING name: command_pipeline.py, ui_bridge.py, actions/__init__.py, quick.py, tools/registry.py, plugins/loader.py, game_mode.py `_MODULE_PATHS`, brain/agent.py, `hiddenimports` in engine/lyra-backend.spec) and settings panels beside their tab. Island folders proposal (not started): island/core, island/notch, island/expanded, island/attached (attached-only css + geometry only; it is a variant of both modes, never copy behaviour into it), island/tabs.
- DEAD-CSS CLEANUP DONE, tested + committed 20ba5bb "Phase 2: dead css" (tsc 0 errors, user checked all tabs). Deleted: legacy Home-widget CSS in styles/home.css, Home grid + old Timer block in apple.css, `.tm-setup` rules in tokens.css, `.volume-view .vol-body` in style.css. STILL THERE, dead, NOT touched (shared theme lists, user decides): rest of the old `vol-*` mixer family in style.css (`.vol-list`, `.vol-row`, `.vol-empty`, `.vol-ic`, `.vol-mute`, `.vol-name`, `.vol-meta`, `#island[data-view="volume"] .vol-*`, two later "VOLUME" override blocks), `.tm-readout` / `.w-title` / `.w-m-eq` inside shared `:is()` lists (style.css, perf css), `--widget-h` / `--surface-widget*` tokens (`--surface-widget-hover` is still used by `button.hx-card:hover`: keep). Docs written (CHANGES.md).
- PHASE 2 (b) STARTED by Imad (user: "next b"). PATTERN = one `tabs/<tab>/<tab>Config.ts` per tab, constants only, no runtime imports (type-only import of `ViewLayout` is fine): `export const <TAB>_SIZE = { layout, minScale, compactCard, tallCard, attachedRoom }`; the shared files read it instead of holding the numbers. Do NOT touch island.ts for the size step (Chill / Lyrr edit it). Steps per tab: (1) write the config file; (2) shared/core/layout.ts `VIEW_LAYOUTS.<tab>` = `<TAB>_SIZE.layout`; (3) islandGeometry.ts: remove the tab from the min-scale group / `compactViews` / `tall` check and read the config; (4) islandConstants.ts: remove it from ATTACHED_ROOM_VIEWS and add it from the config; (5) docs/CHANGES.md entry; (6) user runs tsc + tests the tab + commits.
- STEP 2b-1 TO-DO: DONE in files, NOT built or run: new tabs/todo/todoConfig.ts (`TODO_SIZE`: height 220, minScale 0.84, compactCard, tallCard, attachedRoom), shared/core/layout.ts, islandGeometry.ts, islandConstants.ts, docs/CHANGES.md. Same values as before, no behaviour change intended. User next: `cd D:\App\Download\Lyra\desktop` + `npx tsc --noEmit`, open To-do (normal, Size 80% / 120%, attached, with a notification strip), then `cd D:\App\Download\Lyra` + `git add -A` + `git commit -m "Phase 2b: todo config"`. Undo before committing: `git restore .` + delete tabs/todo/todoConfig.ts.
- LEFT for To-do (island.ts, needs the user's OK because Chill / Lyrr edit it): tab ORDER list (~l.1448 area `const ORDER = [...]`) and `onTodos()`; also `[data-view="todo"]` selectors in style.css (not moved on purpose). NEXT TAB after To-do: Weather (it has an extra 30 px `wxExtra` in islandGeometry.ts and a PEEK_SIZES entry in layout.ts: put both in weatherConfig.ts; its VOICE_TALL_VIEWS entry too).
- Files changed by Imad in this block: tabs/todo/todoConfig.ts (new), shared/core/layout.ts, windows/island/islandGeometry.ts, windows/island/islandConstants.ts, docs/CHANGES.md, HANDOFF.md.

### Lyrr: wider native island window (lyric pill cut at Size 120%)
- Started 2026-11-17. Cause: island.ts `LYRIC_PILL_MAX_W` 560 (+40 Mochi slot) x Size 1.2 = 720 = old `PANEL_W`. Decision: NOT full screen (transparent always-on-top full-screen layer costs GPU on the Intel HD 630, can break full-screen games / Valorant guard, bigger click-through risk); window is 1200 x 320 now. layout.ts `PANEL_W` is already 1200 (ETU), island.rs had it already: do not redo.
- Left for Lyrr: island.ts `LYRIC_PILL_MAX_W` 560 -> 720 + comments (l.42 / l.1448), `BROWSER_W` comment, docs/CHANGES.md entry for the window width. Keep a 720 `DRAG_ZONE_W` for the wake-strip file-drag zone.

### Chill: in-tab growth for all Live Activities (like the Lyra voice strip)
- Started 2026-11-17. ONE shared "in-tab strip" = the voice strip's mechanism (island grows 60 px at the top of an open tab, activity drawn in it, island shrinks back). State = `Island.tabStripKind` + `syncTabStrip()` + `wantedStrip()` in island.ts; CSS + `TAB_STRIP_ROOM` in island/tabStrip.ts; room in islandGeometry.ts `targetSize()` / `voiceNeedsTall()`. Lyra's own strip always wins.
- STEP 1 DONE (not built or run): notifications as strip in an open tab. STEP 2 DONE: volume / brightness / battery / Bluetooth HUD as strip (`"hud"`). STEP 2b DONE: strip on EVERY tab (user: "no exceptions"): `canStrip()` = expanded + Lyra's strip not up; `showHud` no longer skips tabs; `voiceNeedsTall` tall on every tab; tabStrip.ts z-index 60. STEP 3 DONE: downloads as strip. STEP 4 DONE: pulse banner (song found / Playing / added) = kind `"pulse"`. STEP 6 DONE: Lyra's own voice strip on EVERY tab (`tabCanHoldVoice()` = expanded only; `NO_VOICE_STRIP` deleted). STEP 7 DONE: Settings > Look Shape / Material previews rebuilt (settings/lookPreview.ts + css; later redone by Imad, see Done log).
- EXCEPTION (user request, MrSohaib): volume events do NOT show the strip on the Sounds tab (islandHud.ts `onSoundsTab()`): do not remove it.
- Not checked: Browser phone card (580 + 60 px) may cut the dock; Browser hides its page ~160 ms while the card moves; lyraStatus.ts CSS per tab (Camera / Record / Watch / Browser / Recognition may need their own `top` rule); a Browser page / Watch player under the strip. Files are in island/island.ts, islandToasts.ts, islandGeometry.ts, islandHud.ts, tabStrip.ts, lyraStatus.ts (re-read: Phase 2 may touch them).
- Next (Chill): docs/CHANGES.md entry for steps 2b, 3, 4, 6, 7; run `npx tsc --noEmit`; test Shazam + Ctrl, Record, Camera, Watch, Browser; then close the row. Ask the user if timer / music / record side islands also want a strip.

## Settings animations (all FROZEN by `settings/settings-still.css`, user will pick which to bring back)
How to restore: that file forces `animation: none !important; transition: none !important` on everything in the Settings window (imported last in main.ts). Delete the import = ALL back; or add exceptions in its "Brought back" block (e.g. `html body.settings-window .cz-toast-bar { animation: czbar 6s linear forwards !important; }`). Only CSS was checked; animations started from TypeScript (uiKit.ts / choiceKit.ts / livePreview.ts) are NOT. The island preview iframe is another document and is not affected.
- BROUGHT BACK (Imad): the undo toast and the switches. Everything below is still frozen.
- Small: `.seg-btn`; dropdown fade + arrow (`.dd-menu`, `.dd-chev`); sidebar tab hover / wiggle / glow (flat on purpose); row hover `.group > .item`; colour swatch pop; Mochi tiles `.mtile` + `.mc-chip`; `.mc-hero-mochi`.
- Medium: page change fade/slide (`lyraPanelIn`, `macPanelIn`, `tour-wait`); "found it" flash (`p4flash`); command palette pop (`p4pop`).
- Heavy: setup wizard + tour (setupWizard.css wz-*); whole-screen previews (screenPreview.css sp-*); island light show in previews (shared/activityFx/activityFx.css afx-*).
- No animations at all: mochiMoods.css, lookPreview.css, themePreview.css, livePreview.css, p9.css, settings-lyra-shell.css.

## Conflict watch (accounts that may edit the same files)
- Lyrr: `LYRIC_PILL_MAX_W` / `BROWSER_W` comment / CHANGES entry still open (see Task notes: Lyrr).
- Nobody else should edit `shared/mascot/mochiBot.ts` / `characters.ts` without re-reading them (new mood hooks by FlIpPy).
- Chill + Lyrr + FlIpPy (Phase 2 b): all may edit `island/island.ts` / `islandGeometry.ts` / `styles/style.css`: check Task notes, re-read the file right before editing.

## Goal
Lyra: Windows desktop AI assistant (Dynamic-Island style notch, voice, local tools). Two programs over HTTP on `127.0.0.1:8765`: `engine/` (Python backend) and `desktop/` (Tauri + Vite/TypeScript UI).

## Tech / setup
- Dev: `python -m engine.core.main` from repo root, then `npm run tauri:dev` in `desktop/`
- Build: `scripts\build_exe.ps1` / `scripts\build_backend.ps1`
- User data: `%APPDATA%\Lyra`. Docs: README.md, PROJECT_MAP.md, docs/CHANGES.md (newest on top), docs/MOVES.md (old -> new paths)

## Rules that are easy to break
- Python package imports (`from engine.core import config`); run with `-m` from repo root.
- Tests one file per process: `python -m pytest engine/tests/core/test_x.py`. Never weaken an assertion.
- Some files are CRLF (Rust, a few TS/Python): keep each file's own endings.
- Keep window labels and HTML file names (vite.config.ts, tauri.conf.json, capabilities).

## Decisions / gotchas
- Git repo since 2026-11-18 (tag `builds-clean`): commit per chunk with `git add -A` + `git commit -m ...`.
- `_removed/` is unused old previews, safe to delete (also `_removed/p9_home.ts`).

## Known bugs / blockers
- pytest_results.txt (undated): only `engine/tests/voice/test_p3_stats.py::RealBridgeTests::test_summary_over_real_http` fails (0 != 33). Re-run to confirm.
- Never built or run since being written (check when convenient): Unnamed chat's island window click fix (src-tauri/src/island.rs poll thread: `cargo check`, click window buttons under the island area, drag a slider outside the island, drop a file on Clipboard); Wake-gesture removal (`cargo check`, `python -m pytest engine/tests/desktop/test_autohide.py`, hold-to-wake with Auto-hide on).

---

## Done log
(One line per finished task. Newest at top. Older entries are condensed on purpose.)
- 2026-11-18 Luffy / MrSohaib / ETU / Fatiha (relay, closed by FlIpPy): Folder split PHASE 2 step (a) = every tab's own CSS moved into island/tabs/<tab>/ (todo, weather, calendar, recognition, clipboard, apps, stats, wallpaper, mochi, chat) + dead Timer / Sounds CSS deleted from styles/home.css; tsc 0 errors, user tested, committed 52b7d06 "Phase 2: tab css". Docs written. Open decisions about more dead CSS are in Task notes: Folder split. Do not repeat.
- 2026-11-18 Luffy (took over Chill's Music move): Music tab folder move committed 9cbb53d (music.ts, musicTheme/Tint/SwitchFx, lyricsFill/Line, cover*, musicLiner/Shoulders css all in tabs/music/; `peekMusic` stays in peek.ts). Leftover: one comment in island.ts mentions views/musicSwitchFx.ts.
- 2026-11-18 Unnamed chat: island window clicks FIXED (window is 1200 x 320, poll thread `dragging` rule grabbed every press; now only a real drag counts). File: src-tauri/src/island.rs. Not built or run (see Known bugs).
- 2026-11-18 Unnamed chat: wake gesture "Instant" DELETED everywhere (hold on the top edge is hard-wired; Wake gesture setting gone; old settings / backups with `wakeMode` still load, ignored). Not built or run (see Known bugs).
- 2026-11-17 Imad: Settings Home page DELETED (do not re-add). Undo toast + switch animations brought back. Look Shape / Material tiles = only the Mochi centred, on a Windows-11-style bloom wallpaper (settings/lookPreview.ts + css). Island-preview black block in the white theme fixed (`.lp-frame { color-scheme: dark }`, `.lp-replay` override `!important` in settings-light.css).
- 2026-11-17 Fatiha: Settings WHITE THEME DONE (card "Appearance" in Settings > System, settings-light.css, settings window only); `.brand-name` readable in dark. Not checked: settings-mac.css, settings.css, appsPanel.css, gameList.css, mochiMoods.css, lookPreview.css, setupWizard.css for fixed dark colours.
- 2026-11-17 FlIpPy (took over Fatiha's job): NEW Mochi mood layer `CharDef.mood` on all 9 characters (shared/mascot/moodsKit.ts, moodsA/B/C.ts, moods.ts; hooks in characters.ts, mochiBot.ts, character.ts). Tune sizes in moodsA/B/C.ts. Not built or run.
- 2026-11-17 ETU: pointer dodge fixed (layout.ts `PANEL_W` 1200, two `forcePetit()` guarded by `!dodging`); Controls power row spacing at Size < 100% (islandGeometry.ts `sizeBase()` controls branch + controlsTab.css); Live Activities page rebuilt (card "Effects" + "Show on the notch" + per-activity cards; settings/main.ts, registry.ts).
- 2026-11-17 MrSohaib: Controls tab REWRITTEN (controls.ts + controlsTab.css `cc-*`, Restart / Shut down need a 2nd tap + countdown); Translate / Sounds / Watch / Controls are ALWAYS tabs (`optionalTabs` ignored; "Extra tabs" card deleted); volume strip off on the Sounds tab; "All sound" caption removed; Sounds auto-close 8 s + `volumeHoldsOpen()`; volumeMixer.css written (engine routes `/volume/apps`, `/volume/app`, `/volume/mute`, `/controls*` not verified: if the tab shows "Nothing is playing" with Spotify running, check them first).
- 2026-11-17 Houman: `UiExtras.lyricWords` added to registry.ts; wheel groups now Talk 2, Media 2, Time 3 (Calendar, Timer, To-do), Info 2, Capture 3, Desk 3; Frost lower stops neutral black (was brown); music cover-click switch glitch fixed (musicSwitchFx.css mask hole + `transition: none` in music.ts); video issue 3 confirmed fixed. Not checked: a saved tab order that could hide Time.
- 2026-11-17 Gamer / MohamedSon: middle-view before Timer / Calendar removed (they open straight to the full tab; dead `.pk-timer` / `.pk-cal` CSS left on purpose).
- 2026-11-17 Imad: `.isl-sec` side island edge fixed (`background-origin/clip: border-box` in styles/tokens.css); the MAIN small island may show the same, fix only if the user says so.
- 2026-11-17 Luffy / Chill: Translate strip without Mochi (lyraStatus.ts `onTranslateTab()`); listening rings restored (activityFx.css); Glass redone (ONE `--glass-fill` in apple.css, glow kept via `:not(.afx-host):not(.music-glow)`); album-coloured small island Mochi ears may overflow (mochiSlot.css). Lyrr: voice strip no longer folds tabs (client.ts `applyState` uses `tabCanHoldVoice()`).
- 2026-11-16 Fatiha: test_autohide.py (28 static checks) + docs; Album art flip + Mochi previews verified. MohamedSon: start-up animation off (`STARTUP_ENABLED = false` in startup.ts); Music speaker moved to the cover row, progress white; small-island colour switch without wipe. Imad: Translate side by side (560 x 232) + pill / wave fixes.
- 2026-11-16 Mohamed: notifications fixed (old toasts re-appeared; Discord / WhatsApp / Telegram per-app switches removed; `notify_discord/whatsapp/telegram` still in settings_store.py, harmless); pointer dodge re-arm fix + option "Pointer dodge" (`DODGE_REARM_MS` 500). Not built or run: `python -m pytest engine/tests/core/test_settings_voice.py`.
- 2026-11-16 Houman / FlIpPy / MrSohaib / Chill: island lyrics word by word (option grow / ghost / off), lyric pill font = notification toast title, lyrics-only pill sizing at Size < 100%, `DODGE_HOLD_MS` 1500, tab motion blur removed, auto-hide pointer dodge (fsm.ts `dodging`), Settings live island preview (livePreview.ts, Test button).
- 2026-11-16 Created HANDOFF.md and account board
- Earlier (per CHANGES.md): Phase 7 PROJECT_MAP refresh + Developer card; Phase 6 dead settings removed; Phase 2 settings cleanup; Cleanup 2 (study removed, pipeline in stages); idle CPU/RAM + faster start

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

Project folder: `D:\App\Download\Lyra` (also: `D:\App\Download\Lyra-Updates`, a stale old copy, not inspected)
Last updated: 2026-11-20 by Claude (no account name given). The old 55 KB version of this file (every per-account note of Tidy 1-4) is in git history, the commit before "Tidy 6: HANDOFF diet"; the details of each step are in docs/CHANGES.md.

## Where we are (one glance)
- Tidy 1 (check script), 2 (readable names), 3 (island.ts split), 4 (settings/main.ts + setupWizard.ts + ui_bridge.py split): ALL DONE, tsc 0 errors, tests green, COMMITTED by the user (2026-11-20).
- Tidy 6 (docs diet): DONE and committed (bb9849c): HANDOFF.md short, PROJECT_MAP.md bridge rows, CHANGES.md 153 KB -> 58 KB (59 older entries in `docs/archive/CHANGES_old.md`). MOVES.md left whole on purpose.
- Tidy 5 (`style.css`, 185 KB): STARTED by Claude (user: "if yes do next"), scouting first, nothing moved. See Task notes.

## Account board
Every account is free: all earlier jobs are finished and committed. Name yourself in your row when you take a job.

| Account | Free at | Task | Status |
|---|---|---|---|
| (all accounts: Gamer, Lyrr, Houman, Chill, Luffy, MrSohaib, ETU, Fatiha, FlIpPy, Mohamed, MohamedSon, Imad, Unnamed) | free | none | Tidy 1-4 finished and committed |
| Lyrr (Gamer) | unknown | Tidy 5 `windows/island/styles/style.css`: finish it (user: "started tidy 5, finish it") | IN PROGRESS: taking over the scout; see Task notes |
| Houman | unknown | Tidy 5: continuing Lyrr's job (user: "you are houman, continue what lyrr was doing") | IN PROGRESS: checked state 2026-11-20, waiting for the user's script run; see Task notes (Houman block) |

## Task notes (one block per active task; owner edits only their block)
### Tidy 5 (Lyrr (Gamer), 2026-11-20; took over the scout from unnamed Claude)
- Scout DONE (read-only; files changed: HANDOFF.md only). style.css = 4940 lines, 1178 top-level rules. Tab-ONLY rules (every selector in the list is one tab's), scattered through the file in override layers (v21..v43, "Redesign v4-v6"): music 245 rules / 34 KB (lines 257..4901), recognition 72 / 8.8 KB, chat 50 / 6.6 KB, volume 40 / 5.8 KB, clipboard 43 / 4.5 KB, timer 14 / 1.2 KB, calendar 1, camera 1. Shared / not movable: ~645 rules / 84 KB (island shell, dock, theme lists), 18 mixed theme-list rules, 37 @keyframes (4.5 KB, check names before moving), 12 @media.
- Risk: music is the prize (~18% of the file) but its v34/v37/v38/v40/v42 overrides interleave with shared theme lists (e.g. "Music player follows the selected island material" ~3873), so keep the music rules in their ORIGINAL relative order and check for the same selector in tabs/music/*.css first (CASCADE RULE). No tsc / app available to Claude here: every move needs the user's `npx tsc --noEmit` + a look at the tab, then a commit.
- CORRECTION (checked, still nothing moved): the "timer" (14) and "volume" (40) counts above are NOT tabs. They are the compact-notch `#timer-chip` and `#volume-hud` (the volume HUD also carries the download / activity HUD), so they do not belong in a tab css. Timer is also unsafe: `styles/apple.css` (imported AFTER style.css in main.ts) sets the same selectors at equal specificity (`#timer-chip`, `#timer-chip-icon` flex 20px vs 15px, `#timer-chip.urgent` animation none); moving style.css's copy to the end would flip who wins. Leave both in style.css (or move them together to a notch css placed right after style.css in main.ts, never into a tab css).
- Same trap likely for any tab whose name just matches a selector: for each candidate tab, first confirm it is a real `data-view` / tab class, then grep ALL css for the same selectors (repomix `pack_codebase` on `desktop/src` with `**/*.css`, then `grep_repomix_output`; its output file sits outside the allowed folder, so grep it, do not copy it).
- FOUND `scripts/tidy5_move_css.py` (written by another session, not logged here). It moves only class-only rules (no `#id` in the selector) of ONE tab to the TOP of its tab css, same order, with a verify step; undo before commit = `git restore desktop/src`. Claude has no shell on the PC, so it only dry-ran it on a sandbox copy: `clipboard` = 23 rules / 2.5 KB would move (14 shared rules stay), `recognition` = 41 rules / 5.6 KB (18 stay). Chat / music are not in its TABS table yet. Small on purpose: the `#island[data-view=...]` and theme-list rules stay.
- CHECK after running it on clipboard: its report compares property NAMES, so it misses shorthand resets. The moved base `.clipboard-item { background: ... }` would load AFTER the shared gradient rule `.recognition-scan-card, .recognition-history-row, .clipboard-item, ... { background-image: linear-gradient(...) }` (style.css ~4646) and wipe that gradient at equal specificity (same idea for `.clipboard-drop-card` / `.drop-card`). Look at the Clipboard list rows and drop card (floating + attached, 2 themes); if the soft top highlight is gone, put `background-image` back at the end of clipboard.css, or leave those rules in style.css.
- DONE by the user (2026-11-20, all looked good): `tidy5_move_css.py clipboard` and `recognition` applied + committed. CAVEAT: style.css has a PRE-EXISTING corruption (two selector-less `background:#000 ...}` fragments just before the rule "Music player stays transparent", ~line 3790 at that time). The old parser lost track there and silently skipped everything below it, so those two runs only moved rules ABOVE that point (the ~20 late `.clipboard-*` / `.recognition-*` rules of "Redesign v4" are still in style.css). Claude patched the parser in `scripts/tidy5_move_css.py` (stray `}` is ignored). In browsers the junk also makes the next rule's selector list invalid, so that one rule (Music `.card` transparency) is ignored today; NOT fixed (fixing would change the look), decide later.
- NEW `scripts/tidy5_remove_dead_music.py` (Claude, tested only on a sandbox copy): the old Music player's `.m-*` classes are created by NO .ts / .html file (the tab uses `lm-*`), so ~300 rules + 6 `@keyframes m-*` (~40 KB of 174 KB) in style.css can never match. The script re-proves that on your files, removes only fully dead rules, keeps mixed ones (3), shows a report first. Deleting unmatched rules cannot change the look.
- NEXT (user): `python scripts\tidy5_remove_dead_music.py` (dry run) -> `--apply` -> `cd desktop; npx tsc --noEmit` -> check.ps1 -> look at Music (play, lyrics open, theme change, floating + attached) -> commit `Tidy 5: remove dead old-Music css`. Afterwards: `.m-*` is also still in apple.css / home.css etc. (the script lists them), and the late clipboard / recognition rules can be moved with the fixed parser (check the gradient caveat again). Nothing else in style.css has been changed by Claude.

### Tidy 5 continued (Houman, 2026-11-20; continues Lyrr's block above)
- Checked (read-only, files changed: HANDOFF.md only): `scripts/tidy5_move_css.py` and `scripts/tidy5_remove_dead_music.py` exist; `style.css` is still 181670 bytes (modified 2026-11-20 10:12) = dead-music script NOT applied yet (it would drop ~40 KB). Houman has no shell on the PC, so nothing else can be moved safely by hand.
- DONE (user ran it, 2026-11-20): `tidy5_remove_dead_music.py --apply`: style.css 174 KB -> 134 KB (305 blocks removed, VERIFY OK), tsc 0 errors, check.ps1 87 passed / 0 failed, COMMITTED 73d7009 `Tidy 5: remove dead old-Music css`. Do not repeat. Left on purpose: 3 mixed rules (still mention `.m-art/.m-lyrics/.m-main`), and dead `.m-*` names in apple.css (12), home.css (3), perf.css (2), peek.css (2).
- CHECKED (Houman, read-only, dry runs `--list` pasted by the user): clipboard = 13 rules / 1.1 KB, recognition = 18 rules / 1.9 KB would move. No cascade conflict: the shared rules that stay in style.css are either BEFORE the moved ones or use `#island[...]` (higher specificity), apple.css / other css share nothing, the gradient caveat does not apply (no moved base `.clipboard-item {}`).
- DONE (user ran it, 2026-11-20): late clipboard (13 rules) + recognition (18 rules) moved with the patched script (new block sits right after the first-pass block via `INSERT_BEFORE`), style.css 134 -> 131 KB, tsc 0 errors, check.ps1 87 / 0, looked good, COMMITTED b4eebe3 `Tidy 5: late clipboard/recognition rules`. Do not repeat.
- SCOUTED chat (Houman, files changed: `scripts/tidy5_move_css.py` = `chat` added to TABS, target `tabs/chat/chatExtra.css`, block goes at its TOP = before the part moved from home.css, which is the right original order): sandbox dry run = 31 rules / 3.7 KB (class-only `.chat-*` rules, early v-layers ~1334-1633 + late ~3488-3556, plus `@keyframes chatOrbit`) would move, 33 shared rules stay (all `#island...` = higher specificity, safe). No same-selector class-only chat rule in apple.css / home.css; only `.chat-quick-row {gap:6px}` in chatExtra.css itself, and that native rule stays after the block, so it still wins. Not yet checked on the real tree: tokens / controls / gameHud / mochiSlot / onePiece / searchDeck css (the real dry run's "Review these" list covers them).
- DONE (user ran it, 2026-11-20): chat rules (31 rules / 3.7 KB incl. `@keyframes chatOrbit`) moved to the TOP of `tabs/chat/chatExtra.css`, COMMITTED `Tidy 5: chat rules`. Do not repeat. Class-only tab rules are now ALL moved (clipboard, recognition, chat).
- NEXT (user): dead `.m-*` leftovers, 4 files. Houman extended `scripts/tidy5_remove_dead_music.py` (new `--file <path under desktop/src>` option, `:is() / :where() / :not() / :has()` guard), COMMITTED as 98d44c0 (named "Tidy 5: dead old-Music css in other files" but it holds ONLY the script + HANDOFF change: 2 files, the css was NOT touched, the user ran the dry runs only). Real dry runs match the sandbox: apple.css 39 blocks / 4.7 KB, home.css 3 / 0.5 KB, perf.css 1 / 0.1 KB, peek.css 1 / 0.1 KB. STILL TO DO: the same four commands with `--apply`, tsc, check.ps1, look at Music (frost / clear / glass, floating + attached), commit `Tidy 5: remove dead old-Music css from apple/home/perf/peek`.

## Open items for the user (nothing for Claude to write)
- Delete by hand if still there (no delete tool): `scripts\debug_wa_send.py`, `docs\_PROJECT_MAP_features_section_DRAFT.md`, `_removed\` (incl. `p9_home.ts`), `pytest_failures*.txt`, `pytest_results.txt`, `wa_debug.txt`; `git worktree remove ..\Lyra-before --force` if that worktree still exists.
- Never built or run (check when convenient): `cargo check` for the island window click fix (`src-tauri/src/island.rs` poll thread: click window buttons under the island area, drag a slider outside the island, drop a file on Clipboard) and for the wake-gesture removal (hold-to-wake with Auto-hide on; `python -m pytest engine/tests/desktop/test_autohide.py`).
- `npm run tauri:dev` failed only because `link.exe` (MSVC Build Tools) is not installed on this PC; install it before the Settings page look can be checked in the real app.
- Check word-by-word lyrics in the island after installing `cryptography` in `engine\venv` (also in the venv used by `scripts\build_backend.ps1`).
- Not checked (Chill's in-tab strip): Browser phone card (580 + 60 px) may cut the dock; lyraStatus.ts CSS per tab (Camera / Record / Watch / Browser / Recognition); a Browser page / Watch player under the strip. Open question: do the timer / music / record side islands want a strip?
- Not checked (white Settings theme): fixed dark colours in settings-mac.css, settings.css, appsPanel.css, gameList.css, mochiMoods.css, lookPreview.css, setupWizard.css.
- Not run, still on the writing side: `POST /screen/analyze` fix (`bridge/routes_screen.py`, test `tests/bridge/test_routes_screen.py`); the user's `scripts\check.ps1` run passed after the commit, so this is covered if that run included it.

## Next jobs (only on the user's go)
1. Tidy 5: move tab blocks out of `windows/island/styles/style.css` into their tab css, one tab per commit, tsc + a look at every tab. CASCADE RULE below.
2. Tidy 6 rest: trim CHANGES.md / MOVES.md. `scripts\trim_changes.ps1` is WRITTEN (not run): dry run, then `-Apply` moves all but the newest 30 CHANGES.md entries to `docs/archive/CHANGES_old.md`. MOVES.md is a lookup table (old -> new paths): leave it whole.
3. Optional: rename `test_p1_*..test_p8_*` test files and symbols (`registerP2`, `P2Kit`, `p0KeyStatus`); page ids / setting keys like `p2_dictation` must NOT change (saved data).

## Conflict watch
- Nobody edits `shared/mascot/mochiBot.ts` / `characters.ts` without re-reading them (mood hooks by FlIpPy).
- `island/island.ts`, `islandGeometry.ts`, `styles/style.css`: re-read right before editing.
- Tidy 4 facts that tests rely on (never weaken, retarget in the same slice): `test_autohide.py` reads island.ts + islandPointer.ts + `settings/pages/lookPage.ts` + `pages/backup.ts`; `test_p4_design_files.py` needs exactly 2 `// >>> phase-4 begin ... // <<< phase-4 end` blocks in `settings/main.ts`; `tests/core/test_hotkeys.py` reads `ui_events.py` for `OPEN_VIEWS`; `tests/bridge/test_add_feedback.py` patches `engine.bridge.ui_events._push_event`. In `ui_bridge.py` the `api_*` `register` blocks must stay AFTER the Handler class.

## Goal
Lyra: Windows desktop AI assistant (Dynamic-Island style notch, voice, local tools). Two programs over HTTP on `127.0.0.1:8765`: `engine/` (Python backend) and `desktop/` (Tauri + Vite/TypeScript UI).

## Tech / setup
- Dev: `python -m engine.core.main` from repo root, then `npm run tauri:dev` in `desktop/`
- Build: `scripts\build_exe.ps1` / `scripts\build_backend.ps1`
- Checks: `cd desktop; npx tsc --noEmit`, then from the repo root `powershell -ExecutionPolicy Bypass -File scripts\check.ps1` (flags: `-Fast` tsc only, `-Only <text>`, `-SkipTsc`; log in `check_results.txt`; `test_obs_recording` can flake once under load)
- User data: `%APPDATA%\Lyra`. Docs: README.md, PROJECT_MAP.md, docs/CHANGES.md (newest on top), docs/MOVES.md (old -> new paths)

## Rules that are easy to break
- Python package imports (`from engine.core import config`); run with `-m` from repo root. The engine loads many modules BY STRING NAME (actions/__init__.py, command_pipeline.py, game_mode.py `_MODULE_PATHS`, brain/agent.py, `hiddenimports` in engine/lyra-backend.spec): a new module imported lazily must be added there.
- Tests one file per process: `python -m pytest engine/tests/core/test_x.py`. Never weaken an assertion.
- Some files are CRLF (Rust, a few TS/Python): keep each file's own endings.
- Keep window labels and HTML file names (vite.config.ts, tauri.conf.json, capabilities).
- CASCADE RULE (CSS): main.ts imports styles/*.css FIRST, tab css loads AFTER (island.ts -> views.ts). A block moved out of a styles file now loads later: safe only if no other file has the same selector at the same specificity; put a moved block at the TOP of an existing tab css. Rules inside shared theme lists (`#island[data-theme] ...`, `.no-rounded-surfaces ...`, the attached `[data-view="todo"]` list) are order-dependent: NOT moved on purpose.
- Git: commit per chunk with `git add -A` then `git commit -m "..."` (plain `commit -am` skips new / moved files). Undo (`git restore .` + delete new folders) works only BEFORE a commit. Tag `builds-clean` = the clean start.

## Decisions / gotchas
- Island tabs live in `desktop/src/windows/island/tabs/<tab>/` (own ts, css, `<tab>Config.ts` sizes via `tabs/tabSizes.ts`, and `settings/` for Apps / Record / Mochi). Engine features live in `engine/features/<folder>/`.
- Settings animations are all frozen by `settings/settings-still.css` (imported last in main.ts): delete that import = all back, or add exceptions in its "Brought back" block (undo toast + switches are already back). Island preview iframe is not affected.
- Volume events do NOT show the in-tab strip on the Sounds tab (`islandHud.ts onSoundsTab()`): do not remove it.
- Sounds / Translate / Watch / Controls are always tabs (`optionalTabs` ignored). Settings Home page was deleted: do not re-add.
- Wake gesture "Instant" is deleted everywhere (old `wakeMode` values still load, ignored).
- Dead CSS still there on purpose (shared theme lists): `.vol-*` leftovers are gone; `--surface-widget*` tokens stay (`button.hx-card`).

---

## Done log
(One line per finished task. Newest at top. Older entries are condensed on purpose; details in docs/CHANGES.md.)
- 2026-11-20 Claude (user: "now all good I did commit so go do next"): PROJECT_MAP.md `engine/bridge/` section rewritten (facade + `settings_bundle`, `ui_events`, `http_base`, nine `routes_*`, `bridge_boot` rows); HANDOFF.md cut from ~55 KB to this short version (Tidy 6, first half). Docs only, no code touched. Do not repeat.
- 2026-11-20 User: Tidy 3 + 4 (island, settings, wizard, bridge split) verified (tsc 0 errors, check.ps1 green) and COMMITTED. Includes `POST /screen/analyze` fix. Do not repeat.
- 2026-11-19 Many accounts: Tidy 3 (island.ts 167 -> 108 KB, 8 slices `island*.ts`), Tidy 4 A1-A9 (settings/main.ts -> pages/ + shell.ts + stores), B1-B5 (setupWizard.ts 760 -> 209 lines, `wizard/*`), C1-C5 (ui_bridge.py 86 KB -> ~12 KB facade + `routes_*`). Do not repeat.
- 2026-11-18 Tidy 2: `settings/panels/p0..p9_*` -> readable names, `engine/bridge/api_p0..p9` -> `api_keys / api_voice_engine / api_dictation / api_dictation_stats / api_notetaker / api_updates / api_settings_extras`. Tidy 1: `scripts/check.ps1` + `.gitignore`; `cryptography` installed in engine venv.
- 2026-11-18 Phase 3 (engine/features split into 21 folders, proven clean), the 8 old failing test files fixed (incl. a real `updater.py` download bug and `scripts/probe_word_lyrics.py` recreated), Phase 3b (Apps / Record / Mochi settings panels beside their tab), Phase 2 (b) all 19 tab configs, tab ORDER -> `views/dock.ts TAB_ORDER`, dead CSS cleanup, lyric pill 720. All tested and committed.
- 2026-11-18 Phase 2 (a) tab css into `tabs/<tab>/` (52b7d06); Phase 1 all 19 tabs into `tabs/<tab>/`; island window clicks fix + wake gesture removal (not built yet, see Open items).
- 2026-11-17 Settings white theme, Mochi mood layer (9 characters), Live Activities page rebuilt, Controls tab rewritten, in-tab strip for all activities (waiting for the user's checks above), pointer dodge fixes, Translate side by side, Look Shape / Material previews.
- 2026-11-16 and earlier: notifications fixes, word-by-word island lyrics, auto-hide pointer dodge, Settings live island preview, HANDOFF.md + account board created; Phase 7 PROJECT_MAP refresh, Phase 6 dead settings removed, Phase 2 settings cleanup, idle CPU / RAM + faster start.

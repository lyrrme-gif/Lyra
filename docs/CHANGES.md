
# "Install X" when winget has no such package: Lyra finds the project's own installer (claude 2026-11-28)

User: "install riff" (a music player that is not in winget) ended in a dead end: the model guessed a winget id, the person clicked Allow, and winget failed. The user does not want Lyra to install anything on her own, only to handle this case herself.
- `engine/actions/terminal.py`: `winget_has_package(id)` (read-only `winget show`; True / False / None when it cannot say), `_WINGET_NO_MATCH`, plain message "winget has no package with that id." and a `no_winget_package` flag in `_finish`.
- NEW `engine/actions/installer_fallback.py`: `find_installer(app)` (web search -> a github.com repo whose name matches the app -> GitHub API `releases/latest` -> the Windows `.exe` / `.msi` asset) and `download_command(info)` = ONE PowerShell command that downloads the file into Downloads and then shows it in Explorer. It never starts the installer (the person double-clicks it). The link comes from GitHub's release list, never from the model.
- `engine/brain/agent.py`: `_winget_fallback(step)` (next to `_terminal_level`) + a branch in the step loop after the first `_terminal_precheck`: a `run_program` `winget install --id X` whose id winget does not know is REPLACED by a `run_terminal` download step (normal precheck + approval card, so the person sees the exact link and command; level is always "ask", never "blocked"). Nothing found = no card, a spoken line "winget doesn't have X, and I couldn't find an installer I can safely download for it." Any error = the install is asked for as before. Blocklist, planner prompt and MAX_ROUNDS are unchanged.
- Follow-up, same day (user screenshot: "install riff" still showed a card for `winget install riff` and failed with code 1): the model writes the plain `run_terminal` line with an app NAME, not a `run_program` with `--id`, so the first version never fired. `agent.py` `_winget_fallback` now also takes a `run_terminal` line of the exact shape `winget install [--id] [-e] <name|"name"> [-e]` (anything with `&&`, `;`, `|` or other flags is left alone), the step-loop branch runs for `run_terminal` too; `terminal.py` new `winget_has_name(name)` (read-only `winget show <name>`; False only on "No package found", several matches = None = go on as before). +2 tests in `test_terminal.py`, +3 in `test_agent_terminal.py`; the 3 files = 286 passed.
- Tests: `engine/tests/actions/test_terminal.py` (+6), NEW `engine/tests/actions/test_installer_fallback.py` (26), `engine/tests/brain/test_agent_terminal.py` (+8: `_winget_fallback` cases + 3 agent-loop cases). Checked 2026-11-28: those three files = 281 passed. NOT seen by hand (test 10 in HANDOFF).
- If broken: delete the `_winget_fallback` branch in the step loop of `agent.py` (the install is then asked for as before); the new module and `winget_has_package` can stay unused.

# Closing search results goes back to the Chat tab (claude 2026-11-28)

User: after a search from the Chat tab, closing the results folded the island to the small pill instead of returning to the Chat tab ("fix for every case").
- Cause: the X (`tabs/chat/chat.ts` `closeBtn`) always fired `lyra-collapse` -> `Island.collapse()`, and Esc (`island.ts` keydown) collapsed too, results or not.
- `windows/island/island.ts`: new `backToChat()` = `dismissSearchResults(false)` + `armChatAutoClose()` + `animateGeometry(false)` (the tall results panel shrinks to the Chat tab's size, the view stays "prompt"); new `lyra:search-back` listener calls it; Esc with a deck open on the Chat tab calls it (a second Esc folds the island as before).
- `tabs/chat/chat.ts`: the X fires `lyra:search-back` while `State.searchResult` is set, else `lyra-collapse` as before.
- Left as they were on purpose (they leave the tab or the island): click outside the island, a result link opened in the browser (`lyra:search-link-clicked`), a result opened by voice (`search_dismiss`), the idle auto-close, YouTube picks (`lyra:browse-url` / `lyra:watch-video`, they switch tab).
- Checked: `npx tsc --noEmit` = only the old `coverTilt.ts(88)` error. NOT seen by hand (test 9 in HANDOFF).
- If broken: `git restore` the two files (old X = always `lyra-collapse`; old Esc = `this.collapse("Escape key")`).

# Chat tab: one Mochi only while the voice strip shows (claude 2026-11-28)

User screenshot: with Lyra's voice strip on top of the Chat tab there were TWO Mochis (the small one in the strip, top-left, and the big one in the chat's left gutter).
- `windows/island/lyraStatus.ts`: the strip draws no Mochi on the Chat tab (`data-view="prompt"`), exactly like the Translate tab already did: new CSS rules (`.ls-mochi{display:none}` + `padding-left:20px` for `[data-view="prompt"].lyra-voice-tab`), new `onChatTab()`, and `mochiWanted()` is false there (so it is not even created / aimed). The gutter Mochi (`tabs/chat/chat.ts`) stays. Compact notch and every other tab are unchanged.
- Same day, user: "remove that Lyra with the green dot at the top". `tabs/chat/chat.ts` `renderExtra()` no longer adds the `.cx-name` chip (the "● Lyra" name above the conversation); the `.cx-name` / `.cx-name-dot` CSS in `approvalCard.css` is now unused. The approval card's own "● Lyra needs permission" header is a different element and stays. Restore: put back `if (big) extra.append(h("div", { class: "cx-name" }, h("i", { class: "cx-name-dot" }), h("span", { text: "Lyra" })));` before `extra.append(list);`. tsc = only the old coverTilt error; NOT seen by hand.
- Checked: `npx tsc --noEmit` = only the old `coverTilt.ts(88)` error. NOT seen by hand (test 8 in HANDOFF).
- If broken: `git restore` `lyraStatus.ts` (or remove `&& !this.onChatTab()` in `mochiWanted()`).

# Cut cards fixed, "install roblox" opens the app, Install folder picker (claude 2026-11-28)

User screenshots of the new cards: (A) approval + Done cards were cut, (B) "install roblox" when already installed did nothing, (C) wanted the Install folder to look like Settings > Recordings.
- A, `tabs/chat/approvalCard.css`, `terminalCard.css`, `chat.ts`: the cards got a height budget (body padding 8/12, gaps 6, card padding 8, approval buttons 36 px, approval command max 3 lines = 71 px, terminal command 2 lines = 44 px, close button 22 px, `safe center`). The `trNote` line (it repeated the "now" line) is gone from `chat.ts` and its CSS.
- B, `engine/actions/terminal.py`: new `find_launcher`, `_after_install`, `_open_path`, `_program_folder`, `_finish(extra=)`. After `winget install` ends and "Run the setup" is on: already installed (exit 0x8A15002B) = open its Start Menu shortcut, else its folder; fresh install with `--location` = open that folder if it exists. 20 tests at the end of `engine/tests/actions/test_terminal.py`.
- C: `engine/features/recording/screen_record.py` `pick_folder(description="", start="")` (optional, defaults unchanged); new `POST /settings/terminal-folder` in `engine/bridge/routes_settings.py` (opens the Windows folder window, checks the pick with `terminal.install_dir_problem`, does NOT save: returns `{ok, picked, path, error}`); `desktop/src/windows/settings/accessCards.ts`: the Install folder text box is now path text + "Change folder…" + "Use default" (like Recordings > Save location); the page saves `terminal_install_dir` through `prefs.set`.
- Checked: `test_terminal.py` + `engine/tests/bridge` = 248 passed; `npx tsc --noEmit` = only the old `coverTilt.ts(88)` error. The new route has no test (the picker opens a real Windows dialog). NOT seen by hand (tests 1, 1b, 1c, 3, 5 in HANDOFF).
- If broken: `git restore` the files above (old Install folder = `<input type=text>` with a `change` handler that validated `^[A-Za-z]:[\\/]` and saved `terminal_install_dir`).

# Approval + live terminal card restyle, from a screen recording (claude 2026-11-28)

User sent a screen recording (a "Coucou" notch app: warm "needs permission" card, Deny / Allow / Always pills, a step list with the current step highlighted) and asked to take a bit of inspiration for how commands are shown step by step and for the Allow card. Look only: no engine, protocol or key change.
- `tabs/chat/chat.ts`: approval header is now "● Lyra  needs permission" (`.ap-dot`, bold name, muted `.ap-sub`; was "Lyra wants to run a command"). Buttons are Deny | Allow | Always (Allow in the middle; "Always" has the title "Always allow this command (until Lyra restarts)"); N / Y keys and the answers (`deny` / `allow` / `always`) are unchanged. Terminal card: new `.tr-now` line between the command and the output = the newest non-empty output line, prefixed "›" while running, "✓" when done, "✕" when failed (fallback "Starting…" / "Finished" / "Stopped"); `.tr-card` gets `ph-running|done|failed`.
- `tabs/chat/approvalCard.css`: amber radial glow on `.ap-card` (light from the lower right), pill buttons (`border-radius: 999px`, the middle one is `flex-grow: 1.4`), `.ap-cmd` is a chip as wide as its command (`align-self: flex-start`, still 3 lines with "...").
- `tabs/chat/terminalCard.css`: `.tr-now` (one line, ellipsis, amber / green / red text), older output dimmer (`opacity .6`), card glow amber while running, green when done, red when failed.
- Not done on purpose: no orange "!" badge on Mochi (the user removed it earlier), no per-step list (the engine sends raw output lines, not steps; a real step list needs a protocol change in `push_terminal_run`).
- Known old clash: `.tr-head` is also a class in `translate.css`; new rules here are scoped under `.chat-card`.
- Checked: `npx tsc --noEmit` = only the old `coverTilt.ts(88)` error. NOT seen by hand (tests 3 and 5 in HANDOFF).
- If broken: `git restore` the three files above.

# Chat panel: no glow, eyes follow, cards stay inside the panel, more cases (claude 2026-11-28)

User (2 screenshots): remove the green glow; why do Mochi's eyes not follow?; with the "Done" terminal card up the chat bar sat ON TOP of the card's command / output and the old chats still had the old purple / grey bubbles; "be creative, think of every search / chat case, make it better".
- `tabs/chat/approvalCard.css`: the green glow rule is gone (the island's own background shows). The new look (name chip, dark question pill, plain answer, round send button) now applies to every `.card-on` state, not only `.chat-big`. While a card is up the old chats shrink to the LAST exchange (question + one line of answer, no chip). `.ap-card` is `flex: 1 1 0` + `overflow: hidden` so it can never push the bar; `.ap-cmd` = 3 lines with "..." (line clamp). Answers: `overflow-wrap: anywhere`, selectable. Empty panel (`.cx-none`): the hint + the four quick starters ("Search the web", "Open an app", "Set a timer", "What's playing?"), which the old resting pill hid.
- `tabs/chat/terminalCard.css`: `.tr-card` is `flex: 1 1 0` + `overflow: hidden` + `align-items: stretch`, `.tr-main` lost `height: 100%` (that is what made the card overflow its box); the output box takes what is left and now SCROLLS (thin bar); command = 2 lines with "...", note = 2 lines with "..." (`.tr-note[hidden]` still hides it).
- `tabs/chat/chat.ts`: (1) eyes: the Chat panel's Mochi follows the cursor like the notch Mochi (the `cursor` event + `gazeToward`, re-aimed every 400 ms, eyes centred in game mode); it had no `look()` call at all. (2) `pending`: a question typed here shows at once as a pill + three dots under the list until her answer (or a search) arrives; dropped 2.5 s after she stopped working if nothing came. (3) Mochi uses `think` while a typed question is being answered. (4) the box was disabled while she worked and lost the keyboard: it is focused again when she is done (only if the island still has focus). (5) placeholder "Lyra is thinking…" while she works. (6) full question as `title` (tooltip) on the pill. (7) a click that ends a text selection no longer moves the focus into the box (copying her answer works).
- Checked: `npx tsc --noEmit` = only the old `coverTilt.ts(88)` error. NOT seen by hand (tests 3, 5, 5b, 8 in HANDOFF).
- If broken: `git restore` the three files above (the glow was the last rule of approvalCard.css: `radial-gradient(ellipse 62% 78% at 42% 56%, ...)` on `.chat-body`).

# Chat tab = the Mochi tab's size (claude 2026-11-28)

User (screenshot #2, "cool but not exactly"): give the Chat tab the same size as the Mochi tab and the same background as the screenshot.
- `windows/island/islandGeometry.ts` `sizeBase()` prompt block: plain Chat (empty or with a conversation) = 580 x 268, r 36 (the Mochi / Home tab's size, same numbers as `homeSized()`); was 600 x 360. Approval / live terminal card = 580 x 360, r 36 (width + corner like the Mochi tab; still 360 high, the command + 3 buttons do not fit 268). The search deck keeps `EXPANDED_W` x `deckHeight`.
- `tabs/chat/approvalCard.css` (end): the old soft glow was replaced by a stronger teal-green glow (removed again the same day, see the entry above).
- Checked: `npx tsc --noEmit` = only the old `coverTilt.ts(88)` error. NOT seen by hand (test 5b).
- If broken: `git restore` the two files above (old size 600 x 360, old glow `radial-gradient(ellipse 62% 78% at 42% 56%, rgba(40,200,140,.26), transparent 72%)` on `.chat-card.card-on.chat-big .chat-body`).

# Chat tab: bar at the bottom, Mochi on the left, voice strip on top, no fold (claude 2026-11-28)

User: not like that: the chat bar belongs at the BOTTOM, Mochi on the LEFT, and when he talks the sound wave shows at the TOP of the tab like on all tabs (the island expands for it) and the Chat tab must not close.
- `tabs/chat/chat.ts`: the Mochi host is now the first child of `.chat-body` (a left gutter, always while the panel is up: `idle` in the plain chat, `focus` / `happy` / `sad` with the cards) instead of living inside each card; `ap-card` lost its Mochi.
- `tabs/chat/approvalCard.css`: `.chat-body` left padding 112 px; CSS `order`: conversation, then the card, then the chat bar last (bottom); `.ap-mochi` is absolutely placed in the gutter (hidden unless `card-on`).
- `windows/island/islandVoice.ts` `onTypedCommand`: no more `collapse("Typed command")` / `keepCompact`: a typed command keeps the Chat tab open and Lyra's strip (Thinking, then the wave) shows at its top, like a spoken turn (`voiceInTab`, island +60 px). Spoken turns already kept the tab (`setListening`).
- `windows/island/island.ts` `chatBusy()`: also busy while `lyraThinking`, `typedHold`, `typedTurn`, an approval or a terminal card is open, so the 8 s idle fold cannot close the tab in the middle of a turn.
- Checked: `npx tsc --noEmit` = only the old `coverTilt.ts(88)` error. NOT seen by hand (test 5b / 8 in HANDOFF).
- If broken: `git restore` the files above (the typed fold = the removed `i.collapse("Typed command")`).
- Look pass (reference screenshot): `chat.ts` adds a "Lyra" name chip (`.cx-name`) above the list and the placeholder "Continue…" once there is a conversation; `approvalCard.css` (end): his question = small dark right pill, Lyra's answer = plain text, send button always visible, soft green radial glow behind (`.chat-big`).
- Bar corners: `approvalCard.css` first block now has `border-radius: 22px !important` (the resting-pill rule in `chatExtra.css` forced `border-radius: 0 !important` on every `.cx-small` bar, so the bar at the bottom of the big panel had square corners). Not seen by hand; tsc not run for this CSS-only step.

# The Chat tab is always the big conversation panel (claude 2026-11-28)

User (screenshot of the resting pill): opening the Chat tab must show the BIG panel (600 x 360) with the old chats, even with no command.
- `tabs/chat/chat.ts`: `convo` now lives for the whole run (memory only; `lastConvo`, `resetSession` emptying and the double-click open / close are gone); answers that arrive while Chat is closed are added too; opening the tab (or closing a search deck) always shows the conversation (`wasOpen`, `big`); classes `card-on` (pill on top) + `chat-big` (conversation fills the room); empty = a hint line (`.cx-hint`); `chat-small` is never set; `MAX_TURNS` 6 -> 12. `typedWaiting` removed (unused).
- `windows/island/islandGeometry.ts`: Chat with no search result = 600 x 360 (was the 420 x 54 pill, 460 x (54 + chatExtra) with a conversation).
- `tabs/chat/approvalCard.css`: `.chat-big` rules at the end (conversation takes the rest, no 84 px cap).
- Checked: `npx tsc --noEmit` = only the old `coverTilt.ts(88)` error. NOT seen by hand: open Chat -> 600 x 360 with the pill on top; ask something -> it folds, comes back with the answer in the list; close / reopen -> old chats still there; a search still opens its deck.
- If broken: `git restore` the three files above (the pill-only look = the old `chat-small` path).

# Terminal cards are part of the conversation, not overlays (claude 2026-11-28)

User correction: the cards must not cover the chat. The Chat tab becomes the big conversation panel (old chats still visible), and the approval question / live command output sit INSIDE it, Mochi on the left.
- `tabs/chat/chat.ts`: `.ap-card` and `.tr-card` are children of `.chat-body` (after `extra`); class `card-on` while either is up; the last conversation is restored at once (`lastConvo`), no double-click needed. `windows/island/islandGeometry.ts`: approval / terminalRun = 600 x 360 (was 600 x 300).
- `tabs/chat/approvalCard.css`: `.card-on` layout (pill on top, old chats max 84 px, the card takes the rest). `tabs/chat/terminalCard.css`: `.tr-card` is a normal flex child (same padding / radius / background as `.ap-card`); the old `position:absolute; inset:0; z-index:3` and the `.tr-on .chat-body, .tr-on .cx-close { visibility:hidden }` rule are gone.
- NOT seen by hand (tests 2 and 5 in HANDOFF): tsc not re-run for this CSS-only step.
- If broken: `git restore` the three files above (+ chat.ts).

# Terminal cards inside the big Chat tab + caption timeout (claude 2026-11-28)

User (3 screenshots): the approval card and the live terminal card should live in the Chat tab, which becomes big like its own tab, Mochi on the left; the "Done" card had no Mochi and clipped its command / note; the caption "X is already installed..." stayed on screen far too long with no voice.
- `windows/island/islandGeometry.ts`: `State.approval` and `State.terminalRun` both give the Chat tab 600 x 300 (`EXPANDED_W`, `EXPANDED_CORNER`) instead of the small 460 x 176 / 460 x 236 boxes; one size for both, so the island does not jump when the question turns into the live output.
- `tabs/chat/chat.ts`: the terminal card is a row (`.tr-main` column); ONE Mochi host is moved into whichever card is up (left side); emotes `focus` (waiting / running), `happy` (done), `sad` (failed). The `point` emote is no longer used (it drew the orange "!" on Mochi). New `EmoteName` import, `apMood`.
- `tabs/chat/approvalCard.css`: Mochi 96 px, 15 px title, command up to 4 lines (12.5 px), 38 px buttons. `tabs/chat/terminalCard.css`: row layout, command wraps (2 lines), output `pre-wrap`, note up to 2 lines.
- `windows/caption/main.ts` `show()`: the hide timer was 60 s and only a later "she finished speaking" state event shortened it; with no voice that event never comes. Now: not speaking = reading time (6-20 s by text length) + 2 s; speaking = the old behaviour (the state handler hides it 3 s after she finishes).
- Checked: `npx tsc --noEmit` = only the old `tabs/music/coverTilt.ts(88)` error. NOT seen by hand: say "install roblox" -> approval card in the big Chat tab with Mochi on the left and no "!"; Allow -> the live card, same size, Mochi on the left (happy when done); a silent reply's caption goes away after ~8-22 s.
- Not changed: the reply had no voice at all; that is a separate question (voice off for typed turns, or no TTS for terminal results): not investigated.
- If broken: `git restore` the files above.

# Terminal installs: install folder + setup window (claude 2026-11-28)

User: apps installed through Lyra's terminal access should go to a folder he picks, and launchers (Roblox) should run their own setup so the download actually finishes (winget `--silent` only left the bootstrapper behind).
- Settings (Features > Terminal access): `Install folder` (pref `terminal_install_dir`, "" = the program decides) and `Run the setup after downloading` (pref `terminal_setup_window`, default on). Files: `engine/core/settings_store.py` (defaults), `desktop/src/windows/settings/prefs.ts`, `accessCards.ts` (a bad path is outlined red and never saved).
- Engine: `engine/actions/terminal.py` `program_command` for `winget install`: adds `--location <folder>\<PackageId>` when a folder is set (never the folder itself), `--interactive` instead of `--silent` when the setup pref is on; `install_dir_problem()` re-checks the folder before every install (full drive path, no `..`, no odd characters, not inside the Windows folder); an `--interactive` run gets the longest timeout (900 s) because the person clicks through the installer. Uninstall / upgrade / read commands are unchanged (still silent, no folder). The approval card shows the exact argv, so the folder and `--interactive` are visible before the yes.
- Tests: `engine/tests/actions/test_terminal.py` (folder, setup window, bad folder, defaults); `engine/tests/brain/test_agent_terminal.py` one test now pins `terminal._install_options` so it does not read the real Settings.
- Checked: `test_terminal.py` + `test_agent_terminal.py` + `engine/tests/bridge` = 271 passed; `npx tsc --noEmit` = only the old `tabs/music/coverTilt.ts(88)` error.
- NOT tested by hand: Settings > Features > Terminal access: set `D:\Apps`, say "install roblox": the card shows `... --interactive ... --location "D:\Apps\Roblox.Roblox"`; the installer's setup window opens; some installers ignore `--location`.
- If broken: `git restore` the files above.

# Island approval card + live terminal card (claude 2026-11-28, several sessions)

User: terminal questions should be a real card in the island (Deny [N] / Always allow / Allow [Y], Lyra's look, Mochi on the left), and what a command prints should be visible live instead of one-line "Running... / Done / Failed" toasts.
- Engine: `core/permissions.py` (a quiet terminal question gets an `approval_id`; `pending_approval()`, `answer_approval(id, choice)`, `always_allowed(key)`, `forget_always_allowed()`; "Always allow" = this exact command (tool + whitespace-folded command), memory only, cleared when Lyra restarts, never for blocked commands), `bridge/ui_events.py` (`push_approval`, `push_approval_done`, `push_terminal_run`), `bridge/ui_bridge.py` (re-exports, `/approval` guarded), `bridge/routes_voice.py` (`GET /approval/pending`, `POST /approval/answer` {id, choice: allow|deny|always}; 400 bad input, 409 stale), `brain/agent.py` (passes the command + key; skips the question for an "always allowed" read-ask command; planner prompt `_SYSTEM`: install / update / download / uninstall are never "chat", the terminal action is emitted at once without asking "do you want me to...?").
- Terminal runs: `actions/terminal.py` streams a foreground run (`_LiveOutput`, spinner dropped, progress line replaces progress line, ~4 events a second, last 12 lines); winget code 2316632107 = "already installed / no newer version" is ok, not "Failed"; a successful winget install / uninstall / upgrade says "Installed / Removed / Updated <id>."
- Desktop: `shared/core/state.ts` (`State.approval`, `State.terminalRun`), `shared/lyra/client.ts` (routes `approval`, `approval_done`, `terminal_run`; replayed history is skipped; on connect it asks `GET /approval/pending`, so a question that was waiting before the app connected still shows its card), `windows/island/island.ts` (`onApproval` / `dismissApproval`, `onTerminalRun` / `dismissTerminalRun`; both keep the island open like the search deck; done auto-closes after ~4 s, running / failed stay until Close / Esc), `islandGeometry.ts` (approval 460x176, terminal 460x236), `tabs/chat/chat.ts` (both cards as overlays, keys N / Y), NEW `tabs/chat/approvalCard.css`, `tabs/chat/terminalCard.css`.
- Old toasts: the one-line Running / Done / Failed toasts are now only for runs with no live card (background runs); the "Waiting for your OK" toast is gone. Denied / blocked / off toasts stay.
- Tests: `engine/tests/actions/test_terminal.py` (5 changed, 3 added), `engine/tests/brain/test_agent_terminal.py` (last test now checks no toast + `permissions.pending_approval()`), plus the approval tests added earlier in `engine/tests/core/` and `engine/tests/bridge/`.
- Checked: `scripts\check.ps1 -SkipTsc` = 88 passed, 0 failed. `npx tsc --noEmit` = only the old `tabs/music/coverTilt.ts(88)` error (not part of this work). Note: running `engine/tests/bridge` and `engine/tests/core` together in ONE pytest session makes 3 tests in `core/test_content_keys.py` fail (they pass alone and in `check.ps1`, which runs file by file); not caused by this work, not fixed.
- NOT tested by hand: restart engine + desktop, ask "install roblox" / "show my storage": card shows, N / Y / buttons work, Always allow skips the question the second time (until a restart), Allow opens the live output card, done closes itself, Esc / X closes it; a typed or spoken yes / no still works and removes the card; restart ONLY the desktop while a question is waiting: the card shows again.
- Not fixed (seen): a bare "yes" after a prose question has no pending context and goes to chat; the follow-up merger turned "install roblox" into "install roblox install roblox" (`[trace] follow-up`).
- If broken: `git restore` the files above and remove the two new css files.

# Terminal questions are quiet: only the island shows them (claude 2026-11-28)

User tried "install roblox": Lyra wrote "You're asking to run this in the terminal: ... Are you sure, sir?" and "Please confirm: ..." and spoke it. Wanted: nothing said or written, the island shows the question (Waiting for your OK + the command).
- `engine/core/permissions.py`: `_QUIET_PROMPTS`; `_prompt_user_confirmation` does not `print_chat` / `speak` a question that starts with "run this in the terminal". Every other question is unchanged. The yes / no is still typed or spoken (the pending typed confirmation is queued as before).
- `engine/brain/agent.py`: for a terminal step the queued question returns `("", "handled")` instead of "Please confirm: ...".
- `engine/core/command_pipeline.py` (`_stage_agent`, ~line 492): `route == "handled"` with an empty reply now ends the turn silently (`return ""`); before, an empty reply fell through to the next stage.
- Tests: 3 new at the end of `engine/tests/brain/test_agent_terminal.py` (quiet question, other questions still spoken, agent returns `("", "handled")` and the island shows "Waiting for your OK"). NOT run by Claude (left to the user).
- NOT done: real Allow / Deny BUTTONS on the island (needs desktop code + an engine route). Today the island only shows the command; the answer is a typed or spoken yes / no.
- Seen but not fixed: the planner wrote `--id Roblox` (the real winget id is `Roblox.Roblox`), so that install may fail with "no package found" until it searches first.
- If broken: `git restore` the three files above and drop the 3 new tests.

# Terminal access v2: three permission levels, island display, structured winget tool (claude 2026-11-28)

User wanted: Level 1 read-only (storage, installed apps, system info) runs WITHOUT asking; Level 2 (install / uninstall, modify files, update software, run scripts) shows the exact command and waits for a yes; Level 3 (critical system files, security settings, antivirus, arbitrary admin commands) never runs; the island shows the permission decision and the steps; argument separation (program + args list, no shell string) for common jobs. Terminal access stays OFF by default and Lyra never elevates to admin.
- Level 1: `terminal.classify(command)` -> "blocked" / "read" / "ask" (read-only allowlist `_is_read_only`); `agent._terminal_level(step)`; for "read" `check_permission` is not called. Anything unknown or empty is "ask", never "read". `run_terminal` stays in `_ALWAYS_CONFIRM`.
- Level 3: the existing blocklist `blocked_reason()` in `engine/actions/terminal.py`, checked before anything else.
- Island (backend only, no desktop file changed): `terminal.announce(event, command, detail)` and `announce_refusal(command)` push `ui_events.push_activity("terminal", ...)` for waiting / running / done / failed / denied / blocked / off. `execute()` shows "Read-only, no question needed" or "Allowed by you". `agent._terminal_announce(step, ...)` is called from `route_and_run`. `permissions.py`: the typed pending confirmation keeps `context["deny_callback"]`, and a typed "no" calls it.
- Structured tool `run_program(program, args[])`, NO shell (`subprocess` with a list): only `winget`; `list` / `search` / `show` = level "read"; `install` / `uninstall` / `upgrade` = level "ask" and need a package id (we add `--id X -e --silent --accept-source-agreements --accept-package-agreements` ourselves); any other program, subcommand or flag, or control characters = "blocked" with a reason. `terminal.py`: `run(..., argv=None)`, `_finish()`, `PROGRAMS`, `program_command`, `program_display`, `classify_program`, `execute_program`. `terminal_tools.py` registers it ("CONFIRM"), `permissions.py` lists it in `_ALWAYS_CONFIRM`, `agent.py` has `_TERMINAL_TOOLS`, `_terminal_command(step)` and the planner prompt prefers it for winget jobs. `run_terminal` stays as the free-form fallback.
- Tests: `engine/tests/actions/test_terminal.py` (153), `engine/tests/brain/test_agent_terminal.py` (40). Docs: `PROJECT_MAP.md` rows for `terminal.py` and `terminal_tools.py`.
- Checked: `scripts\check.ps1 -Only terminal -SkipTsc` = 2 files passed, 0 failed. NOT run by Claude (left to the user): the full `check.ps1 -SkipTsc` (the files that ran before it was stopped were all ok) and `cd desktop; npx tsc --noEmit`.
- NOT tested by hand: a read-only request ("how much space is left?", "what apps are installed?") answers with no question; an install shows the exact winget line and waits (yes runs it, no runs nothing); the island shows Waiting / Running / Done and Denied by you / Not allowed; a typed "no" shows Denied on the island; a program other than winget is refused. Plus the v1 list below.
- If broken: `git restore` `engine/actions/terminal.py`, `engine/brain/agent.py`, `engine/core/permissions.py`, `engine/tools/terminal_tools.py`, `PROJECT_MAP.md`, and the two test files (the v1 state is the entry below).

# Terminal access: Lyra can run PowerShell commands, off by default (claude 2026-11-28)

User: Lyra should be able to run shell commands by voice or text ("delete X", "download Roblox"). New agent tool `run_terminal`.
- Safety: OFF until Settings > Features > "Terminal access" is switched on (backend pref `terminal_enabled`, default False). When on, EVERY command is shown word for word and needs a yes first (`run_terminal` is in `_ALWAYS_CONFIRM`). Disk-wipe style commands are refused outright by a blocklist in the action itself (not only in a prompt). Timeout (default 120 s), output cap, optional background mode for installs, every run goes to the activity log.
- Engine: `engine/actions/terminal.py` (policy, blocklist, runner; `execute()` is the entry point), `engine/tools/terminal_tools.py` (registers the tool; added to `ensure_registered_tools` in `tools/registry.py`), `engine/core/permissions.py` (1 line), `engine/brain/agent.py` (planner rule, `_describe` shows the exact command, `_terminal_precheck` answers "it is off" / "I won't run that" before asking anything), `engine/core/settings_store.py` (`_DEFAULTS` + `PREF_GROUPS["features"]`). `lyra-backend.spec` needed no change.
- UI: `desktop/src/windows/settings/accessCards.ts` (new `terminalCard`, shown on the Features page under the Screen guide card) and `prefs.ts` (`PREF_DEFAULTS.features.terminal_enabled: false`). Features have no on/off switches any more, so `shared/core/features.ts` was NOT touched; this is the one real switch on that page.
- Tests: `engine/tests/actions/test_terminal.py` (42), `engine/tests/brain/test_agent_terminal.py` (10). Docs: two rows in `PROJECT_MAP.md`.
- Checked: `npx tsc --noEmit` = only the old `coverTilt.ts` error; `scripts\check.ps1 -SkipTsc` = 88 passed, 0 failed.
- NOT tested by hand yet: Settings > Features > "Terminal access" switch saves and is still on after a restart; with it off, "delete X" gets a clear "terminal access is off" answer; with it on, Lyra shows the exact command and waits for a yes (and a no runs nothing); a wipe-style command ("format C:" and the like) is refused even after a yes.
- If broken: `git restore` the edited files named above and move the three new files (`terminal.py`, `terminal_tools.py`, the two test files) out of the project.

# Removed: activity glow, Dictionary, Snippets, Writing style, "Apply polished version" (claude 2026-11-28, four sessions)

User: "delete EVERYTHING of them". Files were moved to `_removed\` (not erased); everything else is edited in place.
- Glow: `shared/activityFx/` gone, the `UiExtras.glow` switch and the Live Activities "Glow" row gone, dead CSS (`.afx-host` / `.afx` / `.music-glow` rules in `style.css`, `timerLyra.css`, `notch.css`) removed. The cover colours of the music island (`--cv-glow-*`) are NOT glow and stay. `apple.css` keeps two harmless `:not(.afx-host):not(.music-glow)` parts so the glass rule keeps its specificity.
- Dictionary, Snippets, Writing style: Dictation page now has only Dictation + Statistics; engine routes `/p9/dictionary`, `/p9/snippets`, `/p2/styles` gone; `dictation_clean.py` is only the plain rule clean-up (`rule_cleanup(text)`, `cleanup(text)`), no styles, no AI clean-up; `dictation.py`, `dictation_text.py`, `stt_fix.py`, `stt.py`, `notetaker/transcribe.py`, `actions/quick.py`, `actions/help_cmd.py` no longer use dictionary words / replacements / snippets. Kept: speech re-check (`dictation_refine*`), contacts / apps / brands in `stt_fix`, the `hints` plumbing of `stt_engines`.
- "Apply polished version": `dictation._pending` / `_offer` / `apply_pending` / `dismiss_pending`, routes `/dictation/apply` + `/dictation/dismiss`, `push_dictation_polish`, `DICTATION_MAX_POLISH_CHARS` and the island toast kind "dictation" (`toast.ts`, `islandToasts.ts`, `client.ts`, `home.css`) removed.
- The unused setting `dictation_polish` ("Dictation clean-up") is removed too (`settings_store.py`, the voice command in `settings_voice.py`, `prefs.ts`; `test_secrets_hooks.py` now uses `dictation_refine` as its sample switch, `test_settings_voice.py` checks the command does nothing). Old stored keys (`p2_ai_cleanup`, `p2_app_styles`, `dictation_polish`, `extras.glow` ...) stay harmlessly in the user's settings file. `%APPDATA%\Lyra\dictionary.json` / `snippets.json` were looked for on the dev machine and did not exist (delete them if they exist on another PC).
- Checked: `npx tsc --noEmit` = only the old `coverTilt.ts` error; `scripts\check.ps1 -SkipTsc` = 85 of 86 files ok (`test_obs_recording` flaked once, passes alone). The whole `tests\voice` folder in ONE pytest process showed 21 false failures from an OLD isolation bug; fixed in `test_dictation_pipeline.py` (`Rig._mods` used the keys "stt_engines" / "dictation_stats") and `test_dictation_api.py` (restores `sys.modules` instead of popping, `_restore`): now 278 passed in one process.
- By hand: island in compact floating / attached, glass theme, cover-themed music, timer running, call toast (no glow expected); Settings > Dictation (two sections); dictate with Hold-to-talk (types, then the correction swaps the text); "type my email" is now just text.
- If broken: `git restore` the files (git status shows them) and move the files below back from `_removed\`.

# Settings re-arranged: new sidebar, every page grouped by topic (claude 2026-11-28, three sessions)

User: "every page + new sidebar order, options grouped by topic like the Music page". Rule kept everywhere: page ids and stored keys did NOT change, only cards, places and labels, so old links, backups, search and the island's "open Settings" jumps still work.
- Sidebar (`shell.ts` TABS + `NAV_GROUPS`): Island = Look, Music, Live Activities, Mochi | Assistant = AI, Voice, Dictation, Shortcuts | Tools = Features, Apps, Recording, Files | Lyra = General, Privacy & Memory, Advanced, About. The page "System" is now called "General" (id `system`); the "Privacy & Data" heading is gone (Files moved to Tools).
- Live Activities: already one card per activity; only the text "Sound switch in System" -> "in General" (`livePage.ts`).
- Voice (`pages/voicePage.ts`, `panels/voiceEngine.ts`, `panels/contentKeys.ts`): Devices | Talking to Lyra | Lyra's voice | Piper | Speech recognition (Whisper) | Speech model (Parakeet, was titled "Voice engine").
- AI (`pages/aiPage.ts`, `registry.ts`): LLM provider | Ollama | Fallback | "Replies & memory" (reply style + turns + idle reset, was two cards; registry label "Chat memory" renamed) | Search & content keys.
- Features (`pages/featuresPage.ts`): screen guide | Smart heads-ups | When to alert | Game mode | tour button last.
- General (`pages/systemPage.ts`, new `startupCard`): Startup | Appearance | Sound | Performance | Backup. The Backup card is only here now.
- Privacy (`main.ts`, `pages/privacyPage.ts`): Your data | Memory | Confirmations | Activity log | Screen access (`privacyCards` now returns [Your data, Confirmations]; the duplicate backup card is gone from this page).
- Look (`pages/lookPage.ts`): "Island behaviour" split into Opening & hiding (auto-close, small island hides after, auto-hide, pointer dodge) | Screen (island lives on) | Chat (keep chat after reconnect). `islandCard` is now `islandCards` and returns an array.
- Recording and Files were already one topic per card (OBS, Quality, Save location, Your recordings / one Files card): not changed.
- Checked: `npx tsc --noEmit` = only the old `coverTilt.ts` error (after every step, last after the Look split); `scripts\check.ps1 -SkipTsc` = 87 passed, 0 failed (run after Voice..Privacy; after the Look split only `-Only autohide`, 28 passed). NOT visually tested: open every Settings page and look at the card order, check that search still finds the rows, that "changed" dots + Reset this page work, and that each row still saves. Back = `git restore` the files named above.

# Settings: new Music page, sidebar regrouped (claude 2026-11-28)

All the music settings now live on their own page, Settings > Music (second entry of the "Island" group), instead of being spread over the Now Playing and Song recognition cards of Live Activities. Same labels, same stored keys, same defaults; only the page moved, plus one new row. Page `windows/settings/pages/musicPage.ts` `musicCards(musicPrefs)`: card "Player" (NEW row "Music player colours" = extras `musicTheme`, Album cover / Island theme, before it was only a click on the cover in the player; "Hide while music plays" = `hideCompact`), card "Lyrics" ("Lyrics on the small island" = `lyricWords`, "Lyrics in the player" = `lyricFill`, "Word-by-word for every song" = `lyricEstimate`), card "Song recognition" ("Recognition mode" = backend pref `music_recognition_mode`). Now Playing and Song recognition on / off + Test stay on Live Activities > "Show on the notch". Changed: `pages/livePage.ts` (music + recognition rows and helpers removed; `liveCards(notify, feat, stage)` has no `music` parameter now), `registry.ts` (those 5 specs -> page "music", cards "Player" / "Lyrics" / "Song recognition"), `main.ts` (import, `music` panel, `liveCards(notifyPrefs, featurePrefs, liveStage)`), `shell.ts` (TABS + `NAV_GROUPS` + `music` glyph), `lyra/icons.ts` (music line icon). New sidebar: Island = Look, Music, Live Activities, Mochi | Voice & AI = AI, Voice, Dictation | Apps & Tools = Features, Apps, Recording, Shortcuts (moved from System) | Privacy & Data = Privacy & Memory, Files (moved from Apps & Tools) | System = System, Advanced, About. Page ids and stored keys did not change, so old links, backups and the island's "open Settings" requests still work. Back = restore the 5 files above from git and delete `pages/musicPage.ts`. Checked: static read-through only (imports, `UiExtras` keys, `prefPick` signature, registry / ResetUi wiring); `npx tsc --noEmit` and `scripts\check.ps1 -SkipTsc` NOT run yet (no shell in that session). NOT visually tested.

# Built-in screen recorder removed: recording is OBS only (claude 2026-11-28)

User: remove the built-in recorder (Windows Graphics Capture) completely. Recording now goes through OBS Studio only.
- Moved to `_removed\`: `engine/features/recording/wgc_recorder.py`, `engine/features/recording/record_audio.py` (only the built-in recorder used it), `engine/tests/features/test_wgc_recorder.py`.
- Engine: `screen_record.py` no longer has the built-in path; `routes_record.py` lost `POST /record/builtin-test`; `settings_store.py` lost `record_backend`, `record_fps`, `record_audio` (old saved values are just ignored).
- Build: `requirements.txt` no longer lists `windows-capture`; `lyra-backend.spec` no longer collects `windows_capture` / the wgc module; `build_backend.ps1` and `check.ps1` lost their wgc lines. `imageio-ffmpeg` stays (recording thumbnails).
- UI: Record tab settings (`recordingsPanel.ts`) lost the "Recorder" card (which recorder / frame rate / sound / test button); the setup wizard (`pagesApps.ts`) lost the recorder picker. The OBS cards stay.
- Checked: `npx tsc --noEmit` clean (only the old `coverTilt.ts` error); `scripts\check.ps1 -SkipTsc` 87 passed, 0 failed. Not tested by hand yet: open the Record tab + Settings > Recordings (no "Recorder" card, OBS cards still there), start / stop an OBS recording.

# Settings window: smaller and taller (claude 2026-11-28)

User (screenshot of the Look page, window about 1110 x 815): "can u change the settings size into a smaller and taller one". The size is set in Rust, `desktop/src-tauri/src/lib.rs` `settings_window_size()`: width 72 % of the screen clamped 940..1140 -> 58 % clamped 820..960; height 78 % clamped 640..840 -> 88 % clamped 700..960 (logical px; e.g. on a 1920 x 1080 screen at 100 %: 960 x 950, was 1140 x 842). Fallback without a monitor 1000 x 700 -> 880 x 780. `min_inner_size` in `create_settings_window` 900 x 600 -> 800 x 600 so the window can also be dragged narrower. Nothing in the page changed. Needs a Rust rebuild (restart `npm run tauri:dev`); a Settings window that is already open keeps its old size until it is closed and opened again. Tune: the two `clamp` ranges and the 0.58 / 0.88 factors. If the sidebar / cards look cramped at the narrower width, raise the width clamp. Back = the old numbers above. NOT built, NOT visually tested.

# Settings window opens instantly: no more "Loading..." screen (claude 2026-11-28)

User (screenshot: black Settings window, only "Loading..." at the top left): remove it and make Settings open instantly. Cause: `settings.html` held the static text "Loading…" inside `#settings-root`, and `settings/main.ts main()` replaced it only after `Bridge.boot()` + seven `loadPrefs(...)` + `/settings/llm` + `/voice/devices` had ALL answered, so a slow backend (the audio devices call is the slowest) left an empty window. Now: (1) `settings/prefs.ts`: new `startPrefs(group)` returns at once (`data` = the defaults, filled in place when the backend answers; `ready` promise; 6 s fetch timeout, the defaults stay if the backend is offline); `loadPrefs(group)` is now a wrapper that awaits `startPrefs(group).ready` (other callers unchanged); new exported type `LoadingPrefs`. (2) `settings/main.ts main()`: nothing waits for the backend any more after `Bridge.boot()`; it calls `startPrefs` for the 7 groups, starts the `/settings/llm` and `/voice/devices` fetches (`fetchJson`, 6 s timeout) and builds the shell (sidebar, title bar, search) right away. Each page is built when the data it reads has arrived: `needs(id)` = prefs for every page, + llm for AI, + devices for Voice (`isReady` / `whenReady`); `fill(id)` waits and retries, `drain()` skips a page whose data is not in yet and goes on with the others. The first-run tips ("add an API key", "no microphone listed") are made when their data is in (`keyTip` / `micTip`). (3) `desktop/settings.html`: `#settings-root` is empty now (no "Loading…" text). Not changed: the first-launch wizard path (`onboardingDone()` false) still runs before the shell. Behaviour with a fast backend: same pages, same order. Back = restore the three files from git (`prefs.ts`, `main.ts`, `settings.html`). `npx tsc --noEmit` clean (run 2026-11-28; only the old `coverTilt.ts` error). NOT visually tested: open Settings with the backend stopped or slow: the sidebar + title bar show at once, every page opens (empty until its data comes, then it fills), AI and Voice fill last; with the backend running everything looks as before.

# Settings: switch for the guessed word-by-word lyrics (claude 2026-11-28)

User: "did you add it to settings so the user could know?" (the guessed word-by-word lyrics only had the code constant `LYRIC_ESTIMATE_ON`). Now Settings > Live Activities > Now Playing has the row "Word-by-word for every song" (on / off, default ON), under "Lyrics in the player". On = Lyra guesses the word timing for songs whose lyrics service gives none (big player + small island). Off = those songs show the whole line at once, as before. Songs with real word timing are never affected. Code: extras key `lyricEstimate` (boolean) in `shared/core/state.ts` (type, `DEFAULT_EXTRAS` true, `readExtras` sanitise); the row `lyricEstimateItem()` in `windows/settings/pages/livePage.ts`; the "changed from default" dot + Reset in `windows/settings/registry.ts`; `tabs/music/lyricsLine.ts` exports `lyricEstimateOn(fresh?)` = `LYRIC_ESTIMATE_ON` (still the master switch in `lyricsFill.ts`, which stays pure) AND the setting, read at most every 400 ms; `lyricsLine.ts at()` (small island) uses it, so the island follows from the next line; `music.ts activateLine` uses it (a cached guess is ignored while off) and a `storage` listener (`applyEstimate`, next to `applyFillStyle`) calls `paintLyrics()` when the setting changes, so the big player switches at once. Back = delete the row, the registry line and `applyEstimate`, and put `LYRIC_ESTIMATE_ON` back in the two call sites. `npx tsc --noEmit`: only the old `tabs/music/coverTilt.ts(88,5)` error. NOT visually tested.


# Lyrics: word-by-word for EVERY song, with an estimate when a line has no real word timing (claude 2026-11-28)

User: the Riff app (github.com/rootscripts/riff, open source, MIT) shows word-by-word lyrics on all songs, Lyra only on some. Finding: Lyra already has MORE real word sources than Riff (NetEase YRC, Kugou KRC, Musixmatch; Riff has only NetEase YRC). The difference is that for a line with no real word timing Riff GUESSES (words spread over the line time, weighted by word length + punctuation) and Lyra showed the line whole (an old choice, because an even spread looked wrong). Now `tabs/music/lyricsFill.ts`: `weightedWordTimings` (Riff's weights, copied, credit comment in the code) + `estimateTimedWords(text, startMs, nextStartMs)` (uses the existing `splitWords` + `singWindow`, so a long gap before the next line does not stretch the words) + the switch `LYRIC_ESTIMATE_ON` (true). Used only when a line has NO real `words`; real timing always wins. Big player: `music.ts activateLine` (guess cached in `lines[idx].est`, then the same span/fill code as real words, both fill styles word / sweep). Small island: `lyricsLine.ts at()` returns the guessed `words` (cached in `line.est`); `islandLyrics.ts` unchanged, so the Settings "Lyrics on the small island" grow / ghost / off still applies. Empty / "♪" lines are not split. Back = `LYRIC_ESTIMATE_ON = false` (lines stay whole as before). (The Settings row for it came right after, see the entry above.) `npx tsc --noEmit`: only the old `tabs/music/coverTilt.ts(88,5)` error. NOT visually tested.


# Music lyric pill: Apple-style semibold font instead of the heavy bold (claude 2026-11-28)

User (screenshot of the pill showing the song name "Dans les fleurs de vermeille", then a sample "Mais comme ..." white on blue): "why is this bold, give it a normal police" / "can you give it something like this". "Police" = the typeface: the sample is a clean Apple-style semibold (SF Pro / Inter look), the pill used `700 12.5px system-ui` (= Segoe UI bold, heavier and wider). Now `styles/style.css` `.lyric-only #spotify-compact-artist` (the song name before the first line + every lyric line): `font: 600 12.5px "SF Pro Display", "SF Pro Text", "Inter", "Segoe UI Variable Display", var(--font)`; `islandLyrics.ts measureLyric()` measures with weight 600 and the element's computed family (must match). Inter / SF Pro are NOT installed on this PC and NOT bundled (no font files in `desktop/`), so today it renders as Segoe UI Variable Display semibold, the closest Windows 11 face; installing Inter (or bundling `Inter-SemiBold.woff2` with an `@font-face`) makes it match the sample exactly, nothing else to change. The normal title + artist pill is NOT touched. Weight 500 / 700 = change the number in both places. NOT visually tested.

# Music: closing the small player into the pill now morphs as smoothly as opening it (claude 2026-11-28)

User (recording `2026-11-28_10-24-23.mp4`, closes at ~5.6 s and ~8.7 s): opening pill -> small player is perfect, closing small player -> pill "looks weird". Frame-by-frame (60 fps): the song name + pause / next buttons vanished in ONE frame, the cover was cut to a thin strip while the island was still full height, the lyric line popped in late. Three causes, all in the close-to-pill path: (1) nothing animated the leaving parts (`#content` has `transition: none` while morphing and only parts that exist in BOTH stages moved); (2) the pill layer is pinned to its FINAL 40 px height and `#spotify-compact` has `overflow: hidden`, so it clipped the cover at 40 px while the island was still ~70 px; (3) the parts used 330 ms on a fast-start curve while the shell closes in 220 ms on `cubic-bezier(.45,0,.2,1)`, so they rushed ahead. Fix (open direction untouched): `tabs/music/musicMorph.ts`: (1) closing to the pill uses `CLOSE_MS = 220` + `CLOSE_EASE = cubic-bezier(.45, 0, .2, 1)` (same as `islandGeometry.ts` NUSA_CLOSE_MS + `anim.ts` closeCurve; keep in sync) and a 40 ms emerge delay; (2) `morphBegin(stage, view, leave)`: with `leave = true` (only `island.ts setMode`, the Music tab -> pill close) it clones the title, artist, buttons, progress line and volume (`LEAVING`, styles inlined by `inlineStyle`) before the state change; `run()` puts them in a `.mm-ghost-layer` (pill's final size, centred) and animates them out: buttons shrink into the wave bars, the name / artist sink + fade (reverse of the open animation); the layer is removed in `endMorph`; (3) a `clip-path: inset(... round r)` animation (id `mm-clip`) on the pill layer and the ghost layer follows the island's real size (from the old size to the pinned final size), so nothing is cut early. `tabs/music/musicMorph.css`: the pinned pill layer is `overflow: visible`, `#island > .mm-ghost-layer`. `morphEnd`'s `targetSize` type is now `{ w, h, r? }` (the final corner radius ends the clip). Tune: `CLOSE_MS` / `CLOSE_EASE` / `CLOSE_EMERGE_DELAY_MS`. Back = revert the 3 files (`musicMorph.ts`, `musicMorph.css`, the `true` argument in `island.ts setMode`). `npx tsc --noEmit`: only the old `tabs/music/coverTilt.ts(88,5)` error. NOT visually tested.

# Music: the small lyric pill <-> the small player now morph (claude 2026-11-28)

User (2 screenshots: small player card and the small lyric pill): "from the small pill into the small music player we don't have an animation, and we have the same album art, the same wave and the lyrics, could you add an animation for all these?". `tabs/music/musicMorph.ts` already had the "pill" stage (FLIP morph, same engine as small player <-> big player), but nothing registered the pill's parts and `setMode` never started a morph, so the pill -> player change was a hard swap. Now: (1) `islandCompactMusic.ts` constructor: `registerMorphParts("pill", ...)`: cover (`spotifyArtWrap`) = art, the bars (`spotifyEq`) = wave, the lyric line (`spotifyArtist`) = sub (the line under the song name in the small player); before the first line / no lyrics the pill shows only the song name, then that box = title; a 2-3 row lyric just fades in; the normal title + artist pill maps title + sub. (2) `island.ts setMode`: `morphBegin("pill")` when the island opens from the music pill, `morphBegin(peek / full)` when it closes from the Music tab to the pill. (3) `island.ts syncDom`: `morphEnd(() => this.targetSize())` (the pill needs the final size when it is the new stage). Parts the pill does not have (song name in lyric mode, next / play buttons) rise in from the wave / fade in; the lyric -> sub text changes size. Back = remove the `registerMorphParts` block, the two `morphBegin` lines in `setMode`, and the argument in `morphEnd`. `npx tsc --noEmit` NOT run. NOT visually tested.

# Small lyric pill: it grows with the lyric, no more "..." (claude 2026-11-28)

User (screenshot filmstrip pill3.png): "the island gets bigger slower than the lyrics, which show 3 dots". The pill grew with the normal 0.4 s small-change spring while the new line / word appeared at once, so the text was cut with "..." (line clamp) until the pill caught up. Fix: (1) `islandGeometry.ts` `animateGeometry(shrinking, fast = false)`: `fast` = critically damped spring, response 0.16 s (was 0.4 s); `island.ts` delegate passes it; (2) `islandLyrics.ts`: both growth calls (new line, each new word in "grow" mode) use `fast`; `measureLyric()` toggles class `lyric-one` on `#spotify-compact` when the line fits one row; (3) `styles/style.css` (after `.lyric-intro`): `.lyric-only.lyric-one #spotify-compact-artist` = nowrap + `text-overflow: clip` + no line clamp, so a one-row line is never cut with "...", it is just clipped at the pill edge and revealed left to right while the pill widens. 2-3 row lines keep the old clamp. Tune the speed: `fast ? 0.16` in `animateGeometry` (lower = faster). Back = remove the `fast` parameter / argument, the `lyric-one` toggle and the css block. `npx tsc --noEmit` NOT run (3 tiny typed edits). NOT visually tested.

# All island tabs: the battery ring is gone from the header (claude 2026-11-28)

User (screenshot of the Mochi tab header): "remove the battery ring from all tabs". The ring (green circle with the % or the charging bolt) was built once, in the shared header `tabs/tabHeader.ts` (`buildTabHeader`), which every tab uses (Mochi, Timer / Pomodoro / Stopwatch, Calendar, Weather, Stats, Controls, To-do, Music `lm-head` ...), so it is removed in that one place: the ring SVG, the bolt, `paintBattery()` and its `State.battery` repaint are deleted; the header is now tab name on the left and (Bluetooth chips) + date + bold time on the right. The Bluetooth chips (headphones + their own charge, e.g. "SL-200") are NOT touched. `tabs/tabHeader.css`: the dead `.tk-batt` / `.tk-bring` / `.tk-bn` / `.tk-bpw` / `.tk-bt` / `.tk-bg` rules removed. `tabs/idleHeaderMorph.ts` (resting pill -> tab header morph): no more flying the pill's ring into a header ring (the time / date / chips / name morph is unchanged); comments fixed in `tabs/timer/timer.ts` and `timerLyra.css`. NOT touched on purpose (they are not tabs): the ring on the resting notch pill (`idleClock.ts`, `styles/idleClock.css`) and the ring in the notch Bluetooth pop-up (`styles/notch.css`); ask the user if those should go too. `State.battery` and the engine's `status_watch.py` are unchanged (the pill still uses them). Back = restore the ring block, `paintBattery` and the css rules from git / this entry's files. `npx tsc --noEmit`: only the old `tabs/music/coverTilt.ts(88,5)` error. NOT visually tested.

# Record tab: a small card + a big tab with the old recordings, like Shazam (claude 2026-11-28)

User (screenshot of the Record tab): "like the Shazam tab get 2 tabs, a small one and a big one; the big has the record icon and name and under it the old records; the small is just the record button and name". Same pattern as Shazam, no second engine. SMALL: `views/peek.ts` `peekRecord()` (+ `peek.css` `.pk-record` / `.pk-rec`): a red round button + the name ("Record" / "Tap the button to start"; while recording the clock + "Recording" / "Paused"); the button starts / stops right there, a tap anywhere else grows the island. It asks `/record/status` every 3 s only while the small card is what is on screen. BIG: `tabs/record/record.ts` rewritten: no tab header any more (like the big Shazam; the old header row is gone, `../tabHeader.css` is still imported for the `.tk` tokens), the red button + name + pause / folder buttons on top, under them the old recordings, newest first (max 30, the one being recorded is not listed): thumbnail (click = play), name, date · size, a "show in folder" button. Data = the endpoints Settings → Recordings already uses (`GET /record/list`, `/record/thumb`, `POST /record/open` / `reveal`): NO backend change. List refreshed on open, every 6 s while the big tab is on screen, and 1.5 s after a stop; an unchanged list is not redrawn. New `tabs/record/recordCore.ts` = what both share (status type, `recLine()` = the words under the button, `recCall` / `recPost` / `recList`). Wiring: `views/views.ts` `withPeek(buildRecord(), peekRecord(), actions.setPeek)`; `tabs/record/recordConfig.ts` `peek: { w: 320, h: 72, r: 32 }` (= the small Shazam's size) and `minScale` .8 -> .86; the big tab is Home-sized like every tab (`islandGeometry.ts homeSized`); `islandGeometry.ts` the fixed `record` 400 x 124 line no longer wins while the small card is shown. MORPH (same engine as Shazam): `tabs/music/musicMorph.ts` `MorphView` + "record" (`stageNow`), `island.ts setPeek` calls `morphBegin(..., "record")`, parts = the red button / name / hint (`registerMorphParts` in `peek.ts` and `record.ts`), `record.css` end: `#island.music-morph .record-view.tk { overflow: visible; }`. Note: the Record tab now opens on the SMALL card first (like Shazam); the red recording pill, voice and the wheel all land there. Back to one size = in `views/views.ts` `map.set("record", buildRecord())` and delete `peek` in `recordConfig.ts`; header back = re-add `buildTabHeader("Record")` in `record.ts`. `npx tsc --noEmit`: only the old `tabs/music/coverTilt.ts(88,5)` error (also covers the earlier `stats.ts` / `timer.ts` edits: clean). NOT visually tested.

# Timer tab: glow on the filled quick-set segments + the in-between dots are blue (claude 2026-11-28)

User (screenshot of the Timer tab): "give those blue lines a glow"; the small dots between the filled segments were still violet. `tabs/timer/timerLyra.css`: `.lt-sf` (filled part of a `.lt-seg` pill) got a soft blue halo + thin light top edge / darker bottom edge (`box-shadow` only, no blur filter, scales with the fill so an empty segment shows none); `.lt-sf.m` (break) the same in mint; `.lt-sb` lost `overflow: hidden` so the glow is not cut (the fill rounds its own corners). `.lt-sd.on` dot `#8c6cf7` -> `#5fb0ff` with a blue glow (`.m` stays mint). Back = remove those box-shadows, restore `overflow: hidden` on `.lt-sb`, dot colour `#8c6cf7`. css only, tsc not needed, NOT visually tested.

# Timer tab: the Calendar button is gone from the bottom mode bar (claude 2026-11-28)

User (screenshot of the Stopwatch): "on the timer tab remove the calendar tab on the right". `tabs/timer/timer.ts`: the divider + calendar icon after the three mode icons (clock / Pomodoro / stopwatch) of the bottom bar are no longer built (the `if (actions) { ... calBtn ... actions.setView("calendar") }` block), and the now unused `ICONS` import is removed. Calendar is still a view: wheel, voice, Home; `views/tabFolds.ts` (`calendar: "timer"`) NOT touched, so opening Calendar still lights the Timer icon. The unused css rules `.lt-bb-sep` / `.lt-bb-cal` in `timerLyra.css` are left (harmless). Back = re-add that block + import. tsc not run, NOT visually tested.

# All island tabs: the violet accent is Lyra blue now (claude 2026-11-28)

User (screenshots of Calendar + Pomodoro): "stuff on all tabs are in this violet, change all of them to blue, it's Lyra's theme". Almost every tab takes its accent from the shared tokens, so the change is mostly one place: `tabs/tabHeader.css` `--tk-purple` `#a35cf6` -> `#5fb0ff` (names kept, so no tab file had to change), `--tk-grad` `#5b6bff -> #a75cf5` -> `#0a64ff -> #4aa3ff`, and the `.tk-btn` glow `rgba(140,100,255,.6)` -> `rgba(10,100,255,.6)` (same blue as the Shazam orb, `peek.css .pk-orb`). Timer has its own copy: `tabs/timer/timerLyra.css` `--lt-purple` / `--lt-grad` + the Start glow. Same glow colour in `calendar.css` (+ button), `controlsTab.css` (2), `clipboard.css`, `apps.css`, `wallpaper.css`, `todo.css`, `volumeMixer.css`. Stats rings (`tabs/stats/stats.ts`): CPU `#a35cf6` -> `#5fb0ff`, GPU `#5b6bff` -> `#2f7dff` (two blues so the rings still differ; `stats.css` `--ac` / `--ac2` the same), RAM stays mint. Unused `var(..., #a35cf6)` fallbacks in `calendar.css` / `volumeMixer.css` changed too. NOT touched: `shared/activityFx/activityFx.ts|css` (the purple `#bf5af2` music rim / light-show colours around the notch, not a tab), `windows/settings/setupWizard.css`. Class / variable names still say "purple" (comments in some css too): only the colours changed. Back = the old values above in `tabHeader.css` + `timerLyra.css` (`--lt-*`). tsc not run (colours only), NOT visually tested.

# Big Shazam: no header any more, a clean tab (claude 2026-11-28)

User (screenshot of the big Shazam): "remove the header and keep it only a clean tab". `tabs/recognition/recognition.ts`: `buildTabHeader("Shazam")` and its `hdr.el` are gone (no "Shazam" name, battery ring, date, time; the 1 s clock timer is not started either, `hdr.active` call removed); `../tabHeader.css` is still imported for the `.tk` tokens. `tabs/recognition/recognition.css` (end): `.recognition-view.tk { padding-top: 22px; }` so the orb row has the room the header used to take. NOT touched: the island's own shrink arrow at the top right (it belongs to the island shell, not the header, and is the way back to the small Shazam), the small Shazam, the morph. Back = re-add `buildTabHeader("Shazam")` + `hdr.el` + `hdr.active(on)` in `recognition.ts`, delete the padding rule. tsc not run, NOT visually tested.

# Big Shazam: the wave bars under "Listening..." are hidden (claude 2026-11-28)

User (screenshot): "remove that wave under listening". `tabs/recognition/recognition.css` (end): `.recognition-view.tk .rec-stage.listening .rec-wave { display: none; }`. The `.rec-wave` markup in `recognition.ts` stays, the orb rings / breathing and the small Shazam are untouched. Back = delete that rule. css only, NOT visually tested.

# Shazam morph: big -> small no longer slices the orb and text (claude 2026-11-28)

User video (`2026-11-28_09-43-33.mp4`), checked frame by frame: going big Shazam -> small, the big content vanished and the small card's orb, "Identify music" and hint appeared cut off about 48 px under the island top while sliding in. Cause: `.recognition-view.tk { overflow: hidden }`; the view box is the small final size and the flying parts start at the big layout's places, outside it. Fix: `tabs/recognition/recognition.css` (end): `#island.music-morph .recognition-view.tk { overflow: visible; }`, only while a morph runs. Not changed: the big tab's header / history rows still disappear at once (same as Music's morph). tsc not run (css only), NOT visually tested.

# Shazam: blue big orb + morph small Shazam <-> big Shazam (claude 2026-11-28)

User: (1) the big Shazam orb + rings should be blue like the small one (Lyra blue), (2) a morph from the small Shazam to the big one (orb, "Identify music", "Tap to listen" fly from the small card to the big layout), like Music. (1) `tabs/recognition/recognition.css` (last block): `.rec-orb-core` gradient + shadow, `.rec-ring` border and `.rec-wave span` are now the blue of `peek.css .pk-orb` (`#5fb0ff` -> `#0a64ff`) instead of the Timer purple. (2) Reuses Music's engine, no second one: `tabs/music/musicMorph.ts` has a `view` ("music" default | "recognition"); providers are keyed `view:stage`; `Snap` remembers its view; `stageNow(isl, view)` gives peek / full for the recognition view. An earlier unrecorded edit of this file had left `run()` reading `providers[dest]` (the Music morph would have found no parts): fixed in the same change. Parts: small card (`views/peek.ts peekRecognition`) orb / `t1` / `t2`; big tab (`tabs/recognition/recognition.ts`) `orbCore` (the new const for `.rec-orb-core`) / `scanTitle` / `scanSub`. Hook: `island.ts` `setPeek` calls `morphBegin(..., "recognition")` for the recognition view (grow and shrink); `syncDom` already calls `morphEnd()`. Small hint text is "Tap the button to listen", big one "Tap to listen": the morph scales one into the other. Off: `MORPH_ON = false` in `musicMorph.ts` (also turns Music's off) or delete the `|| State.view === "recognition"` part in `island.ts` `setPeek`. `npx tsc --noEmit`: only error is `tabs/music/coverTilt.ts(88,5)` (TS2739, `Pose` missing `tx`, `ty`), not from this change. NOT visually tested.

# Shazam: the found animation stays shorter (claude 2026-11-28)

User (screenshot of the small Shazam after a find, the cyan glow): "make it stay shorter cuz it stayed for too long". Small card (`views/peek.ts` + `peek.css`): `pk-found` 2.6 s -> 1.5 s, pop .7 -> .5 s, rings 2x1.1 s -> 1x.8 s, text slide .45 -> .35 s. Light show on the open Shazam (`island.ts`, open-Recognition branch): hidden after 1.6 s instead of the full 2.8 s (`fx.kind() === "found"` check, so another effect is never cut). The shared `activityFx.ts` ONE_SHOT_MS and the closed-notch found light are NOT touched. The song / artist text itself stays on the card until the tab is reopened or a new listen starts. Back = 2600 in `peek.ts`, delete the timeout in `island.ts`. tsc not run, NOT visually tested.

# Shazam: the found animation plays INSIDE the small Shazam, no strip on top any more (claude 2026-11-28, fourth try)

User: "now the small shazam should remove it from its top and make it on the small shazam tab". `island.ts` (open-Recognition branch of `onMusicRecognition`): the `playPulse(...)` call is gone for the small AND the big Shazam (no strip on top of either). `views/peek.ts peekRecognition`: when a song is found the small card plays it itself: the orb shows the cover (`img.pk-orb-art`, from `artwork_url`), pops, two rings spread out, the song / artist text slides in (class `pk-found` for 2.6 s). The cover goes back to the waveform icon when a new listen starts or the tab is opened again (`resetOrb`). `views/peek.css`: block under `.pk-reco`. Big Shazam tab: unchanged (its own result card + the light show). Compact notch (island closed): unchanged. Strip back = the commented line in `island.ts`. tsc not run, NOT visually tested.

# Shazam: the found strip only on the SMALL Shazam, gone from the big tab (claude 2026-11-28, third try) - REPLACED by the entry above

User (2 screenshots): the small Shazam (peek) with the found strip on top = what he wants ("when I say on the tab I mean the small shazam"); the big Shazam tab with the same strip on top = "just remove the top animation". `island.ts`, open-Recognition branch of `onMusicRecognition`: `if (s.ok) this.playPulse(...)` is now `if (s.ok && State.peek) this.playPulse(...)`. Small Shazam (`State.peek`) unchanged; big tab: no strip, the result shows in the tab's own card. The light show (`fx.show("found")`) is NOT touched. Back = delete `State.peek &&`. tsc not run, NOT visually tested.

# Shazam tab: the found CARD is back on the open tab too (claude 2026-11-28, second try)

User (two screenshots: the notch with a waveform icon + song, and the found card with the cover, song, artist and a Spotify button): "still I don't get the animation (the second ss)". So the light show alone (entry below) was not what he meant: he wants the card. `island.ts`, open-Recognition branch of the recognition result handler: added `if (s.ok) this.playPulse(describeSong(s), "", Island.SONG_MS, "ok")` after the light show, i.e. what flippy removed on 2026-11-27 ("show it on the tab, only on the Shazam tab, nothing else") is back. On an open island `playPulse` draws it as the strip on top of the tab (`tabStrip.ts`, `banner` mode) for `SONG_MS` (6 s), after a short wait while Lyra's own strip is up (10 s at most). NOT verified that the strip looks exactly like the compact card of his screenshot (the strip is the open-island version of it). Off = delete that one line. tsc not run, NOT visually tested.

# Shazam tab: the song-found light show plays there too (claude 2026-11-28)

User (screenshot of the compact notch with the found song and the orange cover glow): "when you're on the shazam tab it doesn't show the song found animation". Cause: `island.ts` (recognition result handler), the branch for the OPEN Recognition tab returns early (the banner was removed on purpose on 2026-11-27: "show it on the tab, only on the Shazam tab, nothing else"), and the light show (`fx.show("found")`: rainbow rim, rings, sparks) only existed in the compact-notch branch below it. Now that branch also calls `this.fx.show("found", { originX: 110 })` when the song was found and Settings > Live Activities > Recognition is on (same gate as the compact notch). NO banner on top of the tab (unchanged). One-shot, clears itself after 2.8 s (`activityFx.ts`). If the sparks start from the wrong spot, change `originX` (px from the island's left edge). If the banner (cover + name + Spotify over the tab) is wanted too: the comment above the new line says how. tsc not run, NOT visually tested.

# Shazam: the found-song card on the notch goes away sooner (claude 2026-11-28)

User: "when a song is found in shazam it stays for too long, can you figure out a better timing". `islandPulse.ts`: `SONG_MS` 11000 -> 6000 ms (the normal "added" pulse is `PULSE_MS` 3200; a song needs a little more to read cover + name and reach the Spotify button). Safe for clicking: `armPulseTimer` already pushes the end back 1.2 s at a time while the pointer is on the notch, so nobody loses the card while reaching for it. Only the compact-notch card changes (that is the only place `SONG_MS` is used; the Recognition tab shows its result without a banner since 2026-11-27). Not touched: the "Playing <song>" banner (`PLAY_MS` 5500) and the "Track identified" fallback chip (8000, only reached when another tab is open). Back = `SONG_MS = 11000`. tsc not needed, NOT visually tested.

# Lyrics "Sweep": no glow at all (claude 2026-11-28)

User (after two tries at keeping the glow on the sung word): "I don't like it, remove the glow from this sweep option". `tabs/music/musicSweep.css`: the Sweep style has no glow any more: the moving light (`::after`) and the trail (`::before`) are gone, and finished words get `text-shadow: none` (it used to be a faint 0.2 shadow). What is left is only the soft line moving through the word being sung. "Word" style untouched (it keeps the glow of `musicWave.css`). CSS only, NOT visually tested.

# Lyrics "Sweep": words already sung keep the glow (claude 2026-11-28) - REPLACED by the entry above, nothing of it is left in the css

User (screenshot of the big player, Sweep style): "the glow goes with the line but what already passed should also stay glowed", then "not all the words, I meant the word that you're in, not the whole line". So only the word being sung glows, and the part of it already swept stays glowed. `tabs/music/musicSweep.css`: NEW `::before` on `.lm-w.sweep:not(.done)` = a soft light trail (translucent rounded box + soft shadow) from the word's left edge to the sweep edge, `transform: scaleX(var(--p))` (transform only, no layout, no blur), behind the text; the moving light (`::after`) is unchanged; finished words keep only the old faint afterglow (a first try that made ALL finished words glow was wrong and is reverted). CSS only, "Word" style untouched, Eco mode still strips shadows. tsc not needed, NOT visually tested.

# Settings: "Lyrics in the player" = how a word lights up in the big player (gamer 2026-11-27)

User: "add an option to the settings: 1. word by word = the whole word, 2. like it was before, not letter by letter, it goes with a line". NEW extras key `lyricFill` ("word" default = the whole word turns bright at once, as now; "sweep" = a soft line moves through the word from its left to its right while it is sung): `shared/core/state.ts` (type, default, validation), `settings/pages/livePage.ts` (`lyricFillItem()`, Live > Now Playing card, next to "Lyrics on the small island"), `settings/registry.ts` (search + reset entry). Player: `music.ts` (`fillStyle`, `applyFillStyle()` on the `storage` event so it applies at once, class `lm-fill-sweep` on the view, `paintFill()` has a sweep branch: words already sung = `.done`, the ONE word being sung gets `.sweep` + `--p` 0..1 per frame, from the real word timing; resets in `resetSynced` / `activateLine` / line reuse), NEW `tabs/music/musicSweep.css` (only under `.lm-fill-sweep`: gradient clipped to the text with a 12 % soft edge, no colour fade, same soft glow on every finished word, no text-shadow on the word being swept). Default look untouched. Only the BIG player; the small island's own option ("Lyrics on the small island") is unchanged. `tsc`: my files compile; ONE error left, not mine: `tabs/music/coverTilt.ts(88)` target pose lacks `tx`, `ty` (someone added them to `Pose` and did not finish). NOT visually tested.

# Music: paused no longer dims the whole player, only the cover shows it (gamer 2026-11-27)

User (screenshot of the paused player: "when the music is paused the whole player goes dark, find a better way to show it, like only the album art"). Cause: `musicLiner.css` l.755-785 + `musicWave.css` dimmed everything while `data-mode="paused"` (background x 0.55, title / bar / buttons / lyrics / volume x 0.55, cover x 0.55, wave x 0.6). NEW `tabs/music/musicPaused.css` (imported in `music.ts` before `musicHeader.css`, double-`#island` so it wins, old rules untouched): text, bar, buttons, lyrics, volume, background and wave are back to full strength (the wave and the colour mesh still stand still); the COVER darkens a little (brightness 0.6) and a small frosted pause badge (dark disc, 2 white bars, 52 % of the cover) fades in over its middle (`.lm-art::before`, so the cursor tilt never moves it, it scales with the cover). Playing = the badge fades out. Small card / pill unchanged. Off = delete the import line. tsc not needed (css), NOT visually tested.

# Music: header strip removed from the big player (gamer 2026-11-27)

User (screenshot of the big player: "I don't like this header, can we remove it from the music player"): the "Music" title + headphones + battery + date + time strip is gone from the player. NEW `tabs/music/musicHeaderFlag.ts` (`MUSIC_HEADER_ON = false`, the one switch). `music.ts`: header not added to the view while off (+ `.lm-headless` class, + `hdr.active()` skipped so no clock / battery timers run). `islandGeometry.ts`: `MUSIC_HEAD = MUSIC_HEADER_ON ? 30 : 0`, so the player card is 440 x 192 instead of 440 x 222 (same flag, they cannot disagree). `musicHeader.css` (END, block 4): the stage gives the 30 px back (padding-top 49 -> 19, attached 59 -> 29), so cover / title / bar / buttons keep their size and spacing. The round "Smaller" arrow top right is NOT part of the header and stays. Lyrics card (no header before either), small card, pill and other tabs unchanged. Back = `MUSIC_HEADER_ON = true`. tsc NOT run, NOT visually tested.

# Music: the small player card's cover tilts toward the cursor too (gamer 2026-11-27)

User (screenshot of the small player card, "add the album art cursor interaction also on the small music player"). Reuses flippy's `tabs/music/coverTilt.ts` (1 optional 3rd argument `glareHost`, default = the old behaviour, so the big player is unchanged). `views/peek.ts`: NEW inner `<span class="pk-tilt">` inside the `.pk-art` button, `attachCoverTilt(el, art, tilt)` on the whole small card, and `sync()` also writes the cover as the CSS variable `--pk-art`. `coverTilt.css` (END of the big-player block): the `.pk-tilt` layer paints the same cover and is the ONLY thing that tilts (the button is never transformed because `musicMorph.ts` animates it); it is hidden at rest, and while `.ct-live` the button drops its own background and the layer takes over in the same frame (no jump); the glare sits inside the layer. Same feel and limits as the big player (26 deg, 85 ms follow, 220 ms settle, rAF loop stops at rest; off in Eco / game mode / reduce-motion / hidden; `COVER_TILT_ON = false` turns both off). The pill (`#spotify-compact`, no buttons) is NOT touched. tsc NOT run, NOT visually tested.

# Music: the big player's cover tilts toward the cursor (flippy 2026-11-27)

User (screenshot of the big player): "a moving album art that interacts with the cursor". NEW `tabs/music/coverTilt.ts` + `coverTilt.css`, hooked by 1 import + 1 line in `music.ts` (after `registerMorphParts("full", ...)`). While the mouse moves over the player, the cover's PICTURE (img + placeholder + a new `.lm-glare` span) tilts in 3D (`perspective() rotateX() rotateY()`, up to 15 deg, the side nearest the cursor sinks away), grows 7 % while the cursor is ON it, and a soft white glare slides to the cursor; it follows with a 85 ms smoothing and settles back in 220 ms when the cursor leaves. Only the picture inside `.lm-art` moves, never the button, so the Music morph (`musicMorph.ts` animates the button's transform) is not touched; the Spotify / app badge stays flat on the corner. Cost: one rAF loop that STOPS when the cover is at rest; only CSS variables are written; the 3D transform (`.ct-live`) exists only while it moves. Off when Eco, game mode, "reduce motion" or the island is hidden. Tune: `MAX_DEG`, `REACH`, `LIFT`, `GLARE_*`, `TAU_*` at the top of `coverTilt.ts`; off switch `COVER_TILT_ON = false`. Big player only (not the small player card / pill). tsc 0 errors (ran). NOT visually tested.

# Music badge: Riff showed a wrong icon (flippy 2026-11-27)

User (screenshots): the badge on the cover showed a wrong blue icon for Riff, while the dictation pill showed Riff's real icon. Cause: Riff's Windows media id is `io.github.rootscripts.riff`. Rust `friendly_source` (`src-tauri/src/spotify/model.rs`) did not know that shape, took the whole id and cut it to 24 characters, so the UI got the source `Io.github.rootscripts.ri` (the "ff" lost). The backend's fuzzy app lookup (`app_scanner.find`, any substring scores 0.90) matched that string to the installed app "Git" and returned Git's icon. Dictation was fine because it sends the process name ("riff"). Fix (Rust only, 3 lines + 1 test line): in `friendly_source`, an unknown id with 2 or more dots (reverse-DNS, `io.github.x.riff`, `org.videolan.vlc`) is named by its LAST part, so Riff's source is now "Riff" and `/app/icon?name=Riff` returns the same icon as dictation. One-dot ids (`5319275A.WhatsAppDesktop`) and every known player are unchanged. Checked: the function compiled alone with `rustc` and all its asserts ran (the old ones + `io.github.rootscripts.riff` -> "Riff" + the WhatsApp id unchanged), and `/app/icon` probed live: "Riff" = the real icon, `Io.github.rootscripts.ri` = Git's. Needs a Rust rebuild (restart `npm run tauri:dev`); NOT visually tested; `cargo test` on the full crate NOT run.


# Music: the lyric line under the song name, small player card + big player (flippy 2026-11-27)

User (screenshot of the small player card, Chappell Roan "Good Luck, Babe!"): "add the lyrics under the music name instead of the artist name, also on the big music player". The compact pill already showed the lyric instead of the artist (`islandLyrics.ts`); the small player card (`views/peek.ts`, `.pk-t2`) and the big player (`tabs/music/music.ts`, `.lm-artist`) did not. NEW `tabs/music/lyricNow.ts` (+ `lyricNow.css`): a tiny store of the line being sung (`getLyricNow / setLyricNow / onLyricNow`), published by `islandLyrics.ts publishLyricNow()` (the 250 ms ticker now also publishes in every island mode, not only compact: it only reads `i.lyrics.at(...)` and notifies when the line changes; also called at the end of `syncLyricTicker` so an old line never lingers after a track change). `peek.ts` `paintSub()` and `music.ts` `paintArtist()` show that line instead of the artist; a song without lyrics (or a YouTube video) keeps the artist, as before. The line is a little brighter than the artist and fades in (opacity only). The big player with its lyrics panel OPEN keeps the artist (the panel already shows the lines): `LYRIC_SUB_IN_LYRICS_VIEW = true` in `lyricNow.ts` shows the line there too; `LYRIC_SUB_ON = false` turns the whole thing off. Whole line only (no word-by-word under the name). tsc 0 errors (ran). NOT visually tested.

# Music lyrics: the current line / word glows (flippy 2026-11-27)

User (screenshot, Chappell Roan "Good Luck, Babe!"): "make the line that you're in, or the word that you're in, glow". CSS only, block at the END of `tabs/music/musicWave.css`. Word-synced lines: the words already sung glow softly, the word being sung right now (the last `.done` `.lm-w`) glows strongest. Line-by-line lyrics (no word spans): the whole current line glows softly. The glow uses the lyric colour (`--lm-hi`) and `text-shadow` only (no filter or blur; Eco strips shadows as before). Off switch: delete that block. NOT visually tested.

# Music wave: no more white blow-out on black-and-white / light covers (flippy 2026-11-27)

User (screenshot: Thekidszn "IMPULSIVE", grey cover): "when it's white we can't see anything". Cause: the wave draws its glows with the "lighter" blend, which ADDS overlapping glows, so a light or grey cover colour reached pure white behind the lyrics. `musicWave.ts draw()`: every colour is now capped in brightness (`tone`: luminance <= 150, the core <= 175); a grey cover (saturation < 0.2) gets a dim soft grey glow (colour x 0.5, strength x 0.65) and no white core. Vivid covers (the Arcane blue, luminance about 110) are unchanged. Tune: `isGrey` / `aK` / the `tone(...)` caps in `draw()`. tsc not run. NOT visually tested.

# Shazam (Recognition) tab: no top banner when a song is found (flippy 2026-11-27)

User (screenshot: the found song as a blue bar on top with cover, name and Spotify logo): "show it on the tab, only on the Shazam tab, nothing else". `island.ts onMusicRecognition`, branch "Recognition tab open and expanded": the `playPulse(describeSong(s), "", Island.SONG_MS, "ok")` call is removed, so the song only appears inside the Recognition tab (its own result card, fed by `lyra:music-recognition-result`). Unchanged: the compact "found" swell when the island is closed (voice / Ctrl+Win), the history event, the found sound. Restore = the commented line in that branch. tsc not run. NOT visually tested.

# Music wave: now visibly moves (flippy 2026-11-27)

User: "it's not moving". The glow drift was only 3-6 % of the canvas, too small to see. `musicWave.ts`: each glow now travels 9-18 % on its own path (different directions and speeds), its radius breathes about +-10 %, and the loop is 14 s instead of 24 s. Still whole cycles per loop (no jump), still frozen while paused. tsc not run. NOT visually tested.

# Music wave: ONE big soft glow, exactly like the user's Arcane screenshot (flippy 2026-11-27)

User (screenshot of the big player, Stromae & Pomme, blue): "make it EXACTLY LIKE THIS SCREENSHOT (black sides)". `musicWave.ts draw()` no longer draws 4 thin ribbons: it draws ONE big soft glow in the main cover colour (3 overlapping ellipses on a diagonal from the upper middle to the lower right), a lighter core of the same colour (28 % towards white) behind the lyrics, and a small glow of the 2nd cover colour low on the right. Left side, top corners and bottom stay black. Slow drift, whole cycles per 24 s loop (no jump). Veils in `musicWave.css` nearly removed (big player 0.12-0.5 -> 0-0.06, island layer 0.18 -> 0.08) so the glow is as bright behind the lyrics as in the screenshot. Unused ribbon constants removed. Strength / position = the `glow(...)` lines in `draw()` (x, y, radii, alpha). tsc not run. NOT visually tested.

# Music wave: "only on the big player" REVERTED (flippy 2026-11-27)

User: wave wanted on ALL tabs, not only the Music player. `ISLAND_WAVE_ON = true` in `tabs/music/waveFlag.ts`: the island-wide wave (pill, small player card, every tab) is back, exactly as after the Phase 3 follow-up. The `waveOn` check in `islandCompactMusic.ts` stays (it now always passes). tsc not run (1 flag). NOT visually tested.

# Music wave: ONLY on the big player (flippy 2026-11-27)

User (2 screenshots: big player with the wave = wanted, small player card with the wave behind it = not wanted): the wave stays only in the big Music player, exactly as it is.

- NEW switch `ISLAND_WAVE_ON = false` in `tabs/music/waveFlag.ts`; `islandCompactMusic.ts syncSpotifyCompact` ANDs it into `waveOn` (1 line + the import). So the island-wide wave layer (`islandWave.ts`) never turns on: pill, small player card and every other tab are plain black (the black base of the follow-up stays). The big player's own wave (`musicWave.ts` in `music.ts`) is untouched.
- Flip back: `ISLAND_WAVE_ON = true` (the old island-wide wave). tsc not run (1 flag + 1 line). NOT visually tested.
# Music upgrade, Phase 3 follow-up: fainter wave, black everywhere (pill, small player card, all tabs)

User (2 screenshots): "you can't even see the back is black" (the wave was one big blue blob) and "apply it to all tabs, the small pill and the middle islands". `Lyra` only. tsc 0 errors (ran). NOT visually tested.

- Wave (`musicWave.ts` / `.css`): thin ribbons (radius 22 % of the height, 9 beads per ribbon) and a faint peak (alpha 0.32 instead of 0.5), darker veil: the black stays visible between the ribbons.
- ONE switch `tabs/music/waveFlag.ts` (`MUSIC_WAVE_ON`). `coverTheme.ts buildCoverTheme(rgb, blackBase)` (musicTheme.ts passes the switch) now returns pure BLACK for `bgA` / `bgB` / `--cv-bg-*`: every surface that took the cover gradient (small pill, small islands, small player card, open tabs `.music-fade`, `tintIsland`) is black now; glow / highlight / accent colours are unchanged.
- NEW `islandWave.ts`: ONE wave layer as the first child of `#island` (behind `#island-clip`), driven from `islandCompactMusic.ts syncSpotifyCompact` (1 block at its end + `wave-on` class on `#island`): it shows in the pill, the small player card (`.pk-bg` is see-through under `#island.wave-on`, `musicWave.css`) and every open tab. The full Music player keeps its own black + wave on top. Off when: nothing plays, island colour theme, game mode, Eco (then plain black).
- NOT done: the small side islands (`.isl-sec`) are black now but have no wave of their own.
- Strength retune (user: the thin version was invisible, wants it "clear like" the strong one): ribbon radius 0.34 of the height, peak alpha 0.5 / 0.18, veils lighter (`musicWave.ts`, `musicWave.css`). Two numbers set the strength: the alpha stops + `r` in `draw()`.
- Flip back: `MUSIC_WAVE_ON = false` in `waveFlag.ts` (old album gradients + aurora everywhere).
# Music upgrade, Phase 3: pure black card + a flowing wave in the album's colours (Riff style)

User: "phase 3". `Lyra` only. tsc 0 errors (ran). `waveColours.test.mjs` 6 pass + `lyricsGate.test.mjs` 8 pass (ran). NOT visually tested: the user looks at it live.

- NEW `tabs/music/musicWave.ts` + `musicWave.css`: ONE small canvas (160 x 90, stretched smooth by CSS, no CSS blur / filter): 4 cover colours, each a ribbon of 6 soft radial blobs on a sine curve, "lighter" blend over black, drifting; one loop = 24 s (whole cycles, so it closes without a jump); ~30 fps; colours cross-fade in 600 ms on a song change; paused = frozen and dimmer (the loop ends, the last frame stays). The loop only runs while the Music tab is active, the window is really visible (`shared/core/visibility.ts`) and the wave is allowed. Works in the big player and the lyrics view (same layer).
- NEW pure `tabs/music/waveColours.ts` (`topColoursOf`) + `waveColours.test.mjs`: distinct vivid hues (at least 40 degrees apart), lightness held to 35-60 %, shifted copies when the cover has fewer hues, soft white-grey for a grey / black-and-white / unreadable cover. `coverPalette.ts`: new `topColours(url, n)` (32 x 32 read, cached; the 1-line wrapper around it).
- Black base: `music.ts` adds `lm-black` to the two `.lm-bg` layers (`musicWave.css` hides the aurora meshes, veil and sheen; the attached island's shoulders mirror the class, so they are black too) and the island base is tinted black (`tintIsland("0, 0, 0", ...)`). A readability veil (light on the cover side, darker on the lyrics side) sits on top of the wave.
- Hooks in `music.ts` only (1-2 lines each): import, wave layer in the view, `applyTheme` (black), `updateTheme` (`setCover`), `render` (`setPlaying`), `setActive`.
- Rules: Eco mode and game mode = black, no wave (the loop stops at once; `onEcoChange`); Settings "Music player colours" = island theme = no wave and no black (unchanged old path). Light mode: the island is always dark (the white theme is Settings only), so nothing to do. Off switch: `MUSIC_WAVE_ON = false` in `musicWave.ts` = the old aurora is back.
- Not changed: the small card, the pill and the Mochi still use the album gradient (only the big player is black).
# Music upgrade, Phase 2: lyrics for every player except YouTube videos (+ badge / icon fix)

User: "start phase 2". `Lyra` only. tsc 0 errors (ran). `lyricsGate.test.mjs` 8 pass (ran). NOT visually tested.

- NEW `tabs/music/lyricsGate.ts` (pure): `lyricsRequest(state)` = the `/lyrics` query or `null` (nothing to ask); `wantsLyrics`; `cleanTrack` (strips "(Official Video)", "[Lyrics]", "- Topic", "VEVO", " - YouTube"; splits "Artist - Title" when the artist is empty); `isYouTubeVideo`; `LYRICS_SKIP_YOUTUBE = true` (YouTube Music counts as a music player). Spotify is sent exactly as before; other players get no album.
- The 4 Spotify-only gates now use it: `tabs/music/music.ts` (`loadLyrics`; the lyrics button is hidden when the session gets no lyrics), `tabs/music/lyricsLine.ts`, `islandLyrics.ts` (`paintArtistLine`, `syncLyricTicker`). Engine unchanged (it already copes with no album / no duration).
- Fix (user screenshots): the big player showed the Spotify logo over Brave's icon (`musicLiner.css` rule out-weighed `musicBadge.css`): rule added at the END of `musicBadge.css`. `islandCompactMusic.ts sourceIconFor`: icon requests now have one wait per app (was one 5 s clock for all apps, so a second app never got asked).

# Music upgrade, Phase 1: the big player for every app + the playing app's icon on the cover

User: "Music upgrade, Riff style" (HANDOFF.md > Next jobs), Phase 1 only. `Lyra` only. tsc NOT run, NOT visually tested (the user runs `cd desktop; npx tsc --noEmit` and tries a Spotify song, a Brave video and VLC).

- `desktop/src/windows/island/views/views.ts`: the small Music card now grows into the big player for ANY app that owns a media session (the old rule "only Spotify, Brave / VLC stay on the small card" is gone; kept as a comment).
- NEW `tabs/music/musicBadge.ts` + `musicBadge.css`: `paintSourceBadge(badge, source, title, hasCover)`. Spotify keeps its logo; any other app shows its own icon (`/app/icon?name=` through `IslandCompactMusic.sourceIconFor`, letter tile fallback); no source or no cover = no badge (`data-sb` = spotify | app | none). It repaints when the icons arrive (window event `lyra:source-icon`).
- Hooks (1-2 lines each): `tabs/music/music.ts` (big player), `views/peek.ts` (small card), `islandCompactMusic.ts` (pill + the `lyra:source-icon` dispatch in `loadSourceIcons`), `island.ts` (`setBadgeIconProvider(...)` after `compactMusic` is created).
- Buttons: they already go through the Windows media session (`spotify/win.rs control()`). The UI now hides only what that session says it cannot do (`IsPreviousEnabled` / `IsNextEnabled` / play-pause, already delivered as `canPrev` / `canNext` / `canToggle`): `shared/core/nowPlaying.ts` carries the three flags, `island.ts` feeds them, `views/peek.ts` hides play-pause / next, `tabs/music/music.ts` hides previous / next / play-pause (visibility, the row keeps its shape; with no song they stay the usual dimmed buttons). The pill has no transport buttons. Nothing is faked.
- Not changed: the Mochi still grooves only to Spotify (`spotifyPlaying()`); no Rust change.

# From the small idle pill into a tab: the battery ring and the time fly into the tab header

User (screenshots 2026-11-25, the resting pill "11:20 PM + green battery ring" and the Mochi tab with battery + date + time in its header): "from the small pill into any tab that got a header we should get the battery and time animation, like going from the small pill into their place on the tab, like the music player animations". `Lyra` only. tsc 0 errors (run from here). NOT visually tested by me: the user must run the app and open a tab from the resting pill (click it / hover-click / a voice "open ...").

- NEW `desktop/src/windows/island/tabs/idleHeaderMorph.ts` + `tabs/idleHeaderMorph.css`: same FLIP idea as the Music morph (`musicMorph.ts`, not touched). Just before the island opens `idleHeaderMorphBegin()` measures the pill's time (`.ic-time`) and battery ring (`.ic-batt`) from `#idle-clock`; right after the tab is on screen `idleHeaderMorphEnd()` slides + scales the tab header's real clock (`.tk-clk`) and ring (`.tk-batt`) from there to their own place (Web Animations, transform only, ~0.44 s, same curve as the shell's grow). The date (`.tk-date`) and the Bluetooth chips unfold out of the old clock place (delayed 70 ms), the tab name fades in, AM / PM brightens, the rest of the tab keeps a short fade (so only the header is there at once). CSS only while `#island.idle-morph`: no `.view.on` / `#content` fade-in, `.tk-info` not clipped (the parts fly outside their box).
- `desktop/src/windows/island/island.ts`: 3 lines: the import, `idleHeaderMorphBegin()` at the top of `setMode` when the island opens, `idleHeaderMorphEnd()` right after `headerMorphEnd(...)` in `syncDom`.
- Only from the RESTING pill (compact, clock layer up). Not from a Spotify pill, toast, timer chip, game pill or a dodged notch. A tab with no header on screen (Music peek / lyrics, Chat, Watch, Camera ...) just opens as before. Not with reduced motion or Eco Mode. `IDLE_HEADER_MORPH_ON = false` in `idleHeaderMorph.ts` brings the old behaviour back (delete the 3 lines in `island.ts` + the 2 files to remove it fully).
- `tabs/tabHeaderMorph.ts` (gamer, tab -> tab) is the other half and is not touched.
- Same look pill = header (user 2026-11-25: "give the small pill the same time and battery ring as the expanded island"): `styles/idleClock.css` now uses the header's type: time Sora bold 15 px (was the UI font 16 px with letter spacing), AM / PM white bold 10.5 px (was grey 10 px), 3 px gap (was 4), ring number in Sora. The ring drawing / size (26 px, bolt, colours) was already the same. The morph no longer brightens AM / PM (same colour now). tsc 0 errors, not visually tested.

# Every tab's header sits at the same place as the Music tab's

User (screenshot of the Music tab, 2026-11-25): "all tabs share the same header but not all of them have the exact placement for it, give it exactly the same placement". `Lyra` only. CSS only (tsc unaffected), not visually tested by me.

- `desktop/src/windows/island/tabs/tabHeader.css` (end of file, "placement"): the shared header now stands at 30 px from the sides and 10 px from the top x the island Size (`--island-scale`), exactly where Music's own header (`musicLiner.css .lm-head`) stands; attached island too. Cause of the drift: Music scaled those offsets with Size while every other tab used fixed px, Apps had 26 px sides and Record a 12 px top. Done with margins on `.tk-head` that cancel each tab root's padding (`--tk-px` / `--tk-py`), top and bottom margins cancel each other, so nothing below the header moves; at Size 1 every margin is 0. The 28 px room for the "Smaller" arrow is now `--tk-sh` in the same block. A tab with other root padding: set `--tk-px` / `--tk-py` for its `.tk-head` there.

# Music: small player <-> big player slide into each other, big player's name / artist look like the small player's

User (screenshots 2026-11-25): "from the small player into the big one we got the same title, name of the artist and wave: can we have an animation going from the small music player into the big one; also the big one has a bold [title], make it exactly the same as the small player". `Lyra` only. tsc 0 errors (run on the user's PC).

- `desktop/src/windows/island/views/peek.ts`: the small player registers its cover / name / artist / wave / play-pause / next with the Music morph (`registerMorphParts("peek", ...)`).
- `desktop/src/windows/island/island.ts`: `setPeek` calls `morphBegin()` before the change (Music tab only); `syncDom()` calls `morphEnd()` once the new card is on screen. The existing engine `tabs/music/musicMorph.ts` (Houman) then slides + grows the real elements from the old card's places (cover, name, artist, wave, play button; prev / progress / shuffle / lyrics / volume rise in). Both directions (tap to grow, arrow to shrink). `MORPH_ON = false` in `musicMorph.ts` brings the old hard swap back.
- `desktop/src/windows/island/tabs/music/musicLiner.css` (end of file): song name weight 800 -> 600 and no letter tightening, artist 600 -> 500, i.e. the small player's type (`peek.css .pk-t1 / .pk-t2`). Sizes stay 17 / 13 px. Delete the last block to get the bold name back.
- `desktop/src/windows/island/styles/style.css` (l.466-467): the closed island's song name (`#spotify-compact-title`) 700 -> 600 and its artist / lyric line 600 -> 500, same type as the small and big player (user screenshot: "remove the bold and make it exactly like the others"). Sizes unchanged.
- Not done yet: pill (closed island) <-> small player, and big player -> pill (see HANDOFF, gamer block).

# Island opens on the small Music card again

User: "when music is playing can u make the island open on the small music player again?" `Lyra` only. tsc not run (1-line flag change).

- `desktop/src/windows/island/views/peek.ts`: `MUSIC_PEEK_ON` is `true` again (was `false` since the "remove this small tab" request). Opening the Music tab now starts on the small card (cover / title / equaliser / play-pause / next); a tap grows it to the full player and the little arrow shrinks it back. Only Spotify can grow; other sources stay on the small card. `island.ts` and `views/views.ts` already read the flag, so nothing else changed. Set it back to `false` to open straight into the full player.

# Island volume HUD: PC volume only, per-app volume pill removed

User (screenshots: "Spotify 81%" vs "Speakers"): "remove ... showing any app volume like spotify, only show the PC volume (the speaker)". `Lyra` only. tsc not run (needs the user's PC).

- `desktop/src/windows/island/islandHud.ts`: `onAppVolume()` is now a no-op (signature kept, so `island.ts`, `client.ts`, `main.ts`, `preview.ts` still compile). The "Speakers" / "Muted" HUD (`onVolume`) is unchanged. The engine still sends `appvolume` events and Settings / voice per-app volume still work; only the notch pill is gone. To bring it back, restore the old body from `revert\island.before_music_peek_removal.ts` logic or git history.

# Island bottom tab bar, page dots and side arrows removed (the "scroller" the user meant)

User (screenshots of the Music tab): "the thing at the bottom with the arrows and scrolling from tab to tab". `Lyra` only. tsc 0 errors.

- Moved to `_removed\`: `tabBottomBar.ts` (hover icon bar + `#tab-dots`), `tabArrows.ts` (side arrows tab -> tab), `styles/tabBottomBar.css`, `styles/tabArrows.css`. Their imports / mounts are gone from `island/main.ts` and `island/preview.ts`. `tabBar.generic` is never set now, so the island adds no extra room at the bottom.
- `views/tabFolds.ts` is no longer imported by anything (kept, harmless). Tab switching is the tab wheel (and voice / the Mochi buttons); to bring the bar back, move the 4 files back and re-add the lines in main.ts / preview.ts.

# Tab scroller removed (Settings > Look > Tab navigation + dock scroller)

User: "remove immediately from settings and everywhere". `Lyra` only (not `Lyra-before-commit`). tsc 0 errors.

- `views/dockScroller.ts` moved to `_removed\dockScroller.ts`; its `FOLDED_INTO` / `HOME_FOLDED` consts live in the new `views/tabFolds.ts` (imported by `tabArrows.ts`, `tabBottomBar.ts`).
- `views/dock.ts`: scroller wiring removed. Settings > Look: the "Tab navigation" radio and its preview scene are gone; `navStyle` is dropped from saved prefs on load (state.ts) and from backups; `.dock-scroll` css removed from `styles/home.css`.
- Navigation is now the tab wheel + the dock only. Comments / PROJECT_MAP.md updated.

# Timer tab restyle like Nusa: sliding tab pill, slide+fade between tabs, Pomodoro rounds bar (Gamer)

UI only (`desktop/src/windows/island/tabs/timer/timer.ts` + `timerLyra.css`). No engine / test change; tsc 0 errors, check.ps1 passed (`test_obs_recording` flaked once under load, passed alone).

- Timer / Pomodoro / Stopwatch switcher: one accent pill that slides and stretches to the active label with a spring. Its position + width are measured from the real buttons (`--tx` / `--tw`, ResizeObserver + `setActive`), so "Pomodoro" / "Stopwatch" are never clipped any more (the old `margin-right: 28px` + `overflow: hidden` is gone).
- Switching tab: the time, the quick row and the button label slide in from the side the new tab sits on (`.lt-swap-f` / `.lt-swap-b`, opacity + transform only, off under Eco Mode).
- Dial: the knob is now a rotated group, so arc and knob sweep together on a tab switch / preset chip (soft ease-out in setup, linear tick while running, none while dragging; a stopwatch minute wrap jumps instead of sweeping back).
- Pomodoro rounds bar (like Nusa): 4 focus segments, a dot per break (teal when done), a short Long segment, numbers under it. On the Pomodoro tab it replaces the old hint line; while a pomodoro runs it fills live. Running sub-text is now `Focus Â· 2 of 4` / `Short break Â· 2 of 4` / `Long break Â· 4 of 4`.
- Start / Pause button and the pill got a soft accent gradient.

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
- island.ts: `LYRIC_PILL_MAX_W` 560 -> 720 (the Mochi slot still adds 40, so the pill is at most 760 px before the Size factor; at Size 120% that is 912 px, at 150% 1140 px, both inside the 1200 px window). Two comments that still said "720 wide" / "720Ã—320 window" now say 1200

What changed
- The cut-off lyric pill at Size 120% was fixed by the wider window (layout.ts `PANEL_W` 1200, island.rs, ETU / Lyrr). This step only lets long lyric lines use the extra room: fewer wrapped rows. No new window size, no full-screen layer (GPU / game-guard / click-through risk, see Lyrr's notes).
- Not built or run. Please run `npx tsc --noEmit` in desktop/, then play a song with long lyrics and check the lyrics-only pill at Size 80% / 100% / 120% / 150%: nothing cut at the sides, long lines wrap onto at most 3 rows, the Mochi slot is not squeezed. Undo before committing: `git restore desktop/src/windows/island/island.ts docs/CHANGES.md`.
- Not touched: the stale comment "720Ã—320 window" in islandGeometry.ts (~l.336, Chill / FlIpPy edit that file), the `BROWSER_W` / `DRAG_ZONE_W` names (not found in island.ts, layout.ts or islandConstants.ts: Lyrr's note about them may be outdated).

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

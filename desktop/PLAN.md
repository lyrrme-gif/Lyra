# Islet: plan (v2)

A tiny project that is ONLY the island (the notch). No voice, no chat, no engine, no Settings.
Purpose: understand how an island works by building one piece by piece, then read Lyra's real island with that knowledge.

> Working across several Claude accounts: read HANDOFF.md first, it has the takeover rules.

## Rules
1. One small step at a time. After each step it runs and you can say what every line does.
2. EVERY line of code gets a comment saying what it does, in plain words (HTML, CSS, TypeScript, Rust). Only files that cannot hold comments (package.json, tauri.conf.json is the same) are explained line by line in NOTES.md instead.
3. Nothing is copied from Lyra until you understand it. Then it is allowed, one piece at a time.
4. One git commit after every phase (so you can always go back).
5. If a phase feels too big, split it. Slow is fine.

## Decisions (from you)
- TWO modes:
  - ATTACHED (notch): stuck to the top edge of the screen. Shape from your screenshot: flat on top, the top corners flare outward into "shoulders" that curve into the screen edge, rounded bottom corners, black.
  - FLOATING: a free pill with a small gap under the top edge, rounded on all corners, like Lyra's.
- Tabs: yes (starter tabs: Clock and Timer), but our own way.
- ONE size when open: every tab uses the same expanded size, and there is one smaller closed size. No per-tab sizes. (Simpler, fewer bugs, and the content is designed to fit.)
- Windows only.
- Smoothness: aim for the screen's full refresh rate (60 fps minimum, 120 / 144 fps on a faster screen). We only animate cheap things, and we measure the real frame rate with the browser's Performance panel in Phase 3 instead of guessing.
- Not planned now: tab-to-tab morph, pixel-jump fixes. Only if the problem actually shows up.
- Settings menu: YES, built step by step WITH every feature (each feature adds its settings in the same step), not at the end. The running list is in SETTINGS.md. (This replaces the old "no Settings" rule.)
- Tabs: planned on paper first. No tab code until the plan is agreed.

## What we use (same stack as Lyra, so what you learn transfers)
| Thing | What for | On this PC |
|---|---|---|
| Node + npm | runs the dev tools | node 24, npm 12: installed |
| Vite + TypeScript | the page (HTML / CSS / TS), no framework | comes with the project |
| Rust + Cargo | builds the native window | rust 1.99: installed |
| Tauri | turns the page into a transparent always-on-top window | comes with the project |
| WebView2 | draws the page on Windows | installed |
| Visual Studio build tools | Rust needs them on Windows | installed |
| git | commits | installed |

Check before starting: Lyra's `desktop/package.json` shows which Tauri major version Lyra uses. We use the same one.

## The pieces of the island (what we learn, in this order)
1. Shape and size: a black pill, and changing its size.
2. State: "closed" and "open" (a tiny state machine, like Lyra's `fsm.ts`).
3. Motion: a spring, so the size change feels alive (see "What is a spring" in the chat; also explained in NOTES.md).
4. Content: tabs, one visible at a time, with a "this tab is on screen now" hook (like Lyra's `views.ts` + `setActive`).
5. The notch shape: the flared shoulders.
6. Two modes and switching between them.
7. The window: transparent, no border, always on top, positioned for each mode, clicks pass through empty parts (Rust side).

## Phases (each: what we build / what you learn / done when)

**Phase 0: setup.** Vite + TS project, git repo. Done when `npm run dev` shows an empty page.

**Phase 1: the floating pill (browser only, no Tauri).** A black rounded pill centred near the top, plain HTML + CSS. Learn: layout, border-radius, CSS variables. Done when it looks like Lyra's floating pill.

**Phase 2: open / closed, one fixed size each.** Click to open, click to close. A `mode` variable and one function that applies it (instant change for now). Learn: why one state variable + one apply function beats scattered `if`s. Done when it switches between the two sizes.

**Phase 3: motion.** Replace the instant change with smooth motion, in 3 steps: (a) a CSS transition with a custom speed curve (cubic-bezier: fast at first, then slower, like the speed graph in a video editor), (b) our own spring function, (c) compare both side by side and keep the one you like for the opening. Learn: speed curves vs springs, requestAnimationFrame. Done when it opens smoothly and we have measured the frame rate.

**Phase 4: tabs.** Clock tab, Timer tab, a small dock to switch. A view list (`Map<name, view>`) and `setActive(on)` called on the shown view only. Learn: the pattern Lyra uses for all its tabs. Done when switching works and the hidden tab does no work.

**Phase 5: the notch shape.** Draw the attached shape with the flared shoulders (SVG path or CSS mask). Learn: how a shape that is not a rectangle is cut out. Done when it matches your screenshot.

**Phase 6: two modes.** A setting `attached | floating` that swaps the shape and the gap from the top, and the spring still works in both. Done when one button switches the look.

**Phase 7: the real window (Tauri).** Transparent, frameless, always on top, top-centre; the attached mode sits exactly on the top edge, the floating one a few pixels lower. Learn what Rust does and what the page does. Done when it floats over your desktop.

**Phase 8: click-through.** Empty parts of the window let clicks reach the apps below. Learn why this needs Rust. Done when you can click things next to the pill.

## Planned folder layout (created phase by phase, not now)
```
Islet/
  PLAN.md            this file
  NOTES.md           what we learned, in your words (updated every phase)
  index.html
  package.json       (package name: islet, npm names cannot have an apostrophe)
  src/
    main.ts          starts everything
    state.ts         mode (open / closed), look (attached / floating), current tab
    notch.ts         the island: size, open / close, shape
    spring.ts        the spring helper
    views/           one file per tab (clock.ts, timer.ts)
    style.css
  src-tauri/         Rust side (from Phase 7)
```

## Not in this project
Voice, chat, engine / Python, Mochi, Spotify, themes, auto-hide, per-tab sizes, tab morph.

## Risks to watch
- The apostrophe in the folder name can break some scripts and quoting. If something fails with a strange path error, first try renaming the folder to `Islet`.
- Windows display scaling (125% / 150%) can cause 1-pixel jumps. Only handled if we actually see it.

## Open questions
- Where does the settings menu live: a tab inside the island (gear icon), a panel under it, or its own window?
- What does the closed pill show: nothing, the time (and the timer countdown), or the active tab icon?
- How do you switch tabs: a dock of icons (bottom or top), keys, scroll?
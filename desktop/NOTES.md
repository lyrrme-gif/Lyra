# NOTES: what each file is (in plain words)

Updated every phase. Written for someone who is learning, so nothing is skipped.

## Phase 0: the setup

### The tools
- **Node.js**: lets us run JavaScript tools on the PC (not only in a browser).
- **npm**: Node's tool that downloads other tools ("packages") and runs our commands.
- **Vite** (version 8): our dev tool. It serves the page while we work and reloads it when we save. The command `npm run dev` starts it, and the page opens at http://localhost:5173.
- **TypeScript** (version 7): JavaScript plus "types". The checker (tsc) warns us about mistakes before the code runs, for example using a box that might not exist.

### The commands (`npm run ...`)
- `npm run dev`: starts Vite so we can see the page. Stop it with Ctrl+C.
- `npm run check`: runs the TypeScript checker only. It prints nothing if everything is fine.
- `npm run build`: checks, then makes the finished page in a `dist` folder. We do not need it yet.

### The files
- **package.json**: the project's ID card. JSON files cannot hold comments, so here it is line by line:
  - `"name": "islet"`: the project's name. It has no apostrophe because npm does not allow one.
  - `"private": true`: never publish this to the public npm website by accident.
  - `"version": "0.0.0"`: the project's version number; we do not use it.
  - `"type": "module"`: our files use the modern `import ... from` style.
  - `"scripts"`: the short names for commands (see above). `"dev": "vite"` means `npm run dev` runs Vite.
  - `"devDependencies"`: the tools we downloaded (typescript and vite). "dev" means they help us build, they are not part of the finished page. The `^` means "this version or a newer compatible one".
- **package-lock.json**: written by npm. It remembers the exact version of every downloaded tool so the project installs the same way everywhere. We never edit it by hand.
- **node_modules/** (folder): where npm puts the downloaded tools. It is big, it can always be recreated with `npm install`, and git ignores it.
- **tsconfig.json**: the rules for the TypeScript checker. Every line has a comment.
- **.gitignore**: tells git which things not to save (node_modules, dist, the Rust build folder).
- **index.html**: the page itself. It has an empty box `<div id="app">` (the island will go there) and loads the style and the script.
- **src/main.ts**: our code. For now it only finds the empty box and prints a message in the console (press F12 in the browser to see it).
- **src/style.css**: the look. For now only a light blue-grey background, so a black island will be easy to see.
- **PLAN.md**: the phases and the decisions.
- **HANDOFF.md**: the rules for working across several Claude accounts, and the live task notes.
- **NOTES.md**: this file.
- **Start_Islet.bat**: double-click it to start the project: it opens the folder it lives in, downloads the tools if they are missing (first run only), starts the Vite server and opens the page in your browser. Close its window to stop the server. Like Start_Lyra.bat, but with no backend to wait for. In Phase 7 it will start the real window instead of the browser.

## Phase 1: the floating pill

What we made: a black pill, centred near the top of the page, only HTML + CSS (no TypeScript yet).

### The ideas
- **HTML is the boxes, CSS is the look.** index.html now has two boxes, one inside the other: `#app` (the container) and `#notch` (the pill). The `#` in CSS means 'the box with this id'.
- **CSS variables** (`--notch-w` and the others, written in `:root`): a name for a value, written once and reused with `var(--name)`. To make the pill wider later we change one line, not five.
- **Flexbox** (`display: flex` on `#app`): a layout mode for centring things. `justify-content: center` centres left to right, `align-items: flex-start` keeps it at the top. That is how the pill is centred without calculating any positions.
- **Padding** (`padding-top` on `#app`): empty space inside the box. It pushes the pill down by the gap, which is what makes it 'floating'. In the attached notch look, this gap will be 0.
- **border-radius**: how round the corners are. Half the height (`calc(var(--notch-h) / 2)`) turns the short sides into half circles = a pill. `calc()` lets CSS do the maths.
- **box-sizing: border-box**: a box's width includes its padding and border, so what we write is the size we get.

### Sizes now
Closed pill: 200 x 36 px, 10 px below the top edge. These are only starting values, we will tune them when we have the open size.

### How we checked
A headless Chrome screenshot of the page at 700 x 160: the pill was centred, black, fully rounded, with the gap above it.


## Phase 2: open / closed

What we made: click the pill and it opens to a bigger size; click again and it closes. The change is instant (motion comes in Phase 3).

### The ideas
- **One state variable + one apply function.** The island's mode lives in ONE place (`state.mode` in `src/state.ts`). ONE function (`applyMode` in `src/notch.ts`) turns that mode into what you see. Nothing else is allowed to change the look. Why: if ten places each changed the size with their own `if`, they would sooner or later disagree (memory says closed, screen shows open). With one variable and one function that cannot happen.
- **`type Mode = "closed" | "open"`**: tells the TypeScript checker the only two legal values. A typo like `"opne"` is caught before the code runs.
- **`setMode`** changes the memory and the screen together, always in that order (memory first, then screen from memory). **`toggle`** flips closed <-> open. **`initNotch`** shows the starting mode and attaches the click listener.
- **`data-mode` attribute**: the code only writes `data-mode="open"` (or `"closed"`) on the pill's box. It does NOT touch sizes. The CSS rule `#notch[data-mode="open"]` holds the open size. So: TypeScript decides WHICH mode, CSS decides how each mode LOOKS. Changing a size later means editing only the CSS variables.
- **Variables added in style.css**: `--notch-r` (closed corner 18px), `--notch-open-w` (420px), `--notch-open-h` (180px), `--notch-open-r` (open corner 32px). The open numbers are placeholders we will tune.
- **`cursor: pointer`**: the hand cursor, to show the island can be clicked.

### The files now
- **src/state.ts**: the `Mode` type and the one `state` object.
- **src/notch.ts**: `applyMode`, `setMode`, `toggle`, `initNotch`.
- **src/main.ts**: finds `#app` and `#notch`, then calls `initNotch`.

### Sizes now
Closed 200 x 36 (corner 18). Open 420 x 180 (corner 32).

### How we checked
`npm run check` and `npm run build` pass. A headless Chrome script sent real mouse clicks and measured the pill: start closed 200x36, after click 1 open 420x180, after click 2 closed 200x36 again. A screenshot of the open state showed the rounded black card.


## Phase 3a: smooth motion with a speed curve

What we made: the pill now glides between closed and open instead of jumping. Only CSS changed, no TypeScript.

### The ideas
- **transition**: a CSS rule that says "when this value changes, do not jump, move to the new value over some time". We put it on #notch for width, height and order-radius, so the size and the corners glide together. The TypeScript code did not change at all: it still only writes data-mode, and the browser animates the difference.
- **cubic-bezier(x1, y1, x2, y2)**: the speed curve, a graph of progress (up) over time (right). A straight line = constant speed. Ours, cubic-bezier(0.22, 1, 0.36, 1), shoots up almost at once and then flattens, so the island starts fast and lands softly.
- **Two new variables**: --notch-time (400ms) and --notch-ease (the curve). To feel a different motion we change one line.

### How we checked

pm run check passes. A script clicked the pill and read the width every frame: 200 at 0 ms, 306 at 50 ms, 368 at 100 ms, 398 at 150 ms, 411 at 200 ms, 420 at 400 ms. Big steps first, tiny steps at the end = the curve works. About 63 frames per second in the headless browser (the real frame rate is measured properly in step c).

### Note for later
Animating width and height makes the browser re-layout every frame. That is fine for one small island, and step c will measure it. The spring in step b will move the same values from our own code.


## Phase 3b: our own spring

What we made: a second way to move the island, a spring we wrote ourselves. The CSS curve from 3a is still there and is still the default. Press the **M** key on the page to switch between them (the browser console, F12, says which one is on).

### What a spring is
Imagine the island tied to its target (the open or closed size) with a spring. Far from the target, the spring pulls hard. Close to it, it pulls gently. Friction slows the movement. Because the island is moving fast when it arrives, it slides a little past the target and gets pulled back: that small bounce is what makes it feel alive. A speed curve (3a) can never overshoot, a spring can.

### The ideas
- **Two numbers describe the feel.** stiffness (how hard it pulls) and damping (friction). Ours: 300 and 26. More damping = less bounce, more stiffness = faster. They live at the top of src/notch.ts (SPRING).
- **Physics in three lines** (src/spring.ts): acceleration = pull toward target minus friction; acceleration changes the speed; speed changes the position. Repeated in tiny slices of at most 1/240 s so it stays accurate.
- **requestAnimationFrame**: the browser calls our function once before every screen redraw (60 times per second on a 60 Hz screen, 144 on a 144 Hz screen). That is how we follow the refresh rate automatically.
- **One number moves, the size follows.** The spring only moves a progress number: 0 = closed, 1 = open (it may go a bit past 1 or below 0: the bounce). paint turns that number into width, height and corner size, with lerp (a point between the closed and the open value). The sizes are still read from the CSS variables, so style.css stays the one place with the numbers.
- **It can be interrupted.** A click in the middle of a movement only changes the target. Position and speed are kept, so the island turns around smoothly instead of jumping.
- **Two engines, never together.** data-motion="spring" switches the CSS 	ransition off (style.css), otherwise the CSS glide and our spring would fight over the same size. Switching engines does not make the island jump.
- **The rest is the same as Phase 2:** state.ts remembers mode (closed / open) and now motion (curve / spring); pplyMode is still the one function that makes the screen match.

### The files now
- **src/spring.ts** (new): createSpring, the spring helper.
- **src/state.ts**: new Motion type and state.motion.
- **src/notch.ts**: spring, paint, pplyMotion, the M key.
- **src/style.css**: one new rule, #notch[data-motion="spring"] with no transition.

### How we checked

pm run check passes. A script pressed M, clicked, and read the width every frame: 204 at 11 ms, 274 at 60 ms, 350 at 110 ms, 398 at 160 ms, 419 at 210 ms, a peak of 425 at 277 ms (the bounce), 421 at 410 ms, 420 at 610 ms (settled). Closing dipped to 195 and settled at 200. A click 120 ms into the opening turned it around and it ended closed at 200. Pressing M again gave back the CSS curve, with no leftover inline sizes, and it opened to exactly 420 with no overshoot.


## Phase 3c (first half): both engines side by side

What we made: the page now shows TWO islands next to each other, each with its name under it: **Curve (CSS cubic-bezier)** and **Spring (our own)**. One click on either island opens or closes both at the same moment, so you can compare how they move. The M key is gone (not needed any more).

### The ideas
- **id becomes class.** An id must be unique on a page, so two islands cannot both be #notch. A **class** can be used on many boxes. In CSS an id is written #notch and a class .notch. That is the only reason the selectors in style.css changed.
- **data-motion in the HTML.** Each island says in index.html how it moves: data-motion="curve" or data-motion="spring". notch.ts reads it (eadMotion) and only builds a spring for the spring island. The CSS rule .notch[data-motion="spring"] still switches the CSS glide off for that island.
- **One mode for all.** The memory is still ONE variable (state.mode). setMode updates it and then applies it to every island in the islands list. So the two can never disagree, and a click on either one flips both. This is the same idea as Phase 2, just with a list.
- **querySelectorAll** (main.ts) finds every box with the class and gives a list; initNotch gets that list.
- **A slot** = an island plus its name (.slot). The slot has a fixed height (the open height plus 50px), and the name is pushed to the bottom with margin-top: auto. So the name stays still while the island grows and shrinks. lex-wrap lets the second slot drop under the first one in a narrow window.

### The files now
- **index.html**: two .slot boxes, each with a .notch and a .label.
- **src/style.css**: .notch instead of #notch, new .slot and .label rules, gap and lex-wrap on #app.
- **src/state.ts**: back to only mode (the engine is now per island, not global).
- **src/notch.ts**: the islands list, pplyMode for one island, setMode for all.
- **src/main.ts**: finds all the islands.

### How we checked

pm run check passes. A script clicked the spring island and read both widths on every frame. At 100 ms the curve island was at 380 and the spring island at 347; the curve stays below or at 420, the spring peaks at 424.8 (the bounce) and both settle at 420. The names stayed at the same height all the time. Clicking the curve island closed both (the spring dips to 195 and settles at 200). In the same test the browser drew frames at most 19 ms apart, but that was a headless browser, not your screen: the real frame-rate measurement is still to do.

### Still to do in step c
You pick the engine you like. Then we measure the real frame rate on your screen with the browser's Performance panel, and remove the engine you did not pick.


## Phase 3 finished: the spring wins, custom sizes, frame rate

You compared the two ways of moving and chose the **spring** (you liked the small bounce). So the CSS curve, the second island and the names under them are removed again (they stay in git, commit 01c2e44). The page is back to ONE island, `#notch`. Phase 3 is now done.

### Custom sizes: the island can be any size
- **The spring now moves real pixels, not a 0-to-1 number.** There are three springs, one each for width, height and corner roundness, all with the same two settings so they move together. Each spring only needs a target: "go to 700". That is why ANY size works, and why you can change the target in the middle of a movement: the island keeps its position and speed and turns smoothly to the new target. (A speed curve cannot do this: it always plays the same path from A to B.)
- **sizeOf(mode)** (notch.ts) is the one place that turns "closed" or "open" into a size, by reading the CSS variables. Closed corners are half of the smaller side (a pill). Open corners come from `--notch-open-r` but never more than half of the width or height.
- **setSize(mode, width, height)** changes a size while the page runs: `"open"` changes the big size, `"closed"` the small one. It writes the CSS variables and the springs move to the new size. It refuses nonsense (negative, not a number, smaller than 10 px) with a clear error. Try it: open the page, press F12, click Console and type `notch.setSize("open", 700, 260)` then click the island. Style.css keeps the START sizes.
- **The bounce grows with the distance.** It is about 2 to 3 percent of how far the island travels: 5 px for a 220 px change, about 6 px for 260 px more, bigger for a huge change. A tiny change bounces by a fraction of a pixel. If a very big island bounces too much, raise `damping` a little.
- **Rest limits in pixels.** The spring stops when it is closer than 0.01 px and slower than 0.1 px per second (spring.ts), then it writes the exact target. So at rest the island is exactly 420 px, never 419.99.

### The frame-rate readout
- **src/fps.ts**: after every click it counts the frames the browser draws for 800 ms and prints, bottom-left, for example `144 fps, longest gap 7.0 ms`. The frame rate should match your screen (60, 120, 144...). The **longest gap** is the important number: if one gap is much longer than the others (say 40 ms on a 60 Hz screen), the movement stuttered there.
- **requestAnimationFrame** gives us the time of each frame, so we measure the real screen, not a guess.
- It is a developer tool. We delete it in Phase 7.

### The files now
- **index.html**: one `#notch` and the `#fps` readout.
- **src/style.css**: only the START look (no transition, no open rule, no labels). `--notch-r` is gone (closed corners are calculated).
- **src/spring.ts**: pixel-sized rest limits.
- **src/notch.ts**: three springs, `sizeOf`, `moveTo`, `applyMode`, `setMode`, `toggle`, `setSize`, `initNotch`.
- **src/fps.ts** (new) and **src/main.ts** (also puts `setSize` on the page as `notch.setSize` for the console).

### How we checked
`npm run check` passes. A script (real clicks, every frame read) checked 11 things, all passed: start 200x36; open exactly 420x180 with a bounce to 425 / 183; the fps readout updates; `setSize("open", 700, 260)` while open (ends exactly 700x260, bounces to 706); a smaller open size 300x50 (corners become 25); a custom closed size changed in the MIDDLE of closing (ends 120x24); reopening uses the custom size; the open size changed in the middle of opening (ends 600x220); bad input is refused with a message and nothing changes; changing the size of the mode we are not in does not move the island; closing returns to 200x36. The test browser measured 60 fps (headless, so that is not your screen: click the island on your own screen to see your real number).

### Pixel jumps (what to watch)
During the movement the sizes have decimals (424.94 px), which is normal. At rest the sizes are exact whole numbers. The risk is a blurry edge at 125 / 150 percent Windows scaling, or when the free space left and right of the island is an odd number (the island then sits on a half pixel). We only fix it if we see it; in Phase 7 we place the real window ourselves.


## Phase 8: click-through, and idle step 4: hover wake-up (2026-12-09)

### The problem
The island window is 420x190 and transparent, but the empty part around the small island still caught clicks, so you could not click the apps below it. A web page cannot make "holes" in its own window: only the window itself (Rust) can say "ignore the mouse". That is why this phase needs Rust.

### How it works (two sides that talk to each other)
- **Page side, src/clickthrough.ts**: asks the browser where the island is (`getBoundingClientRect`, in CSS pixels from the top-left of the window) and sends the four numbers to Rust with `invoke("set_island_rect", ...)`. It sends at the start, and while the island glides (the `transitionrun` event) it watches every frame until the island has stayed still for 5 frames. It never sends the same rectangle twice, and it does nothing in a normal browser tab (no Rust there).
- **Rust side, src-tauri/src/main.rs**: keeps the last rectangle, and a thread looks at where the cursor is every 16 ms. Cursor inside the rectangle: the window takes the mouse. Cursor outside: `set_ignore_cursor_events(true)`, so the click goes to the app below.
- **npm package @tauri-apps/api**: gives the page the `invoke` function. It is the only new dependency.

### Hover wake-up (idle step 4)
- **src/notch.ts**: new function `wake()`. If the mode is "mini" it calls `setMode("closed")`, which also starts the idle timer again, so the island can shrink again later. `initNotch` calls it on `mouseenter` (the cursor touches the island, no click needed). In any other mode `wake()` does nothing.
- A click on the mini pill still does nothing (`toggle` ignores it), only the hover wakes it.

### How we checked
`npx tsc --noEmit` and `npx vite build` pass. A headless Chrome script (idle delay 300 ms) checked 3 things, all passed: the island starts closed, it shrinks to mini after the idle delay, and moving the cursor onto the mini pill brings it back to closed. The real click-through (clicking an app next to the island) can only be seen in the real window, with Start_Islet.bat.

### The window is the whole screen (2026-12-09)
The window used to be a fixed 480x190 (width and height in tauri.conf.json). Now main.rs (setup) makes it exactly as big as the screen it starts on (`set_size` with the monitor size) and puts its top-left corner on the screen corner (`set_position`). The numbers 480 and 190 in tauri.conf.json are only the starting size for a split second. The island is still centred at the top by the CSS (flex), and click-through lets every click outside the island fall through, so the big empty window blocks nothing. Result: a bigger island later needs no window change. If the Windows taskbar ever hides itself while the island runs, make the height one dot smaller than the screen.

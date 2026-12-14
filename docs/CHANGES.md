## 2026-12-14 WAKE-WORD-LEFTOVERS removed (engine + docs; the island is the Islet copy and has no wake word either)
The wake word detector was already gone (see the 'wake-word cleanup' entry); this removes what was left of it. NOT run: no shell in that session, so no tests, no import check (a shell session must run `python -m pytest` per file for engine/tests/voice, engine/tests/core and engine/tests/brain, and `python -m engine.core.main`).
- engine/voice/voice.py: `WAKE_PATTERN`, the `WAKE_WORDS` import, and the `standby` argument of `listen()` (it logged "Standby: listening for wake word..."; nobody passed it). Docstring now says exit/standby patterns.
- engine/core/config.py: `WAKE_WORDS` (it was built from `settings_store.wake_phrases()`); section renamed 'Exit / standby phrases'; barge-in comment no longer says 'wake-word standby'. `EXIT_PHRASES` and `STANDBY_PHRASES` stay (voice commands 'go to sleep' / 'goodbye forever').
- engine/core/settings_store.py: `wake_phrases()` (only config.py used it). `wake_name()` stays (it is the assistant's NAME, tests use the `wake_name` setting).
- engine/voice/ptt.py and engine/voice/dictation.py: the microphone hand-over hooks `_before_record` / `_after_record` + `hook_paused` (nothing ever set them; they paused 'the wake-word microphone').
- engine/brain/llm_warm.py: `_mentions_wake_name()` and the `need_wake` argument of `note_partial()` (the only caller, ptt.py, passed need_wake=False; it now calls `note_partial(ptext)`).
- Comments only: engine/core/main.py, engine/voice/streaming_stt.py, engine/voice/ptt.py, engine/requirements.txt (comment lines that mentioned wake word / wake.py).
- Docs: docs/QUICK_START.md (the 'You MUST say the wake word first' section is now push-to-talk: hold Right Ctrl, talk, release; troubleshooting and tips rewritten), PROJECT_MAP.md (4 places), README.md (1 place).
- KEPT on purpose: engine/voice/stt.py `_WAKE_NAME_RE` / `_canonical_wake_name()` (a spoken command may still start with 'hey lyra' / 'lyra' and the name is stripped; tests use 'hey lyra open notepad'), the `wake_name` setting, and `STANDBY_PHRASES`. Old entries in this file and docs/MOVES.md still mention the wake word as history.

## 2026-12-10 GLASS2-FPS (TEST, to measure GPU / CPU cost)
Capture of the desktop behind the island doubled: Rust `MAX_FPS` 30 -> 60 (desktop/src-tauri/src/glassdxgi.rs, shared with the Glass theme), glass2Capture.ts `FRAME_PILL_MS` 33 -> 16 (about 60 pictures / s on the pill) and `FRAME_EXPANDED_MS` 80 -> 33 (about 30 / s expanded). Pictures only come while the desktop behind actually changes. To restore: 30 / 33 / 80. The Rust change needs a recompile (tauri dev); cargo check not run; tsc OK (only coverTilt), tauriGuard OK.

## 2026-12-10 GLASS2-SOFTRIM
User wanted a frame back but quieter. Bulge mode only: the lens shader draws a very faint 1 px rim along the bent edge (alpha 0.07, up to 0.14 on the upper edge) plus a wide soft inner glow (0.025), block `GLASS2-SOFTRIM` in glass2Capture.ts (no diagonal gradient, no bright band like GLASS2-FRAME). Library rings stay hidden. tsc OK (only coverTilt), tauriGuard OK; not seen live.

## 2026-12-10 GLASS2-NOFRAME
User did not want the light rim: the shader rim block (GLASS2-FRAME) is removed again. In Bulge mode the library rim rings stay hidden, so no frame is drawn at all. Water / None still show the library rings. tsc OK (only coverTilt), tauriGuard OK; not seen live.

## 2026-12-10 GLASS2-FRAME
The library rim ring (.lg-host, pill shaped) did not follow the bent edge. In Bulge mode it is now hidden (glass2.css `#lg-layer[data-fx=lucent] .lg-host`) and the lens shader draws a similar thin rim (135deg gradient, brighter toward the lower right, ~1.5 px) along the DEFORMED edge (glass2Capture.ts, block `GLASS2-FRAME`). Approximation of the library look, tune band width / gw numbers there. Water / None keep the library rings. tsc OK (only coverTilt), tauriGuard OK; not seen live.

## 2026-12-10 GLASS2-BEND
The Glass 2 edge itself now bends outward toward the cursor (silhouette bump, like a drop), inside the existing Bulge effect (setting glass2Effect = bulge).
- glass2Capture.ts: canvas.lg-cap has a transparent margin BEND.margin (40 css px, GLASS2_BEND_MARGIN in glass2Settings.ts) on every side; the lens shader's shape is `sdShape = sdPill - gaussian bump` (BEND.px 16 css px, BEND.sigma 40) around the smoothed cursor, scaled by the bulge strength, so alpha, normal, meniscus and bend follow the deformed edge. New uniform `pillh` (pill half size); drop / bulge coordinates are now relative to the margin-expanded canvas.
- glass2Layer.ts syncClip(): the expanded island clip-path is `inset(-margin round radius+margin)` so it does not cut the bump. The library rim rings (.lg-host) are still plain pill shaped (do not follow the bump). tsc OK (only coverTilt), tauriGuard OK. Needs tauri dev restarted; not seen live. Tune: BEND.px / sigma, BULGE.reach. If the bump is cut off, something above #lg-layer clips (overflow hidden on #island).

## 2026-12-10 GLASS2-LUCENT (cursor bulge; the Lucent look was tried and REVERTED the same day)
Glass 2 keeps its OLD look (library rim rings + plain lens). Only the cursor effects stay.
- New setting `UiExtras.glass2Effect` = "lucent" (shown as Bulge, default) | "water" | "off" (state.ts, backup.ts, registry.ts; Settings > Look, row Glass 2 effect, only for the Glass 2 material).
- glass2/glass2Capture.ts: lens shader `lucent` + `bul` uniforms = cursor bulge only: magnify toward the cursor 30%, meniscus 26 px up to ~49 px, ray bend +70%, (the drawn light ring around the cursor was removed on request). Active with the cursor inside or within BULGE.reach (56 px) of the island. followBulge() eases strength / position (BULGE.tauK / tauPos); redraws every frame only while it moves. Water = unchanged GLASS2-WATER, only when the setting is water. Mode read live from State.extras, mirrored to #lg-layer[data-fx].
- Removed again: the Glass COMPOSITE look block in the shader (veil, inner shadow, Fresnel, lip, sheen, band, caustic) and the css rule hiding .lg-host. tsc OK (only coverTilt), tauriGuard OK. Needs tauri dev restarted; not seen live.

## 2026-12-10 GLASS2-WATER
User: a water effect that follows the mouse wherever it goes on the island (Glass 2). glass2Capture.ts only. The cursor is read from State.mouse (window css px, fed by the Rust cursor poll through islandPointer.onCursor, so it also works while the island window is click-through; no new DOM listener). followCursor() in tick(): while the cursor is inside the layer rectangle it spawns a "drop" every RIPPLE.step = 16 px of travel (at most every 45 ms), amplitude 0.45 + speed / 1500 (max 1), plus one splash (0.7) when it enters; ring buffer of DROPS = 8 (position in window px so a ripple stays on the same screen spot). FRAG_LENS: uniform vec4 drops[8] (x, y layer device px y-down, age s, amplitude) + ripple (strength, device px): each drop sends a ring outward at 150 css px / s (gaussian envelope 16 px, wavelength about 31 px, amplitude falling with distance and fading out between 0.7 and 1.7 s); the picture is bent along the ring slope (up to RIPPLE.px = 10 css px per drop, added to the lens uv before the prism split, so the bend and rim still work), and the height / slope shade it (slopes facing up-left catch light, others darken 12 %, crests a touch brighter). Cost: the lens is redrawn EVERY frame only while a drop is alive (about 1.7 s after the cursor stops); a still cursor costs nothing, like before. Drops are cleared when Glass 2 is switched on. tsc OK (only coverTilt), tauriGuard test OK. Not seen live; needs tauri dev restarted; shader compile not run on a GPU (console: "glass2 lens shader failed" + the GLSL error if it fails). Tune: RIPPLE at the top of glass2Capture.ts (px = strength, step = how often drops spawn, minMs, life must match the 1.7 in the shader), shader numbers 150 (speed), 16 (ring width), 5 (wavelength), 0.20 / 0.12 / 0.05 (shading). Turn off: RIPPLE.on = false.## 2026-12-10 GLASS2-GLASSLENS
User: give Glass 2 the exact lens of the Glass theme. glass2Capture.ts only (rewritten lens): FRAG_LENS is now the optics of glass/glassCanvas.ts COMPOSITE, same numbers: curved meniscus 26 px wide (height sqrt, bend = rimF^1.5), inward ray bend LENS.refraction 46 css px, prism rim (R / B pulled apart 2.2 px inside the outer 3.5 px), blur / sharp mix with LENS.clarity 0.82 (rim fully, centre 0.55 and fading to 0 over bright desktops), vibrancy 1.38, antialiased pill edge from the island's four animated corner radii (top-right, bottom-right, top-left, bottom-left; fallback = glass2Settings cornerRadius when all are 0). Offsets are in whole-window device px like the Glass canvas (wsz), the shader is y-up inside and flips y into the texture. Per NEW picture, besides the gaussian blur (still sigma BLUR_PX 4 = the "blurred" level): FRAG_SHARP = the Glass theme's first Kawase level (5 taps, half size, offset 1.2, BGRA -> RGBA) as u_sharp, and FRAG_LUM = a 32 x 18 average grid of the blurred picture, read back once (readPixels, 2 KB) for the mean luminance under the island (Glass does the same from its pyramid). REMOVED from the lens: the library displacement map (glass2Map.ts is now unused, safe to delete) and the per-channel aberration scales (GLASS2_* displacementScale / aberrationIntensity are still read by glass2Layer.ts for the library's own props, but the lens ignores them). NOT ported (stay Glass 2's own, from the library + glass2.css): veil / tint, Fresnel line, top lip, sheen, caustic, drop shadow. tsc OK (only coverTilt), tauriGuard test OK. Not seen live; needs tauri dev restarted; shader compile was not run on a GPU (if the console says "glass2 lens shader failed" or "glass2 luminance shader failed", the log line has the GLSL error). Tune: LENS at the top of glass2Capture.ts. Restore the library lens: GLASS2-OLDMAP entry (glass2Map.ts + per-channel scales).## 2026-12-10 GLASS2-EXACTBLUR
User: the exact same blur as before (a true gaussian, sigma 4 css px, on the picture BEFORE the lens), instead of the 3x3 soft() taps of GLASS2-BLUR. glass2Capture.ts only: per NEW picture two small WebGL passes (FRAG_BLUR: horizontal then vertical gaussian, up to 49 taps, sigma = BLUR_PX * captureWidth / innerWidth in capture pixels, clamped to MAX_SIGMA 8; the first pass also swaps BGRA -> RGBA) render into two framebuffer textures (texA, texB; ensureFbos() makes them again only when the picture size changes). The lens shader now reads the blurred texB with plain single reads (3 per pixel again, soft() is gone), so the blur cost is paid once per picture (30 / s pill, 12 / s expanded) and not per redraw. Unused mapTex variable removed (tsc). tsc OK (only coverTilt), tauriGuard test OK. Not seen live; needs tauri dev restarted. Tune: BLUR_PX (0 = almost sharp), MAX_SIGMA / the loop bound -24..24 if the capture is much larger than the window (dpr > 2). Restore the 3x3 version: described in the GLASS2-BLUR entry.## 2026-12-10 GLASS2-BLUR
User: add the blur back (the library's 4 px blur of the picture before the lens, left out in GLASS2-OLDMAP). glass2Capture.ts only: new shader function soft() = 3x3 weighted taps (1 2 1 / 2 4 2 / 1 2 1) per colour channel at the displaced position, spacing BLUR_PX * 1.4 css px (BLUR_PX = 4, about a gaussian of sigma 4), so 27 texture reads per pixel instead of 3. Cheap next to the SVG filter but it is more GPU than the sharp version: if Task Manager climbs, lower BLUR_PX (0 = sharp, one tap would need soft() reduced to a single read). If sharp text edges behind the island show ghost copies, the 3 taps are too far apart: lower BLUR_PX or add taps. tsc OK (only coverTilt), tauriGuard test OK. Not seen live. Restore the sharp look: BLUR_PX = 0.## 2026-12-10 GLASS2-OLDMAP
User: give it the real Glass 2 lens (the first shader lens was only an approximation). Read liquid-glass-react's GlassFilter: "standard" mode = a static 256 px JPEG displacement map (R = x shift, B = y shift, 0.5 = none) stretched over the island (feImage, aspect "slice" = cover), three feDisplacementMap with scale -s, -s * (1 + ab * 0.05), -s * (1 + ab * 0.1) for red / green / blue (s = displacementScale), and an edge mask that is always fully on (the map is opaque), so no clean centre. NEW glass2/glass2Map.ts = that map's data URL (copied from node_modules/liquid-glass-react/dist/index.esm.js; if the package version changes the look does not). glass2Capture.ts: the shader now samples that map as texture unit 1 (loaded from the data URL, raw colour values) and does exactly the same per-channel shifts in ONE pass over the screenshot; the first approximation (bezel + e*e curve) is removed. Island shape / antialiased alpha still from the rounded-box distance. Not reproduced: the library's 4 px pre-blur of the picture (dropped on purpose for cost; add a 4-tap average in the shader if the look needs it) and its 0.1 px post blur. Pixels shifted from outside the island now come from the real desktop picture (the SVG version showed black / nothing there). tsc OK (only coverTilt), tauriGuard test OK. Not seen live. Restore the approximation: git history is not committed; the earlier version is described in the GLASS2-WEBGL-LENS entry.## 2026-12-10 GLASS2-WEBGL-LENS
Measured with GLASS2-BARE: only the screenshot canvas = low CPU / GPU, so the SVG lens of liquid-glass-react (backdrop-filter blur + filter url(#) with three feDisplacementMap + blends) was the cost. The BARE flag is gone; everything is back except that lens. glass2Capture.ts: the fragment shader now IS the lens, one pass over canvas.lg-cap: rounded-box distance from the island's animated radius (alpha = antialiased island shape), and in a 26 px bezel the picture is taken from further outside the island, up to displacementScale (21 px, GLASS2_*), growing with the square of the closeness to the edge; red / green / blue use shifts 1 / (1 - ab*0.05) / (1 - ab*0.1) = the colour fringes (same formula as the library). Values come from glass2Settings.ts (pill vs expanded). Canvas is alpha + premultiplied. glass2.css: .glass__warp (the SVG-filter piece) is display: none; the library still draws its rim rings and shadow (static since GLASS2-MOUSE). If the shader fails to link, the console says "glass2 lens shader failed" and the dark veil shows. tsc OK (only coverTilt), tauriGuard test OK. Not seen live: tune in glass2Capture.ts (bezel 26 px, the e*e curve, sign of the shift: `v + n * ...` takes the picture from outside; use `v - n * ...` for the opposite bend). Restore the SVG lens: delete the .glass__warp display:none rule.## 2026-12-10 GLASS2-BARE
MEASURING TEST, not a look. User: Glass 2 still very high on CPU / GPU; wants everything removed except the screenshot capture to see what that alone costs. glass2Layer.ts: const BARE = true, render() returns early (root.render(null)) so liquid-glass-react (lens, rim rings, React re-renders) is not drawn; glass2Capture.ts still runs and canvas.lg-cap shows the live desktop picture inside the island shape (clip-path on expanded). Read Task Manager (WebView2 Manager) with the island expanded: if it is still high, the cost is the capture (Rust GDI / DXGI + fetch + upload) or the island's own content / animations, not the lens; if it is low, the lens is the cost. tsc OK (only coverTilt). Restore the lens: BARE = false.## 2026-12-10 GLASS2-NOBLUR
User: "the blur is still there" after GLASS2-DOCK. The dock rule is fine (glass2.css loads last, nothing overrides its backdrop-filter none). The blur seen is liquid-glass-react's own: .glass__warp has an inline backdrop-filter blur(4px + blurAmount * 32px) saturate(100%) (blurAmount is 0, so 4 px), and its displacement filter acts on that backdrop output, so a backdrop-filter has to stay. glass2.css: `#lg-layer .glass__warp { backdrop-filter: blur(0.5px) !important }` (+ -webkit-): sharper and cheaper. CSS only. Not seen live. If the lens disappears (Chrome dropping a tiny blur): raise it to blur(1px). Restore: delete that rule.## 2026-12-10 GLASS2-DOCK
User: try dropping the blur to save GPU. glass2/glass2.css only: the tab dock under the island no longer has backdrop-filter blur(18px) saturate(150%) while Glass 2 is on; its fill is a slightly darker rgba(20,22,28,.38) instead (was rgba(255,255,255,.06)). The blur re-ran every island frame. CSS only, tsc not needed. Not seen live. Restore: the old two lines `backdrop-filter: blur(18px) saturate(150%)` (+ -webkit-) and background rgba(255,255,255,.06) in the dock rule.## 2026-12-10 GLASS2-MOUSE
User: Glass 2 still about 25 % CPU and 25 % GPU when expanded; remove the cursor-following side light. Cause (read in node_modules/liquid-glass-react/dist/index.esm.js): the library listens to mousemove on the whole island and does two setState calls per mouse event, so every mouse move re-rendered the glass and repainted its two mix-blend-mode rim rings (masked gradients whose angle and stops follow the cursor). glass2Layer.ts now passes fixed globalMousePos / mouseOffset ({x:0,y:0}, STILL_POS) and no mouseContainer: the library adds no listener, never re-renders on mouse moves, and the rim light is still. Not changed: the SVG displacement lens (3 feDisplacementMap + blur as a backdrop-filter over the whole island) is the remaining GPU cost and is the look itself; aberrationIntensity does not remove those passes. Other cheap options if still heavy: FRAME_EXPANDED_MS higher, or no backdrop-filter blur on the dock (#tab-dock) while glass2 is expanded. tsc OK (only coverTilt). Not seen live. Restore: pass mouseContainer (a ref to #island) again instead of STILL_POS.## 2026-12-10 GLASS2-LIGHT
User: Glass 2 used too much CPU / GPU when expanded. glass2/glass2Capture.ts only: the JS BGRA -> RGBA loop and the two 2D canvases are gone. The raw capture bytes go into one WebGL texture; the shader swaps the channels and cuts the part under #lg-layer straight into canvas.lg-cap (redrawn only on a new picture or when the layer moved / resized). Capture rate while expanded 30 -> about 12 per second (FRAME_EXPANDED_MS 80; pill stays FRAME_PILL_MS 33). WebGL context loss is handled (veil shows until the picture is back). The SVG lens filter of liquid-glass-react is unchanged and is still the main GPU cost on the big expanded island. tsc OK (only coverTilt), tauriGuard test OK. Not seen live. If still heavy: aberrationIntensity 0 in GLASS2_EXPANDED (glass2Settings.ts), or FRAME_EXPANDED_MS higher. Restore: the 2D-canvas version in git history of this file is not committed; raise FRAME_EXPANDED_MS back to 33 for the old rate.## 2026-12-10 GLASS2-RLG
User: bring back the OLD Glass (liquid-glass-react lens, deleted in GLASS-DELETE) as a fifth look "Glass 2" (id `glass2`), next to the new Glass. Restored from git commit ed97130 (`git show ed97130:desktop/src/windows/island/glass/{glassLayer.ts,glass.css,glassCapture.ts}` + shared/core/glassSettings.ts). Same lens and same fixed values, but the desktop picture now comes from the new capture (glassdxgi.rs, glass://capture, glass_set_enabled / glass:frame), not the old glasscap.rs. NEW files in desktop/src/windows/island/glass2/: glass2Settings.ts, glass2Capture.ts (draws the BGRA capture into a window-size 2D canvas inside .lg-clip, offset by the layer rect, about 30 fps), glass2Layer.ts (mountGlass2Layer), glass2.css (html.glass2-on). Packages back: liquid-glass-react, react, react-dom, @types/react, @types/react-dom (package.json equals git). Wiring: state.ts (theme / material glass2; the old glass2 -> clear migrations removed), island.ts syncDom (layer mounted once, shown only for glass2), main.ts + preview.ts css import, shared/lyra/client.ts allow-list (island_theme), Settings lookPage / backup / wizardData / lookPreview / screenPreview / themePreview (Glass 2 tile, still stand-in in the preview), engine settings_voice.py ("glass 2", "glass two", "classic glass"). Also: a comment in glass/glassCanvas.ts was reworded because tauriGuard.test.mjs matched it as an import. Checks: tsc OK (only coverTilt), settings-voice tests 13 passed, tauriGuard test 3 passed. Not seen live: lens may drift from the picture while the island animates or stretches; on this laptop the picture is the 20 fps GDI fallback; CPU / GPU cost not measured. npm install warned that esbuild's install script was blocked (not checked for vite). Restore: delete glass2/, its wiring lines, and the `glass2` entries (state.ts, client.ts, settings files, settings_voice.py), then npm uninstall the five packages.## 2026-12-10 GLASS-BETTER
User: better Glass = more bend / refraction (more liquid look) and clearer (less tint and blur). glassCanvas.ts only. PRESET: levels 3 -> 2, offset 1.5 -> 1.2, gauss 3 -> 1.6 (blur about 12 -> 5 css px), tint 0.5 -> 0.3, refraction 30 -> 46 px, clarity 0.6 -> 0.82, vibrancy 1.3 -> 1.38. COMPOSITE shader: meniscus 22 -> 26 px wide, bend falloff pow 1.85 -> 1.5 (the bend reaches further in), prism rim zone 2 -> 3.5 px and pull 1.2 -> 2.2 px, bright-desktop veil terms 0.07 -> 0.10 and 0.04 -> 0.05 (so white text stays readable now that the base veil is thinner). tsc not run (no shell; only constants and a GLSL string changed). Not seen live: needs tauri dev restarted. Tune: PRESET at the top of glassCanvas.ts (too wobbly = lower refraction; too see-through over a bright window = raise tint or the 0.10 term). Restore: the "was" values in the PRESET comments and the GLASS-BETTER comments in COMPOSITE.
## 2026-12-10 GLASS-FIX3
Still flat after GLASS-FIX2. glass.log: only the NVIDIA GTX 1050 lists the island's screen in Lyra's process and DuplicateOutput on it fails with 0x887A0004 every time (the Intel GPU that really drives the screens is not listed; a Windows "power saving" GPU preference for lyra.exe did not change it and was removed again; Python dxcam, a different process, duplicates the same screens fine). glassdxgi.rs: new GDI fallback. When Capture::create fails for every candidate the capture thread logs "falling back to GDI screen copies" and switches to gdi_step(): BitBlt (SRCCOPY | CAPTUREBLT) of the island window's screen rectangle into a reused DIB section (struct Gdi), polled at GDI_FPS = 20, published into the same LATEST / "glass:frame" path only when the pixels differ from the last picture, same WDA_EXCLUDEFROMCAPTURE settle wait. Reset when Glass is switched off. A plain GDI grab was tested from PowerShell on this PC and works. cargo check OK. Not seen live. Restore: delete struct Gdi, gdi_step, GDI_FPS, use_gdi / gdi in start() and the Err branch that sets use_gdi (put back the sleep + backoff).
## 2026-12-10 GLASS-FIX2
User photos: Glass island was a flat grey translucent pane (the CSS fallback, desktop behind it not blurred or bent), because no picture ever arrived. %APPDATA%\Lyra\glass.log showed DuplicateOutput failing every time with 0x887A0004 (DXGI_ERROR_UNSUPPORTED). This PC is a hybrid laptop (Intel HD 630 drives both monitors, GTX 1050 has no outputs); Python dxcam duplicated both monitors fine on the Intel adapter, and Lucent's identical code works, so the difference is which adapter Lyra's process lists the screen under. glassdxgi.rs: find_output -> find_outputs (every adapter / output pair under the island, not only the first); Capture::create tries each candidate (new on_output) and keeps the first DuplicateOutput that works; glass.log now names the adapter that worked or failed ("duplication OK / failed on adapter ..."), identical consecutive log lines are written once. cargo check OK. Not seen live. If it still fails: read glass.log; next idea = Windows Graphics settings -> lyra.exe -> Power saving (HKCU\Software\Microsoft\DirectX\UserGpuPreferences, GpuPreference=1) or DuplicateOutput1. Restore: the old single find_output.
## 2026-12-10 GLASS-FIX
User: Glass island fully transparent (no blur / refraction like Lucent). Causes found: glassdxgi.rs reset its empty-first-frame skip counter on every new duplication, so on a still desktop it skipped forever and never published a picture; glass.css made the pill see-through (html.glass-on) as soon as the canvas started, before any picture existed; the "glass:frame" event could be sent before the page listened and was never re-asked. Fix: skip counter kept across duplications (reset only when a picture is accepted or Glass is switched off); glassCanvas.ts adds html.glass-on only after the canvas really drew (until then the CSS frosted fallback shows, never an empty box), asks for the picture right after listen() and every 500 ms until one is in. Diagnostic log: %APPDATA%\Lyra\glass.log (enabled, status changes, skipped frames, first pictures, first 200 / 204 answers; stops at 200 KB). tsc OK (only coverTilt), cargo check OK. Not seen live yet. Restore: delete the log() calls and hasPicture / lastPoll.
## 2026-12-10 GLASS-LUCENT
User: new island theme "Glass" built like Lucent's liquid glass (github.com/Ayoub-Yone/Lucent, MIT). Rust (src-tauri/src/glassdxgi.rs): DXGI Desktop Duplication of the island window's screen rect, window excluded from capture (WDA_EXCLUDEFROMCAPTURE), served as glass://capture (http://glass.localhost/capture) + commands glass_set_enabled / glass_status / glass_refresh; Cargo.toml windows features (Dxgi, Direct3D11, Gdi), lib.rs (mod, URI scheme, commands), tauri.conf.json CSP connect-src (csp + devCsp). Page (island/glass/glassCanvas.ts + glass.css): WebGL2 canvas behind the pill (Kawase blur + curved-edge refraction), startGlass / stopGlass hooked in island.ts syncDom when theme === "glass" and not in the Settings preview (there: plain CSS frosted fallback); main pill only, no side islands (.isl-sec) yet. Wiring: state.ts (material + theme "glass", old glass -> clear migration removed, glass2 kept), shared/lyra/client.ts allow-list, settings lookPage.ts / backup.ts / lookPreview.ts / screenPreview.ts / themePreview.ts (Glass card) and wizard/wizardData.ts MATERIALS. tsc OK (only coverTilt), cargo check OK. NOT run live yet (needs tauri dev restarted). Restore: delete glassdxgi.rs + its lib.rs / Cargo.toml / tauri.conf.json lines, island/glass/, the "glass" entries above.
## 2026-12-08 TAB-PREWARM
User: the first open of a tab after launch was laggy / half empty (every tab's DOM is built at launch, but its data was only fetched in setActive(true), the first time the tab was shown). New optional `warm()` on ViewHost (views/views.ts): fetches the tab's data once while it is NOT on screen; no polls, timers, camera or drawing. Implemented in weather, todo, wallpaper, calendar, controls, stats, clipboard, volume (own fetch, its `active` guard is bypassed) and recognition; views/peek.ts withPeek forwards it. island.ts prewarmViews() (called after the views are attached): 4 s after launch and again at 15 s (engine may not be up yet) it calls each warm() one per requestIdleCallback slice; skipped in the Settings preview (inPreview) and in Eco mode. Not warmed on purpose: camera, watch, browser, record, timer, translate, music, mochi, chat, apps, discord (they open devices / players / start drawing). tsc OK (only coverTilt). Not seen in the real app yet. Restore: delete prewarmViews() + its call in island.ts, the `warm` lines (search TAB-PREWARM / `warm()`).

## 2026-12-08 LYRICS-MOTION
User video 2026-12-08_22-28-35.mp4 ("the motion is kinda bad, use Apple motion"). Frame by frame: (1) name + artist slid across the cover and the disc, (2) closing cut the lyrics panel in one frame, (3) opening showed a big empty pane, then the lyrics popped in. Fix (vinyl.ts, vinyl.css, lyrics.css): name / artist / lyric line are taken out of the shared morph while the lyrics toggle runs (lyrSwap): the old text fades out where it was (ghost layer in the card, placed from the island's centre-top line like musicMorph.ts, 150 ms), the new text fades + rises in (400 ms, 120 ms delay). Closing: the panel stays (vl-leaving, 320 ms) and fades + slides out (vl-out). Opening: the panel rises WITH the morph (vl-in, 520 ms) and the column fades + rises in (lm-col-in) once its lines are built. All on iOS's curve cubic-bezier(.32, .72, 0, 1); the shell + cover + buttons keep the island's spring. tsc OK (only coverTilt). Not seen in the real app yet. Restore: delete the lyrSwap / ghost / vl-leaving code and the vl-out / lm-col-in rules.

## 2026-12-08 LYRICS-LOAD-DELAY
Opening the lyrics: the lyrics panel (line DOM build + /lyrics fetch + per-frame sync) started together with the morph and made it stutter. vinyl.ts setLyrics(): opening WITH a morph now calls lyrics.setOpen(true) only after the cover's morph time + 80 ms (timer lyrTimer), and the frame loop skips lyrics.tick() until then (lyrOn). Closing, and opening without a morph, are immediate as before. tsc OK (only coverTilt). ROUND 2 (user: the delay worked only the first open): the lines of the last open stay in the DOM and were laid out + painted in the first morph frame, so vinyl.ts now puts lm-lyrics-wait on lyrics.host while an opening morph runs (the old player's LYRICS-BTN-7 trick: lyrics.css content-visibility hidden + opacity 0) and removes it with the timer, which also starts the vl-in rise-in (vinyl.css :not(.lm-lyrics-wait)). Restore: call lyrics.setOpen(on) right away, drop lyrOn and the lm-lyrics-wait lines.

## 2026-12-08 VINYL-LYRICS-DISK
Opening / closing the lyrics: the disc + tonearm were hidden (opacity 0 until 35 %) while only the cover moved. Now vinyl.ts setLyrics() reads the cover's own morph animation (id mm: timing + start offset) and plays the same move on the disc + arm with the `translate` property (not `transform`: the loop writes the disc's rotation every frame), so the disc stays behind the cover the whole way. Time labels keep the fade; if no morph ran (reduced motion) disc + arm fade as before. tsc OK (only coverTilt). Restore: the old fade-only line (the disc + arm in the opacity list).

## 2026-12-08 VINYL-BOTTOM-SPACE
Vinyl Music player: the buttons sat too close to the island's bottom edge (the content was 198 px tall in a 192 px card with 10 px bottom padding). Card is now 210 px high with 20 px bottom padding (vinyl.css .vy-card) and the island follows (islandGeometry.ts music size 440 x 210). Lyrics view unchanged. tsc OK (only coverTilt). Restore: 192 / 10px.

## 2026-12-08 GLASS-DELETE
User: delete BOTH Glass themes (Glass + Glass 2) completely, no copies kept. Deleted: desktop/src/windows/island/glass/, island/glass2/, shared/core/glassSettings.ts, src-tauri/src/glasscap.rs (DXGI / GDI capture), src-tauri/src/blur.rs (native blur, set_glass_blur), _removed/glassCard.ts, _removed/old_glass_apple_css_2026-12-07.css; npm packages liquid-glass-react, react, react-dom, @types/react, @types/react-dom (only Glass used React); Cargo.toml windows features Graphics_Dwm / Gdi / Dxgi / Dxgi_Common / Direct3D / Direct3D11 and the dev profiles (lyra opt-level 2 + incremental = false, both only there for the capture); engine GET /wallpaper/raw + wallpaper.raw_backdrop(). Edited: lib.rs (mods, commands, set_island_rect lost `radius`), island.rs + browser.rs (IslandRect.r gone), tray.rs (Glass / Glass 2 items), state.ts (themes / materials = black, frost, clear; a saved glass / glass2 becomes clear; old names map to clear), bridge.ts, island.ts (glassBlurOn block), main.ts, islandGeometry.ts (no radius sent), trayControls.ts, Settings lookPage / backup / wizardData / pagesLook / lookPreview / screenPreview / themePreview, tokens.css + apple.css comments, settings_voice.py (saying "glass" is no theme any more). KEPT: windows/island/elastic.ts (hold-and-drag stretch, works on every theme), strengths now inline (pill 0.7, open 0.41). Checks: cargo check OK (no warnings), tsc OK (only coverTilt), pytest engine/tests/desktop 41 + core/test_settings_voice 13 passed. Not in the repo, untouched: D:\Projects\glass-test. Restore: git (tracked parts only; island/glass2 was never committed).

## 2026-12-08 GLASS-BLACK
Glass 2 showed only a grey-to-black pane. Cause (measured with a temporary cargo test, DXGI vs GDI dump): the FIRST frame after DuplicateOutput has no image (LastPresentTime 0, black surface); glasscap.rs dd::capture_ex copied it anyway, and with `only_new` a still desktop then answered "unchanged" forever = black picture. Fix (glasscap.rs only): frames are copied only when LastPresentTime != 0, and on a fresh duplication up to 3 empty frames are skipped (200 ms wait each). After the fix every fresh capture matched the GDI copy. Also helps the old Glass (same dd code). cargo check OK, tsc OK (only coverTilt). Needs tauri dev restarted. Restore: remove the two `GLASS-BLACK` blocks in capture_ex.

## 2026-12-08 VINYL-OLD-LYRICS
The old player's lyrics panel is back exactly (ported from tag lyra-before-old-player-delete): vinyl/lyrics.ts + vinyl/lyrics.css, glow from musicWave.css, album colours, plain / loading / not-found states. Vinyl player column unchanged.

## 2026-12-08 VINYL-LYRICS-FIX
Player <-> lyrics transition now uses musicMorph (replaces the custom one, which measured before the island was at its final size). Lyrics panel follows Settings 'Lyrics in the player' (Word by word / Sweep) and 'Word-by-word for every song', with the old line fade.

## 2026-12-08 VINYL-MORPH-CLEANUP
Player <-> lyrics transition (every part glides), cover follows the cursor on the whole lyrics island, own lyrics panel (vinyl/lyrics.ts, synced lyrics only). Old player DELETED (music.ts, musicButtons/Header/Liner/Paused/Shoulders/Sweep.css, musicHeaderFlag.ts). Pre-delete snapshot of tracked files: git stash apply 048d292 (unreferenced commit).

## 2026-12-08 VINYL-LYRICS-NEWPLAYER
Lyrics screen: the new vinyl player is now the left column (vinyl.css .vy-lyrics rules), old player column hidden, lyrics panel unchanged. The lyrics button also closes it. Restore: put back .vy-view.vy-lyrics .vy-card { display: none } and drop the column rules.

## 2026-12-07 VINYL-SPLIT-LYRICS
Vinyl player: the lyrics button / live line now opens the old split lyrics screen (music.ts, new openLyrics()). Replaces the VINYL-LYRICS lyrics-only screen. Restore: _removed\vinyl_lyrics\lyrics.ts + its CSS (.vl*) and wiring in vinyl.ts.

## 2026-12-07 VINYL-LYRICS
Vinyl player: lyrics-only screen (vinyl/lyrics.ts), opened by the lyrics button or the live line. LyricsLine got all().

## 2026-12-07 VINYL-TILT-FLIP
Vinyl player: cover tilts toward the cursor (coverTilt.ts), click on the cover flips it and switches album colours / island theme.

## 2026-12-07 MUSIC-VINYL
New Music tab: tabs/music/vinyl/ (vinyl.ts + vinyl.css), wired in views/views.ts. Old player (music.ts) is kept but unused: restore by putting buildMusic(actions) back in views.ts.

## 2026-12-07 MUSIC-PEEK-DELETE
The middle / small Music card is deleted (not just switched off): peekMusic() + its CSS, MUSIC_PEEK_ON, the Music "Make smaller" arrow rules, its tilt / badge / lyric / colour helpers, and the 4 old copies in revert\. Weather / Recognition / Record / Stats small cards are unchanged. The big player title lost the 34 px right padding kept for the arrow. Restore: git (ed97130).

# Middle Music card removed (claude 2026-12-07, MUSIC-PEEK-OFF)

User: delete the middle music player (cover + title + bars + play + next) right away, after committing the last changes (ed97130).
- `MUSIC_PEEK_ON` = false in views/peek.ts: Music opens straight into the full player (island.ts State.peek rule). The `peekMusic()` card code stays in peek.ts, unused (old files in revert\).
- The big player's "Make smaller" arrow would have brought the card back: views.ts adds `pk-no-shrink` to the Music view while the flag is false, peek.css hides `.pk-shrink` there.
- Restore: `MUSIC_PEEK_ON = true` (and delete the two pk-no-shrink bits).
- Checks: tsc OK (only coverTilt). Not committed. Not tried in the real app: needs tauri dev restarted.

# Hold-and-drag elastic on every theme (claude 2026-12-07, ELASTIC-DRAG-ALL-THEMES)

User: the same hold-and-drag stretch for the other themes.
- elastic.ts: the Glass-only check is gone, so Black / Frost / Clear stretch the whole island the same way while the left button is held (same strengths, EASE, MOVE_FACTOR). Restore Glass-only = add `islandEl.dataset.theme === "glass"` back to `active()`.
- Checks: tsc OK (only coverTilt). Not tried in the real app: needs tauri dev restarted.

# Glass elastic only while dragging (claude 2026-12-07, GLASS-ELASTIC-DRAG)

User: the elastic effect should not follow the hovering mouse, only when the button is held and the mouse moves.
- elastic.ts: mousedown (left button) on #island starts it, window mousemove updates the cursor only while held (also outside the island), mouseup / window blur / dragstart release it and it springs back. No hover reaction any more. Strengths, EASE and MOVE_FACTOR unchanged.
- Checks: tsc OK (only coverTilt). Not tried in the real app: needs tauri dev restarted.

# Glass elastic: calmer (claude 2026-12-07, GLASS-ELASTIC-TUNE)

User: the whole-island elastic moves too much compared to the last commit (6ab1c04, library on the glass piece only).
- Checked against liquid-glass-react: activation zone, stretch maths, pull factor and the strengths (0.7 / 0.41) are identical. Differences found: the text now moves too (before only the background did), the easing was snappier (0.22 per frame vs the library CSS transition .2s ease-out), and the cursor was read window-wide.
- elastic.ts: EASE 0.09 (about 180 ms), mousemove / mouseleave on #island only, pull (translate) multiplied by MOVE_FACTOR 0.5. The stretch (scale) is unchanged.
- Knobs: `EASE` / `MOVE_FACTOR` in elastic.ts (MOVE_FACTOR 0 = stretch only, 1 = as the library).
- Checks: tsc OK (only coverTilt). Not tried in the real app: needs tauri dev restarted.

# Glass: the elastic stretch moves the whole island (claude 2026-12-07, GLASS-ELASTIC-ISLAND)

User: on Glass only the background moved / stretched, the island itself did not.
- Cause: liquid-glass-react applied its elastic translate / scale to its own glass piece only (glassLayer.ts mirrored it onto .lg-clip), the island content never followed.
- Fix: new desktop/src/windows/island/elastic.ts (mountIslandElastic, called in windows/island/main.ts) drives the same effect on #island itself with the CSS properties `translate` + `scale` (library maths, strengths from shared/core/glassSettings.ts: pill 0.7, expanded 0.41; origin 50% 0, pull never upwards so the notch stays attached; Glass only; reduced motion off). glassLayer.ts passes `elasticity: 0` to the library and mirrorElastic / ELASTIC_RE are removed (the layer moves with the island now).
- Side effect: text / icons stretch a few percent with the island.
- Restore: delete elastic.ts + the two lines in main.ts, put `elasticity: s.elasticity` and the GLASS-ELASTIC-EDGE mirrorElastic block back in glassLayer.ts (old copy in git).
- Checks: tsc OK (only coverTilt). Not tried in the real app: needs tauri dev restarted.

# Fix: link.exe LNK1120 on tauri dev (claude 2026-12-07, LINK-ERROR-1120)
- Symptom: `tauri dev` failed with link.exe LNK1120, 56 unresolved externals, all `...llvm.<hash>` symbols of lyra_lib (core drop_glue, anon constants).
- Cause: incremental compilation together with `[profile.dev.package.lyra] opt-level = 2` (GLASS-PORT-2) left cross-codegen-unit symbols out of the object files.
- Fix: `[profile.dev] incremental = false` in desktop/src-tauri/Cargo.toml. Ran `cargo clean -p lyra` then `cargo build --no-default-features`: links OK.
- Restore: delete the `[profile.dev]` block (only if the opt-level 2 line is also removed, or the error returns).

# New material: Clear, the light see-through island for weaker PCs (claude 2026-12-07, CLEAR-THEME)

User: Glass is for people with very good PCs, add another see-through theme for the rest. Material list is now Black / Frost / Glass / **Clear**.
- Clear is PAINT ONLY: neutral dark veil (`--clear-veil` .45) + soft top gloss + thin bright rim, painted on the real island (small, open, side islands, tab dock). No live capture, no lens, no #lg-layer, no backdrop-filter = no extra GPU cost. Switching Glass -> Clear stops the capture (glassCapture only runs for data-theme=glass). The cover-themed / wave-on (album colour) island still wins, as with the old Glass.
- Code: styles/apple.css block CLEAR theme (end of file, the old Glass recipe without the wallpaper / blur); state.ts (IslandTheme + CompactStyle + THEME_OF_MATERIAL / MATERIAL_OF_THEME, the backend names `clear` / `transparent` now map to Clear instead of Glass); settings: lookPage.ts (4th tile + text), wizardData.ts, backup.ts (oneOf), themePreview.ts (THEME_LOOKS), lookPreview.ts/.css, screenPreview.ts/.css; tray.rs (new check item Clear, `material:clear`). Voice `settings_voice.py` already had `clear` / `transparent` / `see-through` -> `clear` (unchanged; `glass` still maps to frost there).
- Checks: tsc OK (only coverTilt), cargo check OK, looked at in headless Chrome (open + resting island over a bright gradient: wallpaper shows through, rim + gloss, backdrop-filter none). NOT tried in the real app: needs tauri dev restarted (tray.rs changed = Rust rebuild). Tune the darkness in `--clear-veil`. Restore / remove = delete the CLEAR block in apple.css and the `clear` entries listed above.

# Glass: black bits at the EXPANDED corners, really fixed (claude 2026-12-07, GLASS-CORNER-3)

User: the black bits at the corners were NOT fixed after GLASS-GPU-CORNER. Found by reproducing it in headless Chrome (preview island + glassLayer mounted, bright gradient behind): the lens samples a little PAST the island corners; anything that cuts its input there (a rounded canvas = GLASS-CORNER, `overflow: hidden` on #lg-layer = GLASS-GPU-CORNER, the rounded veil) leaves 30 px quarter-circle patches at all four corners (black in the real app).
- Fix: canvas stays square, #lg-layer stays `overflow: visible`, and on the EXPANDED island glassLayer.ts `syncClip()` sets an inline `clip-path: inset(0 round tl tr br bl)` on #lg-layer from the island's own (animated) border radii (attached = square top). It runs in render() and on every island resize. Verified with a square veil standing in for the square canvas: corners clean, shape rounded. The glass.css overflow rule was removed.
- Side effects: on the expanded island the elastic stretch is cut at the island edge (pill unchanged). The square canvas corners are no longer visible outside the rounded shape.
- Files: glass/glassLayer.ts, glass/glass.css. tsc OK (only coverTilt). NOT tried in the real app (the preview has no live capture canvas): needs tauri dev restarted. Restore = delete syncClip() + its two calls.

# Glass: 27 % GPU + black bits at the expanded corners (claude 2026-12-07, GLASS-GPU-CORNER)

User screenshot: Task Manager showed the WebView2 GPU process at ~27 % GPU, and black bits at the island corners after GLASS-CORNER.
- GPU: GLASS-PORT-2 removed the frame cap, so the capture ran at the display refresh and every frame made the browser redo the lens (SVG displacement filter) over the whole island. glassCapture.ts: `FRAME_MS = 33` (~30 fps) again. If it is still heavy: raise it (50 = 20 fps) or make the Rust side return nothing when DXGI has no new frame.
- Corners: GLASS-CORNER rounded the canvas, but the lens samples pixels just outside the rounded corners, so they were transparent = black bits. Rule removed; canvas is square again and glass.css clips the whole `#lg-layer` (`overflow: hidden`, radius inherited from the island) on the EXPANDED island only. Side effect: on the expanded island the elastic stretch no longer goes past the island edge. Restore = delete that rule.
- tsc OK (only coverTilt). NOT tried in the real app: needs tauri dev restarted.

# Glass: square corners sticking out of the EXPANDED island (claude 2026-12-07, GLASS-CORNER)

User: on the Glass theme, only on the expanded island, a bit at the corners was out of the rounded shape. Cause: my GLASS-ELASTIC-EDGE change made the live desktop canvas `.lg-cap` a plain rectangle (`border-radius: 0`, needed so the PILL lens finds real pixels outside its corners); on the expanded island the radius is much smaller, so the rectangle's corners showed outside the rounded shape. Fix: glass.css, one rule `#island[data-theme="glass"][data-mode="expanded"] #lg-layer .lg-cap { border-radius: inherit; }` (the pill keeps the square canvas). CSS only, tsc OK (only coverTilt). NOT tried in the real app: needs tauri dev restarted. Restore = delete that rule.

# Glass: black strips / smears at the sides while the island is elastic (claude 2026-12-07, GLASS-ELASTIC-EDGE)

Symptom (user): while the Glass island reacts to the mouse (elastic), a black thing stays at the SIDES and does not follow the stretch. Two causes, both in the layer UNDER the glass:
- The library puts its elastic move / stretch (`translate(calc(-50% + x), calc(-50% + y)) scaleX() scaleY()`, scale min .8, up to ~1.09 seen) on every piece in `.lg-host`, but the dark veil + the live desktop canvas live in `.lg-clip` at the fixed island rect and never moved: when the glass shrank / shifted, the fixed veil (rgba 0,0,0,.38) stayed behind as a dark strip. glassLayer.ts now has `mirrorElastic()` (MutationObserver on the host's style attributes, reads the transform of the first `.lg-host > span`, regex tolerant of `-50%` / `calc(-50% +/- Npx)`, writes `translate(x, y) scaleX() scaleY()` onto `.lg-clip`), glass.css gives `.lg-clip` `transition: transform .18s ease-out` (same as the library pieces).
- Dark lens smears at the corners of the pill's far end (also at REST, seen in the old shots): the glass lens samples pixels just outside the pill corners, and the clip + canvas were rounded to the pill, so those corners were transparent = dark. glass.css: `.lg-clip` is now `overflow: visible` (the veil keeps its own rounded shape), `.lg-cap` (live desktop canvas) is a plain rectangle (`border-radius: 0`) = real pixels in the corners. Found with the headless driver (variants: no clip / unclipped clip / no .glass shadow; the library's own drop shadow is NOT the cause).
- Side effects to look at in the real app: (1) with the live capture running, the canvas now also paints the four tiny corner triangles outside the pill: they show the desktop, so they are invisible unless the capture colour differs from the real desktop (night light / HDR) or the glass is mid-elastic (canvas moves up to ~8 px with the glass); (2) the dark-veil fallback (capture off) keeps its rounded shape, so the corner smears can still show there.
- Verified in headless Chrome (dpr 1.5, fake desktop gradient): clip matrix follows the glass (e.g. matrix(1.082, 0, 0, .959, -8.3, 0) with the mouse at the left edge), no smears at rest / left edge / right edge, 0 JS errors. tsc OK (only coverTilt). NOT tried in the real app: needs tauri dev restarted. Restore = delete the `mirrorElastic` block in glassLayer.ts, `overflow: hidden` back on `.lg-clip`, `border-radius: inherit` back on `.lg-cap`.

# Glass: smoother capture (60x faster), elasticity works, GPU preference (claude 2026-12-07, GLASS-PORT-2)

- Speed: new test `cargo test glass_capture_speed -- --nocapture` (glasscap.rs bench_tests, 900x500 frame): GDI BitBlt copy 72 ms (debug build) -> **DXGI Desktop Duplication 1.3 ms**, GDI fallback 16.6 ms (opt-level 2). NOTE: most of the first 72 ms was the unoptimized per-pixel loop of the debug build, not BitBlt (CAPTUREBLT makes no difference). glasscap.rs: new `mod dd` (device on the adapter that owns the output, newest frame kept in a GPU texture, region -> staging texture -> RGBA), GDI path kept as fallback (reused DIB section, CAPTUREBLT on), release() frees both when Glass is left. Cargo.toml: windows features Dxgi / Dxgi_Common / Direct3D / Direct3D11 and `[profile.dev.package.lyra] opt-level = 2` (only this crate; dev builds of the whole app run its Rust code faster; remove the section to go back).
- glassCapture.ts: no 33 ms throttle any more, the next frame is requested as soon as the last one is drawn (once per display refresh).
- Elasticity: glass.css forced `transform: none !important` on every library piece, which cancelled the library's elastic move / stretch, so `elasticity` (glassSettings.ts: pill 0.7, expanded 0.41) did nothing. Now the library transform is kept (pieces centred at 50% / 50% with 100% size, only `transform` is eased .18s, never the size), #lg-layer no longer clips (`overflow: visible`) and a new `.lg-clip` wrapper (glassLayer.ts) keeps the veil + live desktop canvas inside the island shape. The glass reacts only while the mouse is over the island (the island window is click-through elsewhere). Side effect to look at: the rim may stretch a few px past the island edge.
- GPU: Windows per-app GPU preferences (HKCU\Software\Microsoft\DirectX\UserGpuPreferences) pointed at the OLD paths (D:\App\Download\Lyra\..., WebView2 155 / 157); added GpuPreference=2 for D:\Projects\Lyra\desktop\src-tauri\target\debug\lyra.exe and WebView2 158.0.4370.61. Needs a WebView2 / Lyra restart; a WebView2 update or a move of the project changes the path again. The Python engine is CPU only on purpose (config.py WHISPER_DEVICE = "cpu").
- Checks: cargo check OK, tsc OK (only coverTilt). NOT tried in the real app: needs tauri dev restarted.
# Glass: live capture of the desktop behind the island (claude 2026-12-07, GLASS-PORT)

Same mechanism as the Electron test app D:\Projects\glass-test: the island window is excluded from screen capture, the screen under it is copied ~30 times a second and painted on a canvas BEHIND liquid-glass-react, so the library bends a REAL picture of what is behind the island (windows, not just the wallpaper). GLASS-FIXED values unchanged.
- Rust: NEW src-tauri/src/glasscap.rs, commands glass_exclude(on) (SetWindowDisplayAffinity WDA_EXCLUDEFROMCAPTURE on the island window) and glass_frame(x, y, w, h) (GDI BitBlt of the screen with CAPTUREBLT, returned as raw bytes [w u32][h u32][RGBA]); registered in lib.rs. cargo check OK.
- UI: NEW island/glass/glassCapture.ts (canvas.lg-cap in #lg-layer, rAF loop at 33 ms with an in-flight guard, stops when Glass is left / the page is hidden, gives up after 30 failed frames and the dark veil comes back), glassLayer.ts calls its sync() from render(), glass.css: canvas rules, the dark veil is hidden while #lg-layer[data-cap="1"] (the test app has no veil). Not active in the Settings preview (inPreview).
- Side effect: while Glass is on, screenshots / recordings made by OTHER programs do not show the island.
- tsc OK (only coverTilt). NOT tried in the real app: needs tauri dev restarted. Risks to look at first: (1) the copy must not contain the island itself (if it shows a feedback smear, BitBlt does not honour the exclusion on this build: switch glass_frame to Windows.Graphics.Capture); (2) CPU / GPU cost of ~30 fps on the expanded island. Restore = remove the glass_exclude / glass_frame lines in lib.rs + capture lines in glassLayer.ts (the veil then shows again).
# Glass values locked, Settings > Look > Glass removed (claude 2026-12-07, GLASS-FIXED)

User tuned the liquid-glass-react demo in a test app and wants exactly those values, not changeable. Fixed sets in shared/core/glassSettings.ts: `GLASS_PILL` (small pill: standard, displacement 21, blur 0, saturation 100, aberration 4.9, elasticity 0.7, corner 54, over light off) and `GLASS_EXPANDED` (open island: same but aberration 5, elasticity 0.41). glass/glassLayer.ts picks the set from `#island[data-mode]` ("expanded" = card values, anything else = pill values) and re-mounts when data-mode changes.
- Removed: the Look > Glass card (settings/pages/glassCard.ts moved to `_removed\glassCard.ts`, its import + use in settings/main.ts), `extras.glass` (state.ts; an old stored value is dropped on read), the wallpaper-copy option (veil only now; GET /wallpaper/raw is unused), cornerAuto (the CSS still clips to the island's own corners; the lens uses corner 54).
- Files: shared/core/glassSettings.ts, shared/core/state.ts, glass/glassLayer.ts, settings/main.ts. tsc OK (only coverTilt). NOT tried in the real app: tauri dev restart needed. Restore = `_removed\glassCard.ts` + git history.

# Glass: real desktop behind the island, ring follows the island (claude 2026-12-07, GLASS-FIX)

User screen recording + screenshot of the new Glass island over the Settings window. Two bugs:
- (1) The glass showed a SHARP COPY of the wallpaper (`.lg-wall`, GET /wallpaper/raw), so over an app window it still showed the bright desktop picture. Fix: the copy is now opt-in. New setting `extras.glass.wallpaper` (default false, shared/core/glassSettings.ts, toggle "Bend the wallpaper" in settings/pages/glassCard.ts). Off = no copy, no fetch, a neutral `rgba(0,0,0,.38)` veil (`.lg-veil` in glass/glass.css) over the REAL desktop. On = the old look (wallpaper copy, the lens bends it). Side effect: with the copy off the lens has nothing to bend, only the rim / gloss stay.
- (2) The inner second border ring lagged behind the island and edge copies were stacked at the right: the library sizes its pieces from a width measured once. glass/glass.css forces every piece (`.lg-host > *`, `.glass`, `.glass__warp`) to 100% of #lg-layer with no centring transform / transition, so they follow the island live; only the SVG displacement map keeps the mount size until the 140 ms remount.
- Files: glass/glassLayer.ts, glass/glass.css, shared/core/glassSettings.ts, settings/pages/glassCard.ts. Engine untouched (/wallpaper/raw stays, used only when the toggle is on).
- Checks: tsc OK (only coverTilt), pytest engine/tests/desktop 41 passed. NOT tried in the real app: tauri dev restart needed. Restore = set `wallpaper: true` default.

# Glass rebuilt on liquid-glass-react, old Glass look deleted (claude 2026-12-07, LIQUID-GLASS-2)

User: the previous Glass was "still not it": delete the whole old look, make the liquid-glass-react demo the new "Glass" with all its settings. Theme VALUE "glass" is kept (state.ts, settings_voice.py, tray).
- Deleted: every old Glass block of styles/apple.css (veil / fill / rim, GLASS-WALL, MUSIC-GLASS*, GLASS-WATER, GLASS-WATER-2; text saved in `_removed\old_glass_apple_css_2026-12-07.css`), glassWallpaper.ts, the LIQUID-GLASS folder liquidGlass/ (and its calls in main.ts). Engine: glass_backdrop() + GET /wallpaper/glass replaced by raw_backdrop(w, h) (SHARP wallpaper copy, wallpapers/wallpaper.py) + GET /wallpaper/raw?w=&h= (bridge/routes_tabs.py). The inert native blur plumbing (island.ts glassBlurOn, blur.rs) was left alone.
- New: src/windows/island/glass/glassLayer.ts + glass.css (mountGlassLayer: div#lg-layer first child of #island = sharp wallpaper copy aligned to the screen + liquid-glass-react built with createElement; remounted 140 ms after size / theme changes; re-renders on the extras `storage` event or window event `lyra-glass-changed`). glass.css makes `#island[data-theme="glass"]` transparent so the layer is visible.
- New settings: shared/core/glassSettings.ts (GlassSettings, defaults, limits, sanitizeGlass), `extras.glass` in state.ts, settings/pages/glassCard.ts on the Look page (mode chips Standard / Polar / Prominent / Shader, sliders displacementScale, blurAmount, saturation, aberrationIntensity, elasticity, cornerRadius, cornerAuto, overLight, reset). Previews updated (themePreview.ts, lookPreview.css, screenPreview.css), stale comments in tokens.css fixed.
- Checks: tsc OK (only coverTilt), vite build OK, pytest engine/tests/desktop 41 passed (there are no wallpaper tests; engine/tests/brain collection errors are not from this work). NOT tried in the real app: backend restart + tauri dev restart needed.
- Open (needs the user): compact-style Glass while the THEME is not glass = default dark pill; side islands `.isl-sec` stay black; music-colour rules still win over the glass fill. Known visual bugs are in the GLASS-FIX note of HANDOFF.md (wallpaper copy instead of the real desktop behind app windows; border ring lags on expand).

# Liquid glass: liquid-glass-react mounted in the island (claude 2026-12-07, LIQUID-GLASS)

User: the painted water is not it, use the open-source liquid-glass-react, risks accepted.
- Installed in desktop/: liquid-glass-react 1.1.1 + react / react-dom 19 (+ @types/react 19, @types/react-dom 19). It needs React >= 19.
- New: src/windows/island/liquidGlass/liquidGlassLayer.ts (+ liquidGlass.css). mountLiquidGlass() (called in main.ts before mountNotchMochi) adds div#lg-layer as the first child of #island (z-index -1, under the content, under the island mask) and renders <LiquidGlass> filling it. Sets data-water="off" so GLASS-WATER steps aside. Only Glass expanded + small Glass island (same selectors as the water; not .music-tint / .cover-themed / .wave-on).
- The lib measures its size once, the island animates: layer hides on every size change, 140 ms after the size is steady the glass is re-created at the new size (React key) and fades in. Elasticity 0 (the layer is pointer-events none).
- Refraction can only bend what is in the page: glassWallpaper.ts GLASS_WALL_ON = true again (engine GET /wallpaper/glass = a copy of the wallpaper, so it is NOT the live desktop) and the Glass veil .55 -> .20 (apple.css --glass-veil + two --island-bg*).
- Off: LIQUID_GLASS_ON = false in liquidGlassLayer.ts. Back to the real-desktop look: GLASS_WALL_ON = false + veil .55.
- tsc OK (only coverTilt), vite build OK. NOT seen in the real app: needs the BACKEND restarted (wallpaper route) + tauri dev restarted. Tune in liquidGlassLayer.ts: displacementScale 60, blurAmount .03, saturation 150, aberrationIntensity 2.

# Glass water was invisible on the open island (claude 2026-12-07, GLASS-WATER-2)

User screenshot: expanded Mochi tab on Glass showed no water. Cause: the open island has data-op="1" and onePiece.css hides its ::after (display: none !important, 5 ids), which beat the GLASS-WATER rule (2 ids). Fix: end of styles/apple.css, block GLASS-WATER-2 = same selector with 7 ids + data-op="1" and display:block !important. The small island was never affected (no data-op). Restore = delete the GLASS-WATER-2 block. CSS only, tsc OK (only coverTilt), NOT tried in the real app (tauri dev restart needed).

# Glass theme: "looking through water" layer (claude 2026-12-07, GLASS-WATER)

User: Glass island is too clear, wants a water feel like the Apple reference, no blur needed.
- Real refraction / blur is impossible (transparent window), so the water is painted: `styles/apple.css` block `GLASS-WATER` (end of file) draws `#island::after` (free for Glass, the old white line is off) at z-index -1 (above the veil, under the content): 9 soft caustic blobs in two tiles (260x130 + 190x110) drifting in opposite directions (30 s seamless loop, `--water-speed`), a static SVG-noise frost grain, and a cool depth tint darker at the bottom.
- Applies to Glass expanded + small island only (not `.music-tint`, `.cover-themed`, `.wave-on`). Side islands and tab dock untouched.
- Off: `data-water="off"` on #island, or delete the block. Reduced motion = still. Tune blob alphas (.10-.20) or `--water-speed`.
- CSS only; NOT tried in the real app (needs tauri dev restarted). Cost to watch: the loop animates `background-position` (repaint of the island, no blur).

# Glass theme: the real desktop shows through a neutral .55 veil, wallpaper copy off (claude 2026-12-07, GLASS-REAL)

User screenshots: the Glass card was a dark navy panel with no desktop through it. Target: the real desktop seen THROUGH the pill, darkened ~55-60 % with its hue kept (teal stays teal), crisp rim, no copy of the wallpaper.
- Cause (read): GLASS-WALL paints an OPAQUE engine-made wallpaper copy (`GET /wallpaper/glass`, last layer of `--glass-fill`) under the veil on every Glass surface, so it hides the real desktop (the copy is never exactly what is behind the window).
- Fix (CSS + 1 ts flag): `glassWallpaper.ts` flag `GLASS_WALL_ON = false` (sets `--glass-wall-img: none`, no fetch); `styles/apple.css` `--glass-veil` and the two `--island-bg*` lines of `#island[data-theme="glass"]` back to a neutral `rgba(0,0,0,.55)` (was .24 after MUSIC-CLEAR-3; the original navy was `rgba(6,18,26,.56)`).
- Side effect: the open Music card (MUSIC-GLASS block, 4th layer `var(--glass-wall-img, none)`) loses its wallpaper layer too, so it now shows the real desktop through its .26/.18 tint. Not touched.
- Checked: `npx tsc --noEmit` = only the known coverTilt.ts error; `pytest engine/tests/desktop` 41 passed.
- NOT tried in the real app (needs `tauri dev` restarted). The engine `/wallpaper/glass` route stays in place, unused.
- Restore: `GLASS_WALL_ON = true` in glassWallpaper.ts and `rgba(0,0,0,.24)` in the three apple.css places.
# Glass theme: navy veil replaced by a light neutral one (claude 2026-12-07, MUSIC-CLEAR-3)

User: the Glass theme was one fixed dark navy on every wallpaper, not clear (first seen on the open Music card, then confirmed as the whole Glass theme).
- Cause (read, not seen in the real app): the only hard-coded navy in the island css is `rgba(6,18,26,.56)` in `styles/apple.css`: `--glass-veil` (the second layer of `--glass-fill`, used by the small island, open island, side islands and the tab dock) and `--island-bg` / `--island-bg-2` of `#island[data-theme="glass"]`. A fixed blue-green colour at .56 alpha hides more than half of the wallpaper and gives every surface the same navy whatever the wallpaper is. The engine side is fine: `GET /wallpaper/glass` returns ok:true with a jpeg data URI.
- Fix (CSS only, `styles/apple.css`, comment `GLASS-CLEAR`): those three values are now the neutral `rgba(0,0,0,.24)`.
- Limit: the open Music card (MUSIC-GLASS block) has its own tint layers (`--mt-a/--mt-b` + black veil .10) and does not read `--glass-veil`; it only changes if something on that card paints `var(--island-bg)`. If the Music card is still navy after this, the next suspect is the wallpaper layer itself (`background-attachment: fixed` + `--glass-wall-img` in the real window), which I could not check.
- Checked: `npx tsc --noEmit` = only the known coverTilt.ts error; `pytest engine/tests/desktop` 41 passed.
- NOT tried in the real app (needs `tauri dev` restarted).
- Restore: `rgba(6,18,26,.56)` in the `:root` `--glass-veil` line and in the two `--island-bg*` lines of `#island[data-theme="glass"]`.

# Glass + Music tab, second pass: lighter tint, lighter veil, one wave (claude 2026-12-07, MUSIC-CLEAR-2)

User: the open Music card on Glass was STILL a dark, almost opaque navy panel.
- Cause (read, not a single opaque layer): `MUSIC_WAVE_ON = true` (waveFlag.ts) makes `music.ts` applyTheme() call `tintIsland("0, 0, 0", "0, 0, 0")`, so `.music-tint` is set but `--mt-a/--mt-b` are BLACK: the MUSIC-GLASS island fill was black .60 / .46 over the wallpaper. On top of that: the black veil `.lm-bg.lm-black` .30, and TWO wave glows (the island-wide `#island > .lm-wavebox.iw` + the player's own `.lm-wavebox` at .72). About 10 % of the wallpaper was left.
- Fix (CSS only, `styles/apple.css`, MUSIC-GLASS block): island tint .60/.46 -> .26/.18; `.lm-bg.lm-black` veil .30 -> .10; player wave .72 -> .50 (paused .45 -> .32); new rule hides `#island > .lm-wavebox.iw` (opacity 0) only while the Glass + `.music-tint` + Music card is open.
- Checked: `npx tsc --noEmit` = only the known coverTilt.ts error; `pytest engine/tests/desktop` 41 passed.
- NOT tried in the real app (needs `tauri dev` restarted).
- Restore: old values .60/.46, .30, .72/.45 and delete the `.lm-wavebox.iw` rule.

# Glass + Music tab = clear, tinted, wallpaper shows through (claude 2026-12-07, MUSIC-CLEAR)

User screenshots: the open Music card on the Glass theme was dark and opaque, no wallpaper through it.
- Cause: `musicLiner.css` `#island .lm-view .lm-bg` paints an OPAQUE cover gradient (`--bg-a` / `--bg-b`, opacity 1 with `.on`). MUSIC-GLASS (apple.css) only made the island base and the `.lm-bg.lm-black` layers translucent, never the base `.lm-bg` layers (no `lm-black`), so the card stayed opaque. MUSIC-GLASS's `background` shorthand also dropped the GLASS-WALL picture layer.
- Fix (CSS only, `styles/apple.css`, MUSIC-GLASS block): (a) the island rule now has a 4th layer `var(--glass-wall-img, none)` plus `background-size / position / repeat / attachment` (fixed) after the shorthand, the same placement as GLASS-WALL, so the album tint sits over the blurred wallpaper; (b) new rule `.lm-bg:not(.lm-black)` (and the `.lm-rig` one) = `background: none`.
- Checked: `npx tsc --noEmit` = only the known coverTilt.ts error; `pytest engine/tests/desktop` 41 passed.
- NOT tried in the real app (needs `tauri dev` restarted). NOT covered: the small (compact) music card, the `.cover-themed` branch, which Glass leaves out on purpose.
- Restore: delete the 4th background layer + the four longhand lines in the MUSIC-GLASS island rule, and the `.lm-bg:not(.lm-black)` rule.

# Glass theme = the blurred wallpaper under the dark pill (claude 2026-12-07, GLASS-WALL, continues GLASS-LOOK-SS-2)

User: the Glass pill still did not look like the reference (their screenshot: the wallpaper blurred and saturated inside the pill, teal on one side, navy on the other, dark veil over it). GLASS-LOOK-SS could not give that: CSS cannot blur what is behind a transparent window (GLASS-BLUR-V3 / BLUR-TEST). The user picked option A: a wallpaper snapshot drawn inside the island.
- Engine (`engine/features/wallpapers/wallpaper.py`, new `glass_backdrop()`): reads the desktop wallpaper (`current()`), crops it to 16:9 at 384x216, colour x1.5, GaussianBlur 6, JPEG data URI; cached per file + mtime; `{ok:false}` for a solid colour / no file. Route GET `/wallpaper/glass` in `engine/bridge/routes_tabs.py`.
- Desktop: NEW `desktop/src/windows/island/glassWallpaper.ts`. `initGlassWallpaper(boot.screen)` sets `--glass-wall-size` (monitor size) and `--glass-wall-pos` (`-(monitorW - 1200)/2 px 0` = where the monitor's top-left sits in the island window, same centring as island.rs), then fetches the picture every 60 s into `--glass-wall-img`. Called from `main.ts` after `Bridge.boot()`.
- CSS (`styles/apple.css`): `--glass-fill` has the picture as its bottom layer (`var(--glass-wall-img, none)`, under the veil); one new GLASS-WALL rule sets its size / position and `background-attachment: fixed` (measured from the window, so one set of variables fits every glass surface), with the same selectors as the glass fills. The cover-themed music island is not touched.
- Checked: `npx tsc --noEmit` = only the known coverTilt.ts error; `pytest engine/tests/desktop` 41 passed; `glass_backdrop()` run on the real wallpaper: ok, 7295 chars, cached.
- NOT tried in the real app. Needs a backend restart (new route) and `tauri dev` restarted. Open risks: `background-attachment: fixed` inside the transformed (morphing) island is untested; a non-fill wallpaper style (tile / centre) is stretched to the screen (it is blurred, so it should still read as glass); the picture is not refreshed on a monitor change until restart.
- Tune: the blur (GaussianBlur 6), the colour boost (1.5), the veil alpha (`--glass-veil` .56, lower it if the picture is too faint).
- Restore: delete the `var(--glass-wall-img, none)` layer in `--glass-fill`, the GLASS-WALL rule, the `initGlassWallpaper` call + import in main.ts, the module `glassWallpaper.ts`, and `glass_backdrop()` + its route.

# Glass theme = the dark see-through pill from the user's screenshot (claude 2026-12-07, GLASS-LOOK-SS)

User: the Glass look was still not the one in their screenshot (a dark pill, wallpaper visible through it under a dark tint, soft gloss from the top edge, thin bright rim).
- Cause: Glass was nearly clear (`rgba(130,170,255,.03)`) everywhere except the open Music tab (MUSIC-GLASS), so the small island, the other tabs, the side islands and the dock looked like a bare outline.
- Fix (CSS only, `styles/apple.css`, the `:root` Glass variables + `#island[data-theme="glass"]` vars): `--glass-fill` is now gloss + dark veil (`--glass-veil: rgba(6,18,26,.56)`, gloss `.15 / .05 / 0` over the top half), `--glass-rim` .22, `--glass-shadow` adds inset 1px top light (.34), faint bottom light (.10) and a soft inner glow; `--island-bg(-2)` = the veil, accent = mint `#b6f3e4`. Every Glass surface already reads these variables, so small island, open island, `.isl-sec` side islands and the tab dock all change together. Music-colours Glass (MUSIC-GLASS, `.cover-themed`, `.wave-on`) is untouched.
- Not possible: the frosted blur of the wallpaper inside the pill (transparent window, see GLASS-BLUR-V3 / BLUR-TEST): it is tint + gloss + rim, the wallpaper edge stays sharp.
- Tune: `--glass-veil` alpha (.56), gloss .15, rim .22. NOT tried in the real app (restart `tauri dev`).
- Restore: `--glass-fill: rgba(130,170,255,.03)`, `--glass-rim: rgba(255,255,255,.20)`, `--glass-shadow: 0 1px 4px rgba(0,0,0,.38)`, `--island-bg(-2)` the same .03, accent `#a8c0ff` / `168, 192, 255`; delete the `GLASS-LOOK-SS` comment.

# Music tab as tinted, glossy glass on the Glass theme (claude 2026-12-07, MUSIC-GLASS-LOOK)

User (screenshot + another account's description): the Music tab should look like dark, tinted, glossy glass: warm colours taken from the cover, wallpaper showing through, animated wavy progress line, premium feel.
- Cause of the gap: on Glass + album colours the open Music tab painted the cover gradient fully opaque (apple.css MUSIC-PILL-THEME-2) and the wave player painted solid black on top (musicWave.css `.lm-bg.lm-black`), so nothing was see-through and there was no gloss. The wavy progress line and the cover badge already exist.
- Fix (CSS only, `styles/apple.css`, new block `MUSIC-GLASS` right after the MUSIC-PILL-THEME-2 rule, same 3-id selector, later = wins; only Glass + album colours + open Music tab): island base = cover gradient at 60 % / 46 % alpha, a gloss (light from the top edge, a glint in the bottom-right corner), rim `rgba(255,255,255,.28)` + inset top / bottom highlights; `.lm-bg.lm-black` (and the attached rig) = `rgba(0,0,0,.30)` instead of solid black; wave layer opacity .72 (paused .45).
- Not changed: Black / Frost, the small pill, other tabs, the wave-off aurora layers. CSS cannot blur the desktop behind the transparent window (GLASS-BLUR-V3), so it is tint + gloss, not frosted.
- Checked: braces balanced, CRLF kept, `python -m pytest engine/tests/desktop -q` 41 passed; no TypeScript changed. NOT tried in the real app (reload / restart `tauri dev`). Tune: tint alpha (.60 / .46), black veil (.30), gloss strength (.16 / .13).
- Restore: delete the `MUSIC-GLASS` block in apple.css.

# One live Mochi flies between the Mochi / Chat / WhatsApp tabs (claude 2026-12-06, TAB-MOCHI-MORPH)

User: going from the Mochi tab into the Chat tab, the Mochi just appeared in the other place; wanted a transition like the music player's. Then (video, frame by frame): the flying copy was a frozen canvas snapshot (Grimm angry = no animation, "lag") and at landing a second calm Mochi showed up ("reset").
- ONE shared Character now: new `tabs/mochi/sharedMochi.ts` (`sharedMochi(id, host)` = same API as a Character, per-tab handle; `claimMochi(host)` = "the Mochi lives in my host now"; `holdMochi` / `releaseMochi` for the flight; idempotent `setShape` because `BotEngine.setShape` zeroes the anger; the engine draws while ANY tab wants it). Anger, reaction, groove and character survive the tab change.
- New `tabs/mochiFlight.ts`: `mochiFlightBegin()` (island.ts `setView`) / `mochiFlightEnd()` (`syncDom`, next to headerMorphEnd). The LIVE element flies in a layer over the tab (rAF, grow 420 ms / shrink 340 ms), the target is re-read from an invisible spacer every frame so it lands exactly, spacers keep both layouts still. Only when the old tab shows the Mochi and the new one claims it; otherwise it just moves. Off: `MOCHI_FLIGHT_ON = false` (the Mochi still moves).
- `tabs/mochi/home.ts`, `tabs/chat/chat.ts`, `tabs/apps/apps.ts` (WhatsApp list) use `sharedMochi(...)` + `claimMochi(host)`; chat.ts also got the poke reactions (`tabs/mochi/mochiPoke.ts`, `approvalCard.css` `.ap-mochi` pointer-events) and aims the eyes only while the Mochi sits in its host.
- `shared/mascot/character.ts` `fit()`: `step(0)` right after the canvas is resized, so no blank frame when the Mochi goes from the 128 px to the 78 px host.
- Checked: `npx tsc --noEmit` = only coverTilt. NOT tried in the real app (restart `tauri dev`).
- Restore: delete sharedMochi.ts + mochiFlight.ts, give each tab its own `createCharacter(host, { tight: true, sharp: 2 })` again, remove the 2 island.ts lines, revert the `fit()` line.

# Closing an open tab into the pill: the parts funnel up into it (claude 2026-12-06, TAB-CLOSE-WOW)

User (video 2026-12-06_13-31-33.mp4, Mochi tab -> resting pill): is there a transition from the big island into the small pill? If not, add one. Frame check: there was none for ordinary tabs, the island just shrank in ~4 frames and the pill's content showed ghosted over the tab. (Music has its own closing morph in musicMorph.ts, the header clock / ring fly via idleHeaderClose*.)
- New in `tabSwitchFx.ts`: `playTabClose` (+ `tabCloseActive`, `cancelTabClose`, flag `TAB_CLOSE_ON`). The parts of the leaving tab drift toward the pill (top middle of the island) and accelerate into it while they fade, farthest first (9 ms steps), 210 ms; the tab root eases to scale 0.9 from the top centre (280 ms). It is the mirror of the opening (parts rise from the bottom). Only opacity + translate on the parts, scale on the root (it has its own layer). Held with fill forwards while the island content fades, then cancelled by itself after 420 ms so the tab is at rest when it opens again.
- `island.ts` (3 small edits): the import; in `setMode` right after the music morphBegin line: opening calls `cancelTabClose()`, closing from any tab except Music calls `playTabClose`; in `syncDom` the branch `else if (!expanded || ...)` skips `cancelTabFades` while `tabCloseActive()` (it would cancel the close at its next call).
- Checked: `npx tsc --noEmit` = only coverTilt. NOT tried in the real app (restart `tauri dev`). Knobs: `CLOSE_MS` / `EASE_FUNNEL` / the 0.9 root scale in `playTabClose`. Off: `TAB_CLOSE_ON = false`.
- Restore: delete the 3 island.ts edits above (the import, the 2 lines in setMode, the `if (!tabCloseActive())` guard).

# Tab -> tab transition: ring removed, every part rises from the bottom (claude 2026-12-06, TAB-SWITCH-WOW 2)

User: the new transition is great, only two changes: (1) remove the light ring, (2) the parts came from the left or right depending on the direction, make them all the same, from the bottom.
- `tabSwitchFx.ts` only: the ring code, its flag `TAB_RING_ON` and the `.tab-ring` layer are gone; the new parts now travel UP from below (26 px + 4 px per rank, max 50 px, same spring, no sideways travel), the old parts lift 8-16 px upward while they fade out. Order (nearest to the chosen tab first), timings, opacity and the spring are unchanged.
- Checked: `npx tsc --noEmit` = only coverTilt. NOT tried in the real app (reload / restart `tauri dev`). To make them rise less / more change `const y = 26 + step * 4` in playTabSwitch.
- Restore the ring + side travel: copy `_removed\tabSwitchFx_before_wow_2026-12-06.ts` (the version before the spring) and re-apply, or see the entry below.

# Tab -> tab transition rewritten: no ghosting, spring bloom, soft ring (claude 2026-12-06, TAB-SWITCH-WOW)

User sent 4 frames of Music <-> Mochi: both tabs were drawn on top of each other for ~100 ms, then the content looked small / odd while the tab root zoomed. He asked for a better, impressive transition.
- Cause (tabSwitchFx.ts): the old parts left with a slow-start ease (still ~opaque after 60 ms, 150 ms long) while the new parts reached full opacity at ~150 ms (expo-out, 40 ms delay), so both tabs overlapped strongly.
- Fix (only desktop/src/windows/island/tabSwitchFx.ts, same exports / signature, island.ts untouched): (1) old parts drop out fast (ease-out, 110 ms), the new ones start after that beat (70 ms + 16 ms per part) = no ghost; (2) new parts arrive as a bloom from the chosen tab (active dock button if on screen, else bottom centre of the island), nearest first, each rising 12 px + sliding in 30-54 px on a damped-spring easing (css linear(), ~6 % overshoot, last sample exactly 1; falls back to expo-out where linear() is unknown), opacity is its own animation; (3) a thin soft ring expands from the same point under the arrival (.tab-ring in #island-clip, own layer, removed at the end); flag TAB_RING_ON. playTabZoom unchanged.
- Only opacity + the individual `translate` are animated on the parts (no blur / scale: lag and the PIXEL-JUMP re-snap). Total ~0.58 s, inside island.ts's 640 ms cleanup timer. The old light sweep stays removed.
- Checked: `npx tsc --noEmit` = only coverTilt. NOT tried in the real app (reload / restart `tauri dev`): if the ring is unwanted set TAB_RING_ON = false; if the spring feels too lively raise the damping in makeSpring(0.62, 40) (0.8 = almost no overshoot).
- Restore: copy _removed\tabSwitchFx_before_wow_2026-12-06.ts over desktop/src/windows/island/tabSwitchFx.ts.

# Quiet confirmations: tests added, task finished (claude 2026-12-06, QUIET-CONFIRM)

"Added tea to your to-do list." / "Timer set for 5 minutes." / reminders / alarms / stopwatch / focus session are never spoken, have no subtitle and no Mochi sound: the island's small pill is the only feedback (code from 2026-12-01: `engine/voice/mochi_sounds.py` `is_quiet` + `plan`, `ui_bridge._on_ui_event`, `client.ts`, `caption/main.ts`).
- New `engine/tests/voice/test_quiet_confirm.py`: `is_quiet` yes / no cases, `plan` is kind "quiet" (silent, no subtitle, no emote) only in mode "mochi", mode "speak" / "both" stay spoken, a failed add is still an error sound, the approval-card wait is unchanged.
- Checked: pytest `test_quiet_confirm.py` + `test_mochi_task_replies.py` + `bridge/test_add_feedback.py` = 27 passed; `tsc` was run OK on 2026-12-06 (only coverTilt). NOT tried in the real app (needs a backend restart).
- Note: a reply with ", sir" ("Added tea to your to-do list, sir.") is NOT quiet on purpose: `tab_sync.add_result` does not recognise it, so no pill appears and it must stay spoken.
- Restore: delete `is_quiet` / the `quiet` branch in `plan()`.

# Volume pop-up was glass on the Glass theme with music colours (claude 2026-12-06, MUSIC-HUD-GLASS)

User (screenshot): Glass theme + island follows the music colour; while changing the volume the pop-up ("Speakers" bar) had a glass background with the album wave on top instead of the black base.
- Cause: while a HUD is up, `islandCompactMusic.ts` takes `cover-themed` off #island (`musicColoursNotch` is false) but `wave-on` stays (the wave does not depend on the HUD). The Glass compact fill in `styles/apple.css` is written `:not(.cover-themed)`, so it switched on, and with 2 ids + 3 attribute / pseudo-class parts it also beat the black `.wave-on[data-mode="compact"]` rule of `tokens.css` (2 ids + 2).
- Fix (CSS only, `styles/apple.css`): `:not(.wave-on)` added to the two Glass compact selectors. Glass now steps aside whenever the black + wave island is on, the same state the music pill is already in, so the HUD gets the black base like the pill. Glass without music colours, and every other theme, are untouched.
- Checked: no other stylesheet paints Glass on the compact island; no TypeScript changed, tsc not needed. NOT tried in the real app (reload / restart `tauri dev`).
- Restore: delete the two `:not(.wave-on)`.

# Music player: no lyrics / shuffle button for a plain browser video (claude 2026-12-06, MUSIC-HIDE-BTNS)

User (screenshot, Brave playing a YouTube clip in the small player): when the session is not a music player (YouTube or any website) hide the lyrics and shuffle buttons too, like prev / next.
- Cause: `tabs/music/music.ts` `render()` hid the lyrics button only when `wantsLyrics(s)` was false (a Brave tab whose title does not end " - YouTube" still passed), and the shuffle button was never hidden.
- Fix: new pure `isBrowserMedia(s)` in `tabs/music/lyricsGate.ts` = the YouTube app / site or any browser source (Brave, Chrome, Edge ...), but NOT Spotify and NOT YouTube Music. `music.ts` `render()`: `plainMedia = hasSong && isBrowserMedia(s)` sets `visibility:hidden` on the lyrics and shuffle buttons (the row keeps its shape, same as prev / next) and closes the lyrics if they were open.
- Not changed: the lyrics lookup rules (`wantsLyrics`), the compact pill's lyric line, the `views/peek.ts` card (it has no such buttons). Spotify, YouTube Music and desktop players (Apple Music, VLC ...) keep both buttons.
- Checked: `npx tsc --noEmit` = only the known coverTilt.ts(88). NOT tried in the real app. A browser tab playing a real music site (SoundCloud, Spotify Web) is also treated as a browser session now: if the user wants it back, add its name as an exception in `isBrowserMedia`.
- Restore: delete `plainMedia` in music.ts render().

# Tab -> tab: the tabs zoom with the island (claude 2026-12-06, SIDE-PILLS 2b)

User (screen recording, Record small card -> Wallpaper): no animation when switching tab -> tab; he wants a morph like the small music player -> the big one. The old content stayed ghosted top-left while the island grew and the new tab just appeared.
- Cause: the tab change was only the part wave (`tabSwitchFx.ts`, translate + opacity); nothing tied the two tabs to the island's size change.
- Fix: `tabSwitchFx.ts` `playTabZoom({ outgoing, incoming, ratio })` (flag `TAB_ZOOM_ON`), called from `island.ts` `syncDom()` right after `playTabSwitch`. ratio = target island width / current island width. The old tab root (frozen at its old size) scales 1 -> ratio from the top centre while it fades; the new tab root scales 1/ratio -> 1 (it starts at the OLD island's proportions and opens with the island). 380 ms, expo-out, individual `scale` prop (never `transform`), skipped when the sizes differ by less than 4 % (Home-sized -> Home-sized keeps the wave only) or when a tab root already has its own `scale`. The inline `transform-origin` is removed when it ends / is cancelled (`cancelTabFades` cancels it on a quick next switch).
- Checked: `npx tsc --noEmit` = only the known coverTilt.ts(88). NOT tried in the real app (restart `tauri dev`): if the zoom looks too strong, lower the clamp in `playTabZoom` or `ZOOM_MS`.
- Restore: `TAB_ZOOM_ON = false` (or delete the 4 SIDE-PILLS 2b lines in `syncDom()`).

# Side pills stay beside the OPEN island (claude 2026-12-06, SIDE-PILLS 2a)

User (screen recording): when the island is open (a tab), the small side pills vanished (only the red record pill stayed; the Discord pill disappeared), and the record pill also showed on the Record tab itself.
- Cause: `islandDownloads.ts` `paintSecondary()` allowed only the `record` slot while `State.mode === "expanded"` (`canShowRec`, RECORD-SIDE 2026-12-01), and `ActivityManager.layout()` dropped the activity that was "main" (timer / music) from the side pills.
- Fix: `shared/core/activities.ts` `layout({ noMain, skip })`; `islandDownloads.ts` `paintSecondary()`: in an open island it asks for `layout({ noMain: true, skip: [State.view, "download"] })` = EVERY live small island stays (at most one per side), except the one that belongs to the open tab (activity ids = tab names: the Record tab hides the red pill, Music hides the music pill, Discord hides the Discord pill) and the download (it is the strip). The `withRec` chip is hidden on the Record tab too. `island.ts`: a side pill clicked while the island is open opens its own tab (music / timer / clipboard; record + discord already did) instead of being promoted to main; `discordSatellite()` is also true in an open island while in a call (no music needed), so the call stays beside the island.
- Checked: `npx tsc --noEmit` = only the known coverTilt.ts(88). NOT tried in the real app (restart `tauri dev`). Slot placement / hit shapes needed no change (islandGeometry.ts follows the island edge in every mode).
- Restore: `layout()` without options + the old `canShowRec` line in `paintSecondary()`; delete the two SIDE-PILLS blocks in island.ts.

# Small music card was see-through on the Glass theme (claude 2026-12-06, MUSIC-PILL-THEME-2)

User (screenshot): the small music card is not grey but transparent; only with the Glass island theme, the other themes are fine.
- Cause: the open Music tab paints its base on the island itself (`tintIsland()` -> `.music-tint`, musicLiner.css, 1 id). The Glass fill in apple.css (`#island#island[data-theme="glass"][data-mode="expanded"] { background: ... !important }`, 2 ids) beat it, so on Glass the black base never showed under the small card. The big player hides this with its own black layers; the small card has none (and its `.pk-bg` is see-through while the wave is on). The first fix (MUSIC-PILL-THEME below, black instead of coloured tint) was right but could not show on Glass.
- Fix (`desktop/src/windows/island/styles/apple.css`, one rule after the Glass dock rules): `#island#island#island[data-theme="glass"].music-tint[data-mode="expanded"][data-view="music"]` = the tint gradient, `!important`. `.music-tint` exists only while the music colours are on, so Glass without music colours is untouched. Black / Frost / Clear needed nothing.
- Checked: CSS only, no TypeScript changed, tsc not needed. NOT tried in the real app (reload / restart `tauri dev`).
- Restore: delete that one rule.

# Small music card: same black + wave as the rest of Lyra (claude 2026-12-06, MUSIC-PILL-THEME)

User (2 screenshots): with the music colours on, the small music card (the peek: cover, title, artist, bars, play, next) is grey, while the pill and the big player are black with the album wave.
- Cause: the earlier PEEK-COLOUR change made `views/peek.ts` read the COLOURED theme (`coloursForCover`, no black base) and pass it to `tintIsland()`, so the island's base under the card (`.music-tint`, musicLiner.css) was a grey / coloured gradient. The big player (music.ts) and the pill (islandCompactMusic.ts) use `themeForCover`, which is a black base while the wave is on.
- Fix (`desktop/src/windows/island/views/peek.ts`, `applyTheme`): while `MUSIC_WAVE_ON && ISLAND_WAVE_ON` (tabs/music/waveFlag.ts) the card uses `themeForCover` / `cachedTheme` like the rest = black base, the colour comes from the island wave. `coloursForCover` / `cachedColours` (PEEK-COLOUR) stay only as the fallback when the wave is switched off. Two imports added.
- Checked: `npx tsc --noEmit` = only the known coverTilt.ts(88). NOT tried in the real app. The wave itself is unchanged: a grey / pale cover (like the F1 one) still gets the soft grey wave by design (waveColours.ts), so it stays neutral black + grey there.
- Restore: in `applyTheme`, use `cachedColours` / `coloursForCover` again (delete `waveBase`).

# Small music pill: black base with the wave, like the Music player (claude 2026-12-06, PILL-COLOUR)

User (2 screenshots): the small pill has the wave, but its background is glass / grey (it follows the island theme) instead of the black the wave design uses.
- Cause: the open island is forced black while the wave is on (tokens.css, expanded views only). The compact pill was not included, so it kept the island theme's glass / grey.
- Fix (`desktop/src/windows/island/styles/tokens.css`, two rules after the expanded one): `#island.wave-on[data-mode="compact"]` = solid black (no blur), and `#spotify-compact` transparent inside it, so the wave shows on black.
- Checked: CSS only, no TypeScript changed, tsc not needed. NOT tried in the real app. The earlier PEEK-COLOUR change (the small card's colour) is separate and still applies.
- Restore: delete the two PILL-COLOUR rules.

# Small music player takes the album colours again (claude 2026-12-06, PEEK-COLOUR)

User: "follow the music colour" is on, but the small music player (peek card) shows no album colour.
- Cause: the wave phase (MUSIC_WAVE_ON, waveFlag.ts) makes `themeForCover()` (musicTheme.ts) build the theme with a BLACK base, because the big player draws the colour with its wave canvas. The peek card has no wave, so it got the black gradient = no colour.
- Fix: `musicTheme.ts`: new `coloursForCover(url)` and `cachedColours(url)` = the same cover colour, built without the black base, with their own cache. `views/peek.ts` uses them (import + `applyTheme`). The big player still uses `themeForCover` (black base + wave), unchanged.
- Checked: `npx tsc --noEmit` = only the known coverTilt.ts(88). NOT tried in the real app.
- Note: the big Music tab stays black by design (wave carries the colour). If "small music player" meant the big tab, that part is intended.
- Restore: `peek.ts` back to `themeForCover` / `cachedTheme` (the imports too). The new functions in musicTheme.ts can stay.

# Music / island colour switch: slower wipe (claude 2026-12-06, THEME-SWITCH-SLOWER)

User: the switch between the music colour theme and the island theme (a click on the cover) was too fast.
- The colour switch is the View Transition wipe: a circle grows out of the cover and reveals the new colours.
- `desktop/src/windows/island/tabs/music/musicSwitchFx.css`: the two wipe animations (`lyra-theme-hide` on the old look, `lyra-theme-reveal` on the new look) went from 0.62 s to 1 s, same curve.
- `desktop/src/windows/island/tabs/music/musicSwitchFx.ts`: `WIPE_MS` 660 to 1050. It is the time the app ignores another cover click and the brightness pulse waits, so it has to match the longer wipe.
- The cover flip (`FLIP_MS` 560 ms, the coin turn) is NOT changed. Only the colour wipe was asked to be slower.
- Checked: `npx tsc --noEmit` = only the known coverTilt.ts(88). NOT tried in the real app.
- Restore: 0.62s in the two CSS animations and `WIPE_MS = 660`.

# Lyric word glow no longer cut at the left edge (claude 2026-12-06, GLOW-CUT)

User (screenshot, "All night, all night"): the glow of the word being sung was cut by a hard vertical line on its left.
- Cause: `.lm-lyrics` (the lyrics panel, musicLiner.css) is `overflow: hidden`, and the text starts only 4 px inside its left edge. The word glow (`text-shadow`, 12 px, musicWave.css) reaches past that edge, so Chrome clips it there = the line.
- Fix (musicLiner.css, `#island .lm-view.lm-lyrics-on .lm-lyrics`): the 14 px nudge is now `margin-left: 2px` + `padding-left: 16px`, so the text sits at the same place (18 px) and the glow has room inside the box. The box is 12 px wider (292 to 304) so the text width (and the line wrapping) is the same as before, and the column's footprint does not change.
- Checked: CSS only, no TypeScript changed, tsc not needed. NOT tried in the real app. The 12 px width change assumes `box-sizing: border-box` on the lyric panel (the global reset); if the text wraps differently, check that first.
- Restore: put back `margin-left: 14px` / `padding-left: 4px` and the 292 px width.

# Shuffle button gets the same glass circle as prev / next (claude 2026-12-06, SHUFFLE-CIRCLE)

User: the shuffle button should have the circle around it like the others (the opacity change below was the wrong fix).
- `desktop/src/windows/island/tabs/music/music.ts`: shuffleBtn classes are now `lm-btn shuffle mu-btn mu-skip` (was `lm-btn side shuffle`). Same as prev / next and the lyrics button: glass circle, hover, icon 44 %. The `side` class is gone, so the old `unsupported` dimming no longer applies to it.
- `musicButtons.css`: `.mu-btn.shuffle.on` = the accent state (the lyrics button's colours), so "shuffle on" is still visible.
- Checked: `npx tsc --noEmit` = only the known coverTilt.ts(88). NOT tried in the real app.
- Restore: put back `lm-btn side shuffle` and delete the `.mu-btn.shuffle.on` rules.

# Shuffle button on the Music player: same clarity as prev / next (claude 2026-12-06, SHUFFLE-CONTRAST)

User (screenshot): the shuffle button on the Music player was faint next to prev / next.
- Cause: when the player does not report its shuffle state (`unsupported` class, set in music.ts), `musicLiner.css` dimmed the button to `opacity: 0.45`.
- Fix: `desktop/src/windows/island/tabs/music/musicLiner.css`: `.lm-btn.side.unsupported` is now `opacity: 1`. The tooltip still says the player does not report shuffle, and the disabled state (no song) is unchanged.
- Checked: CSS only, no TypeScript changed, tsc not needed. NOT tried in the real app.
- Restore: put `opacity: 0.45` back on that rule.

# Pixel-jump audit: moving bars and timer fills keep their layer (claude 2026-12-06, PIXEL-AUDIT)

User: check the whole project for the same jump bug (a moving thing that loses its GPU layer when its move ends, so it re-snaps by 1 device px).
- Searched desktop/src for CSS transitions / animations on transform and scale (about 130 hits) and for JS `.animate()` calls (about 20). Most CSS hits are hover / press micro-transitions on buttons and menus: those sit still at rest and were left alone on purpose (`will-change` on all of them would cost a GPU layer each; the perf work removed them on purpose).
- Fixed (`will-change: transform` added, CSS only, the same fix as the earlier entries):
  - `tabs/music/musicLiner.css`: the playback bar (`.lm-bar i`, glides ~4 times a second).
  - `tabs/timer/timerLyra.css`: the running progress fill (`.lt-pfill`) and the segment fills (`.lt-sf`) while the timer runs.
  - `views/peek.css`: the small Stats card bars (`.pk-st > i`).
- JS `.animate()` calls already keep a layer (musicMorph, idleHeaderMorph, tabHeaderMorph, music.ts, musicSwitchFx, dock, tabSwitchFx). Not checked: `tabs/clipboard/clipboardMochi.ts` (one-shot chip animation, may re-snap at its end).
- Checked: CSS only, no TypeScript changed, so tsc not needed. NOT tried in the real app.
- Restore: delete the added `will-change` lines (search `PIXEL-AUDIT`).

# Small music player: height target on the device pixel grid (claude 2026-12-06, PIXEL-JUMP-3)

User: the small pill -> small music player still jumps 1 px bigger at the end (the earlier PIXEL-JUMP-2 entry was wrong to say it was fixed; it was not).
- Cause (likely, not measured): `islandGeometry.ts` `targetSize()` put the HEIGHT on whole CSS px (`Math.round(h)`), but the drawn height is on the device grid (`dev()` in `applyGeometry`). At dpr 1.25 / 1.5 a whole CSS px can sit exactly half-way between two device px (102 css x 1.25 = 127.5), so the spring's tail and the final snap differ by 1 device px. The width had this fixed already (`even()` on the device grid).
- Fix: `targetSize()` now snaps the height with `devH()` (`Math.round(n * dpr) / dpr`), both branches. At dpr 1 this is the old whole-px value.
- Checked: `npx tsc --noEmit` = only the known coverTilt.ts(88). NOT tried in the real app: needs a reload / restart of `tauri dev`. If the jump is still there, the next thing to measure is the peek card (`.pk-peek` moves with a `top` transition, not a transform).

# Lyric lines: no more 1 px jump on each move (claude 2026-12-06, PIXEL-JUMP-2)

User (screenshot, Tate McRae lyrics): every time the lyric lines move they jump by a pixel at the end.
- Cause: each `.lm-line` transitions its `transform: scale(...)` (data-d 0..4) with no compositor layer. When the move ends Chrome drops the layer and paints the text again snapped to the device pixel grid = the jump (same mechanism as the PIXEL-JUMP note in HANDOFF).
- Fix: `desktop/src/windows/island/tabs/music/musicLiner.css`: `#island .lm-view .lm-line { will-change: transform; }` (after the data-d rules). The word glow (text-shadow) is not a transform and is untouched.
- Checked: CSS only. The user reports the lyric jump is fixed after a reload.
- Restore: delete that one rule.
- Small pill -> small player jump: NOT fixed by this rule; see PIXEL-JUMP-3 above.

# Rounded blur: tested, not possible on this Windows build (claude 2026-12-06, BLUR-TEST)

User: asked for a blur that follows the island's rounded shape, like another app.
- Standalone test (outside Lyra, deleted afterwards): two windows with the same rounded region. Left = DwmEnableBlurBehindWindow + region: the rounded shape stays, but NO blur is drawn. Right = accent blur (SetWindowCompositionAttribute, acrylic) + region: the blur IS drawn, but over the whole rectangle; the region is ignored.
- Conclusion on Windows 11 25H2 (build 26200): no API here gives a blur limited to a rounded shape. The island window cannot be made blurred-and-rounded this way.
- Lyra state: Glass = clear fill (apple.css). `blur.rs` keeps the accent code with `ACCENT_BLUR_ENABLED = false`. In-island CSS blur is restored (perf.css, BLUR-RESTORE entry above).
- Options left (not done): a snapshot of the wallpaper behind the island, blurred and shown inside the island (static, not live); or accept the clear look.

# Blur restored in the island (claude 2026-12-06, BLUR-RESTORE)

User: wants the blur back (removed long ago for performance).
- `desktop/src/shared/design/perf.css`: removed the blanket `*, *::before, *::after { backdrop-filter: none !important }` and `#island .view { filter: none !important }`. In-island blurs (music atmosphere, glass panels) work again. Other perf rules (equalizer will-change, paused off-screen animations, hidden tabs content-visibility) are kept. eco.css still strips blur when Eco mode is on (a user choice).
- NOT restored: the tab-switch blur code in island.ts syncDom (removed earlier; needs git history to bring back).
- Limit kept: CSS cannot blur the desktop behind the transparent island window (see the GLASS entries below).
- Checked: no test reads perf.css (grep). CSS only, tsc not needed. NOT tried in the real app (a Vite hot reload is enough).
- Restore the optimisation: put back the two rules above.

# Accent blur OFF: it blurred the whole window rectangle (claude 2026-12-06, GLASS-BLUR-V3)

User (screenshot after restart, Windows 11 25H2): the Glass blur was on, but the whole island window showed as one blurred rectangle, not only the island. So `SetWindowRgn` does NOT clip the accent blur (SetWindowCompositionAttribute). The GLASS-BLUR-V2 entry below is partly wrong for that reason.
- `desktop/src-tauri/src/blur.rs`: new const `ACCENT_BLUR_ENABLED = false`. With it off, `native()` clears the region and turns the accent off, so Glass is the clear fill (apple.css) again, no blur. The accent / region code is kept for a retry.
- Checked: `cargo check` in desktop\src-tauri OK (no errors, no warnings). Not tried in the real app: restart `tauri dev` (Rust change).
- Open: a real rounded blur of the island alone needs either the window itself to shrink to the island (island.rs), or another blur method that respects a region. Not decided.
- Restore: set `ACCENT_BLUR_ENABLED` to true (only useful with a clip that works).

# Glass blur through the accent blur + window region (claude 2026-12-06, GLASS-BLUR-V2)

User: the Glass island still showed no blur, after the GLASS-BLUR change below (DwmEnableBlurBehindWindow). Windows 11 25H2 (build 26200): that call does not blur a transparent window like the island.
- `desktop/src-tauri/src/blur.rs` rewritten. Same public API (`set_enabled`, `apply`), so lib.rs / island.rs / bridge.ts / islandGeometry.ts / island.ts are unchanged.
- Blur: `SetWindowCompositionAttribute` (user32, undocumented, Windows 10 1607+ / 11) with the accent state `ACCENT_ENABLE_ACRYLICBLURBEHIND` and the Glass tint `rgba(130,170,255, ~3 %)` (ABGR `0x08FFAA82`). Loaded by name with LoadLibraryA / GetProcAddress (kernel32), so no new crate and no Cargo.toml change.
- Shape: `SetWindowRgn` with the union of the rounded island shapes (gdi32 CreateRoundRectRgn + CombineRgn), so the blur only appears where the island is. Empty shapes = no region and no blur (an empty region would hide the window). Off = accent disabled + region cleared.
- Old `DwmEnableBlurBehindWindow` call removed (the Dwm / Gdi windows features stay in Cargo.toml, harmless).
- Checked: `cargo check` in desktop\src-tauri OK (no errors, no warnings). NOT tried in the real app: needs `tauri dev` restarted. Things to look at: the blur strength (fixed by Windows; the fill in apple.css `--glass-fill` is the knob for how clear it looks), whether the region clips the acrylic cleanly at the island edge, the top corners (stretched above the window as before), the blur following the spring animation.
- Restore: put back the previous blur.rs from git (its DWM version, the GLASS-BLUR entry below).

# Side islands look like the main small island (claude 2026-12-06, SEC-ISLAND-STYLE)

User (3 screenshots, Black): the Discord side island had something like a ring around it, the main music pill did not. Cause: the main small island has `border: 0 !important` in every look, `.isl-sec` kept `border: 1px solid` (rgba white .08 on Black, .16 Frost, glass rim on Glass).
- apple.css (end of file): `.isl-sec.isl-sec { border-color: transparent !important }` (same size, no visible edge) for Black, Frost and Glass; Black / Frost side islands get the main island's shadow (attached and floating variants), Glass keeps `--glass-shadow` (already the main's). The Discord talking halo (`.dcs-talk`) is untouched.
- Checked: CSS braces balanced. Not tried in the real app (Vite hot reload is enough, no restart).
- Restore: delete the last block of apple.css ("Side islands = the main small island").

# Glass: real blur of the desktop behind the island (claude 2026-12-06, GLASS-BLUR)

User: the Glass island showed the wallpaper sharp; the reference has it BLURRED. CSS `backdrop-filter` cannot do it (the island window is transparent, perf.css switches it off), so the blur is now native.
- NEW `desktop/src-tauri/src/blur.rs` (Windows): `DwmEnableBlurBehindWindow` with a region = the union of the rounded island shapes (island, side islands, tab dock). `apply()` re-shapes it on every `set_island_rect` (skips identical shapes), `set_enabled()` switches it on / off. Off = no blur call at all, nothing changes for Black / Frost.
- lib.rs: `set_island_rect` takes an optional `radius` and hands the shapes to `blur::apply`; new command `set_glass_blur(on)`. island.rs / browser.rs: `IslandRect` got an optional `r` (corner radius, serde default). Cargo.toml: windows features `Win32_Graphics_Dwm`, `Win32_Graphics_Gdi`.
- Desktop: bridge.ts (`setIslandRect(.., extra, radius)`, `setGlassBlur`), islandGeometry.ts `pushHitShapes` sends the corner radii (island = animated `radius`, side islands / dock = min(h/2, 20 / 17)), island.ts `syncDom` switches the blur on when the open island uses theme Glass, or the small island uses theme / compact style Glass (not while hidden).
- Checked: `cargo check` OK, `npx tsc --noEmit` = only the known coverTilt.ts(88). NOT tried in the real app (needs `tauri dev` restarted, Rust changed). Things to look at: strength of the blur (DWM's fixed blur; if too weak or too strong the glass fill in apple.css `--glass-fill` is the knob), the region following the spring animation without lag, the top corners (the region is stretched above the window so the top edge stays straight).
- Restore: delete blur.rs and the `blur` lines in lib.rs, revert the radius parameters in bridge.ts / islandGeometry.ts / island.ts (search `glassBlurOn`, `setGlassBlur`).

# Glass material rebuilt from the user's screenshots (claude 2026-12-06, GLASS-REPLACE)

User (2 screenshots: the open Music card + the small music pill, see-through on a wallpaper): "delete how Lyra's glass theme is now and give it one that is exactly like this one".
- Measured from the two screenshots (pixels, inside vs outside the island): the fill is almost CLEAR (~3% cool blue, `rgba(130,170,255,.03)`), the edge is a 1px rim of white at ~20% on EVERY side, and the shadow is tiny and falls only below (`0 1px 4px rgba(0,0,0,.38)`). No white gradient wash, no glint, no big drop shadow.
- DELETED: the old Glass (apple.css "Glass theme (redone 2026-11-17)": `--glass-fill` white gradients + `--glass-glow`, transparent border, 12px 30px shadow; and the glass lines in island/styles/tokens.css: the compact glass rule, the glass half of "One clean edge for every material" (now "for Black and Frost"), the two `.isl-sec` glass rules).
- NEW (apple.css, "Glass theme (rebuilt 2026-12-06)"): `--glass-fill` / `--glass-rim` / `--glass-shadow`; ONE recipe for the open island, the small island (not while it wears the album colours, as before), the islands beside it (not while they wear the album gradient) and the tab dock. Theme variables (`--theme-surface-*`, `--theme-border`, muted text) follow the same clear look. The island window is transparent, so the blur(4px) stays harmless, the look is the fill + the rim.
- Settings swatches follow: lookPreview.css `.lp.glass`, screenPreview.css `.sp-isl.glass`, themePreview.ts Glass card (new optional `edge` field = box-shadow rim; note text now "Clear glass with a light rim").
- Not changed: Black, Frost, the album-colour logic. While the small island follows the album colours (Settings > Music > "Music player colours" = Album cover) it still wears the cover gradient, not the clear glass; the clear pill of the screenshot is the "Island theme" setting (or no cover colours). White text on a very bright wallpaper has little contrast on a clear fill: that is the price of "exactly like it".
- Checked: `npx tsc --noEmit` (only coverTilt.ts(88), another account's file), `python -m pytest engine/tests/desktop -q` 41 passed, CSS braces balanced. Not tried in the real app (a quick look at Settings > Look > Glass + the open island is the real test).
- Restore: `git checkout` the 5 files (apple.css, island/styles/tokens.css, lookPreview.css, screenPreview.css, themePreview.ts); the old recipe is also described above.

# Option: small music pill without text (claude 2026-12-06, PILL-TEXT-OFF)

User (2 screenshots): a Settings option so the small music pill can be like the second shot: only the cover on the left and the bars on the right, no lyric and no song name.
- NEW extras flag `pillText` (shared/core/state.ts: type, default `true`, bad value = `true`). Settings > Music > Lyrics: first row "Text on the small island" (toggle, pages/musicPage.ts), Reset entry in settings/registry.ts. Applies at once (the island already re-syncs the pill on a `lyra-ui-extras` storage event).
- Off = `islandLyrics.ts paintArtistLine` has no lyric / intro mode and an empty text, so the pill is NOT widened for a lyric or a long song name (it keeps the normal resting pill, like the screenshot); the per-line repaint is skipped too (`lineKey` is empty). `islandCompactMusic.ts syncSpotifyCompact` puts the class `no-text` on `#spotify-compact`; `style.css` hides `#spotify-compact-text` with `visibility: hidden` (the box keeps its flex space, so the cover stays left and the bars right). The pill -> small player morph (`registerMorphParts("pill")`) then moves only the cover and the bars.
- Not touched: the Settings preview island follows the same flag (same code); the lyrics in the big player and the small player card are unchanged.
- Checked: `npx tsc --noEmit` (only coverTilt.ts(88), another account's file), `python -m pytest engine/tests/desktop -q` 41 passed. Not tried in the real app.
- Restore: delete the `pillText` lines in state.ts, the `textless` lines in islandLyrics.ts paintArtistLine (back to `const lyric = line?.text ?? null` / `let text = s.artist || s.album || ""` / `if (s.trackKey && ...`), the `no-text` toggle + morph branch in islandCompactMusic.ts, the `.no-text` rule in style.css, and the row in musicPage.ts / registry.ts.

# Tray menu: Show Mochi + island material, Discord buttons in the Settings preview (claude 2026-12-06, TRAY-MENU + PREVIEW-DISCORD)

User: (1) change Show Mochi and the island material (Black / Frost / Glass) from the tray icon's right-click menu without opening the island or Settings; (2) the island preview on Settings > Look showed the Discord call buttons (mute / deafen / leave) squashed on the left of the pill.
- Tray (src-tauri/src/tray.rs): new check items "Show Mochi" and "Black" / "Frost" / "Glass" between Settings and Quit. A click is sent to the island window as the existing "tray" event ("mochi:on" / "mochi:off" / "material:black|frost|glass"). The material items behave like radio buttons (clicking the chosen one again does not clear it). New command `tray_sync(mochi, material)` (registered in lib.rs) lets the island set the checks to the real state; they start unchecked until the island reports (a moment after start-up).
- Island (NEW windows/island/trayControls.ts, hooked in island/main.ts, `Bridge.traySync` in shared/core/bridge.ts): `handleTray` applies the click like Settings does: Show Mochi = `postFeatures({ feature_mascot, feature_mascot_stay: false when off })` + `writeExtras` + `announceFeaturesChanged`; material = `State.setTheme(THEME_OF_MATERIAL[m])`. `startTraySync` keeps the tray's checks in step when Settings or a voice command changes the same thing (only sends when the value changed; forced after a click so a refused change is put back).
- Preview: windows/island/preview.ts did not import `./discord/discord.css` (main.ts does), so the Discord pill's buttons were unstyled and always visible. One import line added.
- Checked: `npx tsc --noEmit` (only coverTilt.ts(88), another account's file), `cargo check` in desktop\src-tauri OK. Not tried in the real app: needs `tauri dev` restarted (Rust changed).
- Restore: delete the Show Mochi / material items, `TrayChecks`, `tray_sync` in tray.rs + its line in lib.rs; delete trayControls.ts, `traySync` in bridge.ts, and the `startTraySync` / `handleTray` lines in island/main.ts; remove the discord.css import from preview.ts to get the old preview back.

# Pill Mochi flies into the Mochi tab (claude 2026-12-01, PILL-MOCHI-MORPH)

User: animate the Mochi and the time from the small resting pill into the expanded island, like the music player.
- The clock / ring / date morph already existed (tabs/idleHeaderMorph.ts); the Mochi did not take part: the pill's `#notch-mochi` faded out (.18 s) while the tab's `.hx-mochi-host` appeared inside the tab's body fade.
- `idleHeaderMorphBegin` now also measures `#notch-mochi` (only if drawn: not away / off / yield, visible, opacity >= .5). In `run()` the Mochi tab's `.hx-mochi-host` (found next to the header) flies centre to centre from there (translate + scale, MS + 40 ms, same easing). The body fade (`fadeBody`) goes around the flying Mochi to its siblings, otherwise it would be invisible at the start. New class `idle-morph-mochi` on #island hides the pill's Mochi at once (idleHeaderMorph.css), removed in `finish()`.
- Only tabs that have `.hx-mochi-host` (the Mochi tab) fly a Mochi; every other tab behaves as before.
- THE WAY BACK (same day, user: "also the inverse, expanded -> small pill"): `idleHeaderCloseBegin()` (island.ts setMode, expanded -> compact) measures the tab's `.tk-clk` and (Mochi tab) `.hx-mochi-host`; `idleHeaderCloseEnd(targetSize)` (syncDom, then a microtask so idleClock.ts / notchMochi.ts have set `.on` / the slot) flies the PILL's `.ic-time` and `#notch-mochi` from those places to their own with the shell's close time + curve (220 ms, same as musicMorph CLOSE_MS); the battery ring grows in a beat later (the tab header has none). The pill layers are pinned to the pill's final size with `--ip-w` / `--ip-h` while the island still shrinks (classes `idle-morph-in`, `idle-morph-in-mochi`, like musicMorph `--mm-w`); the tab's own clock / Mochi are hidden at once (`idle-morph-out`). `.ic-time` and `#notch-mochi` have base CSS transforms, so both keyframes carry them. Only when the pill that comes up is the resting one (`#idle-clock.on`); a Spotify pill, toast, Lyra's turn, hidden / dodged notch: nothing changes.
- Checked: static reading; tsc run 2026-12-06 = only the known coverTilt.ts(88); not tried in the real app. Known detail: the soft shadow under the Mochi (`.hx-mochi-spot::after`) shows at once, not with the flight.
- Restore: delete the `mochi` field / `bMochi` / `flyer` / `fadeBody` parts in idleHeaderMorph.ts and the `idle-morph-mochi` rule in idleHeaderMorph.css; for the way back delete the "way back" block at the end of idleHeaderMorph.ts / .css and the two calls + import names in island.ts (`idleHeaderCloseBegin` in setMode, `idleHeaderCloseEnd` in syncDom).

# Island swells for a frame before "Opened" (claude 2026-12-01, LAUNCH-CARD-BLOB)

User video 2026-12-01_23-39-13.mp4: after a typed "open <app>" the launch card said "Opening…", the island swelled big for ~1 frame, then showed "Opened".
- Cause: the launch card collapses the open Chat tab to the notch (island.ts onActivity app_launch), but the typed turn stayed alive; ~0.6 s after the Mochi reply islandVoice.ts `syncTypedReturn` called `returnToChat()` (fsm.forceHome = Chat size), then the "Opened" card (0.65 s after the start, launch_card.py) took the notch again.
- Fix: new `IslandVoice.dropTypedReturn()` (ends the typed turn, clears the return + hold timers, redraws the status if the "Thinking" bridge was held), called in island.ts onActivity app_launch right after `collapseOpenIsland`. Belt and braces: the return timer in `syncTypedReturn` does not call `returnToChat()` while `appLaunchHudOn`.
- Checked: static reading; tsc run 2026-12-06 = only the known coverTilt.ts(88); not tried in the real app.
- Restore: delete the `dropTypedReturn()` call in island.ts, the method and the `appLaunchHudOn` line in islandVoice.ts.

# Chat dots stuck after "open discord" + Spotify without a launch card + Discord ghost window (claude 2026-12-01, LAUNCH-CHAT-STUCK / DISCORD-GHOST-WINDOW)

User: (1) after "open discord" typed in Chat, the three dots never turned into "Opening Discord, sir." until the next message; (2) "open spotify" had no launch card; (3) "open discord" showed a Discord window that could not be clicked and had no taskbar button.
- (1) Cause: the launch card takes the island, so Lyra's reply arrived while Chat was not open; chat.ts saved it but never redrew the list (the DOM still had the dots). Fix: `stale` flag in chat.ts (set in the closed branch of `Chats.onChange`, redraw in `sync()` when Chat is open again).
- (2) Cause: the three "open spotify" paths in engine/actions/__init__.py called `open_spotify()` directly (no card). Now `open_local_app("spotify")`. "play X on spotify" is unchanged.
- (3) Cause: app_window.py `_show()` un-hid the tray window with `ShowWindow(SW_RESTORE)` from outside: Windows draws it, Electron still thinks it is hidden (no taskbar button, no input). Fix: new `_tray_click()` posts the tray icon's callback message (WM_APP+1, WM_LBUTTONDOWN / UP, icon id tried 1..8; Discord's is 3) to the process's `Electron_NotifyIconHostWindow`, so Discord shows its own window. `ShowWindow` + focus stay as the fallback (non-Electron apps).
- Checked: tsc = only the known coverTilt.ts(88); pytest engine/tests/actions + test_app_window OK; live: Discord closed to the tray -> `surface_running_app` True in 1.5 s, visible, not minimized, foreground. Needs a backend restart. Not tried through the real "open discord" command / the taskbar button.
- Restore: delete the `stale` lines in chat.ts; put `open_spotify()` back in the three paths; delete `_tray_click` and its call in `_show()`.

# App / folder launch card: one card with the real icon (claude 2026-12-01, APP-LAUNCH-CARD)

User: redesign the "Opening Discord..." card and make ONE for every app AND folder, showing the real icon.
- Engine: new `engine/features/apps/launch_card.py` (`app_icon`, `folder_icon`, `show_app`, `show_folder`, `folder_opened`). It pushes the `app_launch` activity with title = name only, subtitle = Opening… / Opened / Couldn't open, `app = "folder"` for folders. `app_icons.py` initialises COM on the calling thread (Store apps such as WhatsApp / Notepad / Calculator had no icon before) and uses the 48 px shell icon. `apps.py` `_activity_app_launch` delegates to it; `files.open_explorer_at` and `file_ops.open_path` (directories) now show the card (folders showed none).
- Desktop: new `launchUi.ts` (`launchTileHtml`, `launchName`, `launchTint`) and `styles/appLaunch.css` (imported after mochiSlot.css in main.ts + preview.ts): icon tile, name, second line, bar on the bottom edge in the icon's colour (borrows `#volume-hud-dlbar`), green check / red mark badge. `island.ts` onActivity app_launch branch builds it; `islandGeometry.ts` sizeBase gives it `LAUNCH_CARD_W` 300 x 58; `islandHud.ts` endVolumeHud gives back bar / tint / tooltip / icon cache. The old ring rules are gone from notch.css.
- Checked: tsc = only the known coverTilt.ts(88); pytest engine/tests/actions 287 passed (3 test_terminal tests fail only when the whole folder runs together). Needs a backend restart. Not tried in the real app.
- Restore: delete launch_card.py, launchUi.ts, appLaunch.css and their imports; put the old `_activity_app_launch` body back (title "Opening X…" / "X opened") and the ring rules in notch.css (git history).

# Lyrics button jump: the old lyric lines were laid out in the first morph frame (claude 2026-12-01)

User: the lyrics open / close morph jumps (lyrics button + shuffle ahead of the row) only when the lyrics are already loaded; the very first open was smooth.
- Cause: the lines of the last open stay in the DOM (`.lm-track`, the panel is only `display: none`). Re-opening with cached lyrics flipped `lm-lyrics-on` and the browser laid out + painted the whole old column in the FIRST morph frame: one long main-thread task. The island's size spring is JS (main thread), the buttons are Web Animations (compositor), so the shell froze while the buttons kept moving. The first open has an empty track, so it was smooth. Not the text-shadow glow (only the current word has it) and not the button math.
- Fix: music.ts `setLyrics()` adds `lm-lyrics-wait` to the view when lyrics open WITH a morph; musicLiner.css `.lm-lyrics-wait .lm-lyrics { content-visibility: hidden }` so nothing inside is laid out or painted; the class is removed when `morphIdle()` resolves (then the rise-in + `loadLyrics()` run as before) or when the lyrics close. `loadLyrics()` and `syncLyricsLine()` return while the class is on.
- Removed the temporary MM-DBG logging from musicMorph.ts (UI traces never reached ui.log anyway).
- Checked: `tsc` = only the known coverTilt.ts(88). Not tried in the real app.
- Restore: delete the `lm-lyrics-wait` lines in music.ts (setLyrics, loadLyrics, syncLyricsLine) and the CSS rule. If it still jumps, next ideas: clear `.lm-track` when the lyrics close; `content-visibility: auto` on `.lm-line`; drive the shell by WAAPI instead of the JS spring.

# Recording pill stays beside the island while it is open + lyrics button morph guards (claude 2026-12-01)

- RECORD-SIDE (user: the red "Recording" pill vanished when the island expanded): `IslandDownloads.paintSecondary()` (islandDownloads.ts) hid EVERY satellite unless `State.mode === "compact"`. New `canShowRec = State.mode === "expanded" && !promoting`: the `record` satellite (only when it has its own slot, not the `withRec` chip that rides inside another island) is also shown while the island is expanded. Slot placement per frame (islandGeometry.ts) and `activities.layout()` already worked in any mode, so nothing else changed.
- Lyrics button morph (LYRICS-BTN-3 / 5): musicMorph.ts run() `rowSync` (all transport buttons share ONE vertical centre path), music.ts `lyrBtn` built exactly like prev / next (`lm-btn lyr mu-btn mu-skip`, no 2-rAF delay, `pressLyrBounce` deleted), `setLyrics()` runs loadLyrics + panel rise-in only after `morphIdle()`. The real-app jump was never reproduced in the preview (`_scratch\lyrtest3.mjs`: max 0.1 px); still to be tried by the user.
- Checked: `cd desktop; npx tsc --noEmit` = only the known coverTilt.ts(88) error. Not tried in the real app.
- Restore: RECORD-SIDE = delete `canShowRec` and the `|| (canShowRec && sec.id === "record")` part in islandDownloads.ts; lyrics: see the entry below (older code in git, c36bff4) and delete the `rowSync` block in musicMorph.ts.

# Lyrics button: speech-bubble icon + same circle / press animation as the other transport buttons (claude 2026-12-01)

User (recording 2026-12-01_21-39-56.mp4): the lyrics button (bottom-left of the Music tab) was a bulleted list (reads as queue / playlist) and its hover / press animation did not match prev / play / next / shuffle.
- Icon: `ICONS.lyrics` (shared/views/icons.ts) is now a STROKE speech bubble with two quote marks, rendered with `svg(ICONS.lyrics, 18, { stroke: 1.9 })`. Used only by `lyrBtn`.
- Circle: `lyrBtn` (tabs/music/music.ts) has the `mu-btn` class = the same glass circle + hover as prev / play / next (musicButtons.css). musicButtons.css adds `.mu-btn.lyr` (icon 50 %, like play / pause) and re-states the `.on` accent (+ `.on:hover`), because the double-id `#island#island .mu-btn` background would otherwise hide the "lyrics open" highlight of `.lm-btn.side.on`.
- Animation, cause 1: `lyrBtn` is a morph part (musicMorph.ts animates its transform), so a bounce on the button itself was swallowed. New `pressLyrBounce()` bounces the ICON (the child svg) with shuffle's keyframes (300 ms, 0.78 / 1.12).
- Animation, cause 2: `toggleLyrics()` ran morphBegin + relayout synchronously inside pointerdown, so the press frame never painted before the morph started. `activateLyrics` now starts the bounce at once and runs `toggleLyrics` after 2 rAFs. The close (X) button also calls `pressLyrBounce()` (the old code bounced the lyrics button on close too).
- NOT verified: `tsc` was NOT run (no shell in that session) and nothing was tried in the real app; code reviewed by hand only. Run `cd desktop; npx tsc --noEmit` (only known error: coverTilt.ts(88), not ours).
- Restore: icons.ts `lyrics` = the `listBullet`-style fill path (old one is in git history, c36bff4); music.ts: drop `mu-btn` from lyrBtn, `svg(ICONS.lyrics, 15)`, put the `lyrBtn.animate` bounce back in playToggleAnimation and call `toggleLyrics()` directly; delete the LYRICS-BUTTON block in musicButtons.css.

# "open discord" brings back Discord when it is closed to the tray (claude 2026-12-01)

User: "open discord" showed "Opening Discord, sir." / "Discord opened" but Discord never appeared (sent twice, always the same).
- Cause: Discord was already running, closed to the tray: its main window ("Friends - Discord") exists but is hidden + minimized (parked at -25600,-25600). `app_scanner.launch()` started the Start-menu `Discord.lnk` again (`os.startfile`, which reports success without checking anything); the launcher hands off to the running copy, which stays hidden. `discord://` does not bring the window back either (tested).
- Fix: new `engine/features/apps/app_window.py` `surface_running_app(name, target)`: finds the app's processes (exe behind the .lnk / the app name), lists their top-level windows, ignores helper / tiny / tool / owned windows (`pick_hidden_window`), and `ShowWindow(SW_RESTORE)` + `keyboard.focus_window` on the hidden one; True only when it is visible and not minimized afterwards. `app_scanner.launch()` calls it first for every non-UWP entry. It acts ONLY when the app runs and NONE of its windows is visible; otherwise the normal launch runs as before (so "open chrome" still opens a window).
- Tests: `engine/tests/features/test_app_window.py` (7). Live check: Discord hidden + minimized, `launch()` -> True in 0.16 s, window visible + foreground. Needs a Lyra backend restart to take effect.
- Not changed: a Discord window that is visible but behind other windows still goes through the normal launch. `test_yt_blocked::test_setting_default_is_off` fails with and without this change (settings state), not related.
- Restore: remove the `app_window` block at the top of `app_scanner.launch()`, delete `app_window.py` and its test.

# "open discord": island no longer freezes + nicer "Opening / opened" card (claude 2026-12-01)

User: typing "open discord" showed a plain "Discord opened" pill and afterwards the island ignored clicks (also after a restart).
- Cause (reproduced in the preview): `island.ts` `onActivity` (app_launch, song_play, music_recognition x2 + the result path) closed the OPEN island with `State.view = ...; this.setMode("compact")` without telling the state machine, so `fsm.state` stayed "home" while the screen was compact. `fsm.transition()` returns early for the same state, `fsm.click()` and the dodge need "petit", and every mouse move re-armed the home auto-close timer, so the island looked frozen.
- Fix: new `Island.collapseOpenIsland(why)` in `island.ts` (`forcePetit` from "home", else `setMode("compact")` + `fsm.resync("petit")`), used at all those sites.
- Card: `island.ts` sets `volumeHud.dataset.launchPhase = s.phase` for app_launch; `islandHud.ts` deletes it on hide; `styles/notch.css` draws a ring round the app icon: it spins while "Opening...", closes green with a small check badge when opened, red on failure (overlays only, no layout change; reduced-motion = no animation).
- Checks: `tsc` only the old coverTilt error; `python -m pytest engine/tests/desktop -q` 41 passed. Not tried in the real app yet.
- Restore: remove `collapseOpenIsland` and put the two old lines back; remove the `launch-*` block in `notch.css` and the two `launchPhase` lines.

# "Locking the screen." and "Dark mode is on." are silent Mochi sounds (claude 2026-12-01)

User: after "lock my pc" Lyra SPOKE "Locking the screen." and said the same kind of reply for "set dark mode": both are plain done-commands and need no voice.
- Cause: `engine/voice/mochi_sounds.py` `_DONE` only knew `locked\b`; "Locking the screen." and "Dark mode is on." matched nothing, so they stayed spoken answers.
- Fix: `_DONE` now also matches `locking\b` and `(dark|light) mode is on` (anchored to the end of the reply). "Dark mode is on for Lyra (Windows wouldn't switch)." is NOT matched on purpose (it says it only half worked, so it stays spoken).
- Tests: `engine/tests/voice/test_mochi_task_replies.py` +2 tests. `python -m pytest engine/tests/voice -q`: 281 passed; py_compile OK. Only applies in "mochi" / "both" mode (Settings -> Voice); "speak" mode still speaks everything.
- Not changed: island theme replies ("Island theme: midnight.") are still spoken; say if they should be silent too. Restore: remove `|locking\b|(?:dark|light) mode is on[.!]*$` from `_DONE`.

# Confirmations only on the island card: no spoken, no typed yes/no (claude 2026-12-01)

User: "NO spoken AND NO TYPED confirmations at all; every confirmation only on the island card (Allow / Always allow / Deny)". Every question Lyra asks before doing something is now a pending approval + island card; nothing is spoken, listened for or typed.
- `engine/core/permissions.py`: no speech / mic / stdin. Every question is a pending item + card (`kind` "terminal" | "action"). New helpers `ask_card(description, on_yes, on_no=None, key="") -> approval_id` and `drop_approval(id)`. The waiting reply is `mochi_sounds.WAITING_REPLY` ("Waiting for your OK."), a silent Mochi question in every mode (also "speak"). Callers without a `confirm_callback` block on the card for up to 120 s. The old sentinel "Awaiting typed confirmation." is gone. `resolve_text_confirmation` only accepts the card's "yes" / "no" from `answer_approval`.
- Typed yes/no removed: `command_pipeline.py` (pending yes/no block + `_stage_guide_answer`), `planner.handle_turn` (`_YES` / `_NO`; "stop" while waiting now drops the card), `guide_act.py` (`answer()`, `_YES` / `_NO`), `guide.answer_pending`. `agent.py` always passes a `confirm_callback` (no "Please confirm:"). `planner._ask_confirm`, `shortcuts/builder.py` (delete + save questions) and `features/messaging.py` `_confirm_send` (was a spoken "Send it?" + listen + edit) now use cards; "Always allow" never remembers a message. `builder.py`: missing `WAITING_REPLY` import added, `_YES_WORDS` / `_NO_WORDS` / `_is_yes` / `_is_no` deleted. `mochi_sounds` `_CONFIRM` keeps only the "want me to / would you like" offers.
- UI: `kind` added to the approval card (`state.ts`, `client.ts`, `island.ts`, `chat.ts`, `approvalCard.css`), `ui_events.push_approval(kind)`.
- Bug found while testing: after the typed yes/no was removed, the auto-mode go-ahead in `engine/features/screen/guide_act.py` ("Yes to start") had no card, so nobody could answer it (only the old test helper could). `_Act.begin_ask / finish_ask / ask` + `start()` now put the go-ahead on a card (`a.start_ask`); the reply says to allow it on the card.
- Tests: `test_dev.py` (missing `permissions` import = NameError), `test_planner.py` (fake permissions module with the card API; confirm tests answer on the card; + typed yes/no does nothing, "stop" drops the card, Always allow skips the card), `test_guide_act.py` (helper clicks the real card), `test_mochi_task_replies.py` (+ "Waiting for your OK." is silent in every mode), NEW `engine/tests/core/test_permission_cards.py` (11 tests: allow / deny / Always allow / stale / expired answers, `drop_approval`, blocking caller + timeout, replaced by a newer question).
- Checked 2026-12-01: each of the 7 test files ALONE passes (34 + 1 skipped, 54, 19, 47, 11, 12, 11); `py_compile` OK on messaging / builder / command_pipeline / permissions / guide_act; `tsc` only the old `coverTilt` error; `scripts\check.ps1 -SkipTsc`: 92 files ok, `test_obs_recording` and `test_lyrics_store` failed under load and pass alone (known flake). The 7 files cannot be collected in ONE pytest command (`test_dev` / `test_planner` stub `sys.modules`; pre-existing), run them alone or via check.ps1. Not tried on screen. There are no tests for `shortcuts/builder.py` or `messaging.py`.
- Not started (user wants to discuss first): result pills / "Done" on the island.

# Start-up flash: grey Mochi blob + dock before the island (claude 2026-12-01)

User video `2026-12-01_07-42-43.mp4` + `zoom.png`: at Lyra start a small 3-icon dock pill, then a big grey Mochi-shaped blob with a faint "Mochi" label flashed, then the real Mochi showed on a thin line BEFORE the island body grew.
- Cause 1 (the dock + grey blob): the Mochi TAB (`#content`) and `#lyra-dock` were drawn at their CSS defaults until the first `syncDom()`. `fsm.launch()` from "hidden" fires no transition, so nothing hid them (and nothing set `data-mode`) until a later event. Fix: `island.ts build()` now starts in the state `syncDom()` gives a hidden island (`contentEl` opacity 0 + pointer-events none, dock opacity 0 + pointer-events none, `data-mode` / `data-view`).
- Cause 2 (Mochi before the body): `notchMochi.ts` shows the Mochi the moment `data-mode="compact"`, a moment before the body has grown. Fix: its fade-in has a .16 s delay; hiding (away / off / Lyra's turn / quitting) is NOT delayed (the hide rule now carries its own transition).
- Files: `desktop/src/windows/island/island.ts`, `desktop/src/windows/island/notchMochi.ts`. tsc: only the old coverTilt error. Not seen on screen (needs a start of the app). Restore: delete the 8 lines under "First paint" in `build()`; remove `.16s` and the transition on the hide rule.

# Rust build warnings: 16 -> 0 (claude 2026-12-01)

User video `2026-12-01_07-42-43.mp4` ("what I get when I start Lyra before it starts"): `npm run tauri:dev` printed `lyra (lib) generated 16 warnings (run cargo fix --lib -p lyra to apply 4 suggestions)` before the island appeared. Now `cargo check --no-default-features` and `cargo check --tests --no-default-features` both finish with no warnings.
- 10 unused imports removed from `desktop/src-tauri/src/platform/windows.rs` (`HANDLE`, `HLOCAL`, `LocalFree`, `ConvertSidToStringSidW`, `GetTokenInformation`, `TokenUser`, `TOKEN_QUERY`, `TOKEN_USER`, `GetCurrentProcess`, `OpenProcessToken`).
- The other 12 were "never used" warnings for the shared cross-OS platform API (`open_url`, `reveal_folder`, `find_on_path`, `no_console`, `prepare_environment`, `home_dir`, `HOME_VAR`, `CREATE_NO_WINDOW`, `remember_foreground`, `restore_foreground`, `PREV_FOREGROUND`). NOT deleted: `platform/linux.rs` has the same functions and `home_dir` is used there. `platform/mod.rs` now has `#[allow(dead_code)]` on `mod windows;` (and on `mod linux;` for symmetry) with a comment, and `#[cfg_attr(windows, allow(dead_code))]` on `home_dir`.
- `desktop/src-tauri/src/spotify/model.rs`: `#[allow(dead_code)]` on `Dedup::reset` (only its test calls it).
- Restore: delete the added attributes; re-add the removed `use` lines listed above. No behaviour changed.
- Backend console (separate, NOT changed): `record hotkey toggle (ctrl+alt+r)`, `hotkey volume_mute (ctrl+alt+m)` and sometimes `hotkey media_play (ctrl+alt+space)` print "is taken by another program (error 1409)" at every start. Another program on the PC owns them (Lyra has only one backend, nothing else registers them; ui.log: R and M taken on every start since 2026-11-22, Space on 39 of 68).

# Pixel jump 2: the width target is now even on the DEVICE pixel grid (claude 2026-11-30)

User video `2026-11-30_22-47-14.mp4` (Discord voice pill, hover): "the island did the pixel jump again". Measured frame by frame (ffmpeg + template matching on the pfp, speaker icon and "GENERAL"): about 0.85 s after the pill grew for the hover buttons, everything inside moved 1 px left and the pill's right edge 1 px right (width +2 device px), in the frame where `Tracked` settles. Same thing after every hover; nothing at rest.
- Cause: `islandGeometry.ts targetSize()` rounded the width target to an even CSS px, but `applyGeometry()` / `applyPins()` draw on an even DEVICE px grid (`Math.round(w * dpr / 2) * 2 / dpr`). At a fractional dpr an even CSS width can be an odd device-px count (210 x 1.5 = 315), exactly half-way: the spring tail (a hair below the target) was drawn 2 device px narrower and the final snap to the target drew it wider.
- Fix: `targetSize()` `even()` now uses the same device-grid formula. At dpr 1 it is the old `Math.round(n / 2) * 2`. One file: `desktop/src/windows/island/islandGeometry.ts`.
- Not compiled / not looked at (no shell). Restore: `const even = (n: number) => Math.round(n / 2) * 2;`.

# Discord voice pill: avatars + name glide like the Mochi (claude 2026-11-30)

User (sprite sheet of the pill hovering): when the island grows / shrinks to show mute / deafen / leave, the avatar and the channel name must move exactly like the Mochi. Cause: `#island-discord` centred its content, the island width springs (`Tracked`), and the buttons grew on a separate 0.3 s max-width transition, so the content stayed in the middle, a gap opened next to the Mochi (anchored to the island's left edge, notchMochi.ts `left: 14px`), and then the content slid.
- `desktop/src/windows/island/discord/discord.css` only: `#island-discord` is now `justify-content: flex-start` (content anchored to the left edge after the Mochi's 54 px slot, so avatars and name ride the island edge rigidly with the Mochi), and `--dc-glide` / `--dc-ease` are the Mochi's own slide (`.46s cubic-bezier(.34,1.32,.5,1)`) for the buttons and "+N".
- Not compiled / not looked at (CSS only, this session had no shell). Restore: `justify-content: center`, `--dc-glide: 0.3s`, `--dc-ease: cubic-bezier(0.22, 1, 0.36, 1)`.

# Discord stream button REMOVED (claude 2026-11-30)

User: "remove the stream button immediately, all its code files, delete it". The island's stream button and everything behind it are gone; mute / deafen / leave / answer / decline / open are unchanged.
- Moved to `_removed\stream_button\` (this session had no delete tool; the folder can be deleted): `engine/features/discord/uia_share.py`, `engine/tests/features/test_discord_uia_share.py`.
- `engine/features/discord/service.py`: `stream` action, `_stream`, `parse_key_combo`, `press_key_combo`, `_KEY_ALIASES` and the `uia_share` import removed (`ACTIONS` is now mute / deafen / leave / answer / decline / open). `engine/plugins/discord.py`: settings `stream_button` and `stream_key` removed (a value already saved in the user's settings is simply ignored). `engine/bridge/routes_discord.py`: docstring.
- `desktop/src/windows/island/discord/discordPill.ts`: the `stream` entry of `BUTTONS` removed, so the voice pill (its hover width is computed from `BUTTONS.length`) and the expanded Discord tab (`tabs/discord/discord.ts`, builds its buttons from `BUTTONS`; header comment fixed) lose the button together. `discord.css` / `discordTab.css` had no stream-specific rules.
- `engine/tests/features/test_discord_service.py`: the key-combo test and all `test_stream_*` tests removed.
- NOT run: this session had no shell, so pytest and `tsc` were not run (see the check list in HANDOFF: `python -m pytest engine/tests/features/test_discord_service.py -q`, `cd desktop; npx tsc --noEmit`). The engine must be restarted.
- Restore: copy the two files back from `_removed\stream_button\`, and re-add the pieces described in the two older entries below (the `_stream` method + key helpers in service.py, the two settings, the `stream` BUTTONS entry with its svg).

# Discord stream button: presses Discord's own "Share Your Screen" button (claude 2026-11-30)

User: the stream button did nothing in Discord (first ctrl+alt+shift+f10 started NVIDIA Instant Replay, then ctrl+alt+shift+s did nothing) and never showed Discord's "choose a screen or window" picker. A faked keybind cannot do that: Discord's RPC has no stream command, a keybind never opens the picker, and injected keys are not reliably seen by Discord's global hotkeys.
- NEW `engine/features/discord/uia_share.py`: `toggle_screen_share()` finds Discord's main window (also minimised / hidden in the tray), restores + raises it, scans its UI Automation tree and presses the stream button with a real click (the mouse goes back to where it was). Button text "Share Your Screen" = start (Discord shows its own picker), "Stop Streaming" = stop, so the island button is a true toggle. Failures come back as a message (Discord not running, no call, button not found).
- Checked against a REAL Discord window (read-only probe, nothing pressed): the first UIA scan sees only ~11 controls (Chromium builds the tree on the first request), the second ~2000, so it scans twice; the call-panel buttons (Camera / Share Your Screen / Start An Activity) have NO name, each is followed by a hidden Text with its label, so the Button before the matching label is pressed; the button has no Invoke pattern, so it is a real mouse click. Found the right one: rect (136, 883, 238, 923).
- `service.py` `_stream` uses it. `stream_key` (default removed) is now only a FALLBACK when the button is not found (needs the same keybind in Discord). New setting `stream_button` (plugins/discord.py) for a non-English Discord (type the button's name, comma separated).
- NEEDS `pywinauto` (engine/requirements-optional.txt, already bundled in the exe spec). It was NOT installed in the dev Python: I ran `python -m pip install pywinauto` (0.6.9) on the user's PC. The engine must be restarted to load the new code.
- tests: discord_service + new test_discord_uia_share.py: 39 passed (the fakes copy the real tree). The click itself (picker opening) NOT tried: only the detection was run on the real window.
- Also found: `engine/computer/uia.py` reads `info.rect`, which does not exist on pywinauto 0.6.9's element info (it is `.rectangle`), inside try/except, so `scan_controls` / `find_input` there silently skip every control. Not changed (other features depend on it); uia_share.py has its own `_rect`.
- Restore: delete uia_share.py + its test, put the old `_stream` (press `stream_key`, default ctrl+alt+shift+s) back in service.py.

# Discord stream button: default key no longer clashes with NVIDIA Instant Replay (claude 2026-11-30)

User screenshot: pressing the island's stream button showed NVIDIA's "Instant Replay is on" instead of starting Discord screen share. Cause: the default combo ctrl+alt+shift+f10 contains NVIDIA's own global hotkey Alt+Shift+F10 (toggle Instant Replay), which NVIDIA grabs first.
- `DEFAULT_STREAM_KEY` (features/discord/service.py) is now `ctrl+alt+shift+s`; the hint in plugins/discord.py and the default-combo test were updated. The combo can still be changed in Settings > Apps > Discord > Stream key (avoid F-key combos, other apps use them).
- The user must re-record the keybind once in Discord > Settings > Keybinds > Toggle Screen Share (delete the old ctrl+alt+shift+f10 entry, add ctrl+alt+shift+s by pressing it). A Stream key already typed in the setting is NOT changed.
- tests: discord_service 26 passed. NOT tried against real Discord.
- Restore: `DEFAULT_STREAM_KEY = "ctrl+alt+shift+f10"` (+ the test and the hint).

# Discord unread: a small badge beside the island instead of taking the notch (claude 2026-11-30)

User (screenshot): with only an unread Discord message the whole notch became a wide "1 new" pill that never went away. Wanted: move it somewhere and keep showing what the island normally shows (music, clock...).
- The unread-only state is no longer the main pill. It is now the Discord SATELLITE (activity `discord`, `canBeMain: false`, so it always lands in a small slot beside the island, like the call satellite): a chat bubble (blurple glow) + the count ("99+" cap). The notch keeps whatever it was showing. A new message plays a soft blurple ring twice (`.dcs-new::after`, one-shot, not under reduced motion). Click on the badge = opens Discord (clears the count, same as the old chip); in a call the satellite still opens the expanded call view.
- In a call beside music the satellite also shows the count as a small blurple dot (`.dcs-unread`). The main voice pill (call, no music) still has its chip.
- Code: `discord/discordPill.ts` (`active` = inVoice only; `chipOnly` removed; new `badgeOnly`, `unreadText`; `satelliteKey` / `fillSatellite` / `paintSatellite` have a badge mode; `satSeen` drives the ring), `island.ts` (new `discordSatellite()` feeds `syncDiscord` + `refreshActivities`; slot click -> `discordControl("open")` when `badgeOnly`; import), `islandDownloads.ts` (slot reset removes `dcs-badge` / `dcs-new`), `islandGeometry.ts` + `islandConstants.ts` (`DISCORD_CHIP_W` gone), `discord/discord.css` (`.chip-only` rules out, badge + ring styles in).
- tsc: only the old coverTilt error. No desktop test covers this. NOT seen on screen. The badge stays until the count is cleared (Discord's "unread not cleared when Discord regains focus" issue is still open: clicking the badge clears it).
- Restore: put back `chipOnly` (`!inVoice && unread > 0`), `active = inVoice || unread > 0`, `DISCORD_CHIP_W = 150` + the chip-only branch in islandGeometry.ts, the `.chip-only` CSS rule, and make `refreshActivities` use `discordBesideMusic()` again.

# Discord: chat out of the expanded view + a stream button (claude 2026-11-30)

User: (1) remove the chat from the expanded Discord view, (2) a start / stop streaming button on the island, no previews.
- (1) `tabs/discord/discord.ts` + `discordTab.css`: the chat section is gone from the expanded view (the engine still sends `messages`, nothing draws them).
- (2) Discord's RPC has NO stream command, so the button presses the user's own Discord keybind 'Toggle Screen Share'. Engine `features/discord/service.py`: new action `stream` (`parse_key_combo`, `press_key_combo` = `pyautogui.hotkey`; needs 2+ keys so a bare key never types into the focused app; unknown key / no keyboard -> `{ok:false, message}`). Works without the RPC being connected. Setting `stream_key` in `plugins/discord.py` (default ctrl+alt+shift+f10). The user must add the SAME combo once in Discord > Settings > Keybinds > Toggle Screen Share. One toggle button: the stream state is unknown, so it is never drawn lit.
- UI: `discord/discordPill.ts` BUTTONS got `stream` (between Deafen and Leave; also shows in the expanded view's button row, which loops BUTTONS); `fitWidth` now counts `BUTTONS.length` (4 buttons + 5 avatars = 263 px, under DISCORD_HUD_W 300). The satellite pill still only uses the mic (BUTTONS[0]).
- tests: discord_service 26 passed (5 new). tsc: only the old coverTilt error. NOT tried against real Discord / on screen (global hotkey injection by pyautogui is unverified: if Discord does not react, check that the Keybind is set and that Lyra is not running as a lower-privilege process than Discord).
- Restore: delete the `stream` entry in BUTTONS, put `3 * 22 + 2 * 5` back in fitWidth, remove `_stream` / `stream` from service.py ACTIONS and the setting.

# Discord chat in the expanded view: why it is empty + a diagnostic (claude 2026-11-30)

User: the expanded Discord view (Voice section) shows no chat. Found in ui.log + discord_events.log: 1 s after READY (21:06:06 -> 21:06:07) Discord refused the one-time request for the extra scopes (messages.read, rpc.notifications.read), so the engine logged 'not granted; not asking again'; `GET_CHANNEL` (the history) only runs with messages.read, and `SUBSCRIBE MESSAGE_CREATE` is refused 'Invalid channel id' (the call is a DM / group call, guild_id null). 1 s is too fast for a person to click Decline, so Discord itself rejected it (most likely these scopes need Discord's approval for the app: NOT confirmed). Not fixable in Lyra code while that holds.
- Only change: `rpc_client.py` _on_error_frame logs `AUTHORIZE_REFUSED` (with Discord's own message) to discord_events.log when the extra-scope request is refused. To see it: Settings > Discord > Disconnect, Connect again (a refusal is forgotten on Disconnect), join a call, read the line.
- tests: discord_rpc + discord_service 51 passed. Not tried against real Discord.
- Restore: delete that one `_debug` line.

# Discord pill: widens only when the cursor is really on it (claude 2026-11-30)

User: after the Size fix the pill grew only sometimes, and also when the cursor was not on it. Cause: the width followed `wasInIsland` (islandPointer.ts, 6 px HIT_MARGIN outside the notch) while the buttons followed CSS `:hover`, so the two disagreed.
- New flag `DiscordPill.hot` (discord/discordPill.ts, `setHot`): set in islandPointer.ts onCursor from the island's real `getBoundingClientRect` (no margin). `islandGeometry.ts` uses `fitWidth(discordPill.hot)`; discord.css shows the buttons with `#island-discord.on.hot` instead of `#island:hover`. One flag drives both, so they always agree. `show(false)` clears it.
- tsc: only the old coverTilt error; desktop tests 41 passed. NOT seen on screen.
- Restore: `fitWidth(this.i.wasInIsland)` in islandGeometry.ts and `#island:hover #island-discord.on:not(.chip-only)` in discord.css.

# Discord pill: buttons on hover no longer slide under the Mochi (claude 2026-11-30)

User screenshots: with the pointer on the Discord pill the quick buttons (mute / deafen / leave) showed but the pill stayed small and the Mochi overlapped the first avatar. Cause (found in `%APPDATA%\Lyra\ui.log`): the user's Size is 80%, the pill rested at 120 px = (110 + 40 Mochi slot) * 0.8, but its content (20 px avatars, 22 px buttons, 54 px Mochi gap) is fixed px, so on hover it needed ~199 px and only got ~161 px; `justify-content: center` pushed the overflow under the Mochi.
- `islandGeometry.ts` sizeBase() Discord branch: the content width (and the Mochi slot, counted then taken off again) is divided by `Math.min(1, userScale())`, like the lyric / no-bar HUD / translate pills. At Size 100% nothing changes. The pill now also grows on hover to hold the buttons at any Size.
- Removed the SCRATCH `window.__isl` line from `windows/island/preview.ts` and `_scratch\discordpill.mjs`.
- tsc: only the old coverTilt error. NOT seen on screen.
- Restore: in the Discord branch return `w: chipOnly ? DISCORD_CHIP_W : fit` (no division) again.

# Discord pill: only as wide as its content (claude 2026-11-30)

User: the compact Discord pill was far too big for what is in it (fixed 300 px + the Mochi slot).
- `DiscordPill.fitWidth(hover)` (discord/discordPill.ts) adds up the real content with the numbers of discord.css (16 px side padding, 8 px gaps, 20 px avatars 5 px apart, name measured with a canvas, max 110 px, "+N", unread chip). While the pointer is on the island the name / "+N" give way to the three quick buttons, so `hover` sizes for those (syncHover already re-runs the geometry). islandGeometry.ts uses it: `clamp(fit, DISCORD_MIN_W 110, DISCORD_HUD_W 300)` (islandConstants.ts); the chip-only pill keeps DISCORD_CHIP_W. `setState` also resizes when the title / unread / "+N" change.
- tsc: only the old coverTilt error; desktop tests 41 passed. NOT seen on screen.
- Restore: in islandGeometry.ts return `DISCORD_HUD_W` again instead of `fit`.

# Discord call + music at the same time: the satellite pill (claude 2026-11-30)

User had music playing and wanted the compact Discord pill AND the music pill together. Before, the Discord pill took the whole notch and hid the music bar.
- Now: in a call while music is active (`discordBesideMusic()` in island.ts), music keeps the main notch and the call rides beside it as a small island, using the existing secondary-island system. Without music nothing changed (main Discord pill, hover buttons); unread-chip-only still takes the notch like before.
- Look: overlapped avatar stack (max 3, `+N`), green ring on whoever talks, the whole pill gets a green halo and 3 voice bars while somebody talks (bars keep their room, nothing animates in a quiet call), mic button (red + slash when muted). A click on the pill opens the expanded `discord` view.
- Files: `shared/core/activities.ts` (new activity `discord`: priority 55, secondary only, prefers the left side; falls to the right when the timer / record pill has the left), `discord/discordPill.ts` (`satelliteKey` / `fillSatellite` / `paintSatellite`, shared `paintAv`, `button(b, reg)`), `discord/discord.css` (`.dcs-*`, end of file), `islandDownloads.ts` (`paintSlot` branch `discord`, clears `dcs-talk` / `dcs-muted` for other activities), `island.ts` (`refreshActivities`, `discordBesideMusic`, `syncDiscord` gate + repaint when it flips, `onDiscord` -> `paintSecondary`, slot click -> `discord` view).
- Checks: tsc (only the old coverTilt error), desktop tests 41 passed. NOT seen on screen.
- Restore: remove the `discord` line in activities.ts, the `discordBesideMusic` bits in island.ts (the `&& !this.discordBesideMusic()` in `syncDiscord` brings the old behaviour back), the paintSlot branch, the satellite methods and the CSS block.

# Discord tab: header placement (claude 2026-11-30)

User: the expanded Discord tab's header placement was off (header 10 px from the island edge, the rows below ~30 px).
- Cause: `.discord-view` had no root padding, but the shared header (`tabHeader.css` `.tk-head`) assumes the 30 / 10 px root padding every tab has and cancels it with margins.
- Fix (only `tabs/discord/discordTab.css`): root `padding: 10px 30px 16px`; removed the extra 14 px side padding of `.dct-top` / `.dct-people` / `.dct-chat` / `.dct-empty`; `.dct-people` margin-left -8 px so the first avatar's edge lines up with the header. Not seen on screen yet.
- Restore: set `.discord-view` padding back to none and the 14 px side paddings.

# Expanded Discord island while in a call + richer RPC data (claude 2026-11-30)

User asked for: extra Discord scopes with refused-subscription logging, call ping / quality, text previews of the call's channel, and an expanded Discord island in a call.
- Backend: `rpc_client.py` / `service.py` ask for `rpc.notifications.read` + `messages.read` once (`ask_extended`; a refusal is remembered until disconnect, `on_extended_declined`), subscribe to `VOICE_CONNECTION_STATUS` and `MESSAGE_CREATE`, and log `SUBSCRIBE_REFUSED` / `GET_CHANNEL_REFUSED` in `%APPDATA%\Lyra\discord_events.log`. The snapshot gained `title`, `channelType`, `connection` {state, ping, avgPing}, `messages` (max 8, oldest first, `mine` flag).
- UI: new hidden view `discord` (like Sounds / Watch): `tabs/discord/discordConfig.ts`, `discord.ts` (`buildDiscord`, `setDiscordSnapshot`, `pingClass`), `discordTab.css`; registered in `tabSize.ts`, `tabSizes.ts`, `shared/core/layout.ts`, `views/views.ts`, `shared/core/destinations.ts` (HIDDEN_DESTINATIONS); `discord/discordPill.ts` snapshot type extended; `island.ts`: `onDiscord` also calls `setDiscordSnapshot`, a click on the Discord pill while `inVoice` opens `discord` (unread-only pill still opens Home).
- Tests: `test_discord_rpc.py` (30) + `test_discord_service.py` (21) pass, `check.ps1 -SkipTsc` desktop + feature suites ok so far, tsc: only the old `coverTilt.ts(88)` error (another account's file). NOT tried against real Discord.
- Restore: delete `tabs/discord/`, remove the `discord` entries from the registry files above and the two island.ts lines (`setDiscordSnapshot`, `"discord"` in the pill click); backend: revert the extended-scope / VOICE_CONNECTION_STATUS / MESSAGE_CREATE parts of rpc_client.py and service.py.

# Discord auto-connect at engine start + RPC event diagnostics (claude 2026-11-30)

User: Discord did not connect until Settings -> Apps was opened, and the call card still did not show.
- Cause (auto-connect): `DiscordService.ensure_started()` was only called from `status()`, which only the Settings page polls. Fix: `bridge_boot.py` (end of the start function) calls `discord.service.service().ensure_started()` once at engine start (a no-op when Discord was never connected). So a call that came while Settings was never opened was never seen by Lyra at all.
- Diagnostics (call card): engine logs go to the console, not `%APPDATA%\Lyra\ui.log` (that is the UI's log), so the `discord: notification` line was invisible. `RpcSession` / `DiscordRpc` got `on_debug(evt, data)` (every DISPATCH event except SPEAKING_*; exceptions in it are swallowed); `service._on_debug` appends them to `%APPDATA%\Lyra\discord_events.log` (restarted when over ~200 KB). Only NOTIFICATION_CREATE, VOICE_* events are subscribed, so if Discord rings without any of them the log stays empty during the call: then a call cannot be seen over this RPC and another source is needed.
- Tests: `test_discord_rpc.py::test_debug_hook_sees_events_but_not_speaking`; rpc + service = 37 passed, bridge tests 52 passed. NOT seen with a real call.
- Restore: remove the boot block in bridge_boot.py, `on_debug` (rpc_client.py, service.py) and `_on_debug`.

# Discord call card from Discord's own RPC notification (claude 2026-11-30)

User called the Discord account: no call card on the island. Windows made NO toast for the call (wpndatabase.db: newest Discord toast = "Quest Completed!"), and the card only reacted to Windows toasts.
- Fix: the RPC `NOTIFICATION_CREATE` event (already subscribed) now reaches the service. `rpc_client.py`: `CALL_RE` (guess: "is calling", "calling you", "incoming (voice|video) call", "started a call", "ringing"), `RpcSession.on_notification(title, body)` for every notification and `on_call(title, body)` when the text matches (a call is NOT counted as unread), `DiscordRpc` takes and passes both. `service.py`: `_on_notification` logs `discord: notification title=... body=...` (so the REAL text Discord sends can be seen), `_on_call` shows the call card via `ui_events.push_notification("discord", "call", title, body)`.
- Tests: `test_discord_rpc.py::test_call_notification_triggers_on_call_not_unread`, `test_discord_service.py::test_rpc_callbacks_are_wired_and_a_call_shows_the_call_card` (+ FakeRpc kwargs); rpc + service tests = 36 passed. NOT seen with a real call: the wording in `CALL_RE` is a guess; restart the ENGINE, call from a real second account / phone while Discord is not the focused window, and read the `discord: notification` log lines; if the call text does not match, fix `CALL_RE`.
- Restore: remove `CALL_RE`, the `on_notification` / `on_call` parameters, put the NOTIFICATION_CREATE branch back to `st.unread += 1; self.on_change(...)`, and remove `_on_notification` / `_on_call` in service.py.

# Discord mute / deafen / leave arrived late or never (claude 2026-11-30)

User (screenshot of Discord): clicked mute on the island, nothing happened at once, the voice timer stopped, deafen did nothing, later both icons showed in Discord and the user was dropped from the channel.
- Cause (from reading + a real-pipe check): `rpc_client.py` read the Discord pipe in the RPC thread with a blocking `read()` while mute / deafen / leave were written from the bridge's threads on the SAME synchronous Windows handle. Windows serializes I/O on a synchronous handle, so each write waited until Discord sent something (almost never when alone in a channel), holding the write lock and the HTTP request meanwhile; the commands then fired in a burst on the next event. The pill worked because incoming events and the RPC thread's own writes were never blocked.
- Fix: ONE thread does all pipe I/O. `PipeTransport.read()` only reads what `PeekNamedPipe` reports and returns `None` after 50 ms when nothing is there (a closed pipe raises OSError = reconnect). `DiscordRpc` queues every frame (`_queue_sender`, a `queue.SimpleQueue` per connection) and the RPC thread writes the queue (`_flush`) before each read and after each handled frame, so a button reaches Discord within ~50 ms. The old `_lock` is no longer used for writes.
- Tests: `engine/tests/features/test_discord_rpc.py::test_command_from_another_thread_is_written_while_the_pipe_is_quiet` (new); rpc + service tests = 34 passed; PeekNamedPipe checked on a real pipe (empty -> None after 0.05 s, data -> bytes, closed -> OSError). NOT seen against real Discord: the ENGINE must be restarted (`python -m engine.core.main`) for this to take effect (the UI alone is not enough). Unknown: why the user was dropped from the voice channel (probably the late, bursty mute / deafen / leave commands; if it still happens with prompt commands it is something else).
- Restore: blocking `read()` returning `self._f.read(n) or b""`, and `send` writing straight to the transport under `self._lock`.

# Discord pill: click opens Home, button press guard + button logging (claude 2026-11-30)

User tested Discord for the first time: the voice pill WORKS (avatar + channel on the notch, so Discord allowed the voice scopes). Two bugs: the hover buttons (mute / deafen / leave) did nothing, and a click on the pill expanded the island into the Music player (music was playing).
- Click: `island.ts` mousedown handler, `pendingCompactClickView`: while `discordHudOn` it is "overview" (Home) first, before timer / music.
- Buttons: root cause NOT found by reading (the buttons already stop mousedown / mouseup / click; no layer found covering them in the CSS). Added a guard: the island's mousedown handler returns at once when the target is inside `.dc-btn` / `.dc-unread`. `discord/discordPill.ts` now traces `[trace] ui:island:discord` lines: "pressed (reached the button)", "clicked", and the engine's answer ("-> HTTP 200 {ok, message}") or the failure. Read them in `%APPDATA%\Lyra\ui.log`: no "pressed" line = the press never reaches the button (something covers it / native hit test); "pressed" + "clicked" but no HTTP line or an error = backend guard / network; HTTP 200 with ok false = the engine's message says why (e.g. Discord refused SET_VOICE_SETTINGS).
- Checked: `tsc` = only the old coverTilt error. NOT seen by hand.
- Restore: remove the `.closest(".dc-btn, .dc-unread")` line and the 3 trace calls; put back the old `pendingCompactClickView` chain.

# Settings -> Apps now shows every app, so Discord can be set up (claude 2026-11-30)

User: Settings -> Apps only had WhatsApp, nowhere to paste the Discord client ID / secret.
- Cause: `tabs/apps/settings/appsPanel.ts` filtered the backend app list with `a.id === "whatsapp"` in `load()` and `paint()`. The backend list (`/apps`) is generic and already had Discord.
- Fix: both filters removed (every app plugin with an island app gets its card: status, text fields, Connect, toggles, Disconnect); the empty-state messages no longer say WhatsApp. `windows/settings/main.ts`: Apps page intro now says "WhatsApp, Discord".
- Checked: `tsc` = only the old coverTilt error. NOT seen by hand: reopen Settings -> Apps, a Discord card with Client ID / Client secret / Redirect address / notices toggle and Connect must appear under WhatsApp.
- Restore: put `.filter((x) => x.id === "whatsapp")` back in `load()` and `paint()`.

# Discord on the island: voice pill, quick buttons, call card, unread chip (claude 2026-11-30)

User: Discord integration built like WhatsApp, features chosen by the user: voice pill, quick buttons, join / leave notices, incoming call card, unread chip.
- Engine: `engine/features/discord/rpc_client.py` (local Discord RPC pipe protocol + state), `service.py` (singleton, OAuth token + refresh, throttled `push_discord`, notices, `control()`), `engine/plugins/discord.py` (Settings -> Apps -> Discord: client_id, client_secret, redirect_uri, notices), `engine/bridge/routes_discord.py` (`GET /discord/state`, `POST /discord/control`), `push_discord` in ui_events.py, ui_bridge `_ROUTES` + `_GUARDED`, spec hiddenimports. `bridge_boot.py` wraps the notification mirror so Discord message toasts count as unread (join / leave notices do not).
- Island: `windows/island/discord/discordPill.ts` + `discord.css` (avatars, speaking ring, channel; hover = mute / deafen / leave buttons; unread chip, alone = narrow pill), wired in island.ts (`onDiscord`, `syncDiscord`, `discordHudOn`), islandGeometry / islandConstants / islandTimers / notchMochi / idleClock, `shared/lyra/client.ts` (`discord` event + one GET at start), `islandToasts.ts` (`discordControl`: call Answer / Decline, other Discord toast click = open Discord + clear unread).
- Checked: pytest test_discord_service + test_discord_rpc = 33 passed; `tsc` = only the old coverTilt error (2026-11-30). NOT seen by hand: nothing was run against a real Discord or on screen. Unknown: whether a tester of the Discord app gets the `rpc.voice.*` scopes (docs say partner-only). Unread is NOT cleared when Discord regains focus (only the chip / toast click).
- Restore: delete engine/features/discord, plugins/discord.py, routes_discord.py, tests, windows/island/discord, and the discord lines in the files above (search `discord`).

# Word-by-word lyrics no longer light a whole line at once (claude 2026-11-30)

User: Lyrics in the player = "Word by word" showed words for a second, then the whole line at once (Cheating on You); "Sweep" was fine.
- Cause: a provider gave a line's word timing as ONE entry holding the whole line. The UI trusts real timing, so no estimate was made and the single span lit all at once.
- Frontend guard (usableWordTiming in 	abs/music/lyricsFill.ts, used in music.ts cleanLines + lyricsLine.ts): timing with < 2 entries on a multi-word line (or all the same start) is dropped, so the estimate is used.
- Backend: _one_blob in lyrics.py (parse_yrc, parse_apple_lyrics) and lyrics_sources.py (parse_krc, parse_richsync) leave out "words" for such a line. Test: engine/tests/features/test_lyrics_one_blob.py (pytest of the lyrics tests: 92 passed).
- Restore: remove the _one_blob checks and usableWordTiming.
# Glow flows from the small player into the big player (claude 2026-11-30)

User: the glow should flow from the small player into the big player when they morph (or at least cross-fade smoothly).
- Cause: the small player / pill glow (`islandWave.ts`, `.lm-wavebox.iw`) and the big player's glow (`music.ts`, `.lm-wavebox`) are two `createMusicWave()` instances, each with its own private clock, so at the morph the two glows were in different places and the light jumped.
- `musicWave.ts`: ONE module-level clock (`clockT` / `clockAt`, `sharedClock(now, playing)`). The first wave that draws in a frame advances it, the others read the same value; `frame()` takes `tSec` from it, `start()` joins it at once (`tSec = clockT`). The clock wraps at 4 x LOOP_S, so the wrap never jumps. Colours, fades, eco / game-mode rules are untouched.
- Checked: `tsc` = only the old coverTilt error (run 2026-11-30). NOT seen by hand (needs the running app): the morph small -> big and back with music playing.
- Restore: a private `let tSec` advanced by its own `dt` in each instance (remove `sharedClock`).

# ONE size setting + Ctrl + wheel folds the island and shows the size (claude 2026-11-30)

User: Size and Open size were two settings for one thing; make it ONE, and make Ctrl + wheel on an open island fold it to the small pill and show the size on the notch.
- ONE setting: `islandGeometry.ts` `userScale()` now reads only `islandScale` (clamped by the tab's floor, max 1.2). `openScale` is ignored everywhere (the field stays in `state.ts`, `backup.ts` and the change watcher in `island.ts` so old settings / backups still load). `pages/lookPage.ts`: the "Open size" row is gone, `scaleRow` has no key parameter, the Size hint mentions Ctrl + wheel. Side effect: an open island is now drawn at the Size value (before: Size x Open size, default 0.95), so it is about 5 % bigger than before on a default install.
- `islandResize.ts`: an open island is first folded with `collapse("Ctrl + wheel size")` (the mode changes synchronously, so the floor is the small pill's 0.8), the stored value is the new scale itself, then `showHud(SIZE_ICON, "Size NN%", bar)`: the volume pop-up's look (resize glyph + label + bar from 80 % empty to 120 % full), shown on every notch and also at the limit, gone by itself after the normal HUD time. No new CSS / file: it reuses `showHud` in `islandHud.ts`.
- Checked: `tsc` = only the old coverTilt error. NOT seen by hand (needs the running app): after the fold the pointer may no longer be over the small pill (the pill is smaller than the open island), so the NEXT notch only works with the pointer on the pill; the size pop-up sits on the pill while the island is not hidden.
- Restore: put back the `openScale` multiplication in `userScale()`, the Open size row in `lookPage.ts`, and delete the `collapse` + `showHud` lines in `islandResize.ts`.

# Ctrl + mouse wheel resizes the island (claude 2026-11-30)

User: instead of choosing the island size in Settings, hold Ctrl and scroll the mouse wheel over the island (only while the island is focused).
- NEW `windows/island/islandResize.ts` (`IslandResize`): a non-passive capture `wheel` listener on `#island` and the tab dock. Ctrl + wheel up = bigger, down = smaller, 2 % per notch (a mouse notch = 100 px of deltaY, at most 3 notches per event), limits 80 % - 120 % (same as the Settings Size slider) and the open tab's own floor. It writes the same `islandScale` setting as Settings > Look > Size (when the island is open it divides out `openScale` so the drawn size lands on the new value), then `animateGeometry(shrinking, true)`. Settings follows through the storage event.
- "Focused" = the island is showing (small or open), the pointer is on it, no tab wheel / file drop running, not the Settings preview. The island window is non-activating (only Chat / Watch / Browser take the keyboard), so OS window focus is NOT used by default; `REQUIRE_WINDOW_FOCUS = true` in `islandResize.ts` asks for it too (then it only works on those three tabs).
- Ctrl + wheel over the island is always cancelled (`preventDefault`: no WebView2 page zoom) and is not passed to a tab's own wheel handler (Music volume, Timer, Volume, Wallpaper, Calendar strip), so a resize never moves a slider.
- `islandGeometry.ts`: 2 getters, `scaleNow()` and `scaleFloor()`. `island.ts`: import, `resizeCtl` field, construct, `this.resizeCtl.wire()` in `wireInput()`.
- Checked: `tsc` = only the old coverTilt error. NOT seen by hand (needs the running app): Ctrl + wheel over the small notch and over an open tab; Ctrl must reach the island window while it is not focused (WebView2 `e.ctrlKey`).
- Restore: delete `islandResize.ts`, the 2 getters and the 4 lines in `island.ts` (search `resizeCtl`).

# 1 px jump on live activities (SNAP-ALL round 2) (claude 2026-11-29)

User: adjusting the volume made the island look 1 px bigger. Same cause as the tab jump: the volume / activity pop-up (and the other overlays) fade with a CSS opacity / transform transition, Chrome drops their layer when it ends and re-paints them snapped to the pixel grid.
- `styles/style.css`, right after `.view.on`: `#volume-hud, #timer-chip, #idle-clock, #spotify-compact, #island-gamehud, #notify-toast, #island-pulse { will-change: transform; }` (volume / brightness / battery / app-launch / download HUD, timer chip, idle clock, compact music pill, game pill, notification toast, pulse).
- Scanned the whole island UI: the overlays above were the only persistent ones with no hint. NOT covered: the one-shot entrance keyframes and `.pk` peek cards listed in the PIXEL-JUMP note, `#island-aura`, the settings window.
- CSS only, no tsc needed. Restore: delete that rule (search `SNAP-ALL round 2`).

# Paused Music player kept the OLD song's colour (claude 2026-11-29)

User (2 screenshots, same song): paused = teal glow (the colour of the previous song), playing = the right orange. Cause: `tabs/music/musicWave.ts` `frame()` kept looping only `if (playing || fading(now))`. When the wave got its new colours while it was not drawing (island closed / tab hidden) and the song was paused, the fade time had already passed, the first rAF frame was skipped by the `DRAW_MS` throttle (rAF timestamp is earlier than `lastDraw`), and the loop ended: the canvas kept the old colours until play restarted the loop.
- Fix: the loop now runs while `fadeStart > 0` (the draw branch clears it when the fade is done); the unused `fading()` helper is gone. Playing behaviour is unchanged.
- Checked: `tsc` = only the old coverTilt error. NOT seen by hand: play a song, change to another one while the island is closed, pause it, open Music: the glow must already be the new cover's colour.
- Restore: `if (playing || fading(now))` with `const fading = (now) => fadeStart > 0 && now - fadeStart < FADE_MS`.

# 1 px jump at the end of animations / tab open (claude 2026-11-29)

User: content shifts by 1 device px at the END of an animation or when a tab opens (user confirmed FIXED in all tabs). Cause: Chrome drops the compositor layer when a transform / opacity animation ends and re-paints the element snapped to the pixel grid (which element moves depends on the display scaling). Fix: keep the layer with `will-change: transform` that is never removed.
- `tabs/music/musicMorph.ts` `run()` (music parts), `styles/style.css` `.view.on { will-change: transform; }` (every tab), and inline `el.style.willChange` (marked `SNAP-ALL`) before the WAAPI call in `idleHeaderMorph.ts`, `tabHeaderMorph.ts`, `tabs/music/music.ts` (buttons + track-change cover / title), `musicSwitchFx.ts` `flipArt()`, `views/dock.ts`.
- Use `transform` only: an `opacity` hint makes a backdrop root. Not for huge / always-moving things.
- NOT covered (not `.view`): small peek cards `.pk`, compact pill, idle clock, toasts, settings window, one-shot CSS entrance keyframes (msg-in, cam-in, sdIn, tp-in, vmRowIn, ltSwF / ltSwB, lyraRise, riseIn, p4pop, compact-lyric-in, pk-shrink-in, fx-pop / fx-drop / fx-row, ls-fix, hxLand, cbxBadgePop, pl-*, cNodeIn / cTabIn, lyraPanelIn / macPanelIn, wz-slidein). If it shows there: give the animated element `will-change: transform` the same way.
- Checked: `tsc` = only the old coverTilt error. Measuring tools: `_scratch\morphtest.mjs` + `runner.mjs`.
- Restore: delete the `will-change` lines (search `SNAP-ALL`).

# All Music stages share one set of buttons + the small player -> big player morph follows the island (claude 2026-11-29)

User (recording 2026-11-29_12-06-25.mp4): "note all the issues, fix all of it, and give ALL music stages the same buttons as the small music player, one piece of UI". Issues found in the small player -> big Music tab morph (`tabs/music/musicMorph.ts` only moves `transform`): (1) next icon differed (15 px `ICONS.next` vs 20 px `ICONS.forwardFill`), (2) pause icon 17 px in a small button vs 23 px in the big circle, (3) the song name lost its "Ba..." ellipsis on the first frame, (4) the shrink arrow appeared at once, (5) the morph was a fixed 440 ms but the island springs in ~0.13-0.32 s, so the buttons still moved after the island stopped, (6) Weather small card -> big tab had no morph at all.
- Steps 2-4 were compiled by the previous account (`tsc` = only the old coverTilt error); step 5 is CSS only; step 6 was NOT compiled (the account that finished it had no shell).
- Buttons (issues 1 + 2): NEW `tabs/music/musicButtons.css` (`#island#island .mu-btn` = white .1 circle, .2 on hover, icon 44 % of the circle; `.mu-main` 50 %). `tabs/music/music.ts`: prev / next now use `ICONS.prev` / `ICONS.next` (the small player's glyphs, were `backFill` / `forwardFill`) with classes `mu-btn mu-skip` / `main mu-btn mu-main`. `views/peek.ts` `round()` got a `kind` argument (class `pk-btn mu-btn mu-main|mu-skip`). Both import the css last. Restore = old icons + remove the classes.
- Timing (issue 5): `musicMorph.ts` lost `GROW_MS` 440 / `GROW_EASE`; new `springCurve(response, damping)` samples the shell's Spring (`shared/core/anim.ts`) into a CSS `linear()` easing + rest time; `growCurve()` picks BIG (response 0.32 s, damping 0.9 = 280 ms; small player -> player) or SMALL (0.4 s, damping 1 = 476 ms; lyrics toggle, pill -> small player) with the same test as `islandGeometry.animateGeometry`. Shrink inside an open island = 340 ms on `cubic-bezier(.45, 0, .2, 1)` (was 330 ms, `cubic-bezier(.32,.72,0,1)`). No `linear()` support = 300 ms cubic-bezier fallback. Restore = the old 4 constants (GROW_MS 440, SHRINK_MS 330, GROW_EASE `cubic-bezier(.22,1,.36,1)`, SHRINK_EASE `cubic-bezier(.32,.72,0,1)`).
- Name reveal (issue 3): `musicMorph.ts` `run()`, shared-part branch: on a grow (not to the pill) the title / artist get a `clipPath` keyframe `inset(-6px Rpx -6px -6px)` -> `inset(-6px 0 -6px -6px)` when the old text was cut shorter than the new one (R = right edge of the old text, only if > 1.5 px), so the name is revealed with the move. Restore = delete that `if (TEXT.has(role) && grow && !toPill) { ... }` block.
- Shrink arrow (issue 4): `views/peek.css`: `.view:not(.pk-is-peek) > .pk-shrink` fades + scales in (.2 s, .14 s delay) when the full tab opens; off with reduced motion. The volume speaker was already a morph part (`vol`). Restore = delete the 3 rules under `.pk-shrink:hover`.
- Weather (issue 6, simple version): the small Weather card <-> the big Weather tab now use the same engine. `musicMorph.ts`: `MorphView` has "weather" and `stageNow` handles it. `views/peek.ts` `peekWeather()` registers glyph / temperature / city / condition as art / wave / title / sub; `tabs/weather/weather.ts` `buildWeather()` registers the big tab's glyph / temperature / city / condition plus the high-low line (`progress`) and the hourly row (`vol`), which only fade in; `island.ts` `setPeek` calls `morphBegin` for the weather view like for Shazam / Record. Restore = delete the 2 `registerMorphParts(..., "weather")` lines, the `|| State.view === "weather"` parts in `setPeek`, and "weather" in `MorphView` / `stageNow`.
- NOT done: tab -> tab (e.g. Weather -> Timer) still morphs only the header name + clock (`tabHeaderMorph.ts`).
- NOT seen by hand, and `tsc` after step 6 NOT run: run `cd desktop; npx tsc --noEmit` (only the coverTilt error is allowed). By hand: open Music, tap the small player -> it grows to the big one: same round buttons in both, the song name is revealed (no pop out of "Ba..."), buttons stop with the island; tap the arrow -> back; open Weather, tap the small card -> glyph / temperature / city slide into the big tab, high-low + hourly row fade in; arrow -> back.

# Music player: the speaker opens its volume slider on hover (claude 2026-11-29)

User (screenshot of the Music player): "make the sound icon, once you put the cursor on it it opens to adjust it and when you remove it it closes". Before: the speaker opened the slider popover only on click (toggle) and closed it 1.2 s after the pointer left.
- `desktop/src/windows/island/tabs/music/music.ts` (the "Spotify volume" block, `volWrap`): pointer ENTER on the speaker / popover opens the slider (`setVolOpen(true)`); pointer LEAVE closes it after a short 250 ms grace (`volCloseSoon`, was 1200 ms; it only bridges the 6 px gap between the speaker and the popover, coming back cancels it). Click now only opens (no toggle, otherwise a tap on a touch screen = enter-open + click-close). A slider drag that ends outside the popover closes it too (`volDragEnd`). Wheel over the speaker still nudges the volume.
- Lyrics mode is unchanged on purpose (there the slider is always visible beside the cover and the speaker mutes / unmutes).
- Checked: `tsc` = only the old coverTilt error, `pytest engine/tests/desktop` 41 passed. NOT seen by hand. If it opens too eagerly when the mouse just passes over, raise a small open delay in the `pointerenter` handler; if it closes too fast, raise the 250 in `volCloseSoon`.
- Restore: click `setVolOpen(!volOpen)` (when not lyrics), remove the `if (!lyricsOn && !volOpen ...) setVolOpen(true)` line in `pointerenter`, and the leave timer back to 1200 ms.

# Small music player: no frame left behind when the cover tilts (claude 2026-11-29)

User (2 screenshots of the small music player): "when the album art turns and follows the cursor it leaves like a cadre (frame), delete it". Cause: the cover button `.pk-art` (`views/peek.css`) has its own `box-shadow: 0 4px 12px rgba(0,0,0,.45), inset 0 0 0 1px rgba(255,255,255,.12)`. While the cover tilts (`.ct-live`) the button's background is dropped and the inner `.pk-tilt` layer does the tilting, but the button's shadow / white ring stayed in place behind it and showed at the edges of the tilted picture like a frame.
- `desktop/src/windows/island/tabs/music/coverTilt.css`: the rule `#island .pk-art.ct-live` got `box-shadow: none` (next to the existing `background: none !important`). The `.pk-tilt` layer keeps its own shadow, so the depth effect stays. At rest nothing changes.
- NOT touched: `coverTilt.ts` (the old tsc error stays), the big player's cover (`.lm-art`, different markup).
- Checked: `tsc` = only the old coverTilt error, `pytest engine/tests/desktop` 41 passed. NOT seen by hand. If a faint edge is still visible, it is the tilt layer's own 1px ring (`inset 0 0 0 1px rgba(255,255,255,.12)` in the same file): tell Claude.
- Restore: remove `box-shadow: none;` from that rule.

# Small music player (peek) wave is white too (claude 2026-11-29)

User (screenshot of the small music player): "also here on the small music player the color of the wave follows the music color, make it white as well" (follow-up of "Small pill wave is always white").
- `desktop/src/windows/island/views/peek.css`: `.pk.pk-music.cover-themed .pk-eq i` now `background: #fff` (was `rgb(var(--cv-hi-rgb, 255, 255, 255))`, the cover colour). The base `.pk-eq i` rule was already white, so with album colours off nothing changes.
- Not touched: the small bars beside the title in the big Music player (`musicLiner.css`, "match compact notch"): tell Claude if they should be white too.
- Checked: `tsc` = only the old coverTilt error, `pytest engine/tests/desktop` 41 passed. NOT seen by hand.
- Restore: put `rgb(var(--cv-hi-rgb, 255, 255, 255))` back in that one rule.

# Open island is solid dark again while it follows the music colour (claude 2026-11-29)

User (screenshot of the Mochi tab): "when the island is set to follow music color the other tabs become transparent, set it back to dark like the music player colors EXACTLY like it". Cause: `styles/tokens.css` `.music-fade` (every open tab except Music / Camera / Watch) painted the island as a gradient from black into `rgba(cover colour, .72)` with `backdrop-filter: blur(24px)`, so the desktop showed through the lower part. The Music player is solid `#000` with the wave canvas on top.
- `desktop/src/windows/island/styles/tokens.css`: NEW rule right after the `.music-fade` gradient rule: `#island#island#island.music-fade.wave-on[data-mode="expanded"]:not(...)` = `background: #000 !important; backdrop-filter: none !important`. The colour now comes only from the island-wide wave layer (`.lm-wavebox.iw`, first child of #island), which is the same wave as the player's. The old gradient rule is untouched and stays as the fallback when the wave is off (`MUSIC_WAVE_ON` / `ISLAND_WAVE_ON` = false).
- Checked: `tsc` = only the old coverTilt error, `pytest engine/tests/desktop` 41 passed. NOT seen by hand. The small islands beside the notch (`tintSlot`) and the compact pill were not touched.
- Restore: delete the new rule.


# Small pill wave is always white (claude 2026-11-29)

User (screenshot of the small music pill): "the wave on the small pill follows the music color, make it always white". Cause: `styles/style.css` painted the 4 bars of `#spotify-compact-eq` with the cover's highlight colour (`rgb(var(--cv-hi-rgb, 255, 255, 255))`) whenever the album colours were on.
- `desktop/src/windows/island/styles/style.css`: two rules now use `#fff`: `#spotify-compact.cover-themed #spotify-compact-eq i` (~line 400) and the `!important` pair `#island[data-mode="compact"] #spotify-compact.cover-themed ... i, #island[data-mode="compact"].cover-themed ... i` (~line 1535, the one that wins in compact mode). The plain island-theme rule right above it (`--theme-text`) is unchanged, so with the island theme (no album colours) the bars still follow the theme text colour (needed for the white theme).
- Only the small pill (compact notch). The small player / peek bars (`musicLiner.css`, `peek.css`, "match the compact notch") were NOT touched: if they should be white too, tell Claude.
- Checked: `tsc` = only the old coverTilt error, `pytest engine/tests/desktop` 41 passed. NOT seen by hand.
- Restore: in both places put back `rgb(var(--cv-hi-rgb, 255, 255, 255))` (the ~1535 one with `!important`).


# Music glow moved to the middle, a bit left (claude 2026-11-29)

User (screenshot of the lyrics view): "the colour is focused on the lyrics side, make it in the middle, a bit to the left". The glow of `musicWave.ts` sat right of centre (an earlier request wanted the brightest part behind the lyrics).
- `desktop/src/windows/island/tabs/music/musicWave.ts` `draw()`: the 5 glow x positions moved left by about 0.18: body 0.32 / 0.46 / 0.60 (was 0.50 / 0.64 / 0.78), core 0.44 (was 0.62), accent 0.66 (was 0.84); centre of the colour ~0.45 of the width (was ~0.65). y, sizes, drift, colours unchanged. The player, the lyrics view and the island-wide layer share this canvas, so all follow.
- Checked: `tsc` = only the old coverTilt error. NOT seen by hand. Too far / not enough: change those 5 numbers. Restore: the old numbers above.


# Music glow: coloured covers get a softer glow too (claude 2026-11-29)

User (2 screenshots of the Music player): a white / grey cover has a soft grey glow, an orange cover has a hard, bright orange blob; "apply the same thing to all colors but not that soft". Cause: in `musicWave.ts` `draw()` only grey covers were softened (colour x0.5, strength x0.65, no bright core); vivid covers were drawn at full colour and strength with a core lightened 28 % towards white.
- `desktop/src/windows/island/tabs/music/musicWave.ts`: vivid covers now use a middle setting: colour x0.78 (new `mulK`), strength `aK` 0.82, core lightened 18 %. Grey covers are exactly as before (0.5 / 0.65). `islandWave.ts` uses the same `createMusicWave`, so the island-wide layer follows.
- Checked: `tsc` = only the old coverTilt error. NOT seen by hand. If still too strong / too soft: change `mulK` / `aK` (the 0.78 / 0.82 in the vivid branch; grey = 0.5 / 0.65, old vivid = 1 / 1).
- Restore: `aK = isGrey ? 0.65 : 1`, `mulK` -> `isGrey ? 0.5 : 1`, core factor 0.28.


# Music tab no longer flashes "Looking for Spotify…" on the first open (claude 2026-11-29)

User (screen recording 2026-11-29_11-34-27.mp4): "when I opened the music player for the first time it looked like it had to load, then it was fine". Cause: `SpotifyFeed` (what the Music tab reads) only attached its own `spotify-state` listener when the Music tab was FIRST opened, then waited for Rust's answer; until then `SpotifyFeed.state` was null, so `music.ts` `mode()` returned "loading" and the small peek card showed the dark box with "Looking for Spotify…". The island window itself (`island.ts`) had been receiving every `spotify-state` since launch (for the small pill) but never shared it with the feed.
- `desktop/src/shared/spotify/feed.ts`: new `listening` flag (set when the feed's own listener is attached) and new `seed(next)`: silently copies state / cover / receivedAt (calls no listener); does nothing once the feed has its own listener and a state, so one payload is never handled twice.
- `desktop/src/windows/island/island.ts`: imports `SpotifyFeed` and calls `SpotifyFeed.seed(next)` in the existing `spotify-state` handler (1 line + 1 import). `music.ts` is NOT changed (its "loading" text still shows if Spotify really has not answered yet).
- Checked: `npx tsc --noEmit` = only the old coverTilt error. NOT seen by hand. Website bundle (`website/app/`) is old until `node website/build.mjs` (the website does not use this path: it feeds the made-up song through `preview.ts`).
- Restore: delete `seed()` + the `listening` flag in feed.ts (back to `.then(() => {})`), and the import + the `SpotifyFeed.seed(next);` line in island.ts.


# Lightning removed from the compact-island battery ring (claude 2026-11-29)

User: "remove the lightning from the ring". While charging the ring showed a white bolt instead of the number. Now no bolt: the green ring shows the percentage like when not charging. THEN (user: "remove 100 keep only the ring"): the number is DELETED too (not hidden): the `.ic-n` element, its code (`num` / `put(num...)` / `data-full`) in `idleClock.ts` and its CSS rules are gone. Ring only. To bring the number back, re-add a `<span class="ic-n">` in the ring and `put(num, String(p))` in `paintBattery`.
- `desktop/src/windows/island/idleClock.ts`: bolt svg + `BOLT` constant removed. `styles/idleClock.css`: the `.ic-bolt` rules and the "hide the number while charging" rule removed.
- Checked: `tsc` = only the old coverTilt error. NOT seen by hand. Restore: `_removed` has no copy; re-add the bolt svg (path "M13 2L4 14h7l-1 8 9-12h-7z") and the 3 CSS rules.


# Knight + Grimm get their own island sounds (claude 2026-11-29)

User: "also fix the 25 of the 28 and everything and the unused ones" (after the poke-voice fix below).
- The shared set of 25 WAVs = the panda's voice, so Panda stays as it was. `_removed/make_voices.py` (numpy/scipy, starts from `_removed\voices_before_2026-11-29\`, safe to re-run) now makes new versions for Knight (lower, metallic ring) and Grimm (much lower, slower, dark, hollow echo) of all 25 shared sounds, same loudness as the originals. Their own slap + annoyed (and the shared dizzy for Knight) are untouched; Grimm's dizzy is new (it was a copy of Knight's).
- Changed: `desktop/public/sounds/knight/*.wav`, `grimm/*.wav` (not slap / annoyed / knight dizzy). No source file.
- Checked: all 28 names now have 3 different files across panda / knight / grimm; all 168 WAVs in the 6 folders are valid, not silent, not clipped. NOT heard by hand.
- Unused sounds (never played by any code): `attach`, `proud`, `search`, `work`. They were still given voices (harmless) and are NOT removed from `SOUND_NAMES` / the folders.
- Restore: copy the 3 folders from `_removed\voices_before_2026-11-29\` back over `desktop\public\sounds\`.
- `website/sounds/` is an old copy (the page has its sounds switched off), not updated.

# Island Mochi poke = the same voice as the floating Mochi (claude 2026-11-29)

User: "the voice of the panda, knight and grimm is the same on the island, outside the island each has its own"; sent a screen recording (2026-11-29_11-20-58.mp4).
Cause (from the recording's audio): the floating Mochi plays `slap` (+ `dizzy`) of ITS character's set (knight / grimm have their own slap; the 25 other WAVs are one shared set = panda's), but poking the Mochi on the island's Mochi tab always played `blip` (the shared one), so every character sounded the same there. A first try (new made-up voices, `_removed/make_voices*.py`) was reverted: the WAV folders are the original files again.
- `desktop/src/windows/island/tabs/mochi/home.ts`: the poke click now plays `Sound.mochi(CHAR_DEFS[shape] ? "slap" : "blip")` = the same slap the floating Mochi's "rage" makes (all six characters are in CHAR_DEFS, so in practice always `slap`; still follows Settings > Mochi > Mochi sounds).
- Checked: `tsc` = only the old coverTilt error. NOT heard by hand.
- Not changed: the other island sounds (open, hover, done ...) are still the shared set; to give knight / grimm their own, new sounds would have to be made.
- Restore: change that line back to `Sound.mochi("blip");`.
# Mochi sounds separated from Island interaction sounds (claude 2026-11-29)

User: "I disabled the island interaction sounds and the Mochi sounds got disabled too: separate them and add the Mochi sounds in the Mochi page on Settings".
Cause: clicking the Mochi on the Mochi tab played `actions.blip()` = `Sound.play("blip")`, and `blip` is one of the INTERACTION_SOUNDS (peek / open / close / hover / blip), so the one `uiSounds` switch silenced the Mochi too.
- `desktop/src/shared/core/state.ts`: new extra `mochiSounds` (UiExtras + DEFAULT_EXTRAS, default true; missing key = on).
- `desktop/src/shared/core/sound.ts`: new `Sound.mochi(name)`: plays when the master Sound switch is on and `mochiSounds` is not false; it ignores `uiSounds`. `INTERACTION_SOUNDS` is unchanged (island touches only).
- `desktop/src/windows/island/tabs/mochi/home.ts`: the poke click line is now `Sound.mochi("blip")` (was `actions.blip()`; the to-do tick still uses `actions.blip()`).
- `desktop/src/windows/island/main.ts`: the floating Mochi's poke sounds (`onMochiSound`: dizzy / rage) now also follow `mochiSounds` (imports `readExtras`).
- `desktop/src/windows/island/tabs/mochi/settings/mochiPanel.ts`: new card "Mochi sounds" with the switch "Mochi sounds" on Settings > Mochi (between Mochi appearance and Mochi moods).
- `desktop/src/windows/settings/pages/backup.ts`: `mochiSounds` is exported / imported with the other island extras.
- `desktop/src/windows/settings/pages/systemPage.ts`: hint of "Island interaction sounds" says the Mochi has its own switch.
- Not changed: Short replies (Done / opened / errors, `mochi_sound_mode`) and backend `mochi_sound` events still follow only that setting; Live Activity sounds.
- Checked: `tsc` = only the old coverTilt error; `pytest engine/tests/desktop` = 41 passed. NOT heard by hand.
- Restore: undo the 7 edits above (`Sound.mochi` can stay unused; `mochiSounds` missing = on).
# Translate tab unreachable too (claude 2026-11-29)

User: "now also translate" (same as Stats and Weather): no click, not on the Mochi tab, not on the wheel; opens only when you ask Lyra to translate.
- `desktop/src/shared/core/destinations.ts`: `translate` removed from `OPTIONAL_TABS` (that list is what the wheel draws). It was already in `HIDDEN_DESTINATIONS`, so Lyra can still open it. Talk on the wheel = Mochi + Chat.
- `desktop/src/windows/island/tabs/mochi/home.ts`: `QUICK_VIEWS` no longer has `translate` (icon row = Chat, Recognize, Camera, Record, Sounds).
- Voice needed no change: the engine's `translate` event (`client.ts` -> `onOpenView('translate')`) and 'open translate' (`actions/tabs.py`) still open it.
- Not changed: Sounds and Controls are still wheel tabs; the Translate view code; the Settings > Features 'Translation' switch.
- Checked: `tsc` = only the old coverTilt error; `check-constellation.mjs` = only its 3 old failures (optional-tabs checks, now 2 optional tabs). NOT seen by hand.
- Restore: put the `translate` line back in `OPTIONAL_TABS` and in `QUICK_VIEWS`.
# Weather tab unreachable too (claude 2026-11-29)

User: "same thing with the weather" (after the Stats change below): no click, not on the Mochi tab, not on the wheel; opens only when you ask about the weather.
- `desktop/src/shared/core/destinations.ts`: `weather` moved from `DESTINATIONS` to `HIDDEN_DESTINATIONS`. The Info group on the wheel now holds only Settings.
- `desktop/src/windows/island/tabs/mochi/home.ts`: the Weather card is removed (element, `paintWeather`, `onWeather`, `refreshWeather()` call, the weather import). The Weather tab and its small peek card refresh themselves when they open, so nothing else needed that call. `homex.css`: the right column rows are `30px 1fr` (quick icons + To-do) instead of `64px 30px 1fr`, so To-do now gets the room.
- Voice needed no change: `_WEATHER_Q` in `engine/features/tab_sync.py` already opens it ("what's the weather", "will it rain", "how hot is it" checked).
- `desktop/scripts/check-constellation.mjs`: 13 tabs, "weather is not a tab", Info group may be just Settings.
- Not changed: the "open weather" voice command (`actions/tabs.py`), the Weather view + peek code, the Settings > Features "Weather" switch, the dock context tab.
- Website: `website/app/` (island bundle) still has the old Home with the Weather card until `node website/build.mjs` is run.
- Checked: `tsc` = only the old coverTilt error; `check-constellation.mjs` = only its 3 old failures. NOT seen by hand (wheel with an Info group of one tab; Mochi tab layout).
- Restore: put the `weather` line back in `DESTINATIONS`, and the card back in `home.ts` (git diff of the file shows the removed block).
# Stats tab unreachable: opens only when you ask about the PC (claude 2026-11-29)

User: "make the stats tab unreachable: you can't open it by clicking, delete it from the Mochi tab and from the wheel; it should open only when the user asks about the PC stats, like what's the pc stats or why is the pc slow".
- `desktop/src/shared/core/destinations.ts`: `stats` moved from `DESTINATIONS` (wheel) to `HIDDEN_DESTINATIONS` (same as Translate / Sounds / Controls / Watch: no tab, Lyra can still open it). The wheel now has Info = Weather + Settings.
- `desktop/src/windows/island/tabs/mochi/home.ts`: `QUICK_VIEWS` no longer has `stats` (icon row = Chat, Recognize, Camera, Record, Sounds, Translate).
- `engine/features/tab_sync.py`: `_STATS_Q` (the questions that open the Stats tab) now also matches "pc / computer / laptop / system stats, performance, status, usage, load, health", "stats of my pc" and "why is THE pc slow / laggy" (before only "my"). NEW test `engine/tests/bridge/test_stats_question.py`.
- `desktop/scripts/check-constellation.mjs`: 15 -> 14 tabs, "stats is not a tab", and the Info group is counted with Settings (2-4 rule).
- Unchanged on purpose: the voice command "open stats" (`engine/actions/tabs.py`), the old `stats` event (`island.ts onStats`), the small bars card + Stats view code, the dock's context tab (only shows while Stats is open), the Settings > Features "Stats" switch.
- Checked: `test_stats_question.py` + `test_add_feedback.py` 8 passed; `npx tsc --noEmit` = only the old coverTilt error; `check-constellation.mjs` = only its 3 old failures (optional-tabs checks). NOT seen by hand.
- Restore: put the `stats` line back in `DESTINATIONS` (destinations.ts) and in `QUICK_VIEWS` (home.ts).
# Website: Hitodama-style scroll layout (claude 2026-11-28)

User: "make it like the hitodama website, same exact way" (layout + scroll behaviour only; all words, art, colours stay Lyra's). Only `website/template.html` changed (index.html rebuilt with `node website/build.mjs`); no app file.
- Pinned hero: tall `.pin` section, sticky laptop with the ONE real island; scroll picks the scene (listening / music / search / YouTube / asks first / home), caption `#cap` + segmented bar `#seg`; chips + stats moved below it.
- Collage `#cl`: "One sentence and it's done." with 6 tilted cards (mini mock + quoted voice command) that drift at different speeds (`clTick`); 2-column grid under 820 px.
- Chapters `#chs`: 4 numbered chapters (music / search / asks first / mochi), fixed left rail `#rail` (01..04, hidden under 1100 px). The ONE iframe `#fr` is moved into the laptop nearest the screen middle (`setHost` / `hostTick`; moving reloads it, so the look is re-queued); the "Try it live" buttons and chips move it back to the hero laptop first.
- FAQ "Questions?" (5 `<details>`, answers only from facts already on the page); phone fix: layout width was 469 px at 390 (laptop base margin + hero glow), now 390.
- Checked in headless Chrome only (helpers `website/_t_pin.mjs`, `_t_col.mjs`, `_t_ch.mjs`, `_t_nav.mjs`, `_t_faq.mjs`, shots in `website/_shots`): scenes, chapters, rail, FAQ, no console errors. NOT checked: real wheel, real phone, mochi drag inside a chapter laptop.
- Restore: `_removed\template_before_hitodama_2026-11-28.html` (before everything), `_removed\template_before_chapters_2026-11-28.html` (before chapters + FAQ).
# Mochi cast: Fox, Hornet and Lantern removed + solid eyes (claude 2026-11-28)

User: "remove from Lyra immediately hornet, lantern, fox" and "from all the mochis remove the stars from the eyes, keep only a solid color". Cast is now 6: cloud, cat, bunny, panda, knight, grimm.
- `desktop/src/shared/mascot/characters.ts`: the three characters, their rage / fury / dizzy code and lines, the `tallHorn` helper and the needle + lantern swing tools are gone; `CHAR_DEFS` and `CHARACTER_IDS` have 6 entries. `mochiBot.ts`: every `shape === "fox"` branch (hello, affection, celebrate, gaze, tilt, sniff bobs), `HELLO_LEN.fox`, `EMBER_SHAPES`. `moodsA.ts` (Fox block), `moodsC.ts` (Hornet + Lantern blocks), `shared/core/sound.ts` (character list), `mochiImages.ts` (3 baked pictures), `mochiPanel.ts` (picker search words); comments in 6 more files.
- `engine/core/settings_store.py`: `mascot_shape` allow-list = the 6; `_migrate` turns a SAVED fox / hornet / lantern into `cloud` (the front end also falls back to cloud for an unknown shape).
- `desktop/public/sounds/{fox,hornet,lantern}` MOVED (not deleted) to `_removed/E1_backup/sounds/`.
- Eyes: `moodsKit.ts` `eyeShine` (the star / dot / oval / double highlights in the eyes) is now a no-op, so every Mochi has plain solid-colour eyes; the unused golden "star" eye shape in `mochiBot.ts` draws plain ink. The body twinkles (`sparkle`) and star particles are NOT eyes and stay.
- Website: `website/template.html` + rebuilt `index.html` + `app/` (nine -> six mochis, 6-column thumbs, the dark tile behind the nav logo removed = transparent + soft shadow), `build.mjs` post-processes `app/island-preview.html` for file://.
- Docs: PROJECT_MAP.md (9 -> 6). The pictures in the Settings picker for the 6 are baked images made BEFORE this change: if they still show star eyes there, they need to be re-made (not done).
- Checked: `npx tsc --noEmit` = only the old coverTilt error; `test_agent_terminal.py` 54 passed; core settings tests pass; website build prints no WARNING.
- If broken / restore: every edited file is backed up in `_removed/E1_backup/` (`*.ts`; the eyes ones are `moodsKit.ts.E2`, `mochiBot.ts.E2`); scripts `_removed/e1_*.mjs`, `_removed/e2_eyes.mjs`. To bring a character back, restore `characters.ts`, `mochiBot.ts`, `moodsA/C.ts`, `sound.ts`, `mochiImages.ts`, `mochiPanel.ts`, `settings_store.py` and the sound folder together.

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
- Same day, user: "remove that Lyra with the green dot at the top". `tabs/chat/chat.ts` `renderExtra()` no longer adds the `.cx-name` chip (the "â— Lyra" name above the conversation); the `.cx-name` / `.cx-name-dot` CSS in `approvalCard.css` is now unused. The approval card's own "â— Lyra needs permission" header is a different element and stays. Restore: put back `if (big) extra.append(h("div", { class: "cx-name" }, h("i", { class: "cx-name-dot" }), h("span", { text: "Lyra" })));` before `extra.append(list);`. tsc = only the old coverTilt error; NOT seen by hand.
- Checked: `npx tsc --noEmit` = only the old `coverTilt.ts(88)` error. NOT seen by hand (test 8 in HANDOFF).
- If broken: `git restore` `lyraStatus.ts` (or remove `&& !this.onChatTab()` in `mochiWanted()`).

# Cut cards fixed, "install roblox" opens the app, Install folder picker (claude 2026-11-28)

User screenshots of the new cards: (A) approval + Done cards were cut, (B) "install roblox" when already installed did nothing, (C) wanted the Install folder to look like Settings > Recordings.
- A, `tabs/chat/approvalCard.css`, `terminalCard.css`, `chat.ts`: the cards got a height budget (body padding 8/12, gaps 6, card padding 8, approval buttons 36 px, approval command max 3 lines = 71 px, terminal command 2 lines = 44 px, close button 22 px, `safe center`). The `trNote` line (it repeated the "now" line) is gone from `chat.ts` and its CSS.
- B, `engine/actions/terminal.py`: new `find_launcher`, `_after_install`, `_open_path`, `_program_folder`, `_finish(extra=)`. After `winget install` ends and "Run the setup" is on: already installed (exit 0x8A15002B) = open its Start Menu shortcut, else its folder; fresh install with `--location` = open that folder if it exists. 20 tests at the end of `engine/tests/actions/test_terminal.py`.
- C: `engine/features/recording/screen_record.py` `pick_folder(description="", start="")` (optional, defaults unchanged); new `POST /settings/terminal-folder` in `engine/bridge/routes_settings.py` (opens the Windows folder window, checks the pick with `terminal.install_dir_problem`, does NOT save: returns `{ok, picked, path, error}`); `desktop/src/windows/settings/accessCards.ts`: the Install folder text box is now path text + "Change folderâ€¦" + "Use default" (like Recordings > Save location); the page saves `terminal_install_dir` through `prefs.set`.
- Checked: `test_terminal.py` + `engine/tests/bridge` = 248 passed; `npx tsc --noEmit` = only the old `coverTilt.ts(88)` error. The new route has no test (the picker opens a real Windows dialog). NOT seen by hand (tests 1, 1b, 1c, 3, 5 in HANDOFF).
- If broken: `git restore` the files above (old Install folder = `<input type=text>` with a `change` handler that validated `^[A-Za-z]:[\\/]` and saved `terminal_install_dir`).

# Approval + live terminal card restyle, from a screen recording (claude 2026-11-28)

User sent a screen recording (a "Coucou" notch app: warm "needs permission" card, Deny / Allow / Always pills, a step list with the current step highlighted) and asked to take a bit of inspiration for how commands are shown step by step and for the Allow card. Look only: no engine, protocol or key change.
- `tabs/chat/chat.ts`: approval header is now "â— Lyra  needs permission" (`.ap-dot`, bold name, muted `.ap-sub`; was "Lyra wants to run a command"). Buttons are Deny | Allow | Always (Allow in the middle; "Always" has the title "Always allow this command (until Lyra restarts)"); N / Y keys and the answers (`deny` / `allow` / `always`) are unchanged. Terminal card: new `.tr-now` line between the command and the output = the newest non-empty output line, prefixed "â€º" while running, "âœ“" when done, "âœ•" when failed (fallback "Startingâ€¦" / "Finished" / "Stopped"); `.tr-card` gets `ph-running|done|failed`.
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
- `tabs/chat/chat.ts`: (1) eyes: the Chat panel's Mochi follows the cursor like the notch Mochi (the `cursor` event + `gazeToward`, re-aimed every 400 ms, eyes centred in game mode); it had no `look()` call at all. (2) `pending`: a question typed here shows at once as a pill + three dots under the list until her answer (or a search) arrives; dropped 2.5 s after she stopped working if nothing came. (3) Mochi uses `think` while a typed question is being answered. (4) the box was disabled while she worked and lost the keyboard: it is focused again when she is done (only if the island still has focus). (5) placeholder "Lyra is thinkingâ€¦" while she works. (6) full question as `title` (tooltip) on the pill. (7) a click that ends a text selection no longer moves the focus into the box (copying her answer works).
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
- Look pass (reference screenshot): `chat.ts` adds a "Lyra" name chip (`.cx-name`) above the list and the placeholder "Continueâ€¦" once there is a conversation; `approvalCard.css` (end): his question = small dark right pill, Lyra's answer = plain text, send button always visible, soft green radial glow behind (`.chat-big`).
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

User (screenshot: black Settings window, only "Loading..." at the top left): remove it and make Settings open instantly. Cause: `settings.html` held the static text "Loadingâ€¦" inside `#settings-root`, and `settings/main.ts main()` replaced it only after `Bridge.boot()` + seven `loadPrefs(...)` + `/settings/llm` + `/voice/devices` had ALL answered, so a slow backend (the audio devices call is the slowest) left an empty window. Now: (1) `settings/prefs.ts`: new `startPrefs(group)` returns at once (`data` = the defaults, filled in place when the backend answers; `ready` promise; 6 s fetch timeout, the defaults stay if the backend is offline); `loadPrefs(group)` is now a wrapper that awaits `startPrefs(group).ready` (other callers unchanged); new exported type `LoadingPrefs`. (2) `settings/main.ts main()`: nothing waits for the backend any more after `Bridge.boot()`; it calls `startPrefs` for the 7 groups, starts the `/settings/llm` and `/voice/devices` fetches (`fetchJson`, 6 s timeout) and builds the shell (sidebar, title bar, search) right away. Each page is built when the data it reads has arrived: `needs(id)` = prefs for every page, + llm for AI, + devices for Voice (`isReady` / `whenReady`); `fill(id)` waits and retries, `drain()` skips a page whose data is not in yet and goes on with the others. The first-run tips ("add an API key", "no microphone listed") are made when their data is in (`keyTip` / `micTip`). (3) `desktop/settings.html`: `#settings-root` is empty now (no "Loadingâ€¦" text). Not changed: the first-launch wizard path (`onboardingDone()` false) still runs before the shell. Behaviour with a fast backend: same pages, same order. Back = restore the three files from git (`prefs.ts`, `main.ts`, `settings.html`). `npx tsc --noEmit` clean (run 2026-11-28; only the old `coverTilt.ts` error). NOT visually tested: open Settings with the backend stopped or slow: the sidebar + title bar show at once, every page opens (empty until its data comes, then it fills), AI and Voice fill last; with the backend running everything looks as before.

# Settings: switch for the guessed word-by-word lyrics (claude 2026-11-28)

User: "did you add it to settings so the user could know?" (the guessed word-by-word lyrics only had the code constant `LYRIC_ESTIMATE_ON`). Now Settings > Live Activities > Now Playing has the row "Word-by-word for every song" (on / off, default ON), under "Lyrics in the player". On = Lyra guesses the word timing for songs whose lyrics service gives none (big player + small island). Off = those songs show the whole line at once, as before. Songs with real word timing are never affected. Code: extras key `lyricEstimate` (boolean) in `shared/core/state.ts` (type, `DEFAULT_EXTRAS` true, `readExtras` sanitise); the row `lyricEstimateItem()` in `windows/settings/pages/livePage.ts`; the "changed from default" dot + Reset in `windows/settings/registry.ts`; `tabs/music/lyricsLine.ts` exports `lyricEstimateOn(fresh?)` = `LYRIC_ESTIMATE_ON` (still the master switch in `lyricsFill.ts`, which stays pure) AND the setting, read at most every 400 ms; `lyricsLine.ts at()` (small island) uses it, so the island follows from the next line; `music.ts activateLine` uses it (a cached guess is ignored while off) and a `storage` listener (`applyEstimate`, next to `applyFillStyle`) calls `paintLyrics()` when the setting changes, so the big player switches at once. Back = delete the row, the registry line and `applyEstimate`, and put `LYRIC_ESTIMATE_ON` back in the two call sites. `npx tsc --noEmit`: only the old `tabs/music/coverTilt.ts(88,5)` error. NOT visually tested.


# Lyrics: word-by-word for EVERY song, with an estimate when a line has no real word timing (claude 2026-11-28)

User: the Riff app (github.com/rootscripts/riff, open source, MIT) shows word-by-word lyrics on all songs, Lyra only on some. Finding: Lyra already has MORE real word sources than Riff (NetEase YRC, Kugou KRC, Musixmatch; Riff has only NetEase YRC). The difference is that for a line with no real word timing Riff GUESSES (words spread over the line time, weighted by word length + punctuation) and Lyra showed the line whole (an old choice, because an even spread looked wrong). Now `tabs/music/lyricsFill.ts`: `weightedWordTimings` (Riff's weights, copied, credit comment in the code) + `estimateTimedWords(text, startMs, nextStartMs)` (uses the existing `splitWords` + `singWindow`, so a long gap before the next line does not stretch the words) + the switch `LYRIC_ESTIMATE_ON` (true). Used only when a line has NO real `words`; real timing always wins. Big player: `music.ts activateLine` (guess cached in `lines[idx].est`, then the same span/fill code as real words, both fill styles word / sweep). Small island: `lyricsLine.ts at()` returns the guessed `words` (cached in `line.est`); `islandLyrics.ts` unchanged, so the Settings "Lyrics on the small island" grow / ghost / off still applies. Empty / "â™ª" lines are not split. Back = `LYRIC_ESTIMATE_ON = false` (lines stay whole as before). (The Settings row for it came right after, see the entry above.) `npx tsc --noEmit`: only the old `tabs/music/coverTilt.ts(88,5)` error. NOT visually tested.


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

User (screenshot of the Record tab): "like the Shazam tab get 2 tabs, a small one and a big one; the big has the record icon and name and under it the old records; the small is just the record button and name". Same pattern as Shazam, no second engine. SMALL: `views/peek.ts` `peekRecord()` (+ `peek.css` `.pk-record` / `.pk-rec`): a red round button + the name ("Record" / "Tap the button to start"; while recording the clock + "Recording" / "Paused"); the button starts / stops right there, a tap anywhere else grows the island. It asks `/record/status` every 3 s only while the small card is what is on screen. BIG: `tabs/record/record.ts` rewritten: no tab header any more (like the big Shazam; the old header row is gone, `../tabHeader.css` is still imported for the `.tk` tokens), the red button + name + pause / folder buttons on top, under them the old recordings, newest first (max 30, the one being recorded is not listed): thumbnail (click = play), name, date Â· size, a "show in folder" button. Data = the endpoints Settings â†’ Recordings already uses (`GET /record/list`, `/record/thumb`, `POST /record/open` / `reveal`): NO backend change. List refreshed on open, every 6 s while the big tab is on screen, and 1.5 s after a stop; an unchanged list is not redrawn. New `tabs/record/recordCore.ts` = what both share (status type, `recLine()` = the words under the button, `recCall` / `recPost` / `recList`). Wiring: `views/views.ts` `withPeek(buildRecord(), peekRecord(), actions.setPeek)`; `tabs/record/recordConfig.ts` `peek: { w: 320, h: 72, r: 32 }` (= the small Shazam's size) and `minScale` .8 -> .86; the big tab is Home-sized like every tab (`islandGeometry.ts homeSized`); `islandGeometry.ts` the fixed `record` 400 x 124 line no longer wins while the small card is shown. MORPH (same engine as Shazam): `tabs/music/musicMorph.ts` `MorphView` + "record" (`stageNow`), `island.ts setPeek` calls `morphBegin(..., "record")`, parts = the red button / name / hint (`registerMorphParts` in `peek.ts` and `record.ts`), `record.css` end: `#island.music-morph .record-view.tk { overflow: visible; }`. Note: the Record tab now opens on the SMALL card first (like Shazam); the red recording pill, voice and the wheel all land there. Back to one size = in `views/views.ts` `map.set("record", buildRecord())` and delete `peek` in `recordConfig.ts`; header back = re-add `buildTabHeader("Record")` in `record.ts`. `npx tsc --noEmit`: only the old `tabs/music/coverTilt.ts(88,5)` error (also covers the earlier `stats.ts` / `timer.ts` edits: clean). NOT visually tested.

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
- Pomodoro rounds bar (like Nusa): 4 focus segments, a dot per break (teal when done), a short Long segment, numbers under it. On the Pomodoro tab it replaces the old hint line; while a pomodoro runs it fills live. Running sub-text is now `Focus Ã‚Â· 2 of 4` / `Short break Ã‚Â· 2 of 4` / `Long break Ã‚Â· 4 of 4`.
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
- island.ts: `LYRIC_PILL_MAX_W` 560 -> 720 (the Mochi slot still adds 40, so the pill is at most 760 px before the Size factor; at Size 120% that is 912 px, at 150% 1140 px, both inside the 1200 px window). Two comments that still said "720 wide" / "720Ãƒâ€”320 window" now say 1200

What changed
- The cut-off lyric pill at Size 120% was fixed by the wider window (layout.ts `PANEL_W` 1200, island.rs, ETU / Lyrr). This step only lets long lyric lines use the extra room: fewer wrapped rows. No new window size, no full-screen layer (GPU / game-guard / click-through risk, see Lyrr's notes).
- Not built or run. Please run `npx tsc --noEmit` in desktop/, then play a song with long lyrics and check the lyrics-only pill at Size 80% / 100% / 120% / 150%: nothing cut at the sides, long lines wrap onto at most 3 rows, the Mochi slot is not squeezed. Undo before committing: `git restore desktop/src/windows/island/island.ts docs/CHANGES.md`.
- Not touched: the stale comment "720Ãƒâ€”320 window" in islandGeometry.ts (~l.336, Chill / FlIpPy edit that file), the `BROWSER_W` / `DRAG_ZONE_W` names (not found in island.ts, layout.ts or islandConstants.ts: Lyrr's note about them may be outdated).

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

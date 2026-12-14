// In the finished (release) program, do not open a black console window next to our island. While developing (debug) the console stays, so we can read messages.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// "Manager" lets us ask the app for its windows by name. "State" hands a command the shared box we keep for it. "Emitter" lets us send a message (an "event") to the pages. "AppHandle" is a pointer to the running app. "WebviewUrl" and "WebviewWindowBuilder" let us build a second window (the settings window) while the app runs.
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};
// The pieces of the tray menu: the menu itself, one clickable line in it, and a thin separator line.
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
// The builder of the tray icon (the little icon next to the Windows clock).
use tauri::tray::TrayIconBuilder;
// "Mutex" is a lock: only one part of the program (the page's command OR the cursor thread) may touch the shared box at a time, so they never read half-written numbers.
use std::sync::Mutex;
// "Duration" is a length of time, we need it to wait between two cursor checks.
use std::time::Duration;
// GetAsyncKeyState asks Windows "is this key or mouse button held down right now?" and VK_LBUTTON is the left mouse button. The tap watch in the cursor thread uses them (Windows only).
#[cfg(windows)]
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};

// The volume watcher lives in its own file, volume.rs (Windows only).
mod volume;
// The sound level (peak meter of the speaker) for the wave on the Music tab: the page switches it on and off with the command audio_level_watch.
mod audiolevel;
// The brightness watcher lives in its own file, brightness.rs (Windows only).
mod brightness;
// The Bluetooth watcher lives in its own file, bluetooth.rs (Windows only).
mod bluetooth;
// The backup file of everything the page saves (settings, Home layout, to-dos ...) lives in backup.rs: it restores the data if the window's own storage is ever wiped.
mod backup;
// The battery level of connected Bluetooth devices (headphones, mouse, controller) for the Battery widget lives in btbattery.rs (Windows only).
mod btbattery;
// The shortcut pills open apps, folders and links through shortcuts.rs (Windows only).
mod shortcuts;
// The choosing helpers of the settings window (installed apps, pick a file or folder) live in picker.rs.
mod picker;
// The Wi-Fi watcher lives in its own file, wifi.rs (Windows only).
mod wifi;
// The Caps Lock watcher lives in its own file, lockkeys.rs (Windows only).
mod lockkeys;
// The notification watcher lives in its own file, notifications.rs (Windows only).
mod notifications;
// The app icon finder lives in its own file, icon.rs (Windows only). notifications.rs uses it.
mod icon;
// The Downloads watcher lives in its own file, downloads.rs (Windows only).
mod downloads;
// The installed-games finder lives in its own file, gamescan.rs. Game mode uses its list to know which programs are games.
mod gamescan;
// Game mode lives in its own file, gamemode.rs: it notices when one of the games is in front or closes (Windows only).
mod gamemode;
// The game pill numbers (CPU, RAM, GPU, temperature) live in gamestats.rs: measured once a second, only while a game is in front.
mod gamestats;
// Counting the game's frames per second (an ETW session) lives in gamefps.rs; gamestats.rs starts and stops it.
mod gamefps;
// The Discord voice pill talks to Discord through a local pipe. discordrpc.rs is its first part: the frame codec (bytes <-> messages).
mod discordrpc;
// Discord voice service: OAuth login, voice channel events, mute / deafen / leave (uses discordrpc.rs).
mod discord;
// The music pill's data (what every app is playing: title, artist, album picture, position) lives in media.rs (Windows only).
mod media;
// The lyrics finder (asks LRCLIB and, later, NetEase, Apple and Kugou; saves every answer on disk) lives in lyrics.rs. The page asks it with the command lyrics_get.
mod lyrics;
// Word-by-word lyrics (Apple, NetEase, Kugou): their formats, and the check that a word-timed answer is the same song on the same clock. lyrics.rs uses it.
mod lyrics_words;
// The Shazam widget's fingerprint maker (turns 16 kHz sound into the signature Shazam recognises). Pure maths, see shazam_sig.rs.
mod shazam_sig;
// The Shazam widget's recorder (listens to what the PC plays, Windows only) and its engine (asks Shazam, keeps the history, commands for the page).
mod shazam_capture;
mod shazam;
// The Clipboard tab's engine: watches the Windows clipboard (text, files, pictures) and keeps the list of cards. See clipboard.rs.
mod clipboard;
// The Record tab's helper: lists the recordings folder, opens files, starts OBS. See record.rs.
mod record;
// The Controls tab: reads and flips brightness, volume, Wi-Fi, Bluetooth, night light, focus and the power mode.
mod controls;
// The live picture of the desktop behind the island (for the Glass and Frost themes) lives in glassdxgi.rs (Windows only). The page asks for it at http://glass.localhost/capture.
mod glassdxgi;
// The live wallpaper (task 101): a video window behind the desktop icons lives in wallpaper.rs. The page starts and stops it with the commands wallpaper_start and wallpaper_stop.
mod wallpaper;
// The lock screen picture (task 101 step 5): lockscreen.rs sets a still picture as the Windows lock screen and can put the old one back.
mod lockscreen;
// Is the user on the desktop or inside an app? foreground.rs watches the front window for the "Island visibility" setting (task 106).
mod foreground;

// Where the island is inside the window, in CSS pixels (the page's own pixels, before screen scaling). "Copy" lets us take a quick copy of it out of the lock.
#[derive(Clone, Copy)]
struct Rect {
    // Distance from the window's left edge to the island's left edge.
    x: f64,
    // Distance from the window's top edge to the island's top edge.
    y: f64,
    // How wide the island is.
    width: f64,
    // How tall the island is.
    height: f64,
}

// The shared box that holds the newest island rectangle. The page writes it, the cursor thread reads it.
struct IslandRect(Mutex<Rect>);

// The second shared box: where the DOCK is (the bar of tab buttons under the open island). Its width and height are 0 while the dock is hidden, so it takes no clicks then.
struct DockRect(Mutex<Rect>);

// The third shared box: where the SIDE PILLS are (the small pills beside the main pill, see src/sidepills.ts). It is ONE rectangle that holds all of them. Its width and height are 0 while there is no side pill, so it takes no clicks then.
struct SideRect(Mutex<Rect>);

// The fourth shared box: where the two EDGE DOCKS are (the tall pills on the left and right edge of the screen, see src/edgedock.ts). Slot 0 = left, slot 1 = right. A dock that is hidden reports 0 x 0, so it takes no clicks then.
struct EdgeRects(Mutex<[Rect; 2]>);

// A "command" is a Rust function the page can call by name. The page calls this one every time the island moves or changes size.
#[tauri::command]
fn set_island_rect(rect: State<'_, IslandRect>, x: f64, y: f64, width: f64, height: f64) {
    // Lock the box (wait if the cursor thread is reading it right now), and replace the old rectangle with the new one.
    *rect.0.lock().unwrap() = Rect { x, y, width, height };
}

// A command like the one above, for the dock. The page calls it when the dock appears, disappears or moves (it reports 0 x 0 when the dock is hidden).
#[tauri::command]
fn set_dock_rect(rect: State<'_, DockRect>, x: f64, y: f64, width: f64, height: f64) {
    // Replace the old dock rectangle with the new one.
    *rect.0.lock().unwrap() = Rect { x, y, width, height };
}

// A command like the one above, for the side pills. The page calls it when a side pill appears, disappears or moves (it reports 0 x 0 when there is none).
#[tauri::command]
fn set_side_rect(rect: State<'_, SideRect>, x: f64, y: f64, width: f64, height: f64) {
    // Replace the old side rectangle with the new one.
    *rect.0.lock().unwrap() = Rect { x, y, width, height };
}

// A command like the ones above, for one edge dock. slot 0 = the left dock, slot 1 = the right dock. The page calls it when that dock appears, disappears or moves (0 x 0 = hidden).
#[tauri::command]
fn set_edge_rect(rects: State<'_, EdgeRects>, slot: usize, x: f64, y: f64, width: f64, height: f64) {
    // Only slot 0 and 1 exist; anything else is ignored.
    if slot < 2 {
        rects.0.lock().unwrap()[slot] = Rect { x, y, width, height };
    }
}

// Open the settings window, or bring it to the front if it is already open.
fn open_settings(app: &AppHandle) {
    // If a window called "settings" already exists, do not make a second one.
    if let Some(existing) = app.get_webview_window("settings") {
        // Show it (in case it was hidden), restore it (in case it was minimised) and give it the keyboard focus. "let _ =" means: we do not care if one of these fails.
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        // Done, nothing more to build.
        return;
    }
    // No settings window yet: build one. It loads settings.html (our second page), has no title bar, and is NOT always on top or see-through, so it behaves like any normal Windows window.
    let _ = WebviewWindowBuilder::new(app, "settings", WebviewUrl::App("settings.html".into()))
        // The text in the window's title bar.
        .title("Islet settings")
        // No Windows title bar (so no minimize / maximize): the page draws its own close button.
        .decorations(false)
        // Double-clicking the drag strip must not maximize it either.
        .maximizable(false)
        // The size when it opens, in CSS pixels: wide enough for a sidebar on the left and a page on the right.
        .inner_size(760.0, 520.0)
        // The smallest size the user can drag it to.
        .min_inner_size(560.0, 360.0)
        // Open in the middle of the screen.
        .center()
        // Create it for real.
        .build();
}

// Every Rust program starts at the function called "main".
// Put the "layered" style back on the window with a see-through value of 254 (of 255), so browsers (Brave, Chrome) do not treat our full-screen window as a solid cover and stop drawing their video (task 89). Best effort: if anything fails the island works as before.
fn keep_window_layered(window: &tauri::WebviewWindow) {
    // The raw Windows handle of the window (nothing to do when we cannot get it).
    let Ok(tauri_hwnd) = window.hwnd() else { return };
    // Tauri uses another version of the windows library, so copy the handle's number into our own handle type.
    let hwnd = windows::Win32::Foundation::HWND(tauri_hwnd.0 as _);
    unsafe {
        // The window's current extra styles.
        let style = windows::Win32::UI::WindowsAndMessaging::GetWindowLongPtrW(hwnd, windows::Win32::UI::WindowsAndMessaging::GWL_EXSTYLE);
        // Add the layered style (without touching the click-through bit, which tao manages).
        windows::Win32::UI::WindowsAndMessaging::SetWindowLongPtrW(hwnd, windows::Win32::UI::WindowsAndMessaging::GWL_EXSTYLE, style | windows::Win32::UI::WindowsAndMessaging::WS_EX_LAYERED.0 as isize);
        // 254 of 255 = one step see-through: not noticeable, but "not solid" for the browser.
        let _ = windows::Win32::UI::WindowsAndMessaging::SetLayeredWindowAttributes(hwnd, windows::Win32::Foundation::COLORREF(0), 254, windows::Win32::UI::WindowsAndMessaging::LWA_ALPHA);
    }
}

// The opposite of keep_window_layered: set the window's see-through value back to 255 (fully solid, so Windows' window manager does NOT have to blend the whole full-screen window with the desktop on every picture). Called when the window goes back to letting clicks fall through, where the browsers are already fine (the window is then marked click-through, which Chromium does not treat as a solid cover). Without this the 254 stayed forever and kept the graphics card busy (found by testing old versions, 2026-12-13). Best effort: if anything fails nothing changes.
fn settle_window_alpha(window: &tauri::WebviewWindow) {
    // The raw Windows handle of the window (nothing to do when we cannot get it).
    let Ok(tauri_hwnd) = window.hwnd() else { return };
    // Tauri uses another version of the windows library, so copy the handle's number into our own handle type.
    let hwnd = windows::Win32::Foundation::HWND(tauri_hwnd.0 as _);
    unsafe {
        // 255 of 255 = not see-through at all: no extra blending for the window manager. (The layered style itself is left alone, tao manages it.)
        let _ = windows::Win32::UI::WindowsAndMessaging::SetLayeredWindowAttributes(hwnd, windows::Win32::Foundation::COLORREF(0), 255, windows::Win32::UI::WindowsAndMessaging::LWA_ALPHA);
    }
}

fn main() {
    // Make a new Tauri app with the default settings.
    tauri::Builder::default()
        // Create the shared box BEFORE anything runs. It starts with an empty rectangle (0 x 0), so until the page reports the island, every click passes through.
        .manage(IslandRect(Mutex::new(Rect { x: 0.0, y: 0.0, width: 0.0, height: 0.0 })))
        // The dock box starts empty too (0 x 0), so the dock takes no clicks until the page reports it.
        .manage(DockRect(Mutex::new(Rect { x: 0.0, y: 0.0, width: 0.0, height: 0.0 })))
        // The side pills box starts empty too (0 x 0), so there is no click area until the page reports a side pill.
        .manage(SideRect(Mutex::new(Rect { x: 0.0, y: 0.0, width: 0.0, height: 0.0 })))
        // Both edge docks start hidden (0 x 0), so they take no clicks until the page reports them.
        .manage(EdgeRects(Mutex::new([Rect { x: 0.0, y: 0.0, width: 0.0, height: 0.0 }; 2])))
        // Tell Tauri which commands the page is allowed to call.
        // set_island_rect: the island page reports where the island is. gamescan::scan_games: the settings page asks for the list of installed games. gamemode::set_games: the page hands game mode the list of games to react to.
        .invoke_handler(tauri::generate_handler![set_island_rect, set_dock_rect, set_side_rect, set_edge_rect, gamescan::scan_games, gamemode::set_games, discord::discord_start, discord::discord_command, audiolevel::audio_level_watch, media::media_snapshot, media::media_control, lyrics::lyrics_get, shazam::shazam_listen, shazam::shazam_history, shazam::shazam_clear, shazam::shazam_open, clipboard::clipboard_snapshot, clipboard::clipboard_action, clipboard::clipboard_clear, clipboard::clipboard_add_files, clipboard::clipboard_set_keep, record::record_list, record::record_action, record::record_open_folder, record::record_launch_obs, controls::controls_get, controls::controls_set, btbattery::bluetooth_batteries, backup::backup_load, backup::backup_save, shortcuts::shortcut_open, shortcuts::shortcut_icon, picker::list_apps, picker::pick_path, glassdxgi::glass_set_enabled, glassdxgi::glass_set_region, glassdxgi::glass_status, wallpaper::wallpaper_start, wallpaper::wallpaper_stop, wallpaper::wallpaper_list, wallpaper::wallpaper_set_picture, lockscreen::lockscreen_set, lockscreen::lockscreen_restore, lockscreen::lockscreen_has_original, lockscreen::lockscreen_watch_unlock, lockscreen::lockscreen_set_art, foreground::foreground_desktop, foreground::foreground_fullscreen, foreground::touch_log])
        // The address http://glass.localhost/capture answers with the newest desktop picture (raw bytes), so the page can read it fast without going through JSON.
        .register_uri_scheme_protocol("glass", |_ctx, _request| glassdxgi::capture_response())
        // "setup" runs ONE time, right when the app starts and the window exists.
        .setup(|app| {
            // Find our window (the one called "main" in tauri.conf.json).
            let window = app.get_webview_window("main").expect("window main not found");
            // Find the screen the window is on. "if let" means: only do the next lines if a screen was found.
            if let Some(monitor) = window.current_monitor()? {
                // The screen's own top-left corner in real dots (matters on a second screen, whose start is not 0). The star copies the value out of the reference.
                let screen_position = *monitor.position();
                // The whole screen's size in real dots (width and height together).
                let screen_size = *monitor.size();
                // Make the window exactly as big as the whole screen, so the island can grow later and we never have to change the window size again.
                window.set_size(screen_size)?;
                // Put the window's top-left corner on the screen's top-left corner, so it covers everything.
                window.set_position(screen_position)?;
            }

            // FOREGROUND (task 106): start watching whether the desktop or an app is in front. The page gets the message "foreground-desktop" (true / false) when it changes.
            foreground::start(app.handle().clone());

            // GLASS: start the capture thread. It sleeps (costs nothing) until the page switches a glass theme on.
            glassdxgi::start(app.handle().clone());

            // VOLUME: start watching the speaker volume. From now on the page gets the message "volume-changed" whenever the volume or mute changes.
            volume::start(app.handle().clone());

            // AUDIO LEVEL: start the (sleeping) reader of the speaker's peak meter. It only works while the Music tab asks for it.
            audiolevel::start(app.handle().clone());

            // BRIGHTNESS: start watching the screen brightness. From now on the page gets the message "brightness-changed" whenever it changes.
            brightness::start(app.handle().clone());

            // BLUETOOTH: start watching paired Bluetooth devices. From now on the page gets the message "bluetooth-changed" (name + connected / disconnected) whenever one connects or disconnects.
            bluetooth::start(app.handle().clone());
            // WI-FI: start watching the Wi-Fi. The page gets the message "wifi-state" (connected + network name) whenever it connects or is lost.
            wifi::start(app.handle().clone());
            // Start the media watcher (what every app is playing) on its own thread.
            media::start(app.handle().clone());

            // LOCK KEYS: start watching Caps Lock. From now on the page gets the message "lockkey-changed" (on or off) whenever it is pressed. No other key is looked at.
            lockkeys::start(app.handle().clone());

            // NOTIFICATIONS: start watching the Windows notification database. From now on the page gets the message "notification-arrived" (app, title, text, kind) whenever any app shows a toast. Toasts that were already there are never replayed.
            notifications::start(app.handle().clone());

            // DOWNLOADS: start watching the Downloads folder. From now on the page gets the message "download-changed" (start, progress, done, canceled, stalled) while a browser saves a file. Nothing is scanned: Windows tells us when the folder changes.
            downloads::start(app.handle().clone());

            // GAME MODE: start watching which window is in front. From now on the page gets the message "game-changed" (on, in front, game) when one of the games starts, goes behind, comes back or closes. Nothing is checked on a timer: Windows tells us.
            gamemode::start(app.handle().clone());

            // GAME STATS: start the sleeping measuring thread. It wakes only while a game is running AND in front, then sends "game-stats" once a second.
            gamestats::start(app.handle().clone());

            // CLIPBOARD: start the clipboard watcher. From now on the page gets the message "clipboard-items" (the whole list of cards) whenever something is copied or a card changes. It looks at Windows' change counter only, so it costs almost nothing.
            clipboard::start(app.handle().clone());

            // CLICK-THROUGH: a copy of the app's handle, so the thread below can reach the shared rectangle.
            let handle = app.handle().clone();
            // A second copy of the window for the thread (a window can be copied cheaply, it is only a pointer to the real one).
            let click_window = window.clone();
            // Start a background thread: a second worker that runs next to the window, so waiting in it never freezes the island.
            std::thread::spawn(move || {
                // The last answer we gave the window ("ignore clicks" or "take clicks"). None = we have not told it anything yet.
                let mut ignoring: Option<bool> = None;
                // The last thing we told the page about the top edge: true = the cursor touches the middle of the top edge of the screen. We only send a message when this changes.
                let mut edge_touching = false;
                // The last cursor position we sent for the glass swell (so we only send when it moved).
                let mut last_glass_cursor = (f64::MIN, f64::MIN);
                // TAP WATCH: was the left mouse button down in the last round?
                let mut was_down = false;
                // TAP WATCH: did the current press start "blind" (on the island while the window still ignored clicks)?
                let mut press_blind = false;
                // TAP WATCH for the side pills: the same idea, but a blind press on a side pill must NOT open the island, so it has its own flag and its own message (side-tap).
                let mut press_blind_side = false;
                // DRAG HOLD: true from a press that began on the island (or dock, or a side pill) until the button is let go. While it is true the window keeps taking clicks even when the cursor leaves the island, so a widget dragged out of the island keeps getting mouse moves and the release.
                let mut drag_hold = false;
                // TAP WATCH: when the window last started taking clicks (so a press right after it counts as blind).
                let mut last_taking = std::time::Instant::now();
                // Repeat forever, as long as the app lives.
                loop {
                    // Wait a little (about 120 checks per second, the window stops ignoring clicks sooner when the cursor lands on the island) so we do not burn the processor.
                    std::thread::sleep(Duration::from_millis(8));
                    // Take a copy of the newest island rectangle out of the lock.
                    let rect = *handle.state::<IslandRect>().0.lock().unwrap();
                    // Take a copy of the newest dock rectangle too.
                    let dock = *handle.state::<DockRect>().0.lock().unwrap();
                    // And the newest side pills rectangle.
                    let side = *handle.state::<SideRect>().0.lock().unwrap();
                    // And the two edge docks (left and right of the screen).
                    let edges = *handle.state::<EdgeRects>().0.lock().unwrap();
                    // Ask where the mouse cursor is on the whole screen (real dots). If we cannot find out, skip this round.
                    let Ok(cursor) = click_window.cursor_position() else { continue };
                    // Ask where the page area starts on the screen (real dots). If we cannot find out, skip this round.
                    let Ok(origin) = click_window.inner_position() else { continue };
                    // Ask how much Windows scales the screen (1.0 = 100 percent, 1.5 = 150 percent). The page counts in CSS pixels, the cursor in real dots, so we must convert. If it fails, use 1.0.
                    let scale = click_window.scale_factor().unwrap_or(1.0);
                    // The cursor position inside the page, in CSS pixels: (screen dot - where the page starts) / scale.
                    let cursor_x = (cursor.x - origin.x as f64) / scale;
                    // Same for the vertical position.
                    let cursor_y = (cursor.y - origin.y as f64) / scale;
                    // GLASS: while a glass theme is on, tell the page where the cursor is (window CSS pixels), so the glass can swell toward it. Only sent when the cursor moved. Also sent in the black theme (task 50), for the black water edge in src/glass/blackSwell.ts.
                    if last_glass_cursor != (cursor_x, cursor_y) {
                        last_glass_cursor = (cursor_x, cursor_y);
                        let _ = handle.emit("cursor-pos", (cursor_x, cursor_y));
                    }
                    // How wide the page area is in CSS pixels (real dots divided by the scale). We need it to find the middle of the top edge.
                    let page_width = click_window.inner_size().map(|size| size.width as f64).unwrap_or(0.0) / scale;
                    // (Once touching, the cursor may drift down to 16 pixels without losing the touch, because the hidden island grows a little to meet it.)
                    // Is the cursor touching the top edge? It must be in the top 3 pixels and within 160 pixels left or right of the middle, so tabs and window buttons in the corners never count.
                    let reach = if edge_touching { 16.0 } else { 3.0 };
                    let touching = (0.0..=reach).contains(&cursor_y) && (cursor_x - page_width / 2.0).abs() <= 160.0;
                    // Only tell the page when the answer changed (so we do not send the same message 60 times a second).
                    if touching != edge_touching {
                        // Remember the new answer.
                        edge_touching = touching;
                        // Send the message "edge-touch" with true or false to the pages. The island page times how long the cursor rests there.
                        let _ = handle.emit("edge-touch", touching);
                    }
                    // Is the cursor inside the island rectangle? All four sides must agree.
                    let on_island = cursor_x >= rect.x && cursor_x <= rect.x + rect.width && cursor_y >= rect.y && cursor_y <= rect.y + rect.height;
                    // Is the cursor inside the dock rectangle? (A hidden dock is 0 x 0, so the cursor is never inside it then.)
                    let on_dock = dock.width > 0.0 && cursor_x >= dock.x && cursor_x <= dock.x + dock.width && cursor_y >= dock.y && cursor_y <= dock.y + dock.height;
                    // Is the cursor inside the side pills rectangle? (No side pill is 0 x 0, so the cursor is never inside it then.)
                    let on_side = side.width > 0.0 && cursor_x >= side.x && cursor_x <= side.x + side.width && cursor_y >= side.y && cursor_y <= side.y + side.height;
                    // Is the cursor inside one of the edge docks? (A hidden dock is 0 x 0, so never.)
                    let on_edge = edges.iter().any(|e| e.width > 0.0 && cursor_x >= e.x && cursor_x <= e.x + e.width && cursor_y >= e.y && cursor_y <= e.y + e.height);
                    // The window must take clicks on the island OR on the dock.
                    let inside = on_island || on_dock;
                    // We want clicks to pass through when the cursor is on NOTHING of ours (island, dock, side pills).
                    let want_ignore = !(inside || on_side || on_edge || drag_hold);
                    // TAP WATCH: is the left mouse button held down right now? (GetAsyncKeyState asks Windows directly, so it works even while our window lets clicks fall through. The top bit means "down".)
                    let down = unsafe { GetAsyncKeyState(i32::from(VK_LBUTTON.0)) } as u16 & 0x8000 != 0;
                    // Tell the page when the button goes down or up: the touch-hide must not run away from a drag (task 110).
                    if down != was_down {
                        let _ = handle.emit("mouse-button", down);
                    }
                    // The button was just pressed (it was up in the last round, it is down now).
                    if down && !was_down {
                        // The press is "blind" when it lands on the island but the window was (or had only just stopped) ignoring clicks, so the page may never receive it.
                        press_blind = inside && (ignoring != Some(false) || last_taking.elapsed() < Duration::from_millis(60));
                        // The same test for a press on a side pill.
                        press_blind_side = on_side && !inside && (ignoring != Some(false) || last_taking.elapsed() < Duration::from_millis(60));
                        // A press that began on our own parts holds the window open until the button is released (a drag may leave the island).
                        drag_hold = inside || on_side || on_edge;
                    }
                    // The button was just released (it was down in the last round, it is up now).
                    if !down && was_down {
                        // A blind press that ends on the island: tell the page, which opens a closed island if its own click did not arrive.
                        if press_blind && inside {
                            let _ = handle.emit("island-tap", ());
                        }
                        // A blind press that ends on a side pill: tell the page where, so it can switch to that pill if its own click did not arrive.
                        if press_blind_side && on_side {
                            let _ = handle.emit("side-tap", (cursor_x, cursor_y));
                        }
                        // This press is finished.
                        press_blind = false;
                        press_blind_side = false;
                        // The button is up: the window may let clicks fall through again when the cursor is off the island.
                        drag_hold = false;
                    }
                    // Remember the button state for the next round.
                    was_down = down;
                    // Only talk to the window when the answer changed (so we do not repeat the same order 60 times a second).
                    if ignoring != Some(want_ignore) {
                        // Tell the window: true = clicks fall through to the apps below, false = the window takes clicks again.
                        if click_window.set_ignore_cursor_events(want_ignore).is_ok() {
                            // Remember what we told it.
                            ignoring = Some(want_ignore);
                            // BRAVE FREEZE FIX (task 89): while the window takes clicks, Windows (tao) strips its "layered" style and the full-screen window then looks like a solid cover to Chromium browsers, which stop drawing the video behind it. So put the layered style back with a tiny see-through value (254 of 255): Chromium then knows the window is not solid.
                            if !want_ignore {
                                keep_window_layered(&click_window);
                            } else {
                                // Back to click-through: the 254 is not needed there, so take it away again (it cost a lot of graphics power for nothing).
                                settle_window_alpha(&click_window);
                            }
                            // The moment the window started taking clicks again (the tap watch uses it).
                            if !want_ignore {
                                last_taking = std::time::Instant::now();
                            }
                        }
                    }
                }
            });

            // TRAY ICON: build the menu lines first. Each line gets an id (to know which one was clicked), the text shown, "true" = it can be clicked, and no keyboard shortcut.
            let settings_item = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
            // The line that switches the island to the attached look (flat on the top edge).
            let attached_item = MenuItem::with_id(app, "look-attached", "Attached look", true, None::<&str>)?;
            // The line that switches the island to the floating look (a small gap below the top edge).
            let floating_item = MenuItem::with_id(app, "look-floating", "Floating look", true, None::<&str>)?;
            // A thin separator line between the look lines and the theme lines.
            let separator = PredefinedMenuItem::separator(app)?;
            // The line that switches to the default theme (plain black island).
            let theme_default_item = MenuItem::with_id(app, "theme-default", "Black theme", true, None::<&str>)?;
            // The line that switches to the glass theme (the desktop behind the island bent like a lens).
            let theme_glass_item = MenuItem::with_id(app, "theme-glass", "Glass theme", true, None::<&str>)?;
            // The line that switches to the frost theme (black top, blurred glass bottom).
            let theme_frost_item = MenuItem::with_id(app, "theme-frost", "Frost theme", true, None::<&str>)?;
            // A second separator line between the theme lines and Quit.
            let separator_two = PredefinedMenuItem::separator(app)?;
            // The line that closes the whole app.
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            // Put the lines together into one menu, in the order they should appear.
            let menu = Menu::with_items(app, &[&settings_item, &attached_item, &floating_item, &separator, &theme_default_item, &theme_glass_item, &theme_frost_item, &separator_two, &quit_item])?;
            // Build the tray icon (the little icon next to the Windows clock).
            TrayIconBuilder::new()
                // Use the same icon as the window (from the icons folder in tauri.conf.json).
                .icon(app.default_window_icon().expect("no app icon found").clone())
                // The text shown when the mouse rests on the icon.
                .tooltip("Lyra")
                // Show our menu when the icon is clicked.
                .menu(&menu)
                // Run this code whenever a menu line is clicked. "event.id" tells which line it was.
                .on_menu_event(|app, event| match event.id.as_ref() {
                    // "Settings": open (or bring forward) the settings window.
                    "settings" => open_settings(app),
                    // "Attached look": send the message "look-changed" with the word "attached" to the pages. The island page will listen to it in a later step.
                    "look-attached" => { let _ = app.emit("look-changed", "attached"); }
                    // "Floating look": same message with the word "floating".
                    "look-floating" => { let _ = app.emit("look-changed", "floating"); }
                    // The three theme lines: send the message "theme-changed" with the theme's word (default, glass or frost). The island page saves it as the "theme" setting.
                    "theme-default" => { let _ = app.emit("theme-changed", "default"); }
                    "theme-glass" => { let _ = app.emit("theme-changed", "glass"); }
                    "theme-frost" => { let _ = app.emit("theme-changed", "frost"); }
                    // "Quit": close the whole app.
                    "quit" => app.exit(0),
                    // Any other id: do nothing.
                    _ => {}
                })
                // Create the tray icon for real. "?" stops the setup with an error if it fails.
                .build(app)?;

            // Tell Tauri the setup went fine.
            Ok(())
        })
        // Run it. "generate_context" reads tauri.conf.json (window size, transparent, always on top...) and hands it to Tauri.
        .run(tauri::generate_context!())
        // If the app cannot start, stop and print this message so we can see why.
        .expect("could not start the Islet window");
}

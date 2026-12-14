// LIVE WALLPAPER (task 101, step b): a second window that plays a video BEHIND the desktop icons. It is made like the settings window, then Windows is told "this window now lives inside the desktop".
// The recipe comes from the step-1 test (C:\Users\Public\wallpaper-test.ps1) and works on this PC (Windows 11 25H2).

// "AppHandle" is a pointer to the running app. "Manager" lets us look a window up by name. "WebviewUrl" and "WebviewWindowBuilder" build a window.
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
// HWND = the number Windows uses to name one window. COLORREF = a colour value (only needed because the see-through function asks for one).
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, WPARAM};
// The Windows window functions we need (find a window, change its styles, move it into the desktop, ask the desktop for its wallpaper layer) and their flag names.
use windows::Win32::UI::WindowsAndMessaging::{
    FindWindowExW, FindWindowW, GetSystemMetrics, GetWindowLongPtrW, SendMessageTimeoutW, SetLayeredWindowAttributes, SetParent, SetWindowLongPtrW, SetWindowPos,
    SystemParametersInfoW, GWL_EXSTYLE, GWL_STYLE, LWA_ALPHA, SM_CXSCREEN, SM_CYSCREEN, SMTO_NORMAL, SPIF_SENDCHANGE, SPIF_UPDATEINIFILE, SPI_SETDESKWALLPAPER, SWP_NOACTIVATE, SWP_SHOWWINDOW, WS_CHILD, WS_EX_LAYERED, WS_VISIBLE,
};
// "w!" turns a text into the wide text Windows functions want. "PCWSTR" is that text's type (an empty one = "any title").
use windows::core::{w, PCWSTR};
// AtomicBool = a yes / no value that several threads may read and write safely. Once = "do this only the first time" (used to start the lock watcher a single time).
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Once;
// CloseDesktop closes what OpenInputDesktop opened. OpenInputDesktop opens "the desktop that gets the keyboard and mouse right now". DESKTOP_SWITCHDESKTOP is the right we ask for. DESKTOP_CONTROL_FLAGS builds the (empty) flags value.
use windows::Win32::System::StationsAndDesktops::{CloseDesktop, OpenInputDesktop, DESKTOP_CONTROL_FLAGS, DESKTOP_SWITCHDESKTOP};

// The name of the wallpaper window. start() and stop() both use it to find it.
const LABEL: &str = "wallpaper";

// true while one of the user's games is running (told by gamemode.rs through set_game).
static GAME_ON: AtomicBool = AtomicBool::new(false);
// true while the screen is locked (found by the watcher thread below).
static LOCKED: AtomicBool = AtomicBool::new(false);
// Makes sure the lock watcher thread is started only once.
static WATCHER: Once = Once::new();

// The two facts as a small piece of script text, for example "{game:true,locked:false}". The wallpaper page reads it and decides what to do with the settings.
fn state_text() -> String {
    // Read both flags and write them as true / false words (JavaScript understands them).
    format!("{{game:{},locked:{}}}", GAME_ON.load(Ordering::Relaxed), LOCKED.load(Ordering::Relaxed))
}

// Tell the wallpaper page the newest facts. Does nothing when there is no wallpaper window.
fn push_state(app: &AppHandle) {
    // Only when the window exists.
    if let Some(window) = app.get_webview_window(LABEL) {
        // Run a line of script inside the page: call its __setState function (if the page already has it).
        let _ = window.eval(format!("window.__setState && window.__setState({});", state_text()));
    }
}

// gamemode.rs calls this whenever a game starts or closes. "on" = a game is running.
pub fn set_game(app: &AppHandle, on: bool) {
    // Remember it, and only when it really changed tell the page.
    if GAME_ON.swap(on, Ordering::Relaxed) != on {
        push_state(app);
    }
}

// Is the screen locked right now? Windows only lets us open the "input desktop" while the normal desktop is in front; on the lock screen (or the password prompt) opening it fails.
pub(crate) fn screen_is_locked() -> bool {
    // Talking to Windows, which Rust cannot check: "unsafe".
    unsafe {
        // Try to open the desktop that currently gets the keyboard.
        match OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_SWITCHDESKTOP) {
            // It opened: the normal desktop is in front. Close it again and say "not locked".
            Ok(desktop) => {
                let _ = CloseDesktop(desktop);
                false
            }
            // It was refused: the lock screen is in front.
            Err(_) => true,
        }
    }
}

// Start (once) a small thread that looks every 2 seconds whether the screen got locked or unlocked, and tells the wallpaper page when that changes. Looking costs almost nothing.
fn start_lock_watcher(app: &AppHandle) {
    // A copy of the app pointer for the thread to keep.
    let app = app.clone();
    // Only the first call starts the thread.
    WATCHER.call_once(move || {
        // Run on its own thread so nothing else waits for it.
        std::thread::spawn(move || loop {
            // Look now.
            let locked = screen_is_locked();
            // Only when it changed: remember it and tell the page.
            if LOCKED.swap(locked, Ordering::Relaxed) != locked {
                push_state(&app);
            }
            // Wait 2 seconds before the next look.
            std::thread::sleep(std::time::Duration::from_secs(2));
        });
    });
}

// Put the (already created) window INTO the desktop, directly under the icons. Returns a short error text when a step fails.
fn attach_behind_icons(window: &tauri::WebviewWindow) -> Result<(), String> {
    // The raw Windows handle of our wallpaper window.
    let tauri_hwnd = window.hwnd().map_err(|e| format!("no window handle: {e}"))?;
    // Tauri uses another version of the windows library, so copy the handle's number into our own handle type (same trick as keep_window_layered in main.rs).
    let hwnd = HWND(tauri_hwnd.0 as _);
    unsafe {
        // "Progman" is the desktop window. If it is missing, the desktop is not running (nothing we can do).
        let progman = FindWindowW(w!("Progman"), PCWSTR::null()).map_err(|e| format!("Progman not found: {e}"))?;
        // The message 0x052C asks the desktop to make its wallpaper layer (the same message the test script sent). We do not need the answer, so the result is ignored.
        let _ = SendMessageTimeoutW(progman, 0x052C, WPARAM(0xD), LPARAM(1), SMTO_NORMAL, 1000, None);
        // The window that holds the desktop icons (SHELLDLL_DefView). We sit directly under it.
        let icons = FindWindowExW(Some(progman), None, w!("SHELLDLL_DefView"), PCWSTR::null()).map_err(|e| format!("icon layer not inside Progman: {e}"))?;
        // Change the window's style: no title bar or border, a CHILD window (lives inside another window) and visible. 0x50000000 in the test = WS_CHILD + WS_VISIBLE.
        SetWindowLongPtrW(hwnd, GWL_STYLE, (WS_CHILD.0 | WS_VISIBLE.0) as isize);
        // Read the extra styles, then add "layered" (REQUIRED on this PC: without it nothing is drawn). Tauri may have changed the extra styles, so we add to them instead of replacing them.
        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style | WS_EX_LAYERED.0 as isize);
        // Fully solid (255 of 255): the video is not see-through. Best effort, so a failure is ignored.
        let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), 255, LWA_ALPHA);
        // Make the desktop the window's parent: from now on it lives inside the desktop.
        SetParent(hwnd, Some(progman)).map_err(|e| format!("SetParent failed: {e}"))?;
        // Place it directly UNDER the icon layer, from the screen's top-left corner, as big as the main screen (real dots, because our app counts in real dots), and show it without taking the keyboard focus.
        SetWindowPos(hwnd, Some(icons), 0, 0, GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN), SWP_NOACTIVATE | SWP_SHOWWINDOW).map_err(|e| format!("SetWindowPos failed: {e}"))?;
    }
    // Everything worked.
    Ok(())
}

// Start (or restart) the live wallpaper with the video file at "path".
pub fn start(app: &AppHandle, path: &str) -> Result<(), String> {
    // An old wallpaper window may still exist: close it first, so there is only ever one.
    stop(app);
    // The page (wallpaper.html) needs to know which file to play, and whether a game runs or the screen is locked right now. We hand both over as a small script that runs before the page starts. serde_json adds the quotes and escapes backslashes, so a Windows path stays valid.
    let script = format!("window.__WALLPAPER_PATH__ = {}; window.__WALLPAPER_STATE__ = {};", serde_json::to_string(path).map_err(|e| e.to_string())?, state_text());
    // Make sure the lock watcher runs (it is started only the first time).
    start_lock_watcher(app);
    // Build the window. It loads wallpaper.html (our third page).
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("wallpaper.html".into()))
        // The page reads the file path from the script above.
        .initialization_script(&script)
        // No title bar or border.
        .decorations(false)
        // No Windows shadow around it.
        .shadow(false)
        // Not in the taskbar.
        .skip_taskbar(true)
        // The user cannot drag its edges.
        .resizable(false)
        // It never takes the keyboard focus.
        .focused(false)
        // Hidden until it sits inside the desktop, so no flash on top of the other windows.
        .visible(false)
        // Create it for real (an error becomes a text).
        .build()
        .map_err(|e| format!("window not created: {e}"))?;
    // Move it into the desktop, behind the icons. If that fails, close the window again so nothing is left lying on top of the screen.
    if let Err(message) = attach_behind_icons(&window) {
        // Close it (we do not care if closing fails).
        let _ = window.destroy();
        // Pass the reason on.
        return Err(message);
    }
    // Done.
    Ok(())
}

// Stop the live wallpaper: close its window (the normal desktop picture shows again).
pub fn stop(app: &AppHandle) {
    // Only when the window exists.
    if let Some(window) = app.get_webview_window(LABEL) {
        // Remove it for good (we do not care if it fails).
        let _ = window.destroy();
    }
}

// The page calls this to start the live wallpaper. "async" matters: windows must not be built inside a plain command on Windows (the app would freeze), async commands are safe.
#[tauri::command]
pub async fn wallpaper_start(app: AppHandle, path: String) -> Result<(), String> {
    // Hand over to start() above.
    start(&app, &path)
}

// The page calls this to stop the live wallpaper.
#[tauri::command]
pub fn wallpaper_stop(app: AppHandle) {
    // Hand over to stop() above.
    stop(&app);
}

// One video of the library, as the page gets it.
#[derive(serde::Serialize)]
pub struct WallFile {
    // The file name without the folder (shown under the thumbnail).
    name: String,
    // The full path (handed back to wallpaper_start when the user picks it).
    path: String,
    // The size in bytes.
    size: u64,
}

// The page asks for the files inside a folder (not the folders inside it). kind "video" = endings the page's video player can play (mp4, m4v, webm, mov); kind "picture" = endings Windows accepts as a wallpaper (jpg, jpeg, png, bmp). An empty folder with kind "picture" means the Pictures\Wallpapers folder of this user (or Pictures when that one does not exist). The newest file comes first. "async" = it does not freeze the page while it reads.
#[tauri::command]
pub async fn wallpaper_list(folder: String, kind: String) -> Result<Vec<WallFile>, String> {
    // Is the page asking for pictures (otherwise: videos)?
    let pictures = kind == "picture";
    // The folder to read: the one the page gave, or (pictures only) the default one when none was given.
    let folder = if folder.trim().is_empty() && pictures {
        // The user's own Pictures folder (USERPROFILE is a Windows variable, for example C:\Users\name).
        let base = std::path::Path::new(&std::env::var("USERPROFILE").unwrap_or_default()).join("Pictures");
        // Prefer its "Wallpapers" folder when that exists.
        let wallpapers = base.join("Wallpapers");
        let chosen = if wallpapers.is_dir() { wallpapers } else { base };
        chosen.to_string_lossy().into_owned()
    } else {
        folder
    };
    // Read the folder; a folder that does not exist or cannot be read becomes a clear text for the page.
    let entries = std::fs::read_dir(&folder).map_err(|e| format!("Cannot read the folder: {e}"))?;
    // The answer, together with each file's last-change time (only used for sorting).
    let mut files: Vec<(std::time::SystemTime, WallFile)> = Vec::new();
    // Every entry in the folder ("flatten" drops the unreadable ones).
    for entry in entries.flatten() {
        // Where it is.
        let path = entry.path();
        // The ending in small letters ("MP4" and "mp4" are the same). A file without an ending is skipped.
        let Some(ending) = path.extension().map(|e| e.to_string_lossy().to_lowercase()) else { continue };
        // The endings that belong to the asked kind.
        let wanted: &[&str] = if pictures { &["jpg", "jpeg", "png", "bmp"] } else { &["mp4", "m4v", "webm", "mov"] };
        // Anything else is skipped.
        if !wanted.contains(&ending.as_str()) {
            continue;
        }
        // Its details (a file we cannot read the details of is skipped, and so are folders that are called like a video).
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        // Remember it with its last-change time.
        files.push((
            meta.modified().unwrap_or(std::time::UNIX_EPOCH),
            WallFile { name: entry.file_name().to_string_lossy().into_owned(), path: path.to_string_lossy().into_owned(), size: meta.len() },
        ));
    }
    // Newest first.
    files.sort_by(|a, b| b.0.cmp(&a.0));
    // Give the page only the file details.
    Ok(files.into_iter().map(|(_, file)| file).collect())
}

// The page asks to set a PICTURE as the normal Windows wallpaper (the way Lyra does it). The live video wallpaper is stopped first, because it would hide the picture.
#[tauri::command]
pub fn wallpaper_set_picture(app: AppHandle, path: String) -> Result<(), String> {
    // Only a file that really exists (the page only offers files from the list, but a file may have been deleted since).
    if !std::path::Path::new(&path).is_file() {
        return Err("That picture is gone.".to_string());
    }
    // Close the live wallpaper window, if there is one.
    stop(&app);
    // Windows wants the path as wide text that ends with a zero.
    let mut wide: Vec<u16> = path.encode_utf16().collect();
    wide.push(0);
    // Ask Windows to set the desktop wallpaper: SPI_SETDESKWALLPAPER, with the path. UPDATEINIFILE = remember it for the next start, SENDCHANGE = tell all programs now.
    unsafe {
        SystemParametersInfoW(SPI_SETDESKWALLPAPER, 0, Some(wide.as_mut_ptr() as *mut _), SPIF_UPDATEINIFILE | SPIF_SENDCHANGE).map_err(|e| format!("Windows refused the picture: {e}"))
    }
}
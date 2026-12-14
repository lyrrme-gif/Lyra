// record.rs: the Rust side of the Record tab. The tab itself talks to OBS Studio from the page (WebSocket), so Rust only does the things a web page cannot: look into the recordings folder, open a recording or show it in Explorer, open the folder, and start OBS when it is not running.

// Raw arguments for Explorer ("/select,path" must reach it unchanged).
use std::os::windows::process::CommandExt;
// Paths and folders.
use std::path::{Path, PathBuf};
// The Windows functions used to find the OBS window and minimize it: walk all windows, read who owns one and its title, is it visible, and change how it is shown.
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
// To read which program a window belongs to.
use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible, ShowWindow, SW_SHOWMINNOACTIVE};

// The Windows flag "start without showing a console window".
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
// The file endings we count as recordings (what OBS can save).
const VIDEO_ENDINGS: [&str; 7] = ["mkv", "mp4", "mov", "flv", "ts", "webm", "m4v"];
// Never send more than this many recordings to the page (the newest ones).
const LIST_MAX: usize = 40;

// One recording, as the page sees it.
#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Rec {
    // The file name with its ending ("2026-12-11 20-01-33.mkv").
    pub name: String,
    // Size in bytes.
    pub size: u64,
    // Last change, in seconds since 1970 (for "newest first" and the date text).
    pub mtime: u64,
}

// Is this file name a video we show? (Looks at the ending only, upper or lower case.)
fn is_video(name: &str) -> bool {
    // The part after the last dot, in small letters.
    match name.rsplit_once('.') {
        Some((_, ending)) => VIDEO_ENDINGS.contains(&ending.to_ascii_lowercase().as_str()),
        None => false,
    }
}

// Is this a plain file name (no folder parts)? The page must never be able to reach outside the recordings folder.
fn is_plain_name(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', ':'])
}

// Read the folder and give back the newest recordings first.
fn list_folder(folder: &Path) -> Result<Vec<Rec>, String> {
    // Read the folder; a missing folder is a clear message, not a crash.
    let entries = std::fs::read_dir(folder).map_err(|_| "That folder does not exist.".to_string())?;
    let mut out: Vec<Rec> = Vec::new();
    for entry in entries.flatten() {
        // Only files with a video ending.
        let name = entry.file_name().to_string_lossy().to_string();
        if !is_video(&name) {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        // The change time as plain seconds (0 if Windows does not say).
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        out.push(Rec { name, size: meta.len(), mtime });
    }
    // Newest first, then only the newest few.
    out.sort_by(|a, b| b.mtime.cmp(&a.mtime));
    out.truncate(LIST_MAX);
    Ok(out)
}

// The page asks for the recordings in a folder.
#[tauri::command]
pub fn record_list(folder: String) -> Result<Vec<Rec>, String> {
    list_folder(Path::new(&folder))
}

// The page asks to open a recording ("open") or show it in Explorer ("reveal").
#[tauri::command]
pub fn record_action(folder: String, name: String, action: String) -> Result<String, String> {
    // Only a plain file name inside the folder.
    if !is_plain_name(&name) {
        return Err("Not a recording.".to_string());
    }
    let path: PathBuf = Path::new(&folder).join(&name);
    if !path.is_file() {
        return Err("That file is gone.".to_string());
    }
    let text = path.to_string_lossy().to_string();
    if action == "reveal" {
        // Explorer with the file selected.
        std::process::Command::new("explorer")
            .raw_arg(format!("/select,\"{}\"", text))
            .spawn()
            .map(|_| "Shown in Explorer.".to_string())
            .map_err(|e| e.to_string())
    } else {
        // The normal video program.
        std::process::Command::new("explorer")
            .arg(&text)
            .spawn()
            .map(|_| "Opened.".to_string())
            .map_err(|e| e.to_string())
    }
}

// The page asks to open the recordings folder itself.
#[tauri::command]
pub fn record_open_folder(folder: String) -> Result<String, String> {
    if !Path::new(&folder).is_dir() {
        return Err("That folder does not exist.".to_string());
    }
    std::process::Command::new("explorer")
        .arg(&folder)
        .spawn()
        .map(|_| "Opened.".to_string())
        .map_err(|e| e.to_string())
}

// Where OBS usually lives. Looked up in the Program Files folders of this PC.
fn find_obs() -> Option<PathBuf> {
    // The two Program Files folders Windows tells programs about.
    let roots = [std::env::var("ProgramFiles").ok(), std::env::var("ProgramFiles(x86)").ok()];
    for root in roots.into_iter().flatten() {
        let exe = Path::new(&root).join("obs-studio").join("bin").join("64bit").join("obs64.exe");
        if exe.is_file() {
            return Some(exe);
        }
    }
    None
}

// The page asks to start OBS (it is not running). OBS must start inside its own folder, or it cannot find its files.
#[tauri::command]
pub fn record_launch_obs() -> Result<String, String> {
    let Some(exe) = find_obs() else {
        return Err("OBS Studio was not found in Program Files. Start it yourself.".to_string());
    };
    // The folder the program sits in.
    let dir = exe.parent().map(|p| p.to_path_buf()).unwrap_or_default();
    // Start it THROUGH "cmd /C start": cmd ends at once, so OBS is not a child of our app. This matters because "tauri dev" force-closes the app AND everything the app started on every rebuild, and OBS then reports that it did not shut down properly.
    // "" is the window title "start" expects, /D is the folder to start in, --minimize-to-tray asks OBS itself to start out of the way.
    std::process::Command::new("cmd")
        .args(["/C", "start", "", "/D"])
        .arg(dir)
        .arg(&exe)
        .arg("--minimize-to-tray")
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map_err(|e| e.to_string())?;
    // The window watcher is the second net, because OBS can bring its window back after it has loaded the scenes. A small thread does it and ends.
    std::thread::spawn(minimize_obs_window);
    Ok("Starting OBS (minimized)...".to_string())
}

// Does this window belong to a running obs64.exe? (We no longer know its process number, so we ask for the program's file name.)
unsafe fn is_obs_process(pid: u32) -> bool {
    // Ask for the smallest right that still lets us read the program's path.
    let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
        return false;
    };
    // Room for the path.
    let mut path = [0u16; 1024];
    let mut len = path.len() as u32;
    let found = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, windows::core::PWSTR(path.as_mut_ptr()), &mut len).is_ok();
    // Give the handle back.
    let _ = CloseHandle(process);
    found && String::from_utf16_lossy(&path[..len as usize]).to_lowercase().ends_with("\\obs64.exe")
}
// What the window walk below fills in: who we look for, and whether we already minimized it.
struct Hunt {
    // true once the OBS main window was found and minimized.
    done: bool,
}

// Called by Windows once for every window on the screen. Minimizes the OBS main window (owned by our OBS process, visible, title starts with "OBS") and tells Windows to go on looking.
unsafe extern "system" fn look_at_window(hwnd: HWND, lparam: LPARAM) -> windows::core::BOOL {
    // The Hunt we were given (a plain pointer travels inside the LPARAM number).
    let hunt = &mut *(lparam.0 as *mut Hunt);
    // Which process owns this window?
    let mut owner: u32 = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut owner));
    // Not OBS, or hidden: skip it.
    if !is_obs_process(owner) || !IsWindowVisible(hwnd).as_bool() {
        return true.into();
    }
    // Read the title.
    let mut title = [0u16; 256];
    let len = GetWindowTextW(hwnd, &mut title);
    let text = String::from_utf16_lossy(&title[..len.max(0) as usize]);
    // The main window is called "OBS 30.x ... - Profile: ... - Scenes: ...". Splash and dialogs have other titles and are left alone.
    if text.starts_with("OBS") && !text.contains("Crash") {
        // Minimize it without taking the focus away from what the person is doing, but only when it is not minimized already (so we do not poke a window that is fine).
        if !IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_SHOWMINNOACTIVE);
        }
        // Remember that the window exists (the watcher keeps looking for a while, see minimize_obs_window).
        hunt.done = true;
    }
    true.into()
}

// Wait for the OBS main window (up to 45 seconds) and minimize it. Checks every 150 ms, so the window is only seen for a blink. OBS can show its window AGAIN after it has loaded its scenes, so after the window was first seen we keep watching for 12 more seconds and minimize it again whenever it comes back.
fn minimize_obs_window() {
    let mut hunt = Hunt { done: false };
    // The moment the window was first seen (None = not seen yet).
    let mut first_seen: Option<std::time::Instant> = None;
    for _ in 0..300 {
        // Look at every window.
        unsafe {
            let _ = EnumWindows(Some(look_at_window), LPARAM(&mut hunt as *mut Hunt as isize));
        }
        // The window exists: note the time once; after 12 seconds the job is done.
        if hunt.done {
            let start = *first_seen.get_or_insert_with(std::time::Instant::now);
            if start.elapsed() > std::time::Duration::from_secs(12) {
                return;
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(150));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Video endings are found whatever the letter case; other files are not.
    #[test]
    fn video_endings() {
        assert!(is_video("a.mkv"));
        assert!(is_video("B.MP4"));
        assert!(!is_video("notes.txt"));
        assert!(!is_video("mkv"));
    }

    // Only plain names pass: nothing that could climb out of the folder.
    #[test]
    fn plain_names() {
        assert!(is_plain_name("2026-12-11 20-01-33.mkv"));
        assert!(!is_plain_name("..\\x.mkv"));
        assert!(!is_plain_name("a/b.mkv"));
        assert!(!is_plain_name("C:x.mkv"));
        assert!(!is_plain_name(""));
        assert!(!is_plain_name(".."));
    }

    // A temporary folder with two videos and a text file lists the videos, newest first.
    #[test]
    fn lists_only_videos() {
        let dir = std::env::temp_dir().join("islet_record_test");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.mkv"), b"12").unwrap();
        std::fs::write(dir.join("b.mp4"), b"123").unwrap();
        std::fs::write(dir.join("c.txt"), b"x").unwrap();
        let list = list_folder(&dir).unwrap();
        assert_eq!(list.len(), 2);
        assert!(list.iter().all(|r| r.name != "c.txt"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    // A folder that does not exist gives an error, not a crash.
    #[test]
    fn missing_folder() {
        assert!(list_folder(Path::new("C:\\no\\such\\folder\\here")).is_err());
    }
}

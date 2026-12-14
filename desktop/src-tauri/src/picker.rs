// picker.rs: helps the settings window CHOOSE things, so the user never types a path: the list of installed apps, and the Windows window that picks a file or a folder.

// Path = a file location.
use std::path::Path;
// The Windows pieces: the "who owns this window" handle, COM (needed for the pick window) and the pick window itself.
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
use windows::Win32::UI::Shell::{FileOpenDialog, IFileOpenDialog, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, SIGDN_FILESYSPATH};

// Look through one Start menu folder (and the folders inside it) and collect every app shortcut as (name, path).
fn collect(folder: &Path, apps: &mut Vec<(String, String)>) {
    // A folder that cannot be read is skipped.
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    // Every file and folder in it ("flatten" drops the unreadable ones).
    for entry in entries.flatten() {
        // Where it is.
        let path = entry.path();
        // A folder: look inside it too.
        if path.is_dir() {
            collect(&path, apps);
        // A shortcut (.lnk): that is an app of the Start menu.
        } else if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("lnk")) {
            // Its name is the file name without the ending.
            let name = path.file_stem().unwrap_or_default().to_string_lossy().into_owned();
            // Uninstallers are not apps anyone wants a button for.
            if !name.to_lowercase().contains("uninstall") {
                apps.push((name, path.to_string_lossy().into_owned()));
            }
        }
    }
}

// The installed apps (the Start menu shortcuts), sorted by name. "async" = it does not freeze the window while it reads.
#[tauri::command]
pub async fn list_apps() -> Vec<(String, String)> {
    // The answer.
    let mut apps = Vec::new();
    // The Start menu has two places: for everybody (ProgramData) and for this user (APPDATA).
    for variable in ["ProgramData", "APPDATA"] {
        if let Some(base) = std::env::var_os(variable) {
            collect(&Path::new(&base).join(r"Microsoft\Windows\Start Menu\Programs"), &mut apps);
        }
    }
    // Sort by name, ignoring capital letters.
    apps.sort_by_key(|(name, _)| name.to_lowercase());
    // The same name in both places is shown once.
    apps.dedup_by_key(|(name, _)| name.to_lowercase());
    apps
}

// Show the Windows pick window and wait for the answer. "owner" = the window it belongs to (0 = none). None = closed without choosing.
fn show_dialog(folder: bool, owner: isize) -> windows::core::Result<Option<String>> {
    // These are direct Windows calls, so "unsafe".
    unsafe {
        // Make the standard "Open" window.
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
        // Only real files and folders (things with a path); for a folder, switch it to folder mode.
        let mut options = dialog.GetOptions()? | FOS_FORCEFILESYSTEM;
        if folder {
            options |= FOS_PICKFOLDERS;
        }
        dialog.SetOptions(options)?;
        // Show it on top of its owner. An error here means the user pressed Cancel.
        if dialog.Show(Some(HWND(owner as *mut _))).is_err() {
            return Ok(None);
        }
        // The chosen thing, as a full path.
        let text = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
        let path = text.to_string().ok();
        // Windows made that text for us: give its memory back.
        CoTaskMemFree(Some(text.0 as *const _));
        Ok(path)
    }
}

// Let the user choose a folder (kind "folder") or a program / file (any other kind).
#[tauri::command]
pub async fn pick_path(window: tauri::WebviewWindow, kind: String) -> Result<Option<String>, String> {
    // The settings window becomes the owner, so the pick window opens in front of it.
    let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    // The pick window blocks until it is closed, so it gets a thread of its own.
    tauri::async_runtime::spawn_blocking(move || {
        // Start COM on this thread; remember whether that worked, to close it again.
        let com = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        let result = show_dialog(kind == "folder", owner).map_err(|e| e.to_string());
        if com.is_ok() {
            unsafe { CoUninitialize() };
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

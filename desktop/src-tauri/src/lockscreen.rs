// lockscreen.rs: change the Windows LOCK SCREEN picture (task 101, step 5a).
// Only a STILL picture is possible: Windows draws the lock screen itself, so no video, no clicks, no live lyrics there.
// Before the first change we save the picture that is there now (lockscreen-original.jpg in %APPDATA%\Islet) so the "restore" button can put it back.
// Known Windows limit: if the user had "Windows spotlight", restore sets that saved normal picture, not spotlight again.

// Folder paths.
use std::path::PathBuf;
// Base64 turns the picture text the page sends back into bytes.
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
// AtomicBool = a yes / no switch that is safe to flip from any thread (we use it to alternate between two file names).
use std::sync::atomic::{AtomicBool, Ordering};
// Once = a switch that lets the unlock watcher start only one time. Emitter = lets us send a message (an event) to the page.
use std::sync::Once;
use tauri::{AppHandle, Emitter};
// Interface = lets us turn one Windows object into another kind (cast).
use windows::core::{Interface, HSTRING};
// StorageFile = a file the way Windows' own picture functions want it. IStorageFile = its general kind.
use windows::Storage::{IStorageFile, StorageFile};
// DataReader = reads bytes out of a Windows stream.
use windows::Storage::Streams::DataReader;
// LockScreen = the Windows object that knows the lock screen picture.
use windows::System::UserProfile::LockScreen;

// Our folder: %APPDATA%\Islet (None = this PC has no AppData folder).
fn folder() -> Option<PathBuf> {
    // The user's AppData folder.
    let base = Some(std::ffi::OsString::from("D:\\Projects\\Lyra\\data"))?;
    // Our own folder inside it.
    Some(PathBuf::from(base).join("LyraIsland"))
}

// Where the saved original picture lives.
fn original_path() -> Option<PathBuf> {
    // Our folder plus the fixed file name.
    Some(folder()?.join("lockscreen-original.jpg"))
}

// Save the CURRENT lock screen picture once. An already saved file is never overwritten (else we would save our own picture as "the original").
fn save_original_once() -> Result<(), String> {
    // Where it goes.
    let target = original_path().ok_or("No AppData folder on this PC.")?;
    // Already saved: nothing to do.
    if target.is_file() {
        return Ok(());
    }
    // Make sure our folder exists.
    if let Some(dir) = target.parent() {
        // Create it (no error when it is already there).
        std::fs::create_dir_all(dir).map_err(|e| format!("Cannot make the folder: {e}"))?;
    }
    // Ask Windows for the picture that is the lock screen right now.
    let stream = LockScreen::GetImageStream().map_err(|e| format!("Cannot read the current lock screen: {e}"))?;
    // How many bytes the picture has.
    let size = stream.Size().map_err(|e| format!("Cannot get the picture size: {e}"))? as u32;
    // A reader that starts at the beginning of the stream.
    let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0).map_err(|e| format!("Cannot open the picture: {e}"))?).map_err(|e| format!("Cannot open the reader: {e}"))?;
    // Load all the bytes into the reader (wait until they are there).
    reader.LoadAsync(size).map_err(|e| format!("Cannot load the picture: {e}"))?.get().map_err(|e| format!("Cannot load the picture: {e}"))?;
    // A box of the right size for the bytes.
    let mut bytes = vec![0u8; size as usize];
    // Copy the bytes out of the reader.
    reader.ReadBytes(&mut bytes).map_err(|e| format!("Cannot copy the picture: {e}"))?;
    // An empty picture would be useless as a backup: stop.
    if bytes.is_empty() {
        return Err("The current lock screen picture is empty, nothing saved.".to_string());
    }
    // Write the file.
    std::fs::write(&target, &bytes).map_err(|e| format!("Cannot save the original: {e}"))
}

// Give Windows one picture file as the lock screen picture.
fn apply(path: &str) -> Result<(), String> {
    // The picture must really exist.
    if !std::path::Path::new(path).is_file() {
        return Err("That picture is gone.".to_string());
    }
    // Open it the Windows way (wait until Windows has it).
    let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(path)).map_err(|e| format!("Windows cannot open the picture: {e}"))?.get().map_err(|e| format!("Windows cannot open the picture: {e}"))?;
    // Turn it into the general file kind the lock screen function wants.
    let general: IStorageFile = file.cast().map_err(|e| format!("Picture type problem: {e}"))?;
    // Set it as the lock screen picture (wait until Windows is done).
    LockScreen::SetImageFileAsync(&general).map_err(|e| format!("Windows refused the lock screen picture: {e}"))?.get().map_err(|e| format!("Windows refused the lock screen picture: {e}"))
}

// The page asks: use this picture file as the lock screen picture. "async" so the waiting happens on a worker thread, not on the window thread.
#[tauri::command]
pub async fn lockscreen_set(path: String) -> Result<(), String> {
    // First keep the old picture (only the very first time). If that fails we stop, so the original is never lost.
    save_original_once()?;
    // Then change it.
    apply(&path)
}

// The page asks: put the old lock screen picture back. Returns an error text when we never changed it (nothing saved).
#[tauri::command]
pub async fn lockscreen_restore() -> Result<(), String> {
    // Where the saved picture should be.
    let saved = original_path().ok_or("No AppData folder on this PC.")?;
    // Nothing saved = we never changed the lock screen.
    if !saved.is_file() {
        return Err("No saved lock screen picture yet.".to_string());
    }
    // Set the saved picture.
    apply(&saved.to_string_lossy())
}

// The page asks: do we have a saved original (so the restore button makes sense)?
#[tauri::command]
pub fn lockscreen_has_original() -> bool {
    // True when the saved file exists.
    original_path().map(|p| p.is_file()).unwrap_or(false)
}

// Makes sure the unlock watcher thread starts only once, however often the page asks.
static UNLOCK_WATCHER: Once = Once::new();

// The page asks once at start: tell me when the screen gets UNLOCKED (for the small "Unlocked" pop-up on the island). A tiny thread looks every 2 seconds, which costs almost nothing.
#[tauri::command]
pub fn lockscreen_watch_unlock(app: AppHandle) {
    // Only the first call starts the thread.
    UNLOCK_WATCHER.call_once(move || {
        // Run on its own thread so nothing else waits for it.
        std::thread::spawn(move || {
            // What we saw the last time (the app starts on an unlocked desktop).
            let mut was_locked = false;
            loop {
                // Look now (same check the live wallpaper uses).
                let locked = crate::wallpaper::screen_is_locked();
                // Locked before and not any more = the user just unlocked: tell the page.
                if was_locked && !locked {
                    // The event carries nothing; the page only needs to know it happened.
                    let _ = app.emit("screen-unlocked", ());
                }
                // Remember for the next look.
                was_locked = locked;
                // Wait 2 seconds.
                std::thread::sleep(std::time::Duration::from_secs(2));
            }
        });
    });
}

// Which of the two art file names we used last (we alternate, so Windows never sees the same file name with new content and keeps showing its old copy).
static ART_B: AtomicBool = AtomicBool::new(false);

// The page sends a finished picture (a JPEG as a "data:image/jpeg;base64,..." text, drawn from the album cover) and asks: make this the lock screen picture.
#[tauri::command]
pub async fn lockscreen_set_art(data: String) -> Result<(), String> {
    // The picture bytes start after the first comma (before it comes the "data:...;base64" label).
    let encoded = data.split_once(',').map(|(_, rest)| rest).ok_or("The picture text is not a data address.")?;
    // Turn the text back into bytes.
    let bytes = STANDARD.decode(encoded.trim()).map_err(|e| format!("The picture text is broken: {e}"))?;
    // An empty picture is useless.
    if bytes.is_empty() {
        return Err("The picture is empty.".to_string());
    }
    // Our folder (it also holds the saved original).
    let dir = folder().ok_or("No AppData folder on this PC.")?;
    // Make sure it exists.
    std::fs::create_dir_all(&dir).map_err(|e| format!("Cannot make the folder: {e}"))?;
    // Keep the old lock screen picture first (only the very first time; if that fails we stop so the original is never lost).
    save_original_once()?;
    // Flip between name a and name b.
    let use_b = !ART_B.fetch_xor(true, Ordering::Relaxed);
    // The file for this picture.
    let file = dir.join(if use_b { "lockscreen-art-b.jpg" } else { "lockscreen-art-a.jpg" });
    // Write it.
    std::fs::write(&file, &bytes).map_err(|e| format!("Cannot save the picture: {e}"))?;
    // Give it to Windows as the lock screen picture.
    apply(&file.to_string_lossy())
}

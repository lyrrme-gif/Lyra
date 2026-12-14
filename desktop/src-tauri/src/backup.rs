// backup.rs: the BACKUP FILE of everything the page saves (settings, Home layout, to-dos, weather, clipboard folders ...).
// Why it exists (task 88): the page keeps its data in the browser storage of the window. That storage can be damaged or emptied (it happened on 2026-12-12 when the app was force-killed). So the page also hands a copy of its data to this file, and when it starts and finds its storage empty it asks for the copy back.
// The file lives in %APPDATA%\Islet: backup.json (the newest copy) and backup.prev.json (an older copy, refreshed at most once an hour, in case the newest one is ever bad). This file only stores and returns TEXT; the page decides what is in it.

// Paths and folders.
use std::path::PathBuf;
// How long ago a file was written.
use std::time::{Duration, SystemTime};

// The biggest backup text we accept (5 MB). Far more than the real data needs; it only stops a runaway page from filling the disk.
const MAX_BYTES: usize = 5 * 1024 * 1024;
// The older copy is only renewed when it is at least this old, so it really is "older" and not a twin of the newest one.
const PREV_MIN_AGE: Duration = Duration::from_secs(60 * 60);

// Our folder: %APPDATA%\Islet (None = this PC has no AppData folder).
fn folder() -> Option<PathBuf> {
    // The user's AppData folder.
    let base = Some(std::ffi::OsString::from("D:\\Projects\\Lyra\\data"))?;
    // Our own folder inside it.
    Some(PathBuf::from(base).join("LyraIsland"))
}

// Is this text a valid JSON text? (A half-written or cut-off file must never be given back as a backup.)
fn is_valid_json(text: &str) -> bool {
    // Try to read it as JSON; only the yes / no matters here.
    serde_json::from_str::<serde_json::Value>(text).is_ok()
}

// Read one backup file and give its text back only when it is valid JSON.
fn read_valid(path: &PathBuf) -> Option<String> {
    // Read the whole file as text (None when it is missing or unreadable).
    let text = std::fs::read_to_string(path).ok()?;
    // Valid JSON: hand it out. Otherwise nothing.
    if is_valid_json(&text) { Some(text) } else { None }
}

// The page asks for the backup (at start, only when its own storage looks empty). Gives the newest valid copy, else the older copy, else nothing.
#[tauri::command]
pub fn backup_load() -> Option<String> {
    // Our folder (nothing when there is none).
    let dir = folder()?;
    // The newest copy first, then the older one.
    read_valid(&dir.join("backup.json")).or_else(|| read_valid(&dir.join("backup.prev.json")))
}

// The page hands over a fresh copy of its data (a JSON text). Written safely: first into a temporary file, then renamed over the real one, so a crash in the middle can never leave half a file.
#[tauri::command]
pub fn backup_save(text: String) -> Result<(), String> {
    // Refuse nonsense: too big, or not JSON.
    if text.len() > MAX_BYTES || !is_valid_json(&text) {
        return Err("The backup text is too big or not valid.".to_string());
    }
    // Our folder.
    let dir = folder().ok_or_else(|| "No AppData folder.".to_string())?;
    // Make sure it exists.
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // The three file names.
    let main = dir.join("backup.json");
    let prev = dir.join("backup.prev.json");
    let temp = dir.join("backup.json.tmp");
    // Same text as already in the file: nothing to do (saves the disk).
    if std::fs::read_to_string(&main).ok().as_deref() == Some(text.as_str()) {
        return Ok(());
    }
    // Keep the old newest copy as the "older copy", but only when the older copy is missing or at least an hour old, and only when the old newest copy is itself valid.
    if read_valid(&main).is_some() {
        // How old the current older copy is (None = there is none).
        let prev_age = std::fs::metadata(&prev)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| SystemTime::now().duration_since(t).ok());
        // Missing or old enough: copy the current newest over it (a failed copy is not worth stopping for).
        if prev_age.map_or(true, |age| age >= PREV_MIN_AGE) {
            let _ = std::fs::copy(&main, &prev);
        }
    }
    // Write the new text into the temporary file.
    std::fs::write(&temp, text.as_bytes()).map_err(|e| e.to_string())?;
    // Swap it in (a rename replaces the old file in one step).
    std::fs::rename(&temp, &main).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    // Valid JSON passes, broken or cut-off text does not.
    #[test]
    fn json_check() {
        assert!(is_valid_json("{\"version\":1,\"keys\":{}}"));
        assert!(!is_valid_json("{\"version\":1,\"keys\":"));
        assert!(!is_valid_json(""));
    }

    // Saving and loading really work, a bad text is refused, and a damaged newest file falls back to the older copy. Uses a temporary folder as "AppData" (this is the only test that sets APPDATA).
    #[test]
    fn save_load_and_fallback() {
        // A fresh empty folder to pretend to be AppData.
        let temp = std::env::temp_dir().join(format!("islet-backup-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp);
        std::fs::create_dir_all(&temp).unwrap();
        std::env::set_var("APPDATA", &temp);
        // Nothing saved yet: nothing to load.
        assert_eq!(backup_load(), None);
        // A bad text is refused and nothing is written.
        assert!(backup_save("not json".to_string()).is_err());
        assert_eq!(backup_load(), None);
        // The first copy.
        backup_save("{\"v\":1}".to_string()).unwrap();
        assert_eq!(backup_load(), Some("{\"v\":1}".to_string()));
        // The second copy replaces the first as the newest; the first is kept as the older copy.
        backup_save("{\"v\":2}".to_string()).unwrap();
        assert_eq!(backup_load(), Some("{\"v\":2}".to_string()));
        // Damage the newest file (a cut-off text): the older copy is given back.
        std::fs::write(temp.join("LyraIsland").join("backup.json"), "{\"v\":").unwrap();
        assert_eq!(backup_load(), Some("{\"v\":1}".to_string()));
        // Tidy up.
        let _ = std::fs::remove_dir_all(&temp);
    }
}

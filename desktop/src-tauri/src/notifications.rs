// notifications.rs: tells the page when ANY app on this PC shows a Windows notification (a "toast"): Discord, WhatsApp, mail, the browser, reminders, calls ... Windows stores every toast it shows in a small database file; we read that file. It is EVENT DRIVEN: we watch the folder, and the moment Windows writes to the database we look for new toasts (a slow "heartbeat" check every 2 seconds is only a safety net). Nothing is ever written back, and old toasts are never replayed. Windows only.

// "HashMap" is a lookup table (key -> value). We use it to remember app names and to spot the same toast twice.
use std::collections::HashMap;
// "fs" is file work: copying, deleting and reading file information.
use std::fs;
// "Path" and "PathBuf" are file locations (PathBuf is one we own and can build up).
use std::path::{Path, PathBuf};
// "mpsc" is a pipe between threads: the file watcher puts a "something changed" note in, our loop takes it out. "RecvTimeoutError" is why waiting stopped.
use std::sync::mpsc::{self, RecvTimeoutError};
// "Duration" is a length of time, "Instant" is a point in time we can measure from, "SystemTime" is the clock time a file was changed.
use std::time::{Duration, Instant, SystemTime};
// notify: the file watcher. "Watcher" is what a watcher can do (watch a folder), "RecursiveMode" says whether sub-folders count too.
use notify::{RecursiveMode, Watcher};
// rusqlite: reads the SQLite database. "Value" is any value a database cell can hold, "OpenFlags" are the rules for opening (we open read-only).
use rusqlite::{types::Value, Connection, OpenFlags};
// "AppHandle" is a pointer to the running app, "Emitter" lets us send a message (an "event") to the pages.
use tauri::{AppHandle, Emitter};
// winreg: reads the Windows registry. The two "hives" are the current user's settings and the whole PC's settings; "RegKey" is one registry entry.
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
use winreg::RegKey;

// How many characters of the message text we keep.
const PREVIEW_MAX: usize = 140;
// The same toast seen twice inside this time is shown once.
const DEDUPE: Duration = Duration::from_secs(3);
// If no file change is reported for this long, we check the files ourselves once (the safety net).
const HEARTBEAT: Duration = Duration::from_secs(2);
// After a file change we wait this long, so Windows can finish writing before we read.
const DEBOUNCE: Duration = Duration::from_millis(100);

// Apps that can ring. For these (and only these) a text like "is calling" counts as a call, so a news app saying "calling for calm" is not mistaken for one.
const CALL_APPS: [&str; 12] = ["discord", "whatsapp", "telegram", "teams", "skype", "zoom", "yourphone", "phonelink", "signal", "viber", "messenger", "facetime"];
// Pieces of text that mean "someone is calling" (lower case).
const CALL_WORDS: [&str; 10] = ["is calling", "incoming call", "incoming voice call", "incoming video call", "missed call", "missed voice call", "missed video call", "calling you", "appel entrant", "appel manqu"];
// Pieces of an app id that mean "this app only makes reminders" (lower case).
const REMINDER_APPS: [&str; 4] = ["windows.alarms", "windowsalarms", "microsoft.todos", "todos"];

// What we send to the page for every new toast. "Serialize" lets Tauri turn it into JSON; "camelCase" makes the names appNameLike this on the page.
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct NotificationArrived {
    // The toast's number in Windows' database. Unique, and it only grows.
    id: i64,
    // A short key for the app: lower-case letters and digits only ("discord", "googlechrome").
    app: String,
    // The name to show for the app ("Discord").
    app_name: String,
    // The first line of the toast (for a chat this is usually the sender).
    title: String,
    // The rest of the text (the message). Can be empty.
    body: String,
    // "message", "call" or "reminder".
    kind: &'static str,
    // The app's own icon as a PNG data URL (see icon.rs), or nothing when Windows has none. The page then shows the app's first letter instead.
    icon: Option<String>,
    // When we saw it, in milliseconds since 1970. The page drops events that are too old.
    at: u64,
}

// One toast as it sits in the database.
struct Stored {
    // Its number.
    rowid: i64,
    // The id of the app that showed it (for example "com.squirrel.Discord.Discord").
    app_id: String,
    // Its content: a small piece of XML.
    payload: String,
}

// What we understand from one toast's XML.
struct Parsed {
    // First line.
    title: String,
    // The other lines, joined, cut to PREVIEW_MAX characters.
    body: String,
    // "message", "call" or "reminder".
    kind: &'static str,
}

// Lower-case letters and digits only. This is how app names are compared and how the app key is made ("Windows Security" becomes "windowssecurity").
fn norm(text: &str) -> String {
    // Keep only letters and digits, make them lower case.
    text.chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_lowercase()).collect()
}

// Keep the first "max" characters of a text (counting characters, not bytes, so letters like é or emoji are never cut in half).
fn cut(text: &str, max: usize) -> String {
    // Take the first "max" characters and put them into a new text.
    text.chars().take(max).collect()
}

// Turn a database cell into text. Windows stores the toast XML as text or as raw bytes, so both are handled.
fn decode(value: Value) -> String {
    // Pick the right way for the kind of cell.
    let text = match value {
        // Already text: use it.
        Value::Text(text) => text,
        // Raw bytes: read them as UTF-8 text (a broken byte becomes a replacement sign instead of an error).
        Value::Blob(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
        // Anything else (empty cell, number): no text.
        _ => String::new(),
    };
    // Remove a leading "byte order mark" (an invisible sign some files start with) and stray empty characters, then spaces around.
    text.trim_start_matches('\u{feff}').trim_matches('\0').trim().to_string()
}

// Make a readable name out of an app id: "Microsoft.WindowsStore_8wekyb3d8bbwe!App" becomes "Windows Store".
fn pretty(app_id: &str) -> String {
    // An id can look like "Package!AppName": keep what is before the "!".
    let before_bang = app_id.split('!').next().unwrap_or("");
    // Treat both kinds of slash the same, then keep the last piece (the file name of a program path).
    let unified = before_bang.replace('\\', "/");
    // The last piece after the final slash.
    let last = unified.rsplit('/').next().unwrap_or("");
    // Remove a trailing ".exe" (any case).
    let no_exe = if last.to_ascii_lowercase().ends_with(".exe") { &last[..last.len() - 4] } else { last };
    // Cut off the package suffix after "_" ("..._8wekyb3d8bbwe").
    let first = no_exe.split('_').next().unwrap_or("");
    // "Company.Product" ids: the product is the last part.
    let part = if first.contains('.') { first.rsplit('.').next().unwrap_or(first) } else { first };
    // Put a space where a small letter is followed by a capital that starts a word ("WindowsStore" becomes "Windows Store").
    let chars: Vec<char> = part.chars().collect();
    // The text we build.
    let mut spaced = String::new();
    // Walk through the letters one by one.
    for (index, current) in chars.iter().enumerate() {
        // Is there a small letter before, and a capital here followed by a small letter? Then a new word starts here.
        let starts_word = index > 0 && chars[index - 1].is_ascii_lowercase() && current.is_ascii_uppercase() && chars.get(index + 1).is_some_and(|next| next.is_ascii_lowercase());
        // Add the space first.
        if starts_word {
            spaced.push(' ');
        }
        // Then the letter itself.
        spaced.push(*current);
    }
    // Dashes become spaces and the edges are cleaned.
    let name = spaced.replace('-', " ").trim().to_string();
    // An empty name, or one that is only a long code (a GUID), is not readable: call it "App".
    // (We test the text BEFORE the dashes became spaces, because a GUID is made of hex digits and dashes.)
    let is_code = spaced.len() >= 8 && spaced.chars().all(|c| c.is_ascii_hexdigit() || c == '-' || c == '{' || c == '}');
    // Decide.
    if name.is_empty() || is_code {
        "App".to_string()
    } else {
        // Names are cut at 40 characters.
        cut(&name, 40)
    }
}

// The name an app registered for itself in Windows ("Discord"), or None when it did not register a readable one.
fn registered_name(app_id: &str) -> Option<String> {
    // Program paths are not registry names.
    if app_id.contains('\\') || app_id.contains('/') {
        return None;
    }
    // Where Windows keeps app names, inside the registry.
    let path = format!("Software\\Classes\\AppUserModelId\\{app_id}");
    // Look first in the user's settings, then in the PC's settings.
    for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        // Open the entry for this app (it may not exist).
        if let Ok(key) = RegKey::predef(hive).open_subkey(&path) {
            // Read its display name (it may not exist either).
            if let Ok(value) = key.get_value::<String, _>("DisplayName") {
                // Clean the edges.
                let value = value.trim().to_string();
                // A name that starts with "@" is a pointer to a resource file ("@{...ms-resource...}"), not a name.
                if !value.is_empty() && !value.starts_with('@') {
                    return Some(value);
                }
            }
        }
    }
    // Nothing usable found.
    None
}

// The name to show for an app. Looked up once per app, then remembered in "cache".
fn app_label(app_id: &str, cache: &mut HashMap<String, String>) -> String {
    // Already known: use it.
    if let Some(known) = cache.get(app_id) {
        return known.clone();
    }
    // Windows' own Settings app has only an internal name: give it the real one.
    if app_id.to_lowercase().contains("immersivecontrolpanel") {
        return "Settings".to_string();
    }
    // The registered name, or else a tidied version of the id.
    let name = cut(&registered_name(app_id).unwrap_or_else(|| pretty(app_id)), 40);
    // Do not let the table grow forever.
    if cache.len() > 300 {
        cache.clear();
    }
    // Remember it.
    cache.insert(app_id.to_string(), name.clone());
    // Done.
    name
}

// Read one toast's XML and say what it contains. None = ignore it (no text at all, or not readable).
fn parse_toast(app_id: &str, xml: &str) -> Option<Parsed> {
    // Read the XML. If it is broken, ignore the toast.
    let doc = roxmltree::Document::parse(xml).ok()?;
    // The toast's "scenario" says what kind it is ("incomingCall", "reminder", "alarm" ...). Lower case so comparing is easy.
    let scenario = doc.root_element().attribute("scenario").unwrap_or("").to_ascii_lowercase();
    // The lines of text, in order.
    let mut lines: Vec<String> = Vec::new();
    // Look at every element called "text".
    for node in doc.descendants().filter(|node| node.is_element() && node.tag_name().name() == "text") {
        // The line marked "attribution" is only a small credit line ("via Chrome"), not the message.
        if node.attribute("placement").unwrap_or("").eq_ignore_ascii_case("attribution") {
            continue;
        }
        // Collapse all runs of spaces and line breaks into single spaces.
        let line = node.text().unwrap_or("").split_whitespace().collect::<Vec<_>>().join(" ");
        // Keep only lines that have something in them.
        if !line.is_empty() {
            lines.push(line);
        }
    }
    // No text at all: nothing to show.
    if lines.is_empty() {
        return None;
    }
    // The first line is the title (the sender in a chat); the rest is the message.
    let title = lines[0].clone();
    // All other lines joined with a space, cut short.
    let body = cut(&lines[1..].join(" "), PREVIEW_MAX);
    // The app id in lower case, for the checks below.
    let id = app_id.to_ascii_lowercase();
    // Is it a call? Either the toast says so itself, or it comes from an app that can ring and the text sounds like a call.
    let text = format!("{title} {body}").to_ascii_lowercase();
    let is_call = scenario == "incomingcall" || (CALL_APPS.iter().any(|app| id.contains(app)) && CALL_WORDS.iter().any(|word| text.contains(word)));
    // Is it a reminder? Either the toast says so, or it comes from a reminder app.
    let is_reminder = scenario == "reminder" || scenario == "alarm" || REMINDER_APPS.iter().any(|app| id.contains(app));
    // A call wins over a reminder; everything else is a plain message.
    let kind = if is_call { "call" } else if is_reminder { "reminder" } else { "message" };
    // Done.
    Some(Parsed { title: cut(&title, PREVIEW_MAX), body, kind })
}

// The folder where Windows keeps the notification database.
fn db_dir() -> Option<PathBuf> {
    // "LOCALAPPDATA" is the user's private app data folder (for example C:\Users\Name\AppData\Local).
    let base = std::env::var_os("LOCALAPPDATA")?;
    // Walk down into the folder Windows uses.
    Some(PathBuf::from(base).join("Microsoft").join("Windows").join("Notifications"))
}

// A short fingerprint of the database files (when they changed last, how big they are). If it is the same as before, nothing new was written.
fn signature(dir: &Path) -> Vec<Option<(SystemTime, u64)>> {
    // The database and its "write-ahead log" (where Windows writes new toasts first).
    ["wpndatabase.db", "wpndatabase.db-wal"]
        .iter()
        // For each file: its change time and size, or None if we cannot read them.
        .map(|name| fs::metadata(dir.join(name)).ok().and_then(|meta| Some((meta.modified().ok()?, meta.len()))))
        // Put the answers in a list.
        .collect()
}

// Copy the database (and its two helper files) into a private folder, read the toasts newer than "after", and delete the copy again. Windows keeps the real files open, so we never open them directly. Returns the new toasts and the highest toast number in the database.
fn read_now(dir: &Path, tmp: &Path, after: i64) -> Result<(Vec<Stored>, i64), String> {
    // The three files: the database, its log, and its shared-memory index.
    for suffix in ["", "-wal", "-shm"] {
        // Where the file is, and where its copy goes.
        let from = dir.join(format!("wpndatabase.db{suffix}"));
        let to = tmp.join(format!("wpndatabase.db{suffix}"));
        // If the file exists, copy it; if it does not, make sure no old copy is left behind.
        if from.exists() {
            fs::copy(&from, &to).map_err(|error| format!("could not copy {}: {error}", from.display()))?;
        } else {
            let _ = fs::remove_file(&to);
        }
    }
    // The copy of the main database file.
    let copy = tmp.join("wpndatabase.db");
    // Do the reading in a block, so the database is closed again before we delete the files.
    let result = (|| -> rusqlite::Result<(Vec<Stored>, i64)> {
        // Open the copy read-only (it can never be changed).
        let connection = Connection::open_with_flags(&copy, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        // The highest toast number stored.
        let top: i64 = connection.query_row("SELECT COALESCE(MAX(rowid), 0) FROM Notification", [], |row| row.get(0))?;
        // The question we ask: every toast newer than "after", with the id of the app that showed it.
        let mut statement = connection.prepare("SELECT n.rowid, h.PrimaryId, n.Payload FROM Notification n LEFT JOIN NotificationHandler h ON h.RecordId = n.HandlerId WHERE n.Type = 'toast' AND n.rowid > ?1 ORDER BY n.rowid")?;
        // Turn every answer row into a "Stored".
        let rows = statement
            .query_map([after], |row| {
                // Column 0: the toast number.
                let rowid: i64 = row.get(0)?;
                // Column 1: the app id (can be empty).
                let app_id: Option<String> = row.get(1)?;
                // Column 2: the XML (text or bytes).
                let payload: Value = row.get(2)?;
                // Put them together.
                Ok(Stored { rowid, app_id: app_id.unwrap_or_default(), payload: decode(payload) })
            })?
            // Collect all rows (stop with the error if one is broken).
            .collect::<rusqlite::Result<Vec<Stored>>>()?;
        // Give back the toasts and the top number.
        Ok((rows, top))
    })();
    // Delete the copies: they contain the user's notification text, so they must not stay on disk.
    for suffix in ["", "-wal", "-shm"] {
        let _ = fs::remove_file(tmp.join(format!("wpndatabase.db{suffix}")));
    }
    // Turn a database error into plain text.
    result.map_err(|error| error.to_string())
}

// The current time in milliseconds since 1970 (0 if the clock is somehow before 1970).
fn now_ms() -> u64 {
    // Time since 1970, in milliseconds.
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|time| time.as_millis() as u64).unwrap_or(0)
}

// Watch the database for ever. It only returns (with the reason) when something goes wrong for good.
fn run(handle: &AppHandle) -> Result<(), String> {
    // Where the database lives.
    let dir = db_dir().ok_or("LOCALAPPDATA is not set")?;
    // No database means Windows never stored a toast on this PC: nothing to watch.
    if !dir.join("wpndatabase.db").exists() {
        return Err(format!("notification database not found in {}", dir.display()));
    }
    // A private folder for the temporary copies.
    let tmp = std::env::temp_dir().join("islet-wpn");
    // Make sure it exists.
    fs::create_dir_all(&tmp).map_err(|error| format!("could not create {}: {error}", tmp.display()))?;
    // The pipe: the file watcher sends "something changed", the loop below receives it.
    let (sender, receiver) = mpsc::channel::<()>();
    // The file watcher. Windows tells it about every change in the folder.
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        // Only look at real reports (not errors).
        if let Ok(event) = result {
            // Is one of the changed files the database or one of its helper files?
            let ours = event.paths.iter().any(|path| path.file_name().and_then(|name| name.to_str()).is_some_and(|name| name.starts_with("wpndatabase.db")));
            // If so, leave a note in the pipe (we do not care if nobody listens any more).
            if ours {
                let _ = sender.send(());
            }
        }
    })
    .map_err(|error| error.to_string())?;
    // Start watching the folder (not its sub-folders).
    watcher.watch(&dir, RecursiveMode::NonRecursive).map_err(|error| error.to_string())?;
    // The first read only takes a BASELINE: it remembers the newest toast number, so toasts that were already there are never shown.
    let (_old, top) = read_now(&dir, &tmp, 0)?;
    // The newest toast number we have dealt with.
    let mut last_seen = top;
    // The fingerprint of the files at that moment.
    let mut last_signature = signature(&dir);
    // App names we already looked up.
    let mut labels: HashMap<String, String> = HashMap::new();
    // App icons we already looked up (None = Windows has no icon for that app). One lookup per app, then it is remembered.
    let mut icons: HashMap<String, Option<String>> = HashMap::new();
    // The shell's icon functions need COM on this thread, so start it once here.
    crate::icon::init_com();
    // Toasts we showed a moment ago (to catch the same toast arriving twice).
    let mut recent: HashMap<(String, String, String), Instant> = HashMap::new();
    // From now on: wait, read, report, wait ...
    loop {
        // Wait for a note from the file watcher; if none comes in 2 seconds, wake up anyway (the safety net).
        let by_event = match receiver.recv_timeout(HEARTBEAT) {
            // A file changed.
            Ok(()) => true,
            // Nothing happened for 2 seconds.
            Err(RecvTimeoutError::Timeout) => false,
            // The watcher is gone: we cannot go on.
            Err(RecvTimeoutError::Disconnected) => return Err("the file watcher stopped".to_string()),
        };
        if by_event {
            // Give Windows a moment to finish writing, then throw away the extra notes that piled up meanwhile (one read covers them all).
            std::thread::sleep(DEBOUNCE);
            while receiver.try_recv().is_ok() {}
        } else if signature(&dir) == last_signature {
            // Safety-net wake-up and the files did not change: go back to waiting.
            continue;
        }
        // Remember the fingerprint BEFORE reading, so a write that happens during the read still counts next time.
        last_signature = signature(&dir);
        // Read the new toasts.
        let (rows, top) = match read_now(&dir, &tmp, last_seen) {
            Ok(answer) => answer,
            // A failed read is not the end: Windows may have been writing at that moment. Try again at the next change.
            Err(error) => {
                eprintln!("notifications: read failed: {error}");
                continue;
            }
        };
        // Forget toasts we showed more than a few seconds ago.
        recent.retain(|_, shown| shown.elapsed() < DEDUPE);
        // Go through the new toasts, oldest first.
        for row in rows {
            // Ignore toasts of this program itself.
            if row.app_id.to_ascii_lowercase().contains("islet") {
                continue;
            }
            // Understand the XML; skip toasts without text.
            let Some(parsed) = parse_toast(&row.app_id, &row.payload) else { continue };
            // The name of the app.
            let app_name = if row.app_id.is_empty() { "Windows".to_string() } else { app_label(&row.app_id, &mut labels) };
            // The short key of the app ("app" if the name has no letters at all).
            let key = norm(&app_name);
            let app = if key.is_empty() { "app".to_string() } else { key };
            // The same app, title and text again within 3 seconds: skip it.
            if recent.insert((app.clone(), parsed.title.clone(), parsed.body.clone()), Instant::now()).is_some() {
                continue;
            }
            // Do not let the icon table grow forever (each icon is a few kilobytes of text).
            if icons.len() > 100 {
                icons.clear();
            }
            // The app's icon: looked up once per app (it can take a few milliseconds), then taken from the table. An empty app id (a Windows system toast) has none.
            let icon = if row.app_id.is_empty() { None } else { icons.entry(row.app_id.clone()).or_insert_with(|| crate::icon::icon_data_url(&row.app_id)).clone() };
            // Tell the page. "let _ =" means: we do not care if sending fails.
            let _ = handle.emit("notification-arrived", NotificationArrived { id: row.rowid, app, app_name, title: parsed.title, body: parsed.body, kind: parsed.kind, icon, at: now_ms() });
        }
        // Everything up to the top number is dealt with. If the top number went DOWN (a toast was dismissed or expired), this also quietly resets the baseline, so old toasts never replay.
        last_seen = top;
    }
}

// Start watching notifications. main.rs calls this once at start. It runs on its own thread, so the island never waits for it.
pub fn start(handle: AppHandle) {
    // A background thread: a second worker that runs next to the window.
    std::thread::spawn(move || {
        // Watch for ever. If it stops, write the reason in the console: the island just never shows a notification.
        if let Err(error) = run(&handle) {
            // The message appears in the console while developing.
            eprintln!("notifications watch stopped: {error}");
        }
    });
}

// Tests. Run them with: cargo test (in the src-tauri folder).
#[cfg(test)]
mod tests {
    // Use everything from above.
    use super::*;

    // A chat toast: the first line is the sender, the second the message, the "attribution" line is ignored.
    #[test]
    fn chat_toast() {
        // A small toast XML like Windows stores it.
        let xml = r#"<toast launch="x"><visual><binding template="ToastGeneric"><text>Mira</text><text>Are we still on for tonight?</text><text placement="attribution">via Discord</text></binding></visual></toast>"#;
        // Parse it as a Discord toast.
        let parsed = parse_toast("com.squirrel.Discord.Discord", xml).expect("should parse");
        // Check the three parts.
        assert_eq!(parsed.title, "Mira");
        assert_eq!(parsed.body, "Are we still on for tonight?");
        assert_eq!(parsed.kind, "message");
    }

    // A toast that says it is an incoming call.
    #[test]
    fn call_toast() {
        // The scenario attribute marks it.
        let xml = r#"<toast scenario="incomingCall"><visual><binding template="ToastGeneric"><text>Mira</text><text>Incoming call</text></binding></visual></toast>"#;
        // Any app id works, because the toast says it itself.
        assert_eq!(parse_toast("some.app", xml).unwrap().kind, "call");
    }

    // The text "is calling" counts as a call only for apps that can ring.
    #[test]
    fn call_words_only_for_call_apps() {
        // The same XML for both.
        let xml = r#"<toast><visual><binding template="ToastGeneric"><text>Mira is calling</text></binding></visual></toast>"#;
        // WhatsApp can ring: a call.
        assert_eq!(parse_toast("5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App", xml).unwrap().kind, "call");
        // A news app cannot: a plain message.
        assert_eq!(parse_toast("com.news.app", xml).unwrap().kind, "message");
    }

    // Reminders.
    #[test]
    fn reminder_toast() {
        // By scenario.
        let xml = r#"<toast scenario="reminder"><visual><binding template="ToastGeneric"><text>Stand up</text></binding></visual></toast>"#;
        assert_eq!(parse_toast("some.app", xml).unwrap().kind, "reminder");
        // By app.
        let plain = r#"<toast><visual><binding template="ToastGeneric"><text>Buy milk</text></binding></visual></toast>"#;
        assert_eq!(parse_toast("Microsoft.Todos_8wekyb3d8bbwe!App", plain).unwrap().kind, "reminder");
    }

    // A toast without any text, and broken XML, are ignored.
    #[test]
    fn empty_and_broken_toasts() {
        // No text elements.
        assert!(parse_toast("some.app", r#"<toast><visual><binding template="ToastGeneric"></binding></visual></toast>"#).is_none());
        // Not XML.
        assert!(parse_toast("some.app", "not xml at all").is_none());
    }

    // Readable names from app ids.
    #[test]
    fn pretty_names() {
        assert_eq!(pretty("Microsoft.WindowsStore_8wekyb3d8bbwe!App"), "Windows Store");
        assert_eq!(pretty("C:\\Program Files\\Foo\\bar.exe"), "bar");
        assert_eq!(pretty("{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}"), "App");
    }

    // Reads the REAL database of this PC and prints what we make of the last toasts (app, kind, title length only, never the text). Run it with: cargo test dump_real_database -- --ignored --nocapture
    #[test]
    #[ignore]
    fn dump_real_database() {
        // The real folder and a private temp folder.
        let dir = db_dir().expect("no LOCALAPPDATA");
        let tmp = std::env::temp_dir().join("islet-wpn-test");
        fs::create_dir_all(&tmp).unwrap();
        // Everything stored.
        let (rows, top) = read_now(&dir, &tmp, 0).expect("could not read the database");
        // How many toasts and the newest number.
        println!("{} toast(s) stored, newest rowid {top}", rows.len());
        // The app names we looked up.
        let mut labels = HashMap::new();
        // The last 15, newest last.
        for row in rows.iter().rev().take(15).rev() {
            // What we make of it.
            match parse_toast(&row.app_id, &row.payload) {
                Some(parsed) => println!("#{} app={} name={:?} kind={} title_len={} body_len={}", row.rowid, row.app_id, app_label(&row.app_id, &mut labels), parsed.kind, parsed.title.chars().count(), parsed.body.chars().count()),
                None => println!("#{} app={} (ignored)", row.rowid, row.app_id),
            }
        }
        // Clean up the test folder.
        let _ = fs::remove_dir_all(&tmp);
    }
}

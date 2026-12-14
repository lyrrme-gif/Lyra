// shazam.rs: the SHAZAM WIDGET's engine. The page presses "listen"; we record what the PC is playing (shazam_capture.rs), make its fingerprint (shazam_sig.rs), ask Shazam's own web service what song it is, and send the answer to the page.
// The page talks to us with four commands (shazam_listen, shazam_history, shazam_clear, shazam_open) and hears two events: "shazam-state" ("listening" while we record, "thinking" while we wait for Shazam, "idle" at the end) and "shazam-result" (the song, or the reason there was none).
// Songs that were found are kept in a short history file, so the widget can show them again after a restart. No key and no account is needed: this is the same public address the Shazam phone app and Lyra's engine (ShazamIO) use.

// Bring in the fingerprint maker.
use crate::shazam_sig::{make_signature, to_uri, Signature};
// A switch that says "we are already listening", so a second press does nothing while the first is running.
use std::sync::atomic::{AtomicBool, Ordering};
// A lock around the history (several threads may touch it) and a place that is filled only once.
use std::sync::{Mutex, OnceLock};
// Time: the clock for time stamps, and a length of time for the web timeout.
use std::time::{Duration, SystemTime, UNIX_EPOCH};
// serde turns our small boxes into JSON for the page and back for the history file.
use serde::{Deserialize, Serialize};
// serde_json's "Value" is any JSON; "json!" builds one.
use serde_json::{json, Value};
// "AppHandle" points at the running app and "Emitter" sends events to the page.
use tauri::{AppHandle, Emitter};

// How many found songs the history keeps (the newest first).
const HISTORY_MAX: usize = 20;
// How long we wait for Shazam's answer before giving up, in seconds.
const WEB_TIMEOUT_S: u64 = 20;
// Shazam only answers an app it knows; this is the kind of user-agent text an Android phone sends.
const USER_AGENT: &str = "Dalvik/2.1.0 (Linux; U; Android 9; SM-G960F Build/PPR1.180610.011)";

// One song, as the page shows it. Also the shape of the history file.
#[derive(Clone, Serialize, Deserialize, Default)]
pub struct Track {
    // Did we find a song? (false = "message" tells why not.)
    pub ok: bool,
    // The song's name.
    pub title: String,
    // The artist's name.
    pub artist: String,
    // The album name (can be empty).
    pub album: String,
    // The address of the cover picture (can be empty).
    pub cover: String,
    // A Spotify link: the song itself when Shazam gave one, else a search for it.
    pub spotify: String,
    // A YouTube search for the song.
    pub youtube: String,
    // When it was found, in milliseconds since 1970.
    pub ts: u64,
    // The reason when nothing was found (empty when ok).
    pub message: String,
}

// True while a listening round is running.
static BUSY: AtomicBool = AtomicBool::new(false);
// The history in memory (loaded from the file the first time it is needed).
static HISTORY: OnceLock<Mutex<Vec<Track>>> = OnceLock::new();

// ---------------------------------------------------------------- small helpers

// The time now in milliseconds since 1970.
fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

// Make text safe inside a web address: letters and digits stay, everything else becomes %XX (a space becomes %20).
fn url_encode(text: &str) -> String {
    let mut out = String::new();
    for byte in text.bytes() {
        // Letters, digits and four harmless signs stay as they are.
        if byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{:02X}", byte));
        }
    }
    out
}

// A random-looking id like the ones Shazam's address contains. We do not need real randomness, only "different every time": the clock's nanoseconds, stirred by a small shuffle (xorshift), written as 8-4-4-4-12 hex digits.
fn uuid() -> String {
    // A different starting number each call (the clock in nanoseconds, mixed with a counter).
    static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let mut state = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(1) ^ COUNTER.fetch_add(0x9E37_79B9_7F4A_7C15, Ordering::Relaxed);
    // 16 random bytes.
    let mut bytes = [0u8; 16];
    for byte in bytes.iter_mut() {
        // The shuffle: three shifts and xors give a number that jumps around.
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        *byte = (state >> 24) as u8;
    }
    // Mark it as a "version 4" id (the 13th digit is 4, the 17th is 8 to b).
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    // Write it as text with dashes.
    let hex: Vec<String> = bytes.iter().map(|b| format!("{:02x}", b)).collect();
    format!("{}-{}-{}-{}-{}", hex[0..4].concat(), hex[4..6].concat(), hex[6..8].concat(), hex[8..10].concat(), hex[10..16].concat())
}

// The first text anywhere inside a JSON value for which "wanted" says yes (looks through objects and lists, deeply).
fn find_text(value: &Value, wanted: &dyn Fn(&str) -> bool) -> Option<String> {
    match value {
        // A text: is it the one?
        Value::String(text) => wanted(text).then(|| text.clone()),
        // A list: try each item.
        Value::Array(items) => items.iter().find_map(|item| find_text(item, wanted)),
        // An object: try each field.
        Value::Object(map) => map.values().find_map(|item| find_text(item, wanted)),
        // Numbers and so on are never the answer.
        _ => None,
    }
}

// ---------------------------------------------------------------- asking Shazam

// Send the signature to Shazam and give back its answer as JSON, or a short reason in words.
fn ask_shazam(signature: &Signature) -> Result<Value, String> {
    // The time in milliseconds, written the way Shazam's app writes it (a 32-bit number).
    let stamp = now_ms() as u32;
    // The message body: a made-up place (Shazam wants one), the signature, and the time.
    let body = json!({
        "geolocation": { "altitude": 300, "latitude": 45, "longitude": 2 },
        "signature": {
            // How many milliseconds of sound the signature covers.
            "samplems": (signature.samples as f32 / 16000.0 * 1000.0) as u32,
            "timestamp": stamp,
            "uri": to_uri(signature),
        },
        "timestamp": stamp,
        "timezone": "Europe/Paris",
    });
    // The address: two made-up ids at the end, a new pair for every question.
    let url = format!("https://amp.shazam.com/discovery/v5/en/US/android/-/tag/{}/{}", uuid().to_uppercase(), uuid());
    // A web client that gives up after a while.
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(WEB_TIMEOUT_S)).build();
    // Try up to three times (the service sometimes answers with a short error and works a moment later).
    let mut last = String::from("no answer");
    for attempt in 0..3 {
        // A short pause before the 2nd and 3rd try.
        if attempt > 0 {
            std::thread::sleep(Duration::from_secs(2));
        }
        // The question.
        let sent = agent
            .post(&url)
            .query("sync", "true")
            .query("webv3", "true")
            .query("sampling", "true")
            .query("connected", "")
            .query("shazamapiversion", "v3")
            .query("sharehub", "true")
            .query("video", "v3")
            .set("User-Agent", USER_AGENT)
            .set("Content-Language", "en_US")
            .set("Content-Type", "application/json")
            .send_string(&body.to_string());
        // The answer.
        match sent {
            // A good answer: read it as JSON.
            Ok(response) => {
                let text = response.into_string().map_err(|e| e.to_string())?;
                return serde_json::from_str(&text).map_err(|e| format!("unreadable answer: {e}"));
            }
            // 429 = "too many questions": asking again straight away only makes it worse, so stop here and say it in words.
            Err(ureq::Error::Status(429, _)) => return Err("Shazam is busy (too many tries). Wait a minute and listen again.".to_string()),
            // Shazam answered with another error code: remember it and try again.
            Err(ureq::Error::Status(code, _)) => last = format!("HTTP {code}"),
            // No connection at all (no internet, timeout): remember it and try again.
            Err(other) => last = other.to_string(),
        }
    }
    // All three tries failed.
    Err(last)
}

// Pick the song out of Shazam's answer. None = Shazam knows no such song.
fn read_answer(answer: &Value) -> Option<Track> {
    // "matches" lists what was found; an empty list = nothing.
    if answer.get("matches").and_then(Value::as_array).map_or(true, |list| list.is_empty()) {
        return None;
    }
    // The song itself.
    let track = answer.get("track")?;
    // A text field of the song (empty when missing).
    let field = |name: &str| track.get(name).and_then(Value::as_str).unwrap_or("").trim().to_string();
    // The name and the artist ("subtitle" is the artist in Shazam's words).
    let title = field("title");
    let artist = field("subtitle");
    // Neither: not a real answer.
    if title.is_empty() && artist.is_empty() {
        return None;
    }
    // The cover: the big picture when there is one.
    let images = track.get("images");
    let cover = ["coverarthq", "coverart"].iter().find_map(|key| images.and_then(|i| i.get(*key)).and_then(Value::as_str)).unwrap_or("").to_string();
    // The album: a line called "Album" in the song's information sections.
    let album = track
        .get("sections")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|section| section.get("metadata").and_then(Value::as_array))
        .flatten()
        .find(|meta| meta.get("title").and_then(Value::as_str).map_or(false, |t| t.eq_ignore_ascii_case("album")))
        .and_then(|meta| meta.get("text").and_then(Value::as_str))
        .unwrap_or("")
        .to_string();
    // The Spotify link: the first one hidden anywhere in the answer ("spotify:track:ID" becomes a web link), else a search.
    let search = url_encode(&format!("{title} {artist}"));
    let spotify = match find_text(track, &|s| s.starts_with("https://open.spotify.com/") || s.starts_with("spotify:track:")) {
        Some(link) if link.starts_with("spotify:track:") => format!("https://open.spotify.com/track/{}", link.rsplit(':').next().unwrap_or("")),
        Some(link) => link,
        None => format!("https://open.spotify.com/search/{search}"),
    };
    // Done.
    Some(Track { ok: true, title, artist, album, cover, spotify, youtube: format!("https://www.youtube.com/results?search_query={search}"), ts: now_ms(), message: String::new() })
}

// Look the album cover up on Apple's public music search (no key needed) by title and artist. Returns a big picture address, or an empty text when nothing fits or there is no internet. Used for songs whose source gave no cover (the media-session shortcut) and as a second chance when Shazam sent none.
fn find_cover(title: &str, artist: &str) -> String {
    // Nothing to search for.
    if title.trim().is_empty() {
        return String::new();
    }
    // The search address: songs only, a few results.
    let url = format!("https://itunes.apple.com/search?media=music&entity=song&limit=8&term={}", url_encode(&format!("{title} {artist}")));
    // A short wait: the cover is a nice extra, never worth a long pause.
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(6)).build();
    // Ask and read the answer; any problem = no cover.
    let Ok(response) = agent.get(&url).call() else { return String::new() };
    let Ok(text) = response.into_string() else { return String::new() };
    let Ok(answer) = serde_json::from_str::<Value>(&text) else { return String::new() };
    let Some(results) = answer.get("results").and_then(Value::as_array) else { return String::new() };
    // The first artist's name, lower case, to find a result by the same artist (a song title alone can belong to many).
    let wanted = artist.split(|c| c == ',' || c == '&').next().unwrap_or("").trim().to_lowercase();
    // The picture of a result (a 100 px address; the same address with 600 gives a big one).
    let picture = |result: &Value| result.get("artworkUrl100").and_then(Value::as_str).map(|u| u.replace("100x100bb", "600x600bb")).unwrap_or_default();
    // Prefer a result whose artist matches; else the first one that has a picture.
    results
        .iter()
        .find(|r| !wanted.is_empty() && r.get("artistName").and_then(Value::as_str).map_or(false, |a| a.to_lowercase().contains(&wanted)) && !picture(r).is_empty())
        .or_else(|| results.iter().find(|r| !picture(r).is_empty()))
        .map(picture)
        .unwrap_or_default()
}

// Make the sound into a fingerprint, ask Shazam and turn the answer into a Track (ok = false with a message when there is no song).
pub fn recognise(sound: &[i16]) -> Track {
    // A "no song" Track with a reason.
    let failed = |message: &str| Track { ok: false, ts: now_ms(), message: message.to_string(), ..Default::default() };
    // The fingerprint.
    let signature = make_signature(sound);
    // No peaks at all = nothing that sounds like music (too quiet, or only silence).
    if signature.bands.iter().all(|band| band.is_empty()) {
        return failed("I could not hear any music. Play a song on this PC and try again.");
    }
    // Ask Shazam.
    match ask_shazam(&signature) {
        Ok(answer) => read_answer(&answer).unwrap_or_else(|| failed("No match. Try another part of the song.")),
        // The "too many tries" sentence is already a full message: show it as it is.
        Err(reason) if reason.starts_with("Shazam is busy") => failed(&reason),
        Err(reason) => failed(&format!("Could not reach Shazam ({reason}). Check the internet.")),
    }
}

// ---------------------------------------------------------------- the history file

// The history file: %APPDATA%\Islet\shazam_history.json (None = this PC has no AppData folder).
fn history_file() -> Option<std::path::PathBuf> {
    // The user's AppData folder.
    let base = Some(std::ffi::OsString::from("D:\\Projects\\Lyra\\data"))?;
    // Our own folder inside it (made if missing).
    let folder = std::path::PathBuf::from(base).join("LyraIsland");
    std::fs::create_dir_all(&folder).ok()?;
    // The file in it.
    Some(folder.join("shazam_history.json"))
}

// The history in memory; the first call reads the file.
fn history() -> &'static Mutex<Vec<Track>> {
    HISTORY.get_or_init(|| {
        // Read and decode the file; any problem = an empty history.
        let saved: Vec<Track> = history_file().and_then(|path| std::fs::read_to_string(path).ok()).and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default();
        Mutex::new(saved)
    })
}

// Write the history to its file (a failure is ignored: the history then only lives until the app closes).
fn save_history(list: &[Track]) {
    if let (Some(path), Ok(text)) = (history_file(), serde_json::to_string(list)) {
        let _ = std::fs::write(path, text);
    }
}

// Put a found song at the top of the history (the same song twice in a row is only kept once, with the newer time).
fn remember(track: &Track) {
    // Lock the list (a broken lock still gives us the list).
    let mut list = history().lock().unwrap_or_else(|e| e.into_inner());
    // The same song as the newest one: drop the older entry.
    if list.first().map_or(false, |first| first.title == track.title && first.artist == track.artist) {
        list.remove(0);
    }
    // The new one goes first.
    list.insert(0, track.clone());
    // Keep only the newest few.
    list.truncate(HISTORY_MAX);
    // Save.
    save_history(&list);
}

// ---------------------------------------------------------------- commands for the page

// Page -> Rust: find the song that plays. First ask Windows' media sessions (instant, no network); only when they know no song (or "force_audio" is true) listen to the PC's sound for "seconds" (5 to 12) and ask Shazam. Returns at once; the answer comes as events.
#[tauri::command]
pub fn shazam_listen(app: AppHandle, seconds: u32, force_audio: Option<bool>) {
    // Already running: ignore the press ("swap" sets the switch and tells us what it was).
    if BUSY.swap(true, Ordering::SeqCst) {
        return;
    }
    // Work on a thread of its own, so the page never waits.
    std::thread::spawn(move || {
        // The shortcut: a player that reports the song itself (skipped when the page insists on listening).
        let from_session = if force_audio.unwrap_or(false) { None } else { crate::media::playing_track() };
        // The result: either a Track or the reason the recording failed.
        let result = if let Some((title, artist, album)) = from_session {
            // Build the Track straight from the media session (no cover: the session's picture is too big for the history file).
            let search = url_encode(&format!("{title} {artist}"));
            Track { ok: true, spotify: format!("https://open.spotify.com/search/{search}"), youtube: format!("https://www.youtube.com/results?search_query={search}"), title, artist, album, ts: now_ms(), ..Default::default() }
        } else {
            // Tell the page we are recording.
            let _ = app.emit("shazam-state", "listening");
            // Record (5 to 12 seconds, whatever the page asked for).
            match crate::shazam_capture::record(seconds.clamp(5, 12)) {
                Ok(sound) => {
                    // Tell the page we are now waiting for Shazam.
                    let _ = app.emit("shazam-state", "thinking");
                    // Fingerprint + ask.
                    recognise(&sound)
                }
                Err(reason) => Track { ok: false, ts: now_ms(), message: reason, ..Default::default() },
            }
        };
        // A found song without a cover (media-session shortcut, or Shazam sent none): look the cover up.
        let mut result = result;
        if result.ok && result.cover.is_empty() {
            // The page shows "finding" while we look.
            let _ = app.emit("shazam-state", "thinking");
            result.cover = find_cover(&result.title, &result.artist);
        }
        // A found song goes into the history.
        if result.ok {
            remember(&result);
        }
        // Send the result, then say we are free again.
        let _ = app.emit("shazam-result", &result);
        let _ = app.emit("shazam-state", "idle");
        BUSY.store(false, Ordering::SeqCst);
    });
}

// True once the one-time cover backfill has started (so it runs only once per app start).
static BACKFILLED: AtomicBool = AtomicBool::new(false);

// Page -> Rust: the history, newest first. Songs saved without a cover get one in the background (once per start); the page is told with "shazam-history" when that changed something.
#[tauri::command]
pub fn shazam_history(app: AppHandle) -> Vec<Track> {
    // The list as it is now.
    let list = history().lock().unwrap_or_else(|e| e.into_inner()).clone();
    // Some song has no cover and we did not try yet: do it on a thread of its own.
    if list.iter().any(|t| t.cover.is_empty()) && !BACKFILLED.swap(true, Ordering::SeqCst) {
        std::thread::spawn(move || {
            // The songs without a cover: when it was found + its names.
            let missing: Vec<(u64, String, String)> = history().lock().unwrap_or_else(|e| e.into_inner()).iter().filter(|t| t.cover.is_empty()).map(|t| (t.ts, t.title.clone(), t.artist.clone())).collect();
            // Did any cover arrive?
            let mut changed = false;
            for (ts, title, artist) in missing {
                // Look it up (no lock is held while we wait for the internet).
                let cover = find_cover(&title, &artist);
                if cover.is_empty() {
                    continue;
                }
                // Put it on the same song in the list.
                let mut list = history().lock().unwrap_or_else(|e| e.into_inner());
                if let Some(track) = list.iter_mut().find(|t| t.ts == ts && t.title == title) {
                    track.cover = cover;
                    changed = true;
                }
            }
            // Save once and tell the page to draw the list again.
            if changed {
                save_history(&history().lock().unwrap_or_else(|e| e.into_inner()));
                let _ = app.emit("shazam-history", ());
            }
        });
    }
    list
}

// Page -> Rust: forget the whole history.
#[tauri::command]
pub fn shazam_clear() {
    let mut list = history().lock().unwrap_or_else(|e| e.into_inner());
    list.clear();
    save_history(&list);
}

// Page -> Rust: open a link (Spotify, YouTube) in the normal browser. Only web links (https) are allowed.
#[tauri::command]
pub fn shazam_open(url: String) {
    // Nothing but https links: never a program path or a file.
    if !url.starts_with("https://") {
        return;
    }
    // Windows' own "open this address" helper; CREATE_NO_WINDOW (0x08000000) keeps a black console window from flashing.
    use std::os::windows::process::CommandExt;
    let _ = std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", &url]).creation_flags(0x0800_0000).spawn();
}

// ---------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;

    // A made-up answer shaped like Shazam's: the title, artist, cover, an album line and a Spotify link hidden deep inside.
    #[test]
    fn reads_a_shazam_answer() {
        let answer = json!({
            "matches": [{ "id": "1" }],
            "track": {
                "title": "Ordinary", "subtitle": "Alex Warren",
                "images": { "coverarthq": "https://img/c.jpg" },
                "sections": [{ "metadata": [{ "title": "Album", "text": "You'll Be Alright, Kid" }] }],
                "hub": { "providers": [{ "actions": [{ "uri": "spotify:track:ABC123" }] }] }
            }
        });
        let track = read_answer(&answer).expect("a song");
        assert_eq!(track.title, "Ordinary");
        assert_eq!(track.artist, "Alex Warren");
        assert_eq!(track.album, "You'll Be Alright, Kid");
        assert_eq!(track.cover, "https://img/c.jpg");
        assert_eq!(track.spotify, "https://open.spotify.com/track/ABC123");
    }

    // No matches = no song.
    #[test]
    fn empty_matches_is_no_song() {
        assert!(read_answer(&json!({ "matches": [] })).is_none());
        assert!(read_answer(&json!({})).is_none());
    }

    // Spaces and special letters in a search must become %XX.
    #[test]
    fn url_encoding() {
        assert_eq!(url_encode("a b&c"), "a%20b%26c");
    }

    // The made-up ids must look like ids and differ every time.
    #[test]
    fn ids_look_right_and_differ() {
        let (a, b) = (uuid(), uuid());
        assert_ne!(a, b);
        assert_eq!(a.len(), 36);
        assert_eq!(a.matches('-').count(), 4);
    }

    // REAL TEST (needs internet): the sample song that ships with the songrec-lib crate must be recognised. Run it with: cargo test real_song -- --ignored --nocapture
    // Set the environment variable SHAZAM_TEST_WAV to the path of that test_audio.wav first.
    #[test]
    #[ignore]
    fn real_song_is_recognised() {
        // The file's path from the environment.
        let path = std::env::var("SHAZAM_TEST_WAV").expect("set SHAZAM_TEST_WAV to a .wav file");
        let bytes = std::fs::read(path).expect("read the wav");
        // A WAV file = "RIFF" header, then chunks; find "fmt " (channels, rate, bits) and "data" (the sound).
        let (mut channels, mut rate, mut bits, mut data): (usize, u32, u16, &[u8]) = (0, 0, 0, &[]);
        let mut pos = 12;
        while pos + 8 <= bytes.len() {
            // Chunk name and length.
            let name = &bytes[pos..pos + 4];
            let len = u32::from_le_bytes(bytes[pos + 4..pos + 8].try_into().unwrap()) as usize;
            let body = &bytes[pos + 8..(pos + 8 + len).min(bytes.len())];
            if name == b"fmt " {
                channels = u16::from_le_bytes(body[2..4].try_into().unwrap()) as usize;
                rate = u32::from_le_bytes(body[4..8].try_into().unwrap());
                bits = u16::from_le_bytes(body[14..16].try_into().unwrap());
            } else if name == b"data" {
                data = body;
            }
            pos += 8 + len + (len & 1);
        }
        assert_eq!(bits, 16, "only 16-bit wav files in this test");
        // Numbers between -1 and 1.
        let floats: Vec<f32> = data.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect();
        let all = crate::shazam_sig::to_16k_mono(&floats, channels, rate);
        // Eight seconds like the widget would listen. Where they start (in seconds) can be set with SHAZAM_TEST_START; without it we take the middle of the file.
        let start = match std::env::var("SHAZAM_TEST_START").ok().and_then(|s| s.parse::<usize>().ok()) {
            Some(seconds) => seconds * 16000,
            None => all.len() / 2 - 4 * 16000,
        };
        // How many seconds to send (SHAZAM_TEST_SECONDS, default 8).
        let seconds = std::env::var("SHAZAM_TEST_SECONDS").ok().and_then(|s| s.parse::<usize>().ok()).unwrap_or(8);
        let piece = &all[start..(start + seconds * 16000).min(all.len())];
        // OFFLINE COMPARISON: when SHAZAM_DUMP is set to a folder, also write the slice (raw 16-bit sound) and OUR fingerprint text there, so the reference program can fingerprint the very same sound and the two can be compared.
        if let Ok(folder) = std::env::var("SHAZAM_DUMP") {
            let raw: Vec<u8> = piece.iter().flat_map(|s| s.to_le_bytes()).collect();
            std::fs::write(format!("{folder}\\slice.raw"), raw).unwrap();
            std::fs::write(format!("{folder}\\ours.uri"), to_uri(&make_signature(piece))).unwrap();
            println!("DUMPED {} samples to {folder}", piece.len());
            return;
        }
        let track = recognise(piece);
        println!("RESULT: ok={} title={:?} artist={:?} album={:?} cover={:?} spotify={:?} message={:?}", track.ok, track.title, track.artist, track.album, track.cover, track.spotify, track.message);
        assert!(track.ok, "{}", track.message);
    }
}

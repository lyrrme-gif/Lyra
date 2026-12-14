// lyrics.rs: finds the words of the song that is playing (the lyrics) on the internet and sends them to the page.
// Step M5b: LRCLIB (lrclib.net: free, no account, no key). Step M5c: NetEase as the second source for synced lines. Apple and Kugou (word by word) come next.
// The page calls the command lyrics_get when the song it shows changes; the answer comes back a moment later as the event "lyrics".
// Every answer is also saved on disk, so a song is only searched for once (even after a restart).

// Mutex = a lock so two threads never change the same thing at once; MutexGuard = the "I hold the lock" ticket; OnceLock = a value made the first time it is needed.
use std::sync::{Mutex, MutexGuard, OnceLock};
// mpsc = a mailbox between threads: the searches drop their answers in it, the waiting thread picks them up.
use std::sync::mpsc;
// A shared counter for how many songs are looking for words right now.
use std::sync::atomic::{AtomicU32, Ordering};
// The word-by-word sources.
use crate::lyrics_words;
// nfkd() splits an accented letter into the letter and its accent (used by fold()).
use unicode_normalization::UnicodeNormalization;
// HashMap = a lookup table (key -> value); HashSet = a list without doubles.
use std::collections::{HashMap, HashSet};
// PathBuf = a file path we can build piece by piece.
use std::path::PathBuf;
// Duration = a length of time; Instant = a moment on the computer's clock; SystemTime + UNIX_EPOCH = today's date as seconds since 1970.
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
// Serialize / Deserialize: turn our structs into JSON (for the page and the disk) and back.
use serde::{Deserialize, Serialize};
// Value = any JSON at all (we read the services' answers without describing every field).
use serde_json::Value;
// AppHandle = our running app (needed to send events); Emitter = gives the app its .emit() function.
use tauri::{AppHandle, Emitter};

// The address of LRCLIB's web service.
const LRCLIB: &str = "https://lrclib.net/api";
// How we introduce ourselves to the services (LRCLIB asks apps to say who they are).
const USER_AGENT: &str = "Islet/0.1 (personal desktop island)";
// How long one web call may take before we give up on it, in seconds.
const TIMEOUT_S: u64 = 8;
// A song that NO service had is searched again after this many seconds (3 days): lyrics get added to the services over time.
const MISS_RETRY_S: u64 = 3 * 24 * 3600;
// When LRCLIB keeps failing, we leave it alone for this long, so every song does not wait on dead retries.
const LRCLIB_PAUSE: Duration = Duration::from_secs(60);

// One word with its own time. LRCLIB never has these; they come from the word-by-word sources (step M5d).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Word {
    // When the word starts, in milliseconds from the start of the song.
    pub t: i64,
    // How long the word is sung, in milliseconds.
    pub d: i64,
    // The word itself (it keeps its own space at the end, so joined words read right).
    pub text: String,
}

// One line of the lyrics.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Line {
    // When the line starts, in milliseconds from the start of the song.
    pub t: i64,
    // The whole line as text (can be empty: an empty line = a pause with no singing).
    pub text: String,
    // The words with their own times, when a source has them. "default" = missing in a saved file is fine; "skip" = not sent when there are none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub words: Option<Vec<Word>>,
}

// Everything we know about one song's lyrics. "Default" = an empty answer ("not found").
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Lyrics {
    // true = a service had this song.
    pub found: bool,
    // true = the service says the song has no singing at all.
    pub instrumental: bool,
    // The time-synced lines (empty when the service only has plain text).
    pub lines: Vec<Line>,
    // The plain text without times (used only when there are no synced lines).
    pub plain: String,
    // true = the lines carry word-by-word times.
    pub word_timed: bool,
    // Which service the lyrics came from ("lrclib", later also "netease", "apple", "kugou").
    pub source: String,
}

// What the page receives in the event "lyrics".
#[derive(Clone, Serialize)]
struct LyricsEvent {
    // The page's own name for the song (it sent it with lyrics_get), so it knows which song this answer belongs to.
    key: String,
    // The lyrics themselves. "flatten" = their fields sit directly in this message (found, lines, ...) instead of one level deeper.
    #[serde(flatten)]
    lyrics: Lyrics,
    // true = more is coming for this song (word timing still being searched; used from step M5d on).
    pending: bool,
    // true = we could not reach the services (no internet?), so "not found" is not final: the page may ask again later.
    error: bool,
}

// Songs searching for word timing right now (at most 3).
static WORD_RACES: AtomicU32 = AtomicU32::new(0);

// How a song is kept on disk: the lyrics plus the moment they were saved.
#[derive(Serialize, Deserialize)]
struct Saved {
    // When it was saved, in seconds since 1970 (so a "not found" can expire after MISS_RETRY_S).
    saved_at: u64,
    // The lyrics (or an empty "not found").
    lyrics: Lyrics,
    // When the word sources were last all asked (0 = never; old files do not have it).
    #[serde(default)]
    words_checked: u64,
}

// Why a web call gave nothing.
enum FetchError {
    // The service answered "I do not have that" (HTTP 404): a normal miss.
    NotFound,
    // The service could not be reached or kept erroring: a failure, the text says why.
    Down(String),
}

// Takes a lock even when another thread crashed while holding it (the data inside is still usable for us).
pub(crate) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    // "into_inner" = take the data out of the "a thread crashed" warning and keep going.
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

// The one web client we reuse for every call (it keeps connections open, so the next call is faster).
pub(crate) fn agent() -> &'static ureq::Agent {
    // Made the first time it is needed, then kept for the whole run.
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    // Build it: a time limit per call, and our name.
    AGENT.get_or_init(|| ureq::AgentBuilder::new().timeout(Duration::from_secs(TIMEOUT_S)).user_agent(USER_AGENT).build())
}

// Lyrics we already have in this run: song id -> lyrics. Asking again for the same song costs nothing.
fn memory() -> &'static Mutex<HashMap<String, Lyrics>> {
    // Made empty the first time, then kept.
    static MEMORY: OnceLock<Mutex<HashMap<String, Lyrics>>> = OnceLock::new();
    // Hand it out.
    MEMORY.get_or_init(|| Mutex::new(HashMap::new()))
}

// Songs being searched right now (song ids), so the same song is never searched twice at the same time.
fn in_flight() -> &'static Mutex<HashSet<String>> {
    // Made empty the first time, then kept.
    static IN_FLIGHT: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    // Hand it out.
    IN_FLIGHT.get_or_init(|| Mutex::new(HashSet::new()))
}

// Until when LRCLIB is left alone after it kept failing (None = it is fine).
fn lrclib_paused() -> &'static Mutex<Option<Instant>> {
    // Starts as "fine".
    static PAUSED: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();
    // Hand it out.
    PAUSED.get_or_init(|| Mutex::new(None))
}

// Seconds since 1970 right now (0 if the clock is broken).
fn now_s() -> u64 {
    // The time since 1970, in whole seconds.
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

// One time stamp "mm:ss", "mm:ss.xx" or "mm:ss:xx" (the inside of "[01:23.45]") -> milliseconds. None = not a time stamp (for example "[ar:Artist]").
pub fn parse_stamp(stamp: &str) -> Option<i64> {
    // Split the minutes from the rest at the first ":".
    let (minutes, rest) = stamp.split_once(':')?;
    // The seconds end at a "." or a second ":"; what follows is the fraction of a second.
    let (seconds, fraction) = match rest.find(['.', ':']) {
        // There is a fraction: the part before it and the part after it.
        Some(i) => (&rest[..i], &rest[i + 1..]),
        // No fraction: all of it is seconds.
        None => (rest, ""),
    };
    // Minutes: 1 to 3 digits, nothing else.
    if minutes.is_empty() || minutes.len() > 3 || !minutes.bytes().all(|b| b.is_ascii_digit()) {
        // Not a time stamp.
        return None;
    }
    // Seconds: exactly 2 digits.
    if seconds.len() != 2 || !seconds.bytes().all(|b| b.is_ascii_digit()) {
        // Not a time stamp.
        return None;
    }
    // Fraction: 0 to 3 digits.
    if fraction.len() > 3 || !fraction.bytes().all(|b| b.is_ascii_digit()) {
        // Not a time stamp.
        return None;
    }
    // The fraction as milliseconds: ".4" = 400, ".45" = 450, ".456" = 456 (pad with zeros on the right to 3 digits).
    let millis: i64 = format!("{:0<3}", fraction).parse().ok()?;
    // Put it together: minutes and seconds turned into milliseconds, plus the fraction.
    Some(minutes.parse::<i64>().ok()? * 60_000 + seconds.parse::<i64>().ok()? * 1000 + millis)
}

// LRC text ("[01:23.45] words" per line) -> lines sorted by time. A line with two stamps (a repeated chorus) becomes two lines. Never fails.
pub fn parse_lrc(text: &str) -> Vec<Line> {
    // The lines we find.
    let mut out = Vec::new();
    // Go through the text one line at a time.
    for raw in text.lines() {
        // What is left of the line after the stamps we have read.
        let mut rest = raw.trim();
        // The time stamps at the front of this line.
        let mut stamps = Vec::new();
        // Read "[...]" blocks at the front for as long as they are time stamps.
        while rest.starts_with('[') {
            // Where the block closes; no "]" = not a stamp, stop.
            let Some(end) = rest.find(']') else { break };
            // Is the inside a time stamp?
            match parse_stamp(&rest[1..end]) {
                // Yes: keep it and move past the block.
                Some(ms) => {
                    // Keep the time.
                    stamps.push(ms);
                    // Skip the block.
                    rest = &rest[end + 1..];
                }
                // No (a tag like "[ar:Artist]"): stop reading blocks.
                None => break,
            }
        }
        // The sung words after the stamps.
        let words = rest.trim();
        // One line per stamp (a line with no stamp at all is skipped: it is a tag or plain text).
        for ms in stamps {
            // Add it.
            out.push(Line { t: ms, text: words.to_string(), words: None });
        }
    }
    // Sort by time ("stable": two lines at the same time keep their order).
    out.sort_by_key(|line| line.t);
    // Done.
    out
}

// "Song (feat. X)" / "Song [Live]" / "Song - Remastered 2011" -> "Song", for the looser search. Never returns an empty text.
pub fn clean_title(title: &str) -> String {
    // The title without the parts in brackets.
    let mut out = String::new();
    // How many brackets we are inside right now (0 = outside).
    let mut depth = 0;
    // Look at each letter.
    for ch in title.chars() {
        // Decide what to do with it.
        match ch {
            // An opening bracket: we are now inside one.
            '(' | '[' => depth += 1,
            // A closing bracket: one level less.
            ')' | ']' if depth > 0 => depth -= 1,
            // Outside every bracket: keep the letter.
            _ if depth == 0 => out.push(ch),
            // Inside a bracket: drop it.
            _ => {}
        }
    }
    // Cut off everything from " - " on (" - Remastered 2011", " - Radio Edit").
    if let Some(i) = out.find(" - ") {
        // Keep only what comes before it.
        out.truncate(i);
    }
    // Squeeze double spaces into one and trim the ends.
    let cleaned = out.split_whitespace().collect::<Vec<_>>().join(" ");
    // If nothing is left (the whole title was in brackets), use the original title.
    if cleaned.is_empty() { title.trim().to_string() } else { cleaned }
}

// One LRCLIB record (its JSON) -> our Lyrics.
fn shape(record: &Value) -> Lyrics {
    // LRCLIB says "no singing at all".
    if record.get("instrumental").and_then(Value::as_bool) == Some(true) {
        // Found, and instrumental.
        return Lyrics { found: true, instrumental: true, source: "lrclib".into(), ..Default::default() };
    }
    // The time-synced lines (empty text when LRCLIB has none).
    let lines = parse_lrc(record.get("syncedLyrics").and_then(Value::as_str).unwrap_or(""));
    // The plain text.
    let plain = record.get("plainLyrics").and_then(Value::as_str).unwrap_or("").trim().to_string();
    // Neither: this record is useless.
    if lines.is_empty() && plain.is_empty() {
        // Not found.
        return Lyrics::default();
    }
    // Found: lines and / or plain text.
    Lyrics { found: true, lines, plain, source: "lrclib".into(), ..Default::default() }
}

// Calls LRCLIB ("get" or "search") and reads its JSON answer. Busy answers are tried 3 times; still failing = LRCLIB is paused for a minute.
fn lrclib_json(path: &str, params: &[(&str, String)]) -> Result<Value, FetchError> {
    // Still in the pause after earlier failures: do not even try.
    if let Some(until) = *lock(lrclib_paused()) {
        // The pause is not over yet.
        if Instant::now() < until {
            // Report it as a failure (not as "no lyrics").
            return Err(FetchError::Down("LRCLIB is paused after failing".into()));
        }
    }
    // The last error, for the message if every try fails.
    let mut last = String::new();
    // Up to 3 tries.
    for attempt in 0..3u64 {
        // The request: the address plus the search values (ureq writes them into the address safely, accents included).
        let mut request = agent().get(&format!("{LRCLIB}/{path}"));
        // Add each value.
        for (name, value) in params {
            // "?track_name=...&artist_name=..."
            request = request.query(name, value);
        }
        // Send it and look at the answer.
        match request.call() {
            // It answered: read the text and turn it into JSON.
            Ok(response) => {
                // The whole answer as text.
                let text = response.into_string().map_err(|e| FetchError::Down(e.to_string()))?;
                // Text -> JSON (a broken answer counts as a failure).
                return serde_json::from_str(&text).map_err(|e| FetchError::Down(e.to_string()));
            }
            // 404 = LRCLIB does not have this song: a normal miss, no retry.
            Err(ureq::Error::Status(404, _)) => return Err(FetchError::NotFound),
            // 429 (too many calls) or 5xx (server trouble): busy, try again.
            Err(ureq::Error::Status(code, _)) if code == 429 || code >= 500 => last = format!("HTTP {code}"),
            // Any other error code: something is wrong with our call; no point retrying.
            Err(ureq::Error::Status(code, _)) => return Err(FetchError::Down(format!("HTTP {code}"))),
            // No answer at all (no internet, timeout): try again.
            Err(other) => last = other.to_string(),
        }
        // Wait a bit before the next try (0.5 s, then 1 s).
        if attempt < 2 {
            // Sleep this thread (only the lyrics thread waits, never the island).
            std::thread::sleep(Duration::from_millis(500 * (attempt + 1)));
        }
    }
    // Every try failed: leave LRCLIB alone for a minute.
    *lock(lrclib_paused()) = Some(Instant::now() + LRCLIB_PAUSE);
    // Report the failure.
    Err(FetchError::Down(last))
}

// Asks LRCLIB for a song: first the exact match, then a looser search. Ok = an answer (found or not); Err = LRCLIB could not be reached.
pub fn lrclib_lookup(title: &str, artist: &str, album: &str, duration_s: Option<i64>) -> Result<Lyrics, String> {
    // 1) The exact match: title + artist (+ album and length when we know them).
    let mut params = vec![("track_name", title.to_string()), ("artist_name", artist.to_string())];
    // The album, when the player told us.
    if !album.is_empty() {
        // Add it.
        params.push(("album_name", album.to_string()));
    }
    // The length in seconds, when the player told us.
    if let Some(seconds) = duration_s {
        // Add it.
        params.push(("duration", seconds.to_string()));
    }
    // Ask.
    let mut result = match lrclib_json("get", &params) {
        // An answer: read it.
        Ok(record) => shape(&record),
        // "Do not have it": go on to the search.
        Err(FetchError::NotFound) => Lyrics::default(),
        // Could not reach LRCLIB: give up now (the caller does not save a failure).
        Err(FetchError::Down(why)) => return Err(why),
    };
    // 2) Nothing, or only plain text: a looser search (handles "- Remastered", "(feat. ...)", a different album).
    if !result.found || (result.lines.is_empty() && !result.instrumental) {
        // Search with the cleaned title and the artist.
        let search = [("track_name", clean_title(title)), ("artist_name", artist.to_string())];
        // Ask.
        match lrclib_json("search", &search) {
            // A list of possible songs.
            Ok(Value::Array(hits)) => {
                // The best one so far.
                let mut best: Option<Lyrics> = None;
                // Look at each.
                for hit in &hits {
                    // A known length that is more than 6 s off = another version of the song: skip it.
                    if let (Some(want), Some(got)) = (duration_s, hit.get("duration").and_then(Value::as_f64)) {
                        // Too far off.
                        if (got - want as f64).abs() > 6.0 {
                            // Skip.
                            continue;
                        }
                    }
                    // Read it.
                    let shaped = shape(hit);
                    // Nothing in it: skip.
                    if !shaped.found {
                        // Skip.
                        continue;
                    }
                    // Synced lines = the best kind: take it and stop looking.
                    if !shaped.lines.is_empty() {
                        // Take it.
                        best = Some(shaped);
                        // Stop.
                        break;
                    }
                    // Plain text only: keep the first one, in case nothing better comes.
                    if best.is_none() {
                        // Keep it.
                        best = Some(shaped);
                    }
                }
                // Use the search's best when we had nothing, or when it has synced lines.
                if let Some(better) = best {
                    // Better than what we have?
                    if !result.found || !better.lines.is_empty() {
                        // Use it.
                        result = better;
                    }
                }
            }
            // Not a list, or "not found": keep what step 1 gave.
            Ok(_) | Err(FetchError::NotFound) => {}
            // Could not reach LRCLIB: a failure only if step 1 found nothing either.
            Err(FetchError::Down(why)) => {
                // Nothing at all: report the failure.
                if !result.found {
                    // Failure.
                    return Err(why);
                }
            }
        }
    }
    // The answer (found or not).
    Ok(result)
}

// ── NetEase Cloud Music (step M5c): the second source for synced lines. Public addresses, no account, no key. ──

// How NetEase's addresses want to be called: like a normal browser coming from NetEase's own site.
pub(crate) const NE_BROWSER: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
// The three search addresses, tried in this order, only while the one before had no songs ("/web" sometimes answers empty for every song).
const NE_SEARCH: [&str; 3] = [
    // The web player's search.
    "https://music.163.com/api/search/get/web?csrf_token=",
    // The desktop app's classic search.
    "https://music.163.com/api/search/pc",
    // The oldest search.
    "https://music.163.com/api/search/get",
];
// LRCLIB gets this head start; if it has not answered by then, NetEase joins in (Lyra used the same 2 seconds).
const HEAD_START: Duration = Duration::from_secs(2);

// A name reduced for comparing two song names: lower case, Latin accents removed (é -> e), every sign that is not a letter or digit dropped. Letters of other scripts (Hangul, kana, Cyrillic, Arabic) stay as they are.
pub fn fold(text: &str) -> String {
    // The result.
    let mut out = String::new();
    // Look at each letter (already in lower case).
    for ch in text.to_lowercase().chars() {
        // Not a letter or digit (space, dot, dash, emoji ...): drop it.
        if !ch.is_alphanumeric() {
            // Drop.
            continue;
        }
        // A plain English letter or digit: keep it.
        if ch.is_ascii() {
            // Keep.
            out.push(ch);
            // Next.
            continue;
        }
        // Split it into the base letter and its accent marks, and keep only plain English letters from that (é -> "e").
        let base: String = ch.nfkd().filter(|c| c.is_ascii_alphanumeric()).collect();
        // A Latin letter with an accent: keep its base; any other script: keep the letter itself.
        if base.is_empty() { out.push(ch) } else { out.push_str(&base) }
    }
    // Done.
    out
}

// Do two names mean the same thing? One may contain the other ("Song" and "Song Remastered"). An empty side counts as "yes" (nothing to compare).
pub(crate) fn loosely_same(want: &str, got: &str) -> bool {
    // Empty on either side: no reason to say no.
    want.is_empty() || got.is_empty() || want.contains(got) || got.contains(want)
}

// The first artist of "A, B & C" -> "A" (services list featured artists in different ways).
pub(crate) fn first_artist(artist: &str) -> &str {
    // Cut at the first "," and then at the first "&".
    artist.split(',').next().unwrap_or("").split('&').next().unwrap_or("").trim()
}

// A credit line that Chinese services put at the top of the lyrics ("作词 : someone" = lyrics by, "作曲" = music by ...). These are not sung.
pub fn is_credit(text: &str) -> bool {
    // The credit words NetEase uses.
    const WORDS: [&str; 10] = ["作词", "作曲", "编曲", "制作人", "混音", "母带", "监制", "录音", "词", "曲"];
    // The line without spaces at the front.
    let line = text.trim_start();
    // A credit word, then maybe spaces, then ":" or the wide Chinese "：".
    WORDS.iter().any(|word| {
        // Does the line start with this word?
        line.strip_prefix(word).map(|rest| {
            // What follows, without spaces.
            let rest = rest.trim_start();
            // A colon right after it.
            rest.starts_with(':') || rest.starts_with('：')
        }).unwrap_or(false)
    })
}

// One NetEase call that answers JSON. form = Some(values) sends them as a form (POST), None = a plain GET. classic = the old search addresses, which expect the desktop app's cookie.
fn ne_json(url: &str, form: Option<&[(&str, &str)]>, classic: bool) -> Result<Value, String> {
    // A POST with a form, or a plain GET.
    let request = if form.is_some() { agent().post(url) } else { agent().get(url) };
    // Look like the browser on NetEase's site.
    let mut request = request.set("User-Agent", NE_BROWSER).set("Referer", "https://music.163.com/");
    // The old search addresses want the desktop app's cookie.
    if classic {
        // Add it.
        request = request.set("Cookie", "os=pc; appver=1.5.0.75771");
    }
    // Send it.
    let response = match form {
        // With the form values.
        Some(values) => request.send_form(values),
        // Without.
        None => request.call(),
    }
    // Any error (no internet, error code) becomes a short text.
    .map_err(|e| e.to_string())?;
    // The whole answer as text.
    let text = response.into_string().map_err(|e| e.to_string())?;
    // Text -> JSON (a "blocked" HTML page is not JSON: an error too).
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

// Searches NetEase for "title artist". Ok(songs) as soon as one address has songs (an empty list when they all answered with none); Err only when NO address answered at all.
pub(crate) fn ne_search(term: &str) -> Result<Vec<Value>, String> {
    // The first error, in case every address fails.
    let mut first_error: Option<String> = None;
    // Did any address answer?
    let mut answered = false;
    // Try the addresses in order.
    for url in NE_SEARCH {
        // The old ones want the desktop cookie.
        let classic = url.contains("/api/search/pc") || url.ends_with("/api/search/get");
        // Ask: type 1 = songs, the first 8 results.
        match ne_json(url, Some(&[("s", term), ("type", "1"), ("offset", "0"), ("limit", "8")]), classic) {
            // An answer.
            Ok(answer) => {
                // This address works.
                answered = true;
                // The songs in it (result.songs), if any.
                let songs = answer.pointer("/result/songs").and_then(Value::as_array).cloned().unwrap_or_default();
                // Songs: done.
                if !songs.is_empty() {
                    // Hand them out.
                    return Ok(songs);
                }
            }
            // No answer: remember the first reason and try the next address.
            Err(why) => {
                // Keep only the first one.
                first_error.get_or_insert(why);
            }
        }
    }
    // Nobody answered: a failure. Somebody answered: simply no songs.
    match (answered, first_error) {
        // Not one answer.
        (false, Some(why)) => Err(why),
        // At least one answer, no songs.
        _ => Ok(Vec::new()),
    }
}

// Is this NetEase search result our song? Some(its id) when the artist, title and length fit; None otherwise.
pub(crate) fn ne_pick(song: &Value, title: &str, artist: &str, duration_s: Option<i64>) -> Option<i64> {
    // The artist we want, folded.
    let want_artist = fold(first_artist(artist));
    // The title we want, cleaned and folded.
    let want_title = fold(&clean_title(title));
    // NetEase's list of artists ("artists" in the old search, "ar" in the new one).
    let artists = song.get("artists").or_else(|| song.get("ar")).and_then(Value::as_array).cloned().unwrap_or_default();
    // Their names, folded.
    let names: Vec<String> = artists.iter().map(|a| fold(a.get("name").and_then(Value::as_str).unwrap_or(""))).collect();
    // We know the artist: one of theirs must match.
    if !want_artist.is_empty() && !names.iter().any(|name| !name.is_empty() && loosely_same(&want_artist, name)) {
        // Another artist.
        return None;
    }
    // The title must match.
    if !loosely_same(&want_title, &fold(song.get("name").and_then(Value::as_str).unwrap_or(""))) {
        // Another song.
        return None;
    }
    // Their length in milliseconds ("duration" or "dt").
    let their_ms = song.get("duration").or_else(|| song.get("dt")).and_then(Value::as_f64);
    // Both lengths known and more than 8 s apart: another version.
    if let (Some(want), Some(ms)) = (duration_s, their_ms) {
        // Too far apart.
        if (ms / 1000.0 - want as f64).abs() > 8.0 {
            // Skip.
            return None;
        }
    }
    // The song's id.
    song.get("id").and_then(Value::as_i64)
}

// Asks NetEase for a song's synced lines. Ok = an answer (found or not); Err = NetEase could not be reached.
pub fn netease_lookup(title: &str, artist: &str, duration_s: Option<i64>) -> Result<Lyrics, String> {
    // Search for "title artist".
    let songs = ne_search(&format!("{} {}", clean_title(title), artist))?;
    // Look at each result that is really our song.
    for id in songs.iter().filter_map(|song| ne_pick(song, title, artist, duration_s)) {
        // The line-by-line lyrics of that song (lv=1 = the normal LRC text).
        let answer = ne_json(&format!("https://music.163.com/api/song/lyric?id={id}&lv=1&kv=1&tv=-1"), None, false)?;
        // The LRC text inside (lrc.lyric).
        let lrc = answer.pointer("/lrc/lyric").and_then(Value::as_str).unwrap_or("");
        // Read it, without the credit lines.
        let lines: Vec<Line> = parse_lrc(lrc).into_iter().filter(|line| !is_credit(&line.text)).collect();
        // Synced lines: done.
        if !lines.is_empty() {
            // Found.
            return Ok(Lyrics { found: true, lines, source: "netease".into(), ..Default::default() });
        }
    }
    // None of the results had synced lines.
    Ok(Lyrics::default())
}

// Synced lines as fast as possible: LRCLIB starts first; NetEase joins after HEAD_START seconds, or at once when LRCLIB answers without synced lines.
// Whichever has synced lines first wins. Ok = an answer (found or not); Err = nothing found AND a service could not be reached (so the "not found" is not saved).
fn line_search(title: &str, artist: &str, album: &str, duration_s: Option<i64>) -> Result<Lyrics, String> {
    // First the normal search, with the length the player reported.
    let first = line_search_once(title, artist, album, duration_s);
    // The player's length can be wrong (Windows sometimes still reports the PREVIOUS song's length for a moment), and a wrong length makes LRCLIB and NetEase skip every result.
    // So when the search ended with a plain "not found" (no service failed), ask once more without any length.
    if matches!(&first, Ok(found) if !found.found) && duration_s.is_some() {
        // The second search, with no length (the length checks are simply skipped).
        let second = line_search_once(title, artist, album, None);
        // It found something: use it instead of the miss.
        if matches!(&second, Ok(found) if found.found) {
            // Hand it out.
            return second;
        }
    }
    // Otherwise the first answer stands (found, a miss, or a failure).
    first
}

// One run of the line search (the two services racing). line_search above calls it once, or twice when the first run found nothing.
fn line_search_once(title: &str, artist: &str, album: &str, duration_s: Option<i64>) -> Result<Lyrics, String> {
    // The mailbox the two searches drop their answers in: (source name, its answer).
    let (sender, mailbox) = mpsc::channel::<(&'static str, Result<Lyrics, String>)>();
    // Copies for LRCLIB's thread (a thread needs its own copies of the texts).
    let (t, a, al, s) = (title.to_string(), artist.to_string(), album.to_string(), sender.clone());
    // LRCLIB starts now, on its own thread.
    std::thread::spawn(move || { let _ = s.send(("lrclib", lrclib_lookup(&t, &a, &al, duration_s))); });
    // Starts NetEase on its own thread (called at most once).
    let start_netease = || {
        // Copies for NetEase's thread.
        let (t, a, s) = (title.to_string(), artist.to_string(), sender.clone());
        // Start it.
        std::thread::spawn(move || { let _ = s.send(("netease", netease_lookup(&t, &a, duration_s))); });
    };
    // Has NetEase been started?
    let mut netease_on = false;
    // The answers so far.
    let mut answers: Vec<(&'static str, Result<Lyrics, String>)> = Vec::new();
    // When we started (for the head start).
    let started = Instant::now();
    // Wait for answers.
    loop {
        // Before NetEase is on, wait only until the head start is over; after that, wait as long as it takes (each call has its own time limit).
        let message = if netease_on {
            // Wait for the next answer.
            mailbox.recv().ok()
        } else {
            // Wait, but not past the head start.
            match mailbox.recv_timeout(HEAD_START.saturating_sub(started.elapsed())) {
                // An answer in time.
                Ok(message) => Some(message),
                // LRCLIB is slow: NetEase joins in.
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    // Start it.
                    start_netease();
                    // Remember.
                    netease_on = true;
                    // Wait again.
                    continue;
                }
                // Cannot happen (we still hold a sender), but stop if it does.
                Err(mpsc::RecvTimeoutError::Disconnected) => None,
            }
        };
        // No more answers can come.
        let Some((name, answer)) = message else { break };
        // Synced lines, or a known instrumental: that is the winner.
        if let Ok(lyrics) = &answer {
            // Good enough?
            if lyrics.found && (!lyrics.lines.is_empty() || lyrics.instrumental) {
                // Done (the other search still finishes on its own; its answer is dropped).
                return Ok(lyrics.clone());
            }
        }
        // A failure: write it to the console.
        if let Err(why) = &answer {
            // Seen when the app runs from a terminal.
            eprintln!("lyrics: {name} failed for {artist} - {title}: {why}");
        }
        // Keep the answer.
        answers.push((name, answer));
        // LRCLIB answered without synced lines: NetEase joins at once.
        if !netease_on {
            // Start it.
            start_netease();
            // Remember.
            netease_on = true;
        }
        // Both have answered: stop waiting.
        if answers.len() >= 2 {
            // Stop.
            break;
        }
    }
    // Nobody had synced lines: plain text if anybody has it (NetEase first, like Lyra).
    for want in ["netease", "lrclib"] {
        // That source's answer, if it found something.
        if let Some((_, Ok(lyrics))) = answers.iter().find(|(name, answer)| *name == want && matches!(answer, Ok(l) if l.found)) {
            // Use it.
            return Ok(lyrics.clone());
        }
    }
    // Nothing found: if a source failed, say so (not saved, searched again next time); otherwise a real "not found".
    match answers.into_iter().find_map(|(_, answer)| answer.err()) {
        // A failure.
        Some(why) => Err(why),
        // Every source said no.
        None => Ok(Lyrics::default()),
    }
}

// A short fixed name for a song, used as its file name on disk: FNV-1a hash of "title|artist" in lower case, as 16 hex digits.
// Written by hand on purpose: Rust's own hasher may give other numbers in a future version, and the saved files must keep their names.
pub fn song_id(title: &str, artist: &str) -> String {
    // The text we hash: lower case, trimmed. (No length: players report it a second apart, and the album is often empty.)
    let text = format!("{}|{}", title.trim().to_lowercase(), artist.trim().to_lowercase());
    // FNV-1a starting value.
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    // Mix in each byte.
    for byte in text.bytes() {
        // XOR the byte in.
        hash ^= byte as u64;
        // Multiply by the FNV prime (wrapping = let it overflow, that is part of the recipe).
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    // As 16 hex digits.
    format!("{hash:016x}")
}

// The folder where lyrics are saved: %APPDATA%\Islet\lyrics (made if missing). None = no AppData folder.
fn store_dir() -> Option<PathBuf> {
    // The user's AppData folder.
    let base = Some(std::ffi::OsString::from("D:\\Projects\\Lyra\\data"))?;
    // Our lyrics folder inside it.
    let dir = PathBuf::from(base).join("LyraIsland").join("lyrics");
    // Make sure it exists.
    std::fs::create_dir_all(&dir).ok()?;
    // Hand it out.
    Some(dir)
}

// Reads a saved song. None = never saved, unreadable, or a "not found" older than MISS_RETRY_S (search again).
fn load_saved(id: &str) -> Option<(Lyrics, u64)> {
    // Read the file's text.
    let text = std::fs::read_to_string(store_dir()?.join(format!("{id}.json"))).ok()?;
    // Text -> our struct.
    let saved: Saved = serde_json::from_str(&text).ok()?;
    // An old "not found": time to look again.
    if !saved.lyrics.found && now_s().saturating_sub(saved.saved_at) > MISS_RETRY_S {
        // Treat it as not saved.
        return None;
    }
    // The saved lyrics.
    Some((saved.lyrics, saved.words_checked))
}

// Saves a song's lyrics (or its "not found") to disk. A failure to save is ignored: it only means we search again next time.
fn save(id: &str, lyrics: &Lyrics, words_checked: u64) {
    // The folder (or give up quietly).
    let Some(dir) = store_dir() else { return };
    // The struct with today's date -> JSON text.
    let Ok(text) = serde_json::to_string(&Saved { saved_at: now_s(), lyrics: lyrics.clone(), words_checked }) else { return };
    // Write the file.
    let _ = std::fs::write(dir.join(format!("{id}.json")), text);
}

// Sends one answer to the page as the event "lyrics".
fn send(app: &AppHandle, key: &str, lyrics: Lyrics, pending: bool, error: bool) {
    // Send it (a failure here only means the page is closed).
    let _ = app.emit("lyrics", LyricsEvent { key: key.to_string(), lyrics, pending, error });
}

// The command the page calls when the song it shows changes. It returns at once; the answer comes as the event "lyrics" with the same key.
#[tauri::command]
pub fn lyrics_get(app: AppHandle, key: String, title: String, artist: String, album: String, duration_ms: i64) {
    // Trim the texts the player gave us.
    let (title, artist, album) = (title.trim().to_string(), artist.trim().to_string(), album.trim().to_string());
    // No title or no artist: nothing to search for.
    if title.is_empty() || artist.is_empty() {
        // Answer "not found" right away.
        send(&app, &key, Lyrics::default(), false, false);
        // Done.
        return;
    }
    // The length in whole seconds (rounded), when the player knows it.
    let duration_s = if duration_ms > 0 { Some((duration_ms + 500) / 1000) } else { None };
    // The song's fixed name.
    let id = song_id(&title, &artist);
    // Already found in this run: answer at once.
    if let Some(hit) = lock(memory()).get(&id).cloned() {
        // Send it.
        send(&app, &key, hit, false, false);
        // Done.
        return;
    }
    // Already being searched: its answer will be sent when it is ready.
    if !lock(in_flight()).insert(id.clone()) {
        // Nothing more to do.
        return;
    }
    // Search on a thread of its own, so the island never waits for the internet.
    std::thread::spawn(move || {
        // Saved on disk from before?
        let saved = load_saved(&id);
        // When the word sources were last all asked.
        let checked = saved.as_ref().map_or(0, |(_, when)| *when);
        // Ask them when we have no words, the song has singing, the last try is over 14 days old, and fewer than 3 songs are already racing.
        let want_words = saved.as_ref().is_none_or(|(l, _)| !l.word_timed && !l.instrumental)
            && now_s().saturating_sub(checked) > 14 * 24 * 3600
            && WORD_RACES.try_update(Ordering::SeqCst, Ordering::SeqCst, |n| (n < 3).then_some(n + 1)).is_ok();
        // Start the word sources now, next to the line search.
        let race = want_words.then(|| lyrics_words::start_words(&title, &artist, duration_s));
        // The lines: from disk, or from LRCLIB and NetEase (and saved).
        let answer = match saved {
            Some((lyrics, _)) => Ok(lyrics),
            None => line_search(&title, &artist, &album, duration_s).inspect(|found| save(&id, found, 0)),
        };
        // Did the line search fail?
        let failed = answer.is_err();
        // Why, for the console.
        if let Err(why) = &answer {
            eprintln!("lyrics: search failed for {artist} - {title}: {why}");
        }
        // What we have so far (empty after a failure).
        let base = answer.unwrap_or_default();
        // Send the lines at once; pending = words may still follow.
        if !failed {
            lock(memory()).insert(id.clone(), base.clone());
            send(&app, &key, base.clone(), race.is_some() && !base.instrumental, false);
        }
        if let Some((answers, mut complete)) = race {
            // The first word answer that passes the check.
            let mut winner = None;
            for result in answers {
                match result {
                    Ok(Some(found)) if lyrics_words::accept(&base, &found) => {
                        winner = Some(found);
                        break;
                    }
                    // A miss, or lyrics of something else.
                    Ok(_) => {}
                    // A source failed: do not count this song as fully checked.
                    Err(_) => complete = false,
                }
            }
            // This race is over.
            WORD_RACES.fetch_sub(1, Ordering::SeqCst);
            match winner {
                // Words: keep and send them.
                Some(words) => {
                    save(&id, &words, now_s());
                    lock(memory()).insert(id.clone(), words.clone());
                    send(&app, &key, words, false, false);
                }
                // No words: tell the page nothing more is coming, and remember we looked.
                None => {
                    if !failed {
                        if complete {
                            save(&id, &base, now_s());
                        }
                        send(&app, &key, base, false, false);
                    } else {
                        send(&app, &key, Lyrics::default(), false, true);
                    }
                }
            }
        } else if failed {
            // No race and no lines: report the error.
            send(&app, &key, Lyrics::default(), false, true);
        }
        // No longer being searched.
        lock(in_flight()).remove(&id);
    });
}

// Tests: run with "cargo test lyrics". They need no internet, except the one marked "ignore".
#[cfg(test)]
mod tests {
    // Use everything from the file above.
    use super::*;

    // Every stamp shape LRC files use.
    #[test]
    fn stamps() {
        // Minutes and seconds only.
        assert_eq!(parse_stamp("01:23"), Some(83_000));
        // Hundredths of a second.
        assert_eq!(parse_stamp("01:23.45"), Some(83_450));
        // Thousandths, with ":" instead of ".".
        assert_eq!(parse_stamp("00:05:123"), Some(5_123));
        // One digit after the point = tenths.
        assert_eq!(parse_stamp("10:00.4"), Some(600_400));
        // A tag, not a stamp.
        assert_eq!(parse_stamp("ar:Someone"), None);
        // One-digit seconds are not valid.
        assert_eq!(parse_stamp("1:2"), None);
    }

    // A small LRC text: tags skipped, a two-stamp line doubled, an empty line kept, everything sorted.
    #[test]
    fn lrc() {
        // The text.
        let text = "[ar:Someone]\n[00:10.00]Hello\n[00:05.50][00:20.00]Chorus line\n[00:15.00]\nno stamp here";
        // Read it.
        let lines = parse_lrc(text);
        // The times, in order.
        assert_eq!(lines.iter().map(|l| l.t).collect::<Vec<_>>(), vec![5_500, 10_000, 15_000, 20_000]);
        // The texts, in the same order.
        assert_eq!(lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>(), vec!["Chorus line", "Hello", "", "Chorus line"]);
    }

    // Titles cleaned for the looser search.
    #[test]
    fn titles() {
        // Brackets and " - " go.
        assert_eq!(clean_title("Song (feat. X) [Live] - Remastered 2011"), "Song");
        // A plain title stays.
        assert_eq!(clean_title("Blinding Lights"), "Blinding Lights");
        // All in brackets: the original stays.
        assert_eq!(clean_title("(Intro)"), "(Intro)");
    }

    // LRCLIB records -> Lyrics.
    #[test]
    fn shapes() {
        // Instrumental.
        let instrumental = shape(&serde_json::json!({"instrumental": true}));
        // Found, instrumental, no lines.
        assert!(instrumental.found && instrumental.instrumental && instrumental.lines.is_empty());
        // Synced lines.
        let synced = shape(&serde_json::json!({"syncedLyrics": "[00:01.00]a\n[00:02.00]b", "plainLyrics": "a\nb"}));
        // Two lines from lrclib.
        assert!(synced.found && synced.lines.len() == 2 && synced.source == "lrclib");
        // Empty record.
        assert!(!shape(&serde_json::json!({"syncedLyrics": null, "plainLyrics": ""})).found);
    }

    // The song id never changes, and ignores capitals and outer spaces.
    #[test]
    fn ids() {
        // Same song, written differently.
        assert_eq!(song_id(" Song ", "ARTIST"), song_id("song", "artist"));
        // Always 16 hex digits.
        assert_eq!(song_id("a", "b").len(), 16);
        // Different songs, different ids.
        assert_ne!(song_id("a", "b"), song_id("b", "a"));
    }

    // Real call to LRCLIB (needs the internet): cargo test live_lrclib -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_lrclib() {
        // A well-known song.
        let found = lrclib_lookup("Blinding Lights", "The Weeknd", "", Some(200)).expect("LRCLIB reachable");
        // Show what came back.
        println!("found={} lines={} first={:?}", found.found, found.lines.len(), found.lines.first());
        // It must have synced lines.
        assert!(found.found && found.lines.len() > 10);
    }

    // Song names folded for comparing.
    #[test]
    fn folding() {
        // Accents go, signs go, capitals go.
        assert_eq!(fold("Tití Me Preguntó!"), "titimepregunto");
        // Other scripts stay.
        assert_eq!(fold("사랑 해"), "사랑해");
        // Only the first artist counts.
        assert_eq!(first_artist("Bad Bunny, Drake & Someone"), "Bad Bunny");
    }

    // Credit lines are recognised, sung lines are not.
    #[test]
    fn credits() {
        // "Lyrics by: someone".
        assert!(is_credit("作词 : 某人"));
        // Wide colon.
        assert!(is_credit("作曲：某人"));
        // A sung line that only starts with the same letter.
        assert!(!is_credit("曲终人散"));
        // English.
        assert!(!is_credit("Hello there"));
    }

    // NetEase search results: the right song is picked, the wrong ones are not.
    #[test]
    fn netease_pick() {
        // The right song (length in ms, 3 s off: fine).
        let right = serde_json::json!({"id": 7, "name": "Blinding Lights", "artists": [{"name": "The Weeknd"}], "duration": 203000});
        // Picked.
        assert_eq!(ne_pick(&right, "Blinding Lights - Remastered", "The Weeknd", Some(200)), Some(7));
        // Another artist.
        let other = serde_json::json!({"id": 8, "name": "Blinding Lights", "ar": [{"name": "Someone Else"}]});
        // Not picked.
        assert_eq!(ne_pick(&other, "Blinding Lights", "The Weeknd", None), None);
        // Same song, 30 s longer (another version).
        let long = serde_json::json!({"id": 9, "name": "Blinding Lights", "artists": [{"name": "The Weeknd"}], "dt": 230000});
        // Not picked.
        assert_eq!(ne_pick(&long, "Blinding Lights", "The Weeknd", Some(200)), None);
    }

    // Real call to NetEase (needs the internet): cargo test live_netease -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_netease() {
        // A well-known song.
        let found = netease_lookup("Blinding Lights", "The Weeknd", Some(200)).expect("NetEase reachable");
        // Show what came back.
        println!("netease found={} lines={} first={:?}", found.found, found.lines.len(), found.lines.first());
    }

    // Real run of the whole line search (needs the internet): cargo test live_line_search -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_line_search() {
        // When we start.
        let started = Instant::now();
        // A well-known song.
        let found = line_search("Blinding Lights", "The Weeknd", "", Some(200)).expect("a service reachable");
        // Show what came back and how long it took.
        println!("line search: source={} lines={} in {:?}", found.source, found.lines.len(), started.elapsed());
        // It must have synced lines.
        assert!(found.found && !found.lines.is_empty());
    }
}

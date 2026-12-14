// lyrics_words.rs: word-by-word lyrics (every word has its own time), the part Lyra got from Apple, NetEase and Kugou.
// lyrics.rs finds the line-by-line lyrics; this file reads the three word-by-word formats and checks that a word-timed answer is
// really the SAME song on the SAME clock as the lines, before it may replace them (a remix or a live version would light the words at the wrong moment).
// Step M5d-1: the readers (decoders) and the "same lyrics?" check. Steps M5d-2 / M5d-3 add the web calls and the race.

// Until step M5d-3 connects these to the lyrics command, some are only used by the tests below; this line stops the "never used" warnings meanwhile. (Remove it in M5d-3.)
#![allow(dead_code)]

// Read = lets us read all the bytes out of the zlib unpacker.
use std::io::Read;
// A counter and a lock that threads can share, and clock types for waiting and pausing.
use std::sync::{atomic::{AtomicU32, Ordering}, Mutex};
use std::time::{Duration, Instant};
// The channel the racing threads answer on.
use std::sync::mpsc::{channel, Receiver};
// The AES lock: Aes128 = AES with a 16-byte key; BlockEncrypt = lock one 16-byte block; KeyInit = make it from a key; GenericArray = the fixed-size byte box AES works on.
use aes::cipher::{generic_array::GenericArray, BlockEncrypt, KeyInit};
// The AES type itself.
use aes::Aes128;
// Engine = gives the base64 coder its .decode() / .encode().
use base64::Engine;
// Value = any JSON (Apple's answer).
use serde_json::Value;
// Our lyrics types and the credit-line check, from lyrics.rs.
use crate::lyrics::{is_credit, Line, Lyrics, Word};
// The shared web client and the name-comparing helpers from the line search.
use crate::lyrics::{agent, clean_title, first_artist, fold, lock, loosely_same, ne_pick, ne_search, NE_BROWSER};

// Kugou's fixed 16-byte key: every byte of its lyrics is XOR-ed with these, in turn (copied from Lyra's lyrics_sources.py).
const KRC_KEY: [u8; 16] = [0x40, 0x47, 0x61, 0x77, 0x5E, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2D, 0xCE, 0xD2, 0x6E, 0x69];
// NetEase's fixed AES key for its desktop-app requests ("eapi").
const EAPI_KEY: &[u8; 16] = b"e82ckenh8dichen8";
// Signs that never get a space in front of them when Apple's word pieces are joined ("word," not "word ,").
const NO_SPACE_BEFORE: [char; 11] = [',', '.', '?', '!', ':', ';', ')', ']', '}', '\'', '\u{2019}'];

// Two lines "read the same" when at least this share of their letters agree (Lyra measured: the same line written a little differently scores 0.71-0.95, two different lines 0.19-0.50).
const SAME_LINE: f64 = 0.72;
// At least this share of the word-timed lines must read like one of our lines.
const SAME_MIN_MATCH: f64 = 0.6;
// And the matching lines may be at most this far apart in time (the middle value), in milliseconds.
const SAME_MAX_SHIFT_MS: i64 = 2500;

// ── Reading the word-by-word formats ──

// A credit line (not sung): the Chinese ones from lyrics.rs, plus English "Lyrics: ...", "Music: ...", "Composer: ..." that Kugou adds.
fn credit(text: &str) -> bool {
    // The English credit words.
    const WORDS: [&str; 8] = ["lyrics", "lyric", "music", "composer", "producer", "arranger", "written", "lyricist"];
    // The line in lower case, without spaces at the front.
    let lower = text.trim_start().to_lowercase();
    // Chinese credit, or an English credit word followed by ":" or "：".
    is_credit(text) || WORDS.iter().any(|word| {
        // Does it start with the word, then maybe spaces, then a colon?
        lower.strip_prefix(word).map(|rest| rest.trim_start().starts_with([':', '：'])).unwrap_or(false)
    })
}

// One time mark at the very start of `text`: "(a,b,c)" for NetEase or "<a,b,c>" for Kugou. Gives (a, b, how many bytes the mark takes). None = not a mark (for example a sung "(oh)").
fn read_mark(text: &str, open: char, close: char) -> Option<(i64, i64, usize)> {
    // Must start with the opening sign.
    let rest = text.strip_prefix(open)?;
    // Where it closes.
    let end = rest.find(close)?;
    // The numbers inside, split at the commas.
    let mut parts = rest[..end].split(',');
    // First number: when the word starts.
    let a = parts.next()?.trim().parse::<i64>().ok()?;
    // Second number: how long it lasts.
    let b = parts.next()?.trim().parse::<i64>().ok()?;
    // A third number may follow (always 0 or -1, unused), but it must be a number.
    if let Some(third) = parts.next() {
        // Not a number: this is sung text, not a mark.
        third.trim().parse::<i64>().ok()?;
    }
    // A fourth part: not a mark.
    if parts.next().is_some() {
        // Not a mark.
        return None;
    }
    // The two numbers and the mark's length (opening sign + inside + closing sign).
    Some((a, b, open.len_utf8() + end + close.len_utf8()))
}

// The body of a word-timed line -> its words. Each mark starts a new word; the text up to the next mark is the word. `base` is added to every start (Kugou counts from the line's start, NetEase from the song's start).
fn read_words(body: &str, open: char, close: char, base: i64) -> Vec<Word> {
    // The finished words.
    let mut words = Vec::new();
    // The word being read: (start, length, text so far).
    let mut current: Option<(i64, i64, String)> = None;
    // Where we are in the body (in bytes).
    let mut i = 0;
    // Until the end of the body.
    while i < body.len() {
        // What is left.
        let rest = &body[i..];
        // A mark here?
        if let Some((start, length, size)) = read_mark(rest, open, close) {
            // Finish the word before it (skip it if it had no text).
            if let Some((t, d, text)) = current.take() {
                // Only words with text.
                if !text.is_empty() {
                    // Keep it.
                    words.push(Word { t, d, text });
                }
            }
            // Begin the new word (a length of at least 1 ms).
            current = Some((base + start, length.max(1), String::new()));
            // Jump over the mark.
            i += size;
        } else {
            // A normal letter: the next one in the body.
            let ch = rest.chars().next().unwrap_or(' ');
            // Add it to the current word (letters before the first mark are dropped).
            if let Some((_, _, text)) = current.as_mut() {
                // Add.
                text.push(ch);
            }
            // Move past it.
            i += ch.len_utf8();
        }
    }
    // Finish the last word.
    if let Some((t, d, text)) = current {
        // Only if it has text.
        if !text.is_empty() {
            // Keep it.
            words.push(Word { t, d, text });
        }
    }
    // Done.
    words
}

// One "word" that holds several words = the whole line has ONE time, not word timing: such a line is sent without words (the page would light it all at once).
fn one_blob(words: &[Word]) -> bool {
    // Exactly one entry with more than one word in it.
    words.len() == 1 && words[0].text.split_whitespace().count() > 1
}

// Words -> one Line (its text = the words joined). None = no text, or a credit line.
fn word_line(words: Vec<Word>) -> Option<Line> {
    // The first word's start is the line's start.
    let t = words.first()?.t;
    // The words joined (each keeps its own space), trimmed.
    let text = words.iter().map(|w| w.text.as_str()).collect::<String>().trim().to_string();
    // Empty or a credit: no line.
    if text.is_empty() || credit(&text) {
        // Nothing.
        return None;
    }
    // Without words when it is really one blob.
    let words = if one_blob(&words) { None } else { Some(words) };
    // The line.
    Some(Line { t, text, words })
}

// "[start,length]rest" at the start of a line -> (start, rest). None = not a timed line (NetEase also sends JSON credit lines).
fn line_head(raw: &str) -> Option<(i64, &str)> {
    // Must start with "[".
    let rest = raw.trim().strip_prefix('[')?;
    // Where it closes.
    let end = rest.find(']')?;
    // The two numbers inside.
    let (start, length) = rest[..end].split_once(',')?;
    // The length must be a number too (it is not used: each word has its own).
    length.trim().parse::<i64>().ok()?;
    // The start and what follows the "]".
    Some((start.trim().parse().ok()?, &rest[end + 1..]))
}

// Sort lines by time (stable: equal times keep their order).
fn sorted(mut lines: Vec<Line>) -> Vec<Line> {
    // Sort.
    lines.sort_by_key(|line| line.t);
    // Hand back.
    lines
}

// NetEase's word format "YRC": [lineStart,lineLength](wordStart,wordLength,0)word(...)next ... Word starts count from the start of the song.
pub fn parse_yrc(text: &str) -> Vec<Line> {
    // Every timed line -> a Line (lines that are not timed, or credits, are skipped).
    sorted(text.lines().filter_map(|raw| line_head(raw).and_then(|(_, body)| word_line(read_words(body, '(', ')', 0)))).collect())
}

// Kugou's word format "KRC": [lineStart,lineLength]<offset,length,0>word<...>next ... Word offsets count from the start of the LINE.
pub fn parse_krc(text: &str) -> Vec<Line> {
    // Every timed line -> a Line, adding the line's start to each word.
    sorted(text.lines().filter_map(|raw| line_head(raw).and_then(|(start, body)| word_line(read_words(body, '<', '>', start)))).collect())
}

// Kugou's download answer ("content") -> KRC text. Base64 text -> bytes; drop the "krc1" label; XOR with the key; unpack (zlib). None = not readable.
pub fn decode_krc(content: &str) -> Option<String> {
    // Base64 -> bytes.
    let raw = base64::engine::general_purpose::STANDARD.decode(content.trim()).ok()?;
    // Without the 4-byte label "krc1" in front.
    let raw = raw.strip_prefix(b"krc1").unwrap_or(&raw);
    // Undo the XOR with the 16-byte key (byte 0 with key byte 0, ... byte 16 with key byte 0 again).
    let packed: Vec<u8> = raw.iter().enumerate().map(|(i, byte)| byte ^ KRC_KEY[i % 16]).collect();
    // The unpacked bytes.
    let mut plain = Vec::new();
    // Unpack (zlib).
    flate2::read::ZlibDecoder::new(&packed[..]).read_to_end(&mut plain).ok()?;
    // Bytes -> text (a broken letter becomes "?" instead of failing).
    Some(String::from_utf8_lossy(&plain).into_owned())
}

// The other way round (only for the tests: proves decode_krc undoes what Kugou does).
#[cfg(test)]
fn encode_krc(text: &str) -> String {
    // Write is needed to push bytes into the packer.
    use std::io::Write;
    // The zlib packer.
    let mut packer = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    // Pack the text.
    packer.write_all(text.as_bytes()).unwrap();
    // The packed bytes.
    let packed = packer.finish().unwrap();
    // "krc1" + the XOR-ed bytes.
    let mut out = b"krc1".to_vec();
    // XOR each byte with the key.
    out.extend(packed.iter().enumerate().map(|(i, byte)| byte ^ KRC_KEY[i % 16]));
    // As base64.
    base64::engine::general_purpose::STANDARD.encode(out)
}

// A whole number from the first of these JSON values that is a number (Apple uses "timestamp" or "start", "endtime" or "end").
fn number(values: &[Option<&Value>]) -> Option<i64> {
    // The first one that is a number (whole or with decimals; true / false do not count).
    values.iter().flatten().find_map(|value| value.as_i64().or_else(|| value.as_f64().map(|f| f as i64)))
}

// Apple Music's lyrics (from the lyrics.paxsenix.org proxy) -> lines. Each row is a line, its "text" a list of word pieces with their own times; "part": true = the piece continues into the next one (a syllable, no space). Never fails.
pub fn parse_apple(answer: &Value) -> Vec<Line> {
    // The rows: the "content" list, or the answer itself when it is the list.
    let rows = answer.get("content").unwrap_or(answer).as_array().cloned().unwrap_or_default();
    // The lines we make.
    let mut out = Vec::new();
    // Each row.
    for row in &rows {
        // The row's start.
        let Some(row_t) = number(&[row.get("timestamp"), row.get("start")]) else { continue };
        // The row's end (used for the last word's length).
        let row_end = number(&[row.get("endtime"), row.get("end")]);
        // The word pieces that have text.
        let parts: Vec<&Value> = row.get("text").and_then(Value::as_array).map(|list| {
            // Only pieces with real text.
            list.iter().filter(|p| p.get("text").and_then(Value::as_str).is_some_and(|s| !s.trim().is_empty())).collect()
        }).unwrap_or_default();
        // A row without text: skip (an empty backing-vocal row).
        if parts.is_empty() {
            // Skip.
            continue;
        }
        // A piece's text.
        let text_of = |p: &Value| p.get("text").and_then(Value::as_str).unwrap_or("").to_string();
        // Does a piece glue onto the next one?
        let glued = |p: &Value| p.get("part").and_then(Value::as_bool).unwrap_or(false);
        // The words with their times (emptied if one piece has no time).
        let mut words: Vec<Word> = Vec::new();
        // Each piece.
        for (i, part) in parts.iter().enumerate() {
            // Its start; none = this row has no word timing at all.
            let Some(t) = number(&[part.get("timestamp"), part.get("start")]) else {
                // Forget the words of this row.
                words.clear();
                // Stop.
                break;
            };
            // The next piece, if any.
            let next = parts.get(i + 1);
            // Its end: its own, else the next piece's start, else the row's end.
            let end = number(&[part.get("endtime"), part.get("end")]).or_else(|| next.and_then(|n| number(&[n.get("timestamp"), n.get("start")]))).or(row_end);
            // Its text.
            let mut body = text_of(part);
            // A space after it, unless it glues onto the next piece or the next starts with a sign like "," or ".".
            if let Some(n) = next {
                // Not glued, and the next does not start with a no-space sign.
                if !glued(part) && !text_of(n).starts_with(NO_SPACE_BEFORE) {
                    // Add the space.
                    body.push(' ');
                }
            }
            // The word (length 300 ms when Apple gave no end at all).
            words.push(Word { t, d: end.map(|e| (e - t).max(1)).unwrap_or(300), text: body });
        }
        // The line's text: the joined words, or (without timing) the pieces joined with spaces.
        let text = if words.is_empty() {
            // Pieces joined: glued ones without a space.
            parts.iter().enumerate().map(|(i, p)| if glued(p) && i + 1 < parts.len() { text_of(p) } else { text_of(p) + " " }).collect::<String>()
        } else {
            // The words joined.
            words.iter().map(|w| w.text.as_str()).collect::<String>()
        };
        // Trimmed.
        let text = text.trim().to_string();
        // The line's start: its first word, else the row's start.
        let t = words.first().map(|w| w.t).unwrap_or(row_t);
        // Words only when there are some and they are not one blob.
        let words = if words.is_empty() || one_blob(&words) { None } else { Some(words) };
        // Keep the line.
        out.push(Line { t, text, words });
    }
    // Sorted by time.
    sorted(out)
}

// ── NetEase's locked ("eapi") request ──

// Locks bytes with AES-128 in ECB mode (each 16-byte block on its own), after padding them to a multiple of 16 the standard way (PKCS7: N bytes of value N).
fn aes_lock(data: &[u8]) -> Vec<u8> {
    // The AES machine with NetEase's key.
    let cipher = Aes128::new(GenericArray::from_slice(EAPI_KEY));
    // How many padding bytes (1 to 16).
    let pad = 16 - data.len() % 16;
    // The data plus the padding.
    let mut buffer = data.to_vec();
    // Add `pad` bytes of value `pad`.
    buffer.extend(std::iter::repeat_n(pad as u8, pad));
    // Lock each block in place.
    for block in buffer.chunks_mut(16) {
        // Lock it.
        cipher.encrypt_block(GenericArray::from_mut_slice(block));
    }
    // The locked bytes.
    buffer
}

// The "params" value of a NetEase eapi request: "path-36cd479b6b5-json-36cd479b6b5-md5", locked with AES, written as upper-case hex. (The recipe of NetEase's own desktop app, copied from Lyra.)
pub fn eapi_params(path: &str, payload: &str) -> String {
    // The check code: md5 of "nobody<path>use<json>md5forencrypt", as hex.
    let digest = format!("{:x}", md5::compute(format!("nobody{path}use{payload}md5forencrypt")));
    // The text that gets locked.
    let text = format!("{path}-36cd479b6b5-{payload}-36cd479b6b5-{digest}");
    // Lock it and write each byte as two upper-case hex digits.
    aes_lock(text.as_bytes()).iter().map(|byte| format!("{byte:02X}")).collect()
}

// ── Is a word-timed answer the same lyrics as our lines? ──

// A line reduced to its letters and digits (any script), lower case: "Ain't In LA!" -> "aintinla".
fn norm_line(text: &str) -> Vec<char> {
    // Lower case, letters and digits only.
    text.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect()
}

// How alike two lines are, from 0 (nothing in common) to 1 (the same): twice the longest common run of letters (in order, gaps allowed) divided by both lengths.
fn likeness(a: &[char], b: &[char]) -> f64 {
    // Two empty lines: nothing to compare.
    if a.is_empty() || b.is_empty() {
        // Not alike.
        return 0.0;
    }
    // One row of the classic "longest common subsequence" table (we only need the previous row).
    let mut row = vec![0usize; b.len() + 1];
    // Each letter of a.
    for &x in a {
        // The value up-left of the cell we are filling.
        let mut diagonal = 0;
        // Each letter of b.
        for (j, &y) in b.iter().enumerate() {
            // Remember the old value of this cell (it becomes the next diagonal).
            let above = row[j + 1];
            // Same letter: one more than up-left; otherwise the best of left and above.
            row[j + 1] = if x == y { diagonal + 1 } else { row[j].max(above) };
            // Move on.
            diagonal = above;
        }
    }
    // 2 * common / total.
    2.0 * row[b.len()] as f64 / (a.len() + b.len()) as f64
}

// Do two (normalised) lines read the same? Equal, or one contains most of the other (an "(oh)" on one side only), or at least SAME_LINE alike (an ad-lib, a spelling, a clean / explicit word).
fn same_line(a: &[char], b: &[char]) -> bool {
    // Empty: no.
    if a.is_empty() || b.is_empty() {
        // No.
        return false;
    }
    // Equal: yes.
    if a == b {
        // Yes.
        return true;
    }
    // The shorter and the longer one.
    let (short, long) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    // Very short lines prove nothing ("oh", "yeah").
    if short.len() < 6 {
        // No.
        return false;
    }
    // The short one sits inside the long one and is most of it.
    if short.len() as f64 >= 0.7 * long.len() as f64 && long.windows(short.len()).any(|w| w == short) {
        // Yes.
        return true;
    }
    // Alike enough.
    likeness(a, b) >= SAME_LINE
}

// For each word-timed line that reads like one of ours: how far apart the two are in time (theirs minus ours, the nearest match for a repeated chorus).
// None when the two lyrics do not read the same (too different a number of lines, or too few lines that match).
fn shifts(have: &[Line], cand: &[Line]) -> Option<Vec<i64>> {
    // Nothing to compare, or a very different number of lines (another edit of the song).
    if have.is_empty() || cand.is_empty() || have.len().abs_diff(cand.len()) > 2.max(have.len() / 4) {
        // Not the same.
        return None;
    }
    // Our lines, normalised, with their times (empty lines left out).
    let ours: Vec<(Vec<char>, i64)> = have.iter().map(|l| (norm_line(&l.text), l.t)).filter(|(n, _)| !n.is_empty()).collect();
    // The distances found.
    let mut found = Vec::new();
    // How many of their lines had text.
    let mut wanted = 0;
    // Each of their lines.
    for line in cand {
        // Normalised.
        let norm = norm_line(&line.text);
        // Empty: skip.
        if norm.is_empty() {
            // Skip.
            continue;
        }
        // One more line to match.
        wanted += 1;
        // The nearest of our lines that reads the same.
        if let Some(shift) = ours.iter().filter(|(n, _)| same_line(&norm, n)).map(|(_, t)| line.t - t).min_by_key(|s| s.abs()) {
            // Keep the distance.
            found.push(shift);
        }
    }
    // Too few lines matched.
    if wanted == 0 || (found.len() as f64) < SAME_MIN_MATCH * wanted as f64 {
        // Not the same.
        return None;
    }
    // The distances.
    Some(found)
}

// The middle value of a list (sorted first).
fn median(mut values: Vec<i64>) -> i64 {
    // Sort.
    values.sort_unstable();
    // The middle one (0 for an empty list).
    values.get(values.len() / 2).copied().unwrap_or(0)
}

// Same lyrics AND the same clock: most lines read the same and the middle time distance is at most SAME_MAX_SHIFT_MS.
pub fn same_lyrics(have: &[Line], cand: &[Line]) -> bool {
    // The distances, as sizes (ignoring early / late).
    shifts(have, cand).is_some_and(|found| median(found.into_iter().map(i64::abs).collect()) <= SAME_MAX_SHIFT_MS)
}

// Same text, whatever the clock: Some(middle time distance in ms, theirs minus ours). Used for Apple, whose clock is the streaming master's (the one Spotify plays).
pub fn text_shift(have: &[Line], cand: &[Line]) -> Option<i64> {
    // The middle distance, when the text matches.
    shifts(have, cand).map(median)
}

// May the word-timed answer `cand` replace the line lyrics `base`? An instrumental never; Apple when the text is the same (its clock wins);
// the others when the text AND the clock agree; anything when we have no lines at all.
pub fn accept(base: &Lyrics, cand: &Lyrics) -> bool {
    // A song without singing gets no words.
    if base.instrumental {
        // No.
        return false;
    }
    // No lines of our own: nothing to check against.
    if base.lines.is_empty() {
        // Yes.
        return true;
    }
    // Apple: the same text is enough.
    if cand.source == "apple" {
        // Same text?
        return text_shift(&base.lines, &cand.lines).is_some();
    }
    // Others: same text and same clock.
    same_lyrics(&base.lines, &cand.lines)
}

// Tests: run with "cargo test lyrics_words". No internet needed.
// ── Kugou (step M5d-2a): word-by-word lyrics in three calls (find the song, find its lyric files, download one). ──

// One call to Kugou: the address plus its "?name=value" parts -> the answer read as JSON. Err = the service could not be reached or sent rubbish.
fn kugou_json(url: &str, params: &[(&str, &str)]) -> Result<Value, String> {
    // The address, built by hand: Kugou reads "+" as a real plus sign, and ureq's own "query" writes spaces as "+" (the search then finds only covers).
    let mut address = url.to_string();
    // Add every "?name=value" part: "?" before the first, "&" before the others.
    for (i, (name, value)) in params.iter().enumerate() {
        // The separator, the name and "=".
        address.push_str(&format!("{}{name}=", if i == 0 { '?' } else { '&' }));
        // The value, byte by byte.
        for byte in value.bytes() {
            // Plain letters, digits and - . _ ~ stay as they are.
            if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) {
                // Keep it.
                address.push(byte as char);
            } else {
                // Everything else becomes %XX (a space = %20).
                address.push_str(&format!("%{byte:02X}"));
            }
        }
    }
    // Start a request that looks like a normal browser.
    let request = agent().get(&address).set("User-Agent", NE_BROWSER);
    // Send it and read the answer as text; "?" stops here with the error.
    let text = request.call().map_err(|e| e.to_string())?.into_string().map_err(|e| e.to_string())?;
    // Text -> JSON.
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

// Is this Kugou search result our song? Title, first artist and length (12 s of slack) must fit.
fn kugou_fits(song: &Value, title: &str, artist: &str, duration_s: Option<i64>) -> bool {
    // What we want, cleaned and folded (lower case, no accents or punctuation).
    let (want_title, want_artist) = (fold(&clean_title(title)), fold(first_artist(artist)));
    // What Kugou calls it.
    let got_title = fold(song["songname"].as_str().unwrap_or(""));
    // Who Kugou says sings it.
    let got_artist = fold(song["singername"].as_str().unwrap_or(""));
    // Kugou often puts "Artist - Title" in the title, so the artist may be found there instead.
    let artist_ok = loosely_same(&want_artist, &got_artist) || got_title.contains(&want_artist);
    // Too far from our length? Only judged when both lengths are known.
    let length_ok = match (duration_s, song["duration"].as_i64()) {
        // Both known: at most 12 seconds apart.
        (Some(want), Some(got)) if got > 0 => (want - got).abs() <= 12,
        // Otherwise there is nothing to compare.
        _ => true,
    };
    // All three must agree.
    loosely_same(&want_title, &got_title) && artist_ok && length_ok
}

// Kugou's word-by-word lyrics. Ok(Some) = found; Ok(None) = Kugou does not have them; Err = a call failed.
pub fn kugou_words(title: &str, artist: &str, duration_s: Option<i64>) -> Result<Option<Lyrics>, String> {
    // The search words: cleaned title + first artist.
    let keyword = format!("{} {}", clean_title(title), first_artist(artist));
    // Call 1: search for the song.
    let found = kugou_json("https://mobileservice.kugou.com/api/v3/search/song", &[("format", "json"), ("keyword", &keyword), ("page", "1"), ("pagesize", "8"), ("showtype", "1")])?;
    // The list of songs (empty when the answer has none).
    let songs = found["data"]["info"].as_array().cloned().unwrap_or_default();
    // Try at most 3 songs that fit.
    for song in songs.iter().filter(|song| kugou_fits(song, title, artist, duration_s)).take(3) {
        // The song's fingerprint; without one it cannot be asked about.
        let Some(hash) = song["hash"].as_str() else { continue };
        // Its length in milliseconds, as text.
        let length = (song["duration"].as_i64().or(duration_s).unwrap_or(0) * 1000).to_string();
        // Call 2: which lyric files exist for it?
        let list = kugou_json("https://lyrics.kugou.com/search", &[("ver", "1"), ("man", "yes"), ("client", "pc"), ("keyword", &keyword), ("duration", &length), ("hash", hash)])?;
        // Look at the first 2 files.
        for file in list["candidates"].as_array().into_iter().flatten().take(2) {
            // The id may arrive as text or as a number.
            let id = file["id"].as_str().map(str::to_string).or_else(|| file["id"].as_i64().map(|n| n.to_string()));
            // Both the id and the access key are needed.
            let (Some(id), Some(key)) = (id, file["accesskey"].as_str()) else { continue };
            // Call 3: download it in the word format.
            let download = kugou_json("https://lyrics.kugou.com/download", &[("ver", "1"), ("client", "pc"), ("id", &id), ("accesskey", key), ("fmt", "krc"), ("charset", "utf8")])?;
            // Unlock and unpack the text; skip a file that cannot be read.
            let Some(text) = download["content"].as_str().and_then(decode_krc) else { continue };
            // Text -> timed lines.
            let lines = parse_krc(&text);
            // At least 3 lines with real word times, or it is not worth using.
            if lines.iter().filter(|line| line.words.is_some()).count() >= 3 {
                // Found.
                return Ok(Some(Lyrics { found: true, instrumental: false, lines, plain: String::new(), word_timed: true, source: "kugou".to_string() }));
            }
        }
    }
    // Every call worked, but nothing usable.
    Ok(None)
}

// ── NetEase word-by-word (step M5d-2b), the same way Lyra asks: the desktop app's own "eapi" request. ──

// The lyric answer of one NetEase song (it has "yrc" when the song has word timing).
fn netease_yrc(id: i64) -> Result<Value, String> {
    // The time in milliseconds, used as a request number.
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0).to_string();
    // What the desktop app sends: the song, "all versions", and who is asking.
    let payload = serde_json::json!({
        // The song and the version switches (all 0 = send everything).
        "id": id, "cp": false, "tv": 0, "lv": 0, "rv": 0, "kv": 0, "yv": 0, "ytv": 0, "yrv": 0, "csrf_token": "",
        // The app's description of itself.
        "header": { "os": "pc", "appver": "2.10.2.200154", "osver": "Microsoft-Windows-10-Professional-build-19045-64bit", "channel": "netease", "__csrf": "", "requestId": stamp }
    });
    // Lock it the way the app does.
    let params = eapi_params("/api/song/lyric/v1", &payload.to_string());
    // Send it, looking like the NetEase desktop app.
    let answer = agent()
        // The app's own address.
        .post("https://interface3.music.163.com/eapi/song/lyric/v1")
        // The desktop app's name.
        .set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36 Chrome/91.0.4472.164 NeteaseMusicDesktop/2.10.2.200154")
        // Where the request claims to come from.
        .set("Referer", "https://music.163.com/")
        // The desktop app's cookie.
        .set("Cookie", "os=pc; appver=2.10.2.200154; osver=Microsoft-Windows-10-Professional-build-19045-64bit; channel=netease; __csrf=")
        // The locked text goes as a form field.
        .send_form(&[("params", params.as_str())])
        // A failed call stops here.
        .map_err(|e| e.to_string())?
        // The answer as text.
        .into_string()
        // A broken answer stops here too.
        .map_err(|e| e.to_string())?;
    // Text -> JSON.
    serde_json::from_str(&answer).map_err(|e| e.to_string())
}

// NetEase's word-by-word lyrics. Ok(Some) = found; Ok(None) = not there; Err = a call failed.
pub fn netease_words(title: &str, artist: &str, duration_s: Option<i64>) -> Result<Option<Lyrics>, String> {
    // Search "title artist" (all artists, as Lyra does).
    let songs = ne_search(&format!("{} {}", clean_title(title), artist))?;
    // Every result that is really our song, until one has word timing.
    for id in songs.iter().filter_map(|song| ne_pick(song, title, artist, duration_s)) {
        // Its lyric answer.
        let answer = netease_yrc(id)?;
        // The word text is at yrc.lyric (empty when there is none).
        let lines = parse_yrc(answer["yrc"]["lyric"].as_str().unwrap_or(""));
        // At least one line with real word times.
        if lines.iter().any(|line| line.words.is_some()) {
            // Found.
            return Ok(Some(Lyrics { found: true, instrumental: false, lines, plain: String::new(), word_timed: true, source: "netease".to_string() }));
        }
    }
    // Nothing usable.
    Ok(None)
}

// A test that really goes online (cargo test live_yrc -- --ignored --nocapture).
#[cfg(test)]
#[test]
#[ignore]
fn live_yrc() {
    // The same well-known song.
    let answer = netease_words("Blinding Lights", "The Weeknd", Some(200));
    // Print the line count, or why not.
    println!("{:?}", answer.map(|found| found.map(|lyrics| lyrics.lines.len())));
}

// ── Apple (step M5d-2c), Lyra's way: iTunes finds the track id, the paxsenix proxy gives Apple's timed lyrics. ──

// Songs in a row that ended with the proxy busy (5 of them = it is probably down, so ask only once).
static PAX_STREAK: AtomicU32 = AtomicU32::new(0);

// Searches one country's iTunes shop and gives the id of the first result that is really our song.
fn apple_id(title: &str, artist: &str, duration_s: Option<i64>, country: &str) -> Result<Option<i64>, String> {
    // Ask for up to 8 songs matching "title artist".
    let text = agent().get("https://itunes.apple.com/search").set("User-Agent", NE_BROWSER)
        // The search words and the shop.
        .query("term", &format!("{} {}", clean_title(title), artist)).query("entity", "song").query("limit", "8").query("country", country)
        // Send, then read as text.
        .call().map_err(|e| e.to_string())?.into_string().map_err(|e| e.to_string())?;
    // Text -> JSON.
    let answer: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    // What we want, folded.
    let (want_title, want_artist) = (fold(&clean_title(title)), fold(first_artist(artist)));
    // The first result where artist, title and length (12 s of slack) fit.
    Ok(answer["results"].as_array().into_iter().flatten().find(|song| {
        // Artist and title.
        loosely_same(&want_artist, &fold(song["artistName"].as_str().unwrap_or("")))
            && loosely_same(&want_title, &fold(song["trackName"].as_str().unwrap_or("")))
            // Length, only when both are known.
            && match (duration_s, song["trackTimeMillis"].as_i64()) { (Some(want), Some(got)) => (got / 1000 - want).abs() <= 12, _ => true }
    }).and_then(|song| song["trackId"].as_i64()))
}

// Asks the proxy for one track. The proxy is slow for songs it has not fetched yet, so "busy" is asked again after 2, 3, 4 and 6 s.
// Ok(Some) = an answer; Ok(None) = no lyrics, or still busy (a miss, not a failure); Err = a real failure.
fn pax_json(id: i64) -> Result<Option<Value>, String> {
    // The waits between asks.
    let waits: &[u64] = if PAX_STREAK.load(Ordering::Relaxed) < 5 { &[2, 3, 4, 6] } else { &[] };
    // One first ask plus one after each wait.
    for attempt in 0..=waits.len() {
        // Ask, with 20 seconds of patience.
        let result = agent().get("https://lyrics.paxsenix.org/apple-music/lyrics").set("User-Agent", NE_BROWSER)
            .query("id", &id.to_string()).timeout(Duration::from_secs(20)).call();
        // How long the service asks us to wait, if it says.
        let mut asked_wait = 0;
        // What happened?
        match result {
            // An answer.
            Ok(response) => {
                // The proxy works again.
                PAX_STREAK.store(0, Ordering::Relaxed);
                // Text -> JSON.
                let text = response.into_string().map_err(|e| e.to_string())?;
                return serde_json::from_str(&text).map(Some).map_err(|e| e.to_string());
            }
            // No lyrics for this id.
            Err(ureq::Error::Status(404, _)) => return Ok(None),
            // Busy: remember a "Retry-After" (never more than 10 s).
            Err(ureq::Error::Status(429 | 500..=599, response)) => asked_wait = response.header("Retry-After").and_then(|v| v.parse::<u64>().ok()).unwrap_or(0).min(10),
            // Any other refusal is a failure.
            Err(ureq::Error::Status(code, _)) => return Err(format!("HTTP {code}")),
            // No answer in time counts as busy; on the last ask a dead network is a failure.
            Err(error) => if attempt == waits.len() && !error.to_string().contains("timed out") { return Err(error.to_string()) },
        }
        // Wait before the next ask.
        if let Some(wait) = waits.get(attempt) {
            std::thread::sleep(Duration::from_secs((*wait).max(asked_wait)));
        }
    }
    // Still busy: count it, and call it a miss.
    PAX_STREAK.fetch_add(1, Ordering::Relaxed);
    Ok(None)
}

// Apple's word-by-word lyrics: try the shops in turn, sending at most two track ids to the proxy.
pub fn apple_words(title: &str, artist: &str, duration_s: Option<i64>) -> Result<Option<Lyrics>, String> {
    // The ids already tried.
    let mut asked: Vec<i64> = Vec::new();
    // Lyra's shop order.
    for country in ["US", "GB", "FR", "DE", "JP", "BR"] {
        // The song in this shop; a new id only.
        let Some(id) = apple_id(title, artist, duration_s, country)?.filter(|id| !asked.contains(id)) else { continue };
        asked.push(id);
        // The proxy's answer; a miss or busy ends the search.
        let Some(answer) = pax_json(id)? else { return Ok(None) };
        // Read the lines.
        let lines = parse_apple(&answer);
        // Real word times: done.
        if lines.iter().any(|line| line.words.is_some()) {
            return Ok(Some(Lyrics { found: true, instrumental: false, lines, plain: String::new(), word_timed: true, source: "apple".to_string() }));
        }
        // Two ids are enough.
        if asked.len() >= 2 {
            break;
        }
    }
    // Nothing usable.
    Ok(None)
}

// ── The pause: a source that failed 3 times in a row is left alone for 10 minutes. ──

// For each source name: failures in a row, and until when it is paused.
static HEALTH: Mutex<Vec<(&str, u32, Option<Instant>)>> = Mutex::new(Vec::new());

// Is this source resting right now?
pub fn paused(source: &str) -> bool {
    // Look for a pause that has not ended yet.
    lock(&HEALTH).iter().any(|(name, _, until)| *name == source && until.is_some_and(|u| Instant::now() < u))
}

// Note how a search went: ok = the service answered (found or not).
pub fn note(source: &'static str, ok: bool) {
    // The list, locked while we change it.
    let mut list = lock(&HEALTH);
    // This source's row, made the first time.
    let i = list.iter().position(|row| row.0 == source).unwrap_or_else(|| { list.push((source, 0, None)); list.len() - 1 });
    // An answer clears the count; a failure adds one.
    list[i].1 = if ok { 0 } else { list[i].1 + 1 };
    // Three in a row: pause for 10 minutes and start counting again.
    if list[i].1 >= 3 {
        list[i] = (source, 0, Some(Instant::now() + Duration::from_secs(600)));
    }
}

// ── The race (step M5d-3): ask all word sources at once. ──

// One word source: its name and the function that asks it.
type Source = (&'static str, fn(&str, &str, Option<i64>) -> Result<Option<Lyrics>, String>);

// Starts one thread per source that is not paused. Answers arrive on the channel as they finish (Err = that source failed).
// The bool is true when no source had to be skipped.
pub fn start_words(title: &str, artist: &str, duration_s: Option<i64>) -> (Receiver<Result<Option<Lyrics>, String>>, bool) {
    // The three sources.
    let sources: [Source; 3] = [("apple", apple_words), ("kugou", kugou_words), ("netease", netease_words)];
    // The channel: many senders, one receiver.
    let (sender, receiver) = channel();
    // Stays true unless a source is resting.
    let mut all = true;
    for (name, ask) in sources {
        // Resting: leave it alone.
        if paused(name) {
            all = false;
            continue;
        }
        // Copies for the thread to own.
        let (sender, title, artist) = (sender.clone(), title.to_string(), artist.to_string());
        std::thread::spawn(move || {
            // Ask.
            let answer = ask(&title, &artist, duration_s);
            // Remember whether the service works.
            note(name, answer.is_ok());
            // Hand it over (nobody listening any more is fine).
            let _ = sender.send(answer);
        });
    }
    // The channel closes by itself when the last thread has answered.
    (receiver, all)
}

// Online test (cargo test live_apple -- --ignored --nocapture).
#[cfg(test)]
#[test]
#[ignore]
fn live_apple() {
    // The same well-known song.
    let answer = apple_words("Blinding Lights", "The Weeknd", Some(200));
    // Print the line count, or why not.
    println!("{:?}", answer.map(|found| found.map(|lyrics| lyrics.lines.len())));
}

// A test that really goes online (run by hand: cargo test live_kugou -- --ignored --nocapture).
#[cfg(test)]
#[test]
#[ignore]
fn live_kugou() {
    // A well-known song.
    let answer = kugou_words("Blinding Lights", "The Weeknd", Some(200));
    // Print how many lines came back, or why not.
    println!("{:?}", answer.map(|found| found.map(|lyrics| lyrics.lines.len())));
}

#[cfg(test)]
mod tests {
    // Everything from the file above.
    use super::*;
    // BlockDecrypt = unlock one AES block (only the eapi test needs it).
    use aes::cipher::BlockDecrypt;

    // A line with only a time and text, for the comparisons.
    fn line(t: i64, text: &str) -> Line {
        // No words.
        Line { t, text: text.into(), words: None }
    }

    // NetEase YRC: absolute word times, JSON credit line skipped, a one-blob line sent without words.
    #[test]
    fn yrc() {
        // The text.
        let text = "{\"t\":0,\"c\":[{\"tx\":\"作词: \"}]}\n[1000,900](1000,400,0)Hel(1400,500,0)lo \n[2000,800](2000,800,0)whole line here";
        // Read it.
        let lines = parse_yrc(text);
        // Two lines.
        assert_eq!(lines.len(), 2);
        // The first has 2 word pieces at 1000 and 1400.
        assert_eq!(lines[0].words.as_ref().unwrap().iter().map(|w| w.t).collect::<Vec<_>>(), vec![1000, 1400]);
        // Its text.
        assert_eq!(lines[0].text, "Hello");
        // The second is one blob: no words.
        assert!(lines[1].words.is_none());
    }

    // Kugou KRC: word offsets from the line start; locked and unlocked again gives the same text; credits skipped.
    #[test]
    fn krc() {
        // The text.
        let text = "[id:1]\n[0,500]<0,100,0>Lyrics: <100,100,0>Someone\n[5000,1000]<0,300,0>Hi <300,400,0>there";
        // Through Kugou's packing and back.
        let unpacked = decode_krc(&encode_krc(text)).unwrap();
        // The same text.
        assert_eq!(unpacked, text);
        // Read it.
        let lines = parse_krc(&unpacked);
        // Only the sung line.
        assert_eq!(lines.len(), 1);
        // Word times = line start + offset.
        assert_eq!(lines[0].words.as_ref().unwrap().iter().map(|w| w.t).collect::<Vec<_>>(), vec![5000, 5300]);
    }

    // Apple: syllables glued, spaces between words, none before a comma.
    #[test]
    fn apple() {
        // One row: "Run" + "ning" (glued), "away", ",".
        let answer = serde_json::json!({"content": [{"timestamp": 1000, "endtime": 3000, "text": [
            {"text": "Run", "part": true, "timestamp": 1000, "endtime": 1200},
            {"text": "ning", "part": false, "timestamp": 1200, "endtime": 1500},
            {"text": "away", "part": false, "timestamp": 1600, "endtime": 2500},
            {"text": ",", "part": false, "timestamp": 2500, "endtime": 2600}]}]});
        // Read it.
        let lines = parse_apple(&answer);
        // The text.
        assert_eq!(lines[0].text, "Running away,");
        // Four timed pieces.
        assert_eq!(lines[0].words.as_ref().unwrap().len(), 4);
    }

    // The eapi lock: unlocking it gives back the exact text, with valid padding.
    #[test]
    fn eapi() {
        // Lock.
        let hex = eapi_params("/api/x", "{\"id\":1}");
        // Hex -> bytes.
        let mut bytes: Vec<u8> = (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap()).collect();
        // The unlocking machine.
        let cipher = Aes128::new(GenericArray::from_slice(EAPI_KEY));
        // Unlock every block.
        for block in bytes.chunks_mut(16) {
            // Unlock.
            cipher.decrypt_block(GenericArray::from_mut_slice(block));
        }
        // Remove the padding.
        let pad = *bytes.last().unwrap() as usize;
        // Cut it off.
        bytes.truncate(bytes.len() - pad);
        // The unlocked text starts with the path and the json.
        assert!(String::from_utf8(bytes).unwrap().starts_with("/api/x-36cd479b6b5-{\"id\":1}-36cd479b6b5-"));
    }

    // Same lyrics on the same clock: yes; same lyrics 5 s off: no (but Apple yes); other lyrics: no.
    #[test]
    fn same() {
        // Our lines.
        let have = vec![line(1000, "I been tryna call"), line(4000, "I been on my own for long enough"), line(8000, "Maybe you can show me how to love, maybe")];
        // Theirs: the same, 200 ms later, one ad-lib.
        let close = vec![line(1200, "I been trying to call"), line(4200, "I been on my own for long enough"), line(8200, "Maybe you can show me how to love maybe")];
        // Accepted.
        assert!(same_lyrics(&have, &close));
        // Theirs: the same text, 5 s later.
        let late: Vec<Line> = have.iter().map(|l| line(l.t + 5000, &l.text)).collect();
        // Not on the same clock.
        assert!(!same_lyrics(&have, &late));
        // But the text is the same, 5 s later.
        assert_eq!(text_shift(&have, &late), Some(5000));
        // Other lyrics.
        let other = vec![line(1000, "Never gonna give you up"), line(4000, "Never gonna let you down"), line(8000, "Never gonna run around")];
        // Not the same.
        assert!(!same_lyrics(&have, &other));
    }

    // accept(): Apple's clock wins, an instrumental takes nothing.
    #[test]
    fn accepting() {
        // Our lyrics.
        let base = Lyrics { found: true, lines: vec![line(1000, "I been tryna call"), line(4000, "I been on my own for long enough")], ..Default::default() };
        // Apple's, 5 s later.
        let apple = Lyrics { found: true, source: "apple".into(), lines: base.lines.iter().map(|l| line(l.t + 5000, &l.text)).collect(), ..Default::default() };
        // Accepted.
        assert!(accept(&base, &apple));
        // The same from Kugou: not accepted (another clock).
        let kugou = Lyrics { source: "kugou".into(), ..apple.clone() };
        // Refused.
        assert!(!accept(&base, &kugou));
        // An instrumental refuses everything.
        assert!(!accept(&Lyrics { instrumental: true, ..base.clone() }, &apple));
    }
}

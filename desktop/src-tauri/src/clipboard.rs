// clipboard.rs: the CLIPBOARD TAB's engine. It watches the Windows clipboard and keeps a list of what was copied (text, files, pictures), so the tab can show them as cards.
// Windows has a "change counter" for the clipboard. We look at it every 350 ms (cheap) and only read the clipboard when the counter moved.
// The page talks to us with five commands (clipboard_snapshot, clipboard_action, clipboard_clear, clipboard_add_files, clipboard_set_keep) and hears one event: "clipboard-items" (the whole list, every time it changes).
// Copied files are copied again into our own folder (%APPDATA%\Islet\clipboard), so a card still works after the original file is deleted. That folder is emptied at every start, unless the "keep" setting is on.
// Copies made by password managers (they ask Windows to keep the copy private) are never stored.

// A hash (a short number made from some data) tells us quickly whether two copies are the same.
use std::collections::hash_map::DefaultHasher;
// The two traits a hash needs: "Hash" (this thing can be hashed) and "Hasher" (the machine that does it).
use std::hash::{Hash, Hasher};
// Paths of files and folders.
use std::path::{Path, PathBuf};
// A lock around shared data (the list is touched by the watcher thread and by the page's commands) and a place that is filled only once.
use std::sync::{Mutex, MutexGuard, OnceLock};
// Time: the clock for time stamps, and a length of time for waiting.
use std::time::{Duration, SystemTime, UNIX_EPOCH};
// Base64 turns a picture's bytes into text, so the page can show the small preview straight from the message.
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
// serde turns our boxes into JSON for the page and back for the "keep" file.
use serde::{Deserialize, Serialize};
// "AppHandle" points at the running app and "Emitter" sends events to the page.
use tauri::{AppHandle, Emitter};
// Windows helpers: "w!" makes a Windows text from a literal, PWSTR is a pointer to a text we fill in.
use windows::core::{w, PWSTR};
// Basic Windows types: HANDLE (any Windows object), HGLOBAL (a block of memory the clipboard uses) and CloseHandle.
use windows::Win32::Foundation::{CloseHandle, GlobalFree, HANDLE, HGLOBAL};
// The clipboard functions themselves.
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardOwner, GetClipboardSequenceNumber,
    IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
// The memory blocks the clipboard hands over (allocate, lock to read / write, unlock, free, size).
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE};
// Find the name of the program that copied (open the process, ask for its file name).
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
// From a window to the number of the program it belongs to.
use windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;
// This lets us add a raw (unchanged) argument to a command line, which "explorer /select" needs.
use std::os::windows::process::CommandExt;

// The clipboard's number for "text" (UTF-16), "list of files" and "device independent bitmap" (a picture).
const CF_UNICODETEXT: u32 = 13;
const CF_HDROP: u32 = 15;
const CF_DIB: u32 = 8;
// How many copies from the clipboard we keep (dropped files and pinned cards never fall off).
const MAX_RECENT: usize = 30;
// The most cards of every kind together.
const MAX_ITEMS: usize = 200;
// The longest text we keep (longer text is cut).
const MAX_TEXT: usize = 100_000;
// How much of a text goes to the page for the card (the full text stays here).
const TEXT_PREVIEW: usize = 1500;
// A file bigger than this is only pointed at, not copied (200 MB).
const MAX_COPY_BYTES: u64 = 200 * 1024 * 1024;
// A picture with more pixels than this is ignored (40 million = about 8000 x 5000).
const MAX_PIXELS: u64 = 40_000_000;
// The preview picture is never bigger than this on its longest side.
const THUMB_SIDE: u32 = 240;
// How often the watcher looks at the change counter, in milliseconds.
const POLL_MS: u64 = 350;

// One card of the list. Also the shape of the "keep" file.
#[derive(Clone, Serialize, Deserialize, Default)]
pub struct Item {
    // A number that never repeats; the page uses it to say which card it means.
    pub id: u64,
    // "text", "files" or "image".
    pub kind: String,
    // The full text (only for kind "text").
    pub text: String,
    // The files of the card (our own copies when we could copy them).
    pub files: Vec<String>,
    // The file names, for showing.
    pub names: Vec<String>,
    // The file sizes in bytes, for showing.
    pub sizes: Vec<u64>,
    // A short title for the card.
    pub label: String,
    // "clip" = it came from a copy, "drop" = the user dropped a file on the tab.
    pub source: String,
    // The program that copied it ("Chrome"); empty when we could not tell.
    pub app: String,
    // Pinned cards stay on top and are never removed by "clear" or by the limit.
    pub pinned: bool,
    // When it was copied, in milliseconds since 1970.
    pub ts: u64,
    // A small preview picture as a data URL (only for kind "image").
    pub thumb: String,
    // The picture's size in pixels (only for kind "image").
    pub width: u32,
    pub height: u32,
    // The hash that says "this is the same content".
    pub sig: u64,
}

// What the page gets for each card: the same as Item, but the text is cut short.
#[derive(Clone, Serialize)]
pub struct ItemOut {
    pub id: u64,
    pub kind: String,
    // The start of the text (at most TEXT_PREVIEW letters).
    pub text: String,
    // How many letters the full text has.
    pub text_len: usize,
    pub files: Vec<String>,
    pub names: Vec<String>,
    pub sizes: Vec<u64>,
    pub label: String,
    pub source: String,
    pub app: String,
    pub pinned: bool,
    pub ts: u64,
    pub thumb: String,
    pub width: u32,
    pub height: u32,
}

// Everything the engine remembers.
struct State {
    // The cards, newest first.
    items: Vec<Item>,
    // The next card number.
    next_id: u64,
    // The hash of the last thing we saw on the clipboard (so we never add the same thing twice in a row).
    last_sig: u64,
    // Does the user want the list kept across restarts?
    keep: bool,
}

// The one shared state.
static STATE: OnceLock<Mutex<State>> = OnceLock::new();
// The app handle, so the watcher can send events.
static APP: OnceLock<AppHandle> = OnceLock::new();

// Get the shared state (made empty the first time). A lock that "broke" because another thread crashed is still usable: we take its data anyway.
fn lock() -> MutexGuard<'static, State> {
    STATE
        .get_or_init(|| Mutex::new(State { items: Vec::new(), next_id: 1, last_sig: 0, keep: false }))
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

// ---------------------------------------------------------------- small helpers

// The time now in milliseconds since 1970.
fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

// Our folder: %APPDATA%\Islet\clipboard (None = this PC has no AppData folder).
fn base_dir() -> Option<PathBuf> {
    // The user's AppData folder.
    let base = Some(std::ffi::OsString::from("D:\\Projects\\Lyra\\data"))?;
    // Our own folder inside it, made if missing.
    let folder = PathBuf::from(base).join("LyraIsland").join("clipboard");
    std::fs::create_dir_all(&folder).ok()?;
    Some(folder)
}

// The small file whose presence means "keep the list across restarts".
fn keep_flag() -> Option<PathBuf> {
    base_dir().map(|d| d.join("keep.flag"))
}

// The file where the kept list is saved.
fn items_file() -> Option<PathBuf> {
    base_dir().map(|d| d.join("items.json"))
}

// Is this file inside our own folder? (Only our own copies may ever be deleted.)
fn is_ours(path: &str) -> bool {
    match base_dir() {
        // Compare the start of the path with our folder (ignoring upper / lower case, Windows does not care).
        Some(dir) => path.to_lowercase().starts_with(&dir.to_string_lossy().to_lowercase()),
        None => false,
    }
}

// Make a file name safe for Windows: no forbidden letters, no empty name, no reserved names (CON, NUL ...), not too long.
fn safe_name(name: &str) -> String {
    // Keep only the last part (a name might arrive with folders in front).
    let last = name.rsplit(|c| c == '\\' || c == '/').next().unwrap_or("");
    // Replace forbidden letters and control characters with an underscore.
    let mut clean: String = last
        .chars()
        .map(|c| if "<>:\"|?*".contains(c) || (c as u32) < 32 { '_' } else { c })
        .collect();
    // A name may not start or end with a space or a dot.
    clean = clean.trim_matches(|c| c == ' ' || c == '.').to_string();
    // An empty name becomes "file".
    if clean.is_empty() {
        clean = "file".to_string();
    }
    // The part before the first dot, in small letters, to check against the reserved names.
    let stem = clean.split('.').next().unwrap_or("").to_lowercase();
    // The names Windows keeps for devices.
    let reserved = ["con", "prn", "aux", "nul"];
    let is_reserved = reserved.contains(&stem.as_str())
        || (stem.len() == 4 && (stem.starts_with("com") || stem.starts_with("lpt")) && stem.ends_with(|c: char| c.is_ascii_digit()));
    // A reserved name gets an underscore in front.
    if is_reserved {
        clean = format!("_{}", clean);
    }
    // Too long: cut it (200 letters are plenty).
    if clean.chars().count() > 200 {
        clean = clean.chars().take(200).collect();
    }
    clean
}

// A hash of any pieces of data glued together.
fn hash_parts(tag: &str, parts: &[&[u8]]) -> u64 {
    // The hashing machine.
    let mut hasher = DefaultHasher::new();
    // First what kind of thing it is, so a text "a" and a file "a" never match.
    tag.hash(&mut hasher);
    // Then every piece, with its length (so "ab" + "c" differs from "a" + "bc").
    for part in parts {
        part.len().hash(&mut hasher);
        part.hash(&mut hasher);
    }
    hasher.finish()
}

// The hash of a text.
fn sig_text(text: &str) -> u64 {
    hash_parts("text", &[text.as_bytes()])
}

// The hash of a list of file paths.
fn sig_files(paths: &[String]) -> u64 {
    // Glue the paths together with a separator that cannot be inside a path.
    let joined = paths.join("\u{0}");
    hash_parts("files", &[joined.as_bytes()])
}

// The hash of a picture (its size and all its pixels).
fn sig_image(width: u32, height: u32, rgba: &[u8]) -> u64 {
    hash_parts("image", &[&width.to_le_bytes(), &height.to_le_bytes(), rgba])
}

// Delete the files that belong to a card, but ONLY our own copies, and remove their little folder too.
fn delete_files(item: &Item) {
    for path in &item.files {
        // Never touch a file that is not ours (a reference to the user's original).
        if !is_ours(path) {
            continue;
        }
        // Remove the file.
        let _ = std::fs::remove_file(path);
        // Remove the folder it lived in (each card has its own), if it is inside our folder.
        if let Some(parent) = Path::new(path).parent() {
            if is_ours(&parent.to_string_lossy()) && Some(parent.to_path_buf()) != base_dir() {
                let _ = std::fs::remove_dir_all(parent);
            }
        }
    }
}

// ---------------------------------------------------------------- reading the Windows clipboard

// What we found on the clipboard.
enum Captured {
    // A text.
    Text(String),
    // A list of file paths.
    Files(Vec<String>),
    // A picture: size in pixels and the pixels as red, green, blue, alpha bytes (top row first).
    Image { width: u32, height: u32, rgba: Vec<u8> },
}

// Open the clipboard. Another program may hold it for a few milliseconds, so we try a few times.
fn open_clipboard() -> bool {
    for _ in 0..6 {
        // "None" = the clipboard belongs to no window of ours.
        if unsafe { OpenClipboard(None) }.is_ok() {
            return true;
        }
        // Wait a moment and try again.
        std::thread::sleep(Duration::from_millis(20));
    }
    false
}

// Is a clipboard format with this registered name on the clipboard right now? (The clipboard must be open.)
fn has_named_format(format: u32) -> bool {
    // 0 means the name could not be registered.
    format != 0 && unsafe { IsClipboardFormatAvailable(format) }.is_ok()
}

// Copy the bytes of one clipboard format into our own memory (the clipboard must be open).
fn read_bytes(format: u32) -> Option<Vec<u8>> {
    unsafe {
        // Ask the clipboard for the block of memory of this format.
        let handle = GetClipboardData(format).ok()?;
        // The same block, seen as a "global memory" block.
        let global = HGLOBAL(handle.0);
        // How big it is.
        let size = GlobalSize(global);
        // Lock it so we may read it (gives the address of the first byte).
        let pointer = GlobalLock(global);
        if pointer.is_null() {
            return None;
        }
        // Copy the bytes out.
        let bytes = std::slice::from_raw_parts(pointer as *const u8, size).to_vec();
        // Unlock it again (the error answer is of no use to us).
        let _ = GlobalUnlock(global);
        Some(bytes)
    }
}

// Turn the clipboard's text bytes (UTF-16, ends with a zero) into a Rust text.
fn text_from_bytes(bytes: &[u8]) -> String {
    // Two bytes make one UTF-16 letter; stop at the first zero letter.
    let letters: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .take_while(|&letter| letter != 0)
        .collect();
    // Turn them into text (a broken letter becomes a question-mark box instead of failing).
    String::from_utf16_lossy(&letters)
}

// Read the file paths out of a CF_HDROP block: a 20 byte header, then paths (UTF-16) each ending in a zero, and one more zero at the end.
fn files_from_bytes(bytes: &[u8]) -> Vec<String> {
    // Too short to hold the header: no files.
    if bytes.len() < 20 {
        return Vec::new();
    }
    // Where the paths start (the first number of the header).
    let start = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize;
    // Are the paths written as UTF-16 (1) or old 8-bit text (0)? Only the UTF-16 kind is used today.
    let wide = u32::from_le_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    if wide == 0 || start > bytes.len() {
        return Vec::new();
    }
    // All the letters after the header.
    let letters: Vec<u16> = bytes[start..]
        .chunks_exact(2)
        .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .collect();
    // Cut at every zero; an empty piece means the end of the list.
    let mut paths = Vec::new();
    for piece in letters.split(|&letter| letter == 0) {
        if piece.is_empty() {
            break;
        }
        paths.push(String::from_utf16_lossy(piece));
    }
    paths
}

// Turn the clipboard's picture block (a Windows "DIB": a header, then the pixels bottom row first) into red, green, blue, alpha pixels. Only the common 24 and 32 bit kinds are handled; anything else is skipped.
fn image_from_dib(bytes: &[u8]) -> Option<(u32, u32, Vec<u8>)> {
    // The header is at least 40 bytes.
    if bytes.len() < 40 {
        return None;
    }
    // Small helpers to read numbers out of the header.
    let u32_at = |i: usize| u32::from_le_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]);
    let i32_at = |i: usize| i32::from_le_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]);
    // The header's own size, then the picture's width, height (positive = bottom row first), bits per pixel, packing kind and number of palette colours.
    let header = u32_at(0) as usize;
    let width = i32_at(4);
    let height = i32_at(8);
    let bits = u16::from_le_bytes([bytes[14], bytes[15]]) as usize;
    let compression = u32_at(16);
    let colours = u32_at(32) as usize;
    // Only 24 or 32 bits, packed plainly (0) or with colour masks (3), and a sane size.
    if (bits != 24 && bits != 32) || (compression != 0 && compression != 3) || width <= 0 || height == 0 || header < 40 {
        return None;
    }
    // The rows: a negative height means the top row comes first.
    let rows = height.unsigned_abs();
    let columns = width as u32;
    if (columns as u64) * (rows as u64) > MAX_PIXELS {
        return None;
    }
    // Where the pixels start: after the header, after the three colour masks (only a plain 40 byte header keeps them outside), after the palette.
    let mut offset = header + colours * 4;
    if compression == 3 && header == 40 {
        offset += 12;
    }
    // One row takes a whole number of 4-byte groups.
    let stride = ((columns as usize * bits + 31) / 32) * 4;
    // Is there enough data for all rows?
    if offset + stride * rows as usize > bytes.len() {
        return None;
    }
    // The result: four bytes for each pixel.
    let mut rgba = Vec::with_capacity(columns as usize * rows as usize * 4);
    for y in 0..rows as usize {
        // Which row of the data holds this picture row (bottom-up data is read from the last row).
        let source_row = if height > 0 { rows as usize - 1 - y } else { y };
        let row = &bytes[offset + source_row * stride..];
        for x in 0..columns as usize {
            // Each pixel is stored blue, green, red (and for 32 bit one more byte we ignore, it is often zero).
            let step = bits / 8;
            let blue = row[x * step];
            let green = row[x * step + 1];
            let red = row[x * step + 2];
            // Alpha is always fully solid: many programs leave it at zero, which would make the picture invisible.
            rgba.extend_from_slice(&[red, green, blue, 255]);
        }
    }
    Some((columns, rows, rgba))
}

// The name of the program that owns the clipboard right now ("Chrome"), or an empty text.
fn owner_app_name() -> String {
    unsafe {
        // The window that put the data there.
        let window = match GetClipboardOwner() {
            Ok(window) => window,
            Err(_) => return String::new(),
        };
        // The number of the program that window belongs to.
        let mut process_id = 0u32;
        GetWindowThreadProcessId(window, Some(&mut process_id));
        if process_id == 0 {
            return String::new();
        }
        // Open that program just enough to read its file name.
        let process: HANDLE = match OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process_id) {
            Ok(process) => process,
            Err(_) => return String::new(),
        };
        // A box for the path (520 letters are plenty) and its length.
        let mut buffer = [0u16; 520];
        let mut length = buffer.len() as u32;
        let asked = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut length);
        // Close the program again.
        let _ = CloseHandle(process);
        if asked.is_err() {
            return String::new();
        }
        // The path as text, then only the file name without ".exe".
        let path = String::from_utf16_lossy(&buffer[..length as usize]);
        let stem = Path::new(&path).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        // First letter big ("chrome" -> "Chrome").
        let mut letters = stem.chars();
        match letters.next() {
            Some(first) => first.to_uppercase().collect::<String>() + letters.as_str(),
            None => String::new(),
        }
    }
}

// Read what is on the clipboard now. Err = the clipboard was busy (try again soon). Ok(None) = nothing we can use, or a private copy we must not store. Ok(Some) = the content and the program that copied it.
fn read_clipboard() -> Result<Option<(Captured, String)>, ()> {
    if !open_clipboard() {
        return Err(());
    }
    // The answer is worked out inside this block so the clipboard is closed on EVERY way out.
    let answer = (|| {
        unsafe {
            // Password managers (and Windows' own "do not keep this") mark their copies with one of these names: we must not store them.
            if has_named_format(RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing")))
                || has_named_format(RegisterClipboardFormatW(w!("Clipboard Viewer Ignore")))
            {
                return None;
            }
            // "CanIncludeInClipboardHistory" holds a number: 0 means "do not keep".
            let history_format = RegisterClipboardFormatW(w!("CanIncludeInClipboardHistory"));
            if has_named_format(history_format) {
                if let Some(value) = read_bytes(history_format) {
                    if value.len() >= 4 && u32::from_le_bytes([value[0], value[1], value[2], value[3]]) == 0 {
                        return None;
                    }
                }
            }
            // Files come first (a copied file also offers its name as text, and the file is what the user meant).
            if IsClipboardFormatAvailable(CF_HDROP).is_ok() {
                if let Some(bytes) = read_bytes(CF_HDROP) {
                    let mut paths = files_from_bytes(&bytes);
                    // At most 100 files in one card.
                    paths.truncate(100);
                    if !paths.is_empty() {
                        return Some(Captured::Files(paths));
                    }
                }
            }
            // Then text.
            if IsClipboardFormatAvailable(CF_UNICODETEXT).is_ok() {
                if let Some(bytes) = read_bytes(CF_UNICODETEXT) {
                    let text: String = text_from_bytes(&bytes).chars().take(MAX_TEXT).collect();
                    // A text of only spaces is not worth a card.
                    if !text.trim().is_empty() {
                        return Some(Captured::Text(text));
                    }
                }
            }
            // Then a picture.
            if IsClipboardFormatAvailable(CF_DIB).is_ok() {
                if let Some(bytes) = read_bytes(CF_DIB) {
                    if let Some((width, height, rgba)) = image_from_dib(&bytes) {
                        return Some(Captured::Image { width, height, rgba });
                    }
                }
            }
            None
        }
    })();
    // Who copied it (asked while we still hold the clipboard is not needed, the owner stays known after).
    let app = if answer.is_some() { owner_app_name() } else { String::new() };
    // Close the clipboard so other programs can use it.
    unsafe {
        let _ = CloseClipboard();
    }
    Ok(answer.map(|content| (content, app)))
}

// ---------------------------------------------------------------- pictures

// Pack red, green, blue, alpha pixels into a PNG file (bytes). None = it failed.
fn encode_png(width: u32, height: u32, rgba: &[u8]) -> Option<Vec<u8>> {
    // The bytes of the finished file collect here.
    let mut out: Vec<u8> = Vec::new();
    {
        // The PNG writer: size, four colour channels, 8 bits each.
        let mut encoder = png::Encoder::new(&mut out, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().ok()?;
        // Write all the pixels.
        writer.write_image_data(rgba).ok()?;
    }
    Some(out)
}

// A small preview of a picture as a data URL ("data:image/png;base64,..."). Each preview pixel is the average of the block of real pixels it covers, so it stays smooth.
fn thumb_data_url(width: u32, height: u32, rgba: &[u8]) -> String {
    // The longest side decides how much we shrink.
    let longest = width.max(height).max(1);
    // A picture that is already small is used as it is.
    let (tw, th) = if longest <= THUMB_SIDE {
        (width, height)
    } else {
        (((width as u64 * THUMB_SIDE as u64) / longest as u64).max(1) as u32, ((height as u64 * THUMB_SIDE as u64) / longest as u64).max(1) as u32)
    };
    // The preview pixels.
    let mut small: Vec<u8> = Vec::with_capacity((tw * th * 4) as usize);
    for ty in 0..th {
        // The rows of the real picture this preview row covers.
        let y0 = (ty as u64 * height as u64 / th as u64) as u32;
        let y1 = (((ty as u64 + 1) * height as u64 / th as u64) as u32).max(y0 + 1).min(height);
        for tx in 0..tw {
            // The columns it covers.
            let x0 = (tx as u64 * width as u64 / tw as u64) as u32;
            let x1 = (((tx as u64 + 1) * width as u64 / tw as u64) as u32).max(x0 + 1).min(width);
            // Add up the colours of the block, then divide by how many pixels it had.
            let (mut r, mut g, mut b, mut n) = (0u64, 0u64, 0u64, 0u64);
            for y in y0..y1 {
                for x in x0..x1 {
                    let at = ((y as usize * width as usize) + x as usize) * 4;
                    r += rgba[at] as u64;
                    g += rgba[at + 1] as u64;
                    b += rgba[at + 2] as u64;
                    n += 1;
                }
            }
            let n = n.max(1);
            small.extend_from_slice(&[(r / n) as u8, (g / n) as u8, (b / n) as u8, 255]);
        }
    }
    // Pack it as PNG and write it as text.
    match encode_png(tw, th, &small) {
        Some(bytes) => format!("data:image/png;base64,{}", STANDARD.encode(bytes)),
        None => String::new(),
    }
}

// Read a PNG file back into red, green, blue, alpha pixels (used when a picture card is copied back to the clipboard).
fn decode_png(path: &str) -> Option<(u32, u32, Vec<u8>)> {
    // Open the file and start the decoder.
    let file = std::fs::File::open(path).ok()?;
    let mut reader = png::Decoder::new(std::io::BufReader::new(file)).read_info().ok()?;
    // A box big enough for one picture.
    let mut buffer = vec![0u8; reader.output_buffer_size()?];
    // Decode the picture into the box.
    let info = reader.next_frame(&mut buffer).ok()?;
    // Our own files are always 8 bit with four channels; anything else is not ours and is refused.
    if info.color_type != png::ColorType::Rgba || info.bit_depth != png::BitDepth::Eight {
        return None;
    }
    buffer.truncate(info.buffer_size());
    Some((info.width, info.height, buffer))
}

// ---------------------------------------------------------------- the list

// Copy a file into the folder of one card and give back the path of the copy. A file that is too big (or cannot be copied) is only pointed at, the path of the original is given back.
fn store_file(source: &str, id: u64, index: usize) -> String {
    // Only real files are copied (a folder is only pointed at).
    let meta = match std::fs::metadata(source) {
        Ok(meta) if meta.is_file() && meta.len() <= MAX_COPY_BYTES => meta,
        _ => return source.to_string(),
    };
    // Silence "unused": the size was only needed for the check above.
    let _ = meta;
    // The card's own folder: <our folder>\<id>_<index>.
    let folder = match base_dir() {
        Some(dir) => dir.join(format!("{}_{}", id, index)),
        None => return source.to_string(),
    };
    if std::fs::create_dir_all(&folder).is_err() {
        return source.to_string();
    }
    // The copy keeps the real file name (made safe).
    let name = safe_name(&Path::new(source).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default());
    let target = folder.join(name);
    match std::fs::copy(source, &target) {
        Ok(_) => target.to_string_lossy().to_string(),
        Err(_) => {
            // The copy failed: remove the empty folder and point at the original.
            let _ = std::fs::remove_dir_all(&folder);
            source.to_string()
        }
    }
}

// The size of a file in bytes (0 when it cannot be read).
fn file_size(path: &str) -> u64 {
    std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

// Fill in the parts of a card that every kind of card shares.
fn new_item(id: u64, kind: &str, source: &str, app: &str, sig: u64) -> Item {
    Item {
        id,
        kind: kind.to_string(),
        source: source.to_string(),
        app: app.to_string(),
        ts: now_ms(),
        sig,
        ..Default::default()
    }
}

// Make a card out of a list of files (copying them into our folder).
fn files_item(id: u64, paths: &[String], source: &str, app: &str, sig: u64) -> Item {
    // The card with its shared parts.
    let mut item = new_item(id, "files", source, app, sig);
    // Our copy of each file (or the original when it could not be copied).
    item.files = paths.iter().enumerate().map(|(index, path)| store_file(path, id, index)).collect();
    // The names and sizes for showing.
    item.names = item.files.iter().map(|f| Path::new(f).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()).collect();
    item.sizes = item.files.iter().map(|f| file_size(f)).collect();
    // The title: the first name, and "+N" when there are more.
    item.label = match item.names.first() {
        Some(first) if item.names.len() > 1 => format!("{} +{}", first, item.names.len() - 1),
        Some(first) => first.clone(),
        None => String::new(),
    };
    item
}

// Remove cards that are over the limits. Returns the removed cards (the caller deletes their files after letting go of the lock).
fn trim(items: &mut Vec<Item>) -> Vec<Item> {
    let mut removed = Vec::new();
    // First: copies from the clipboard that are not pinned, only the newest MAX_RECENT stay.
    let mut seen = 0;
    let mut i = 0;
    while i < items.len() {
        if items[i].source == "clip" && !items[i].pinned {
            seen += 1;
            if seen > MAX_RECENT {
                removed.push(items.remove(i));
                // The next card slid into this place, so do not move on.
                continue;
            }
        }
        i += 1;
    }
    // Second: too many cards of every kind: remove the oldest unpinned ones.
    while items.len() > MAX_ITEMS {
        match items.iter().rposition(|item| !item.pinned) {
            Some(position) => removed.push(items.remove(position)),
            None => break,
        }
    }
    removed
}

// A card as the page sees it (the text cut short).
fn to_out(item: &Item) -> ItemOut {
    ItemOut {
        id: item.id,
        kind: item.kind.clone(),
        text: item.text.chars().take(TEXT_PREVIEW).collect(),
        text_len: item.text.chars().count(),
        files: item.files.clone(),
        names: item.names.clone(),
        sizes: item.sizes.clone(),
        label: item.label.clone(),
        source: item.source.clone(),
        app: item.app.clone(),
        pinned: item.pinned,
        ts: item.ts,
        thumb: item.thumb.clone(),
        width: item.width,
        height: item.height,
    }
}

// The whole list for the page: pinned cards first, then the rest, each group newest first.
fn snapshot_out() -> Vec<ItemOut> {
    let state = lock();
    let mut out: Vec<ItemOut> = state.items.iter().filter(|i| i.pinned).map(to_out).collect();
    out.extend(state.items.iter().filter(|i| !i.pinned).map(to_out));
    out
}

// Save the list to disk when the user wants it kept, then tell the page the list changed.
fn publish() {
    {
        let state = lock();
        // Only when "keep" is on.
        if state.keep {
            if let (Some(file), Ok(json)) = (items_file(), serde_json::to_string(&state.items)) {
                let _ = std::fs::write(file, json);
            }
        }
    }
    // Send the new list to the page.
    if let Some(app) = APP.get() {
        let _ = app.emit("clipboard-items", snapshot_out());
    }
}

// Take a new card into the list: the same content is not listed twice (the old one is replaced, unless it is pinned: then the new one is thrown away).
fn insert_item(item: Item) {
    // Cards that fall out of the list; their files are deleted after the lock is let go.
    let mut gone: Vec<Item> = Vec::new();
    let mut keep_new = true;
    {
        let mut state = lock();
        // A pinned card with the same content already exists: keep it, drop the new one.
        if state.items.iter().any(|old| old.sig == item.sig && old.source == item.source && old.pinned) {
            keep_new = false;
        } else {
            // Replace the unpinned cards with the same content.
            let mut i = 0;
            while i < state.items.len() {
                if state.items[i].sig == item.sig && state.items[i].source == item.source && item.source == "clip" {
                    gone.push(state.items.remove(i));
                } else {
                    i += 1;
                }
            }
            // The new card goes on top.
            state.items.insert(0, item.clone());
            // And the limits are kept.
            let trimmed = trim(&mut state.items);
            gone.extend(trimmed);
        }
    }
    // The new card was not kept: its own copies of the files are not needed.
    if !keep_new {
        delete_files(&item);
    }
    // Delete the files of every removed card.
    for old in &gone {
        delete_files(old);
    }
    publish();
}

// Tell the page "something new was copied" (the 'Copied' chip on the pill listens). It only carries the kind, a short title and the program, never the full content.
fn announce(item: &Item) {
    // Without the app handle (it is set at start) there is nobody to tell.
    if let Some(app) = APP.get() {
        // One small JSON object: kind ("text", "files" or "image"), the card title and the program that copied.
        let _ = app.emit(
            "clipboard-copied",
            serde_json::json!({ "kind": item.kind, "label": item.label, "app": item.app }),
        );
    }
}

// Handle one thing that was read from the clipboard: make it a card.
fn add_captured(content: Captured, app: String) {
    // The hash of the content; if it is the same as the last thing we saw, there is nothing to do.
    let sig = match &content {
        Captured::Text(text) => sig_text(text),
        Captured::Files(paths) => sig_files(paths),
        Captured::Image { width, height, rgba } => sig_image(*width, *height, rgba),
    };
    // The id of the new card, and the "same as last time" check, both under one lock.
    let id = {
        let mut state = lock();
        if state.last_sig == sig {
            return;
        }
        state.last_sig = sig;
        let id = state.next_id;
        state.next_id += 1;
        id
    };
    match content {
        Captured::Text(text) => {
            // The title: the first 100 letters on one line.
            let mut item = new_item(id, "text", "clip", &app, sig);
            item.label = text.replace(['\r', '\n'], " ").trim().chars().take(100).collect();
            item.text = text;
            // Tell the page a new text was copied (for the 'Copied' chip), then store the card.
            announce(&item);
            insert_item(item);
        }
        Captured::Files(paths) => {
            // Files that are already our own copies were put there by our "copy" button: nothing new.
            if paths.iter().all(|p| is_ours(p)) {
                return;
            }
            // Tell the page new files were copied, then store the card.
            let item = files_item(id, &paths, "clip", &app, sig);
            announce(&item);
            insert_item(item);
        }
        Captured::Image { width, height, rgba } => {
            // Save the picture as a PNG file in the card's own folder.
            let folder = match base_dir() {
                Some(dir) => dir.join(format!("{}_0", id)),
                None => return,
            };
            if std::fs::create_dir_all(&folder).is_err() {
                return;
            }
            let file = folder.join("picture.png");
            let bytes = match encode_png(width, height, &rgba) {
                Some(bytes) => bytes,
                None => return,
            };
            if std::fs::write(&file, &bytes).is_err() {
                return;
            }
            // The card: the file, its size, the small preview and the title.
            let mut item = new_item(id, "image", "clip", &app, sig);
            item.files = vec![file.to_string_lossy().to_string()];
            item.names = vec!["picture.png".to_string()];
            item.sizes = vec![bytes.len() as u64];
            item.thumb = thumb_data_url(width, height, &rgba);
            item.width = width;
            item.height = height;
            item.label = format!("Picture {} x {}", width, height);
            // Tell the page a picture was copied, then store the card.
            announce(&item);
            insert_item(item);
        }
    }
}

// ---------------------------------------------------------------- putting a card back on the clipboard

// Put one block of bytes on the clipboard under a format number (the clipboard must be open and emptied). true = it worked.
fn set_global(format: u32, bytes: &[u8]) -> bool {
    unsafe {
        // Ask Windows for a block of memory of the right size.
        let global = match GlobalAlloc(GMEM_MOVEABLE, bytes.len()) {
            Ok(global) => global,
            Err(_) => return false,
        };
        // Lock it to get its address.
        let pointer = GlobalLock(global);
        if pointer.is_null() {
            let _ = GlobalFree(Some(global));
            return false;
        }
        // Copy our bytes in, then unlock.
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), pointer as *mut u8, bytes.len());
        let _ = GlobalUnlock(global);
        // Hand the block to the clipboard. If it refuses, the block is still ours and must be freed.
        if SetClipboardData(format, Some(HANDLE(global.0))).is_err() {
            let _ = GlobalFree(Some(global));
            return false;
        }
        true
    }
}

// The clipboard bytes for a list of files: a 20 byte header (where the paths start, a drop point, "not a non-client drop", "paths are UTF-16"), then the paths each ending in a zero, and one more zero.
fn drop_files_bytes(paths: &[String]) -> Vec<u8> {
    let mut bytes: Vec<u8> = Vec::new();
    // The header: paths start at byte 20; the drop point is 0, 0; flag 0; flag 1 = UTF-16.
    for number in [20u32, 0, 0, 0, 1] {
        bytes.extend_from_slice(&number.to_le_bytes());
    }
    // Each path as UTF-16 letters followed by a zero letter.
    for path in paths {
        for letter in path.encode_utf16() {
            bytes.extend_from_slice(&letter.to_le_bytes());
        }
        bytes.extend_from_slice(&0u16.to_le_bytes());
    }
    // The extra zero that ends the whole list.
    bytes.extend_from_slice(&0u16.to_le_bytes());
    bytes
}

// The clipboard bytes of a picture (a "DIB"): a 40 byte header, then the pixels as blue, green, red, alpha with the BOTTOM row first.
fn dib_bytes(width: u32, height: u32, rgba: &[u8]) -> Vec<u8> {
    let mut bytes: Vec<u8> = Vec::with_capacity(40 + rgba.len());
    // The header: its own size, width, height (positive = bottom row first), 1 plane, 32 bits per pixel, no packing, then 20 zero bytes (size, resolution, palette: not needed).
    bytes.extend_from_slice(&40u32.to_le_bytes());
    bytes.extend_from_slice(&(width as i32).to_le_bytes());
    bytes.extend_from_slice(&(height as i32).to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes());
    bytes.extend_from_slice(&32u16.to_le_bytes());
    bytes.extend_from_slice(&0u32.to_le_bytes());
    bytes.extend_from_slice(&[0u8; 20]);
    // The pixels, last row first, each pixel as blue, green, red, alpha.
    for y in (0..height as usize).rev() {
        for x in 0..width as usize {
            let at = (y * width as usize + x) * 4;
            bytes.extend_from_slice(&[rgba[at + 2], rgba[at + 1], rgba[at], rgba[at + 3]]);
        }
    }
    bytes
}

// Put a card's content back on the Windows clipboard, so Ctrl+V pastes it anywhere.
fn put_on_clipboard(item: &Item) -> Result<String, String> {
    // The files that still exist (a file of a card may have been removed from the disk).
    let files: Vec<String> = item.files.iter().filter(|f| Path::new(f).exists()).cloned().collect();
    // Work out the bytes first, and the hash of what we are about to put there (so the watcher does not add it as a new copy).
    let (sig, text_bytes, file_bytes, picture) = match item.kind.as_str() {
        "files" => {
            if files.is_empty() {
                return Err("The file is no longer there.".to_string());
            }
            (sig_files(&files), None, Some(drop_files_bytes(&files)), None)
        }
        "image" => {
            let path = files.first().ok_or_else(|| "The picture is no longer there.".to_string())?;
            let (width, height, rgba) = decode_png(path).ok_or_else(|| "The picture could not be read.".to_string())?;
            let png_bytes = std::fs::read(path).map_err(|_| "The picture could not be read.".to_string())?;
            (sig_image(width, height, &rgba), None, None, Some((dib_bytes(width, height, &rgba), png_bytes)))
        }
        _ => {
            // Text as UTF-16 letters followed by a zero letter.
            let mut bytes: Vec<u8> = Vec::new();
            for letter in item.text.encode_utf16() {
                bytes.extend_from_slice(&letter.to_le_bytes());
            }
            bytes.extend_from_slice(&0u16.to_le_bytes());
            (sig_text(&item.text), Some(bytes), None, None)
        }
    };
    // Remember the hash BEFORE writing, so the watcher sees "same as last time".
    lock().last_sig = sig;
    if !open_clipboard() {
        return Err("The clipboard is busy, try again.".to_string());
    }
    // Empty it (we take over), then put our data in.
    let mut ok = unsafe { EmptyClipboard() }.is_ok();
    if ok {
        if let Some(bytes) = &text_bytes {
            ok = set_global(CF_UNICODETEXT, bytes);
        }
        if let Some(bytes) = &file_bytes {
            ok = set_global(CF_HDROP, bytes);
            // "Preferred DropEffect" = 1 means "copy", so pasting never MOVES the file out of our folder.
            if ok {
                let format = unsafe { RegisterClipboardFormatW(w!("Preferred DropEffect")) };
                if format != 0 {
                    set_global(format, &1u32.to_le_bytes());
                }
            }
        }
        if let Some((dib, png_bytes)) = &picture {
            ok = set_global(CF_DIB, dib);
            // Many programs prefer the registered "PNG" format (it keeps the picture exact), so offer it too.
            if ok {
                let format = unsafe { RegisterClipboardFormatW(w!("PNG")) };
                if format != 0 {
                    set_global(format, png_bytes);
                }
            }
        }
    }
    // Always let go of the clipboard.
    unsafe {
        let _ = CloseClipboard();
    }
    if ok {
        Ok("Copied. Paste it anywhere with Ctrl+V.".to_string())
    } else {
        Err("Could not put it on the clipboard.".to_string())
    }
}

// Open a file with its normal program (Explorer does that for us).
fn open_path(path: &str) -> Result<String, String> {
    std::process::Command::new("explorer").arg(path).spawn().map(|_| "Opened.".to_string()).map_err(|e| e.to_string())
}

// Show a file in an Explorer window with the file selected. The argument must reach Explorer exactly like this, so it is added "raw".
fn reveal_path(path: &str) -> Result<String, String> {
    std::process::Command::new("explorer")
        .raw_arg(format!("/select,\"{}\"", path))
        .spawn()
        .map(|_| "Shown in Explorer.".to_string())
        .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------- commands for the page

// The page asks for the whole list (when the tab opens).
#[tauri::command]
pub fn clipboard_snapshot() -> Vec<ItemOut> {
    snapshot_out()
}

// One button on a card: "copy", "open", "reveal", "remove" or "pin" (pin toggles). The answer is a short message to show, or the reason it failed.
#[tauri::command]
pub fn clipboard_action(id: u64, action: String) -> Result<String, String> {
    // Find the card (a copy of it, so the lock is not held while we work).
    let item = {
        let state = lock();
        state.items.iter().find(|i| i.id == id).cloned()
    }
    .ok_or_else(|| "That card is gone.".to_string())?;
    // The first file of the card that still exists (for open and reveal).
    let first_file = item.files.iter().find(|f| Path::new(f).exists()).cloned();
    match action.as_str() {
        "copy" => put_on_clipboard(&item),
        "open" => match first_file {
            Some(path) => open_path(&path),
            None => Err("Nothing to open.".to_string()),
        },
        "reveal" => match first_file {
            Some(path) => reveal_path(&path),
            None => Err("Nothing to show.".to_string()),
        },
        "remove" => {
            // Take it out of the list, delete its files, tell the page.
            lock().items.retain(|i| i.id != id);
            delete_files(&item);
            publish();
            Ok("Removed.".to_string())
        }
        "pin" => {
            // Flip the pin and remember the new state.
            let now_pinned = {
                let mut state = lock();
                match state.items.iter_mut().find(|i| i.id == id) {
                    Some(card) => {
                        card.pinned = !card.pinned;
                        card.pinned
                    }
                    None => false,
                }
            };
            publish();
            Ok(if now_pinned { "Pinned." } else { "Unpinned." }.to_string())
        }
        _ => Err("Unknown action.".to_string()),
    }
}

// "Clear": every card goes, except the pinned ones.
#[tauri::command]
pub fn clipboard_clear() {
    // Take the unpinned cards out of the list.
    let gone: Vec<Item> = {
        let mut state = lock();
        let (pinned, others): (Vec<Item>, Vec<Item>) = state.items.drain(..).partition(|i| i.pinned);
        state.items = pinned;
        others
    };
    // Delete their files and tell the page.
    for old in &gone {
        delete_files(old);
    }
    publish();
}

// Files dropped on the tab: each real file becomes its own card (folders are skipped).
#[tauri::command]
pub fn clipboard_add_files(paths: Vec<String>) {
    for path in paths {
        // Only real files.
        if !Path::new(&path).is_file() {
            continue;
        }
        // A new card number.
        let id = {
            let mut state = lock();
            let id = state.next_id;
            state.next_id += 1;
            id
        };
        insert_item(files_item(id, &[path.clone()], "drop", "", sig_files(&[path])));
    }
}

// The setting "keep the clipboard after a restart" changed.
#[tauri::command]
pub fn clipboard_set_keep(keep: bool) {
    // The small flag file is what the next start looks at.
    if let Some(flag) = keep_flag() {
        if keep {
            let _ = std::fs::write(flag, "1");
        } else {
            let _ = std::fs::remove_file(flag);
        }
    }
    lock().keep = keep;
    // Saves the list right now when keep is on.
    publish();
}

// ---------------------------------------------------------------- start

// Start the clipboard watcher. Called once from main.rs.
pub fn start(app: AppHandle) {
    // Remember the app handle for the events.
    let _ = APP.set(app);
    // Keep or wipe: the flag file says what the user chose last time.
    let keeping = keep_flag().map(|f| f.exists()).unwrap_or(false);
    if keeping {
        // Load the kept list; cards whose files vanished are dropped.
        if let Some(Ok(text)) = items_file().map(std::fs::read_to_string) {
            if let Ok(items) = serde_json::from_str::<Vec<Item>>(&text) {
                let mut state = lock();
                state.items = items.into_iter().filter(|i| i.files.iter().all(|f| Path::new(f).exists())).collect();
                state.next_id = state.items.iter().map(|i| i.id).max().unwrap_or(0) + 1;
                state.keep = true;
            }
        }
    } else if let Some(dir) = base_dir() {
        // A fresh start: empty our folder (and make it again).
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::create_dir_all(&dir);
    }
    // What is on the clipboard at the start is not a new copy: remember it as "already seen".
    if let Ok(Some((content, _))) = read_clipboard() {
        lock().last_sig = match &content {
            Captured::Text(text) => sig_text(text),
            Captured::Files(paths) => sig_files(paths),
            Captured::Image { width, height, rgba } => sig_image(*width, *height, rgba),
        };
    }
    // The watcher: its own thread, so waiting never freezes the island.
    std::thread::spawn(move || {
        // The change counter we last handled, and how many times in a row the clipboard was busy.
        let mut last_seq = unsafe { GetClipboardSequenceNumber() };
        let mut busy_tries = 0;
        loop {
            // Sleep a little: the counter is only looked at a few times a second.
            std::thread::sleep(Duration::from_millis(POLL_MS));
            let seq = unsafe { GetClipboardSequenceNumber() };
            // Nothing was copied since the last look.
            if seq == last_seq {
                continue;
            }
            match read_clipboard() {
                // Something usable: make a card, and this change is handled.
                Ok(Some((content, app))) => {
                    add_captured(content, app);
                    last_seq = seq;
                    busy_tries = 0;
                }
                // Nothing usable (or a private copy): handled, nothing to store.
                Ok(None) => {
                    last_seq = seq;
                    busy_tries = 0;
                }
                // The clipboard was busy: look again next time, but give up after three tries.
                Err(()) => {
                    busy_tries += 1;
                    if busy_tries >= 3 {
                        last_seq = seq;
                        busy_tries = 0;
                    }
                }
            }
        }
    });
}

// ---------------------------------------------------------------- tests (run with: cargo test clipboard)

// This block is only built for tests, never in the finished program.
#[cfg(test)]
mod tests {
    // Use everything from the file above.
    use super::*;

    // A list of files written for the clipboard must read back as the same list.
    #[test]
    fn file_list_round_trip() {
        let paths = vec!["C:\\a\\one.txt".to_string(), "D:\\b c\\zwei \u{e4}.png".to_string()];
        assert_eq!(files_from_bytes(&drop_files_bytes(&paths)), paths);
    }

    // A text written as UTF-16 with a zero at the end reads back, and the zero (and anything after it) is cut.
    #[test]
    fn text_stops_at_the_zero() {
        let mut bytes = Vec::new();
        for letter in "hello \u{1f600}".encode_utf16() {
            bytes.extend_from_slice(&letter.to_le_bytes());
        }
        bytes.extend_from_slice(&0u16.to_le_bytes());
        bytes.extend_from_slice(&[65, 0, 66, 0]);
        assert_eq!(text_from_bytes(&bytes), "hello \u{1f600}");
    }

    // A picture turned into clipboard bytes and read back is the same picture (alpha is made solid on the way back).
    #[test]
    fn picture_round_trip() {
        // 2 x 2 pixels: red, green / blue, white.
        let rgba = vec![255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255];
        let (width, height, back) = image_from_dib(&dib_bytes(2, 2, &rgba)).expect("the picture must read back");
        assert_eq!((width, height), (2, 2));
        assert_eq!(back, rgba);
    }

    // A broken or unsupported picture is refused instead of crashing.
    #[test]
    fn bad_picture_is_refused() {
        assert!(image_from_dib(&[1, 2, 3]).is_none());
        // Claims 8 bits per pixel (not supported).
        let mut header = vec![0u8; 40];
        header[0] = 40;
        header[4] = 1;
        header[8] = 1;
        header[14] = 8;
        assert!(image_from_dib(&header).is_none());
    }

    // File names are made safe for Windows.
    #[test]
    fn names_are_made_safe() {
        assert_eq!(safe_name("a<b>c.txt"), "a_b_c.txt");
        assert_eq!(safe_name("C:\\folder\\x.png"), "x.png");
        assert_eq!(safe_name("..."), "file");
        assert_eq!(safe_name("con.txt"), "_con.txt");
        assert_eq!(safe_name("com1"), "_com1");
        assert_eq!(safe_name("comet.txt"), "comet.txt");
    }

    // The preview is never bigger than THUMB_SIDE and is a PNG data URL.
    #[test]
    fn preview_is_small() {
        let rgba = vec![200u8; 1000 * 500 * 4];
        let url = thumb_data_url(1000, 500, &rgba);
        assert!(url.starts_with("data:image/png;base64,"));
        // A small picture also works.
        assert!(thumb_data_url(2, 2, &[0u8; 16]).starts_with("data:image/png"));
    }

    // The limits remove old unpinned copies but never pinned ones.
    #[test]
    fn trim_keeps_pinned() {
        let mut items: Vec<Item> = (0..40)
            .map(|i| Item { id: i, source: "clip".into(), pinned: i == 39, ..Default::default() })
            .collect();
        let removed = trim(&mut items);
        // 39 unpinned copies: 30 stay, 9 go. The pinned one is untouched.
        assert_eq!(removed.len(), 9);
        assert!(items.iter().any(|i| i.id == 39 && i.pinned));
    }
}

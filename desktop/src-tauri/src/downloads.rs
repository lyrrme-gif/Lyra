// DOWNLOADS: tells the page when a download starts, moves, finishes or is cancelled.
// How it works (decided in HANDOFF.md, step H1): Windows tells us the moment something changes in the Downloads folder, so we never scan the folder.
// A browser saves into a "partial" file (name.crdownload, name.part ...) and renames it to the final name when it is done.

// Lists of things that wait for a key (name -> record), a set of names we already know, and a queue of times.
use std::collections::{HashMap, HashSet, VecDeque};
// A path to a file, in two forms: borrowed (Path) and owned (PathBuf).
use std::path::{Path, PathBuf};
// "mpsc" is a pipe between threads: the file watcher puts events in, our loop takes them out. "RecvTimeoutError" is why waiting stopped.
use std::sync::mpsc::{self, RecvTimeoutError};
// Time tools: Duration = a length of time, Instant = a moment on the clock, SystemTime = the date and time of day.
use std::time::{Duration, Instant, SystemTime};

// The file-change kinds the watcher reports (created, removed, renamed ...), and the watcher itself.
use notify::event::{ModifyKind, RenameMode};
// "Event" is one report from the watcher, "EventKind" says what happened, "Watcher" can watch a folder.
use notify::{Event, EventKind, RecursiveMode, Watcher};
// "AppHandle" is a pointer to the running app, "Emitter" lets us send a message (an "event") to the pages.
use tauri::{AppHandle, Emitter};

// The endings a browser gives a file that is still downloading: Chrome / Edge / Brave, Firefox, Safari-style, Opera. (".tmp" is NOT here: too many other programs use it.)
const PARTIAL_ENDINGS: [&str; 4] = [".crdownload", ".part", ".download", ".opdownload"];
// How often we look at the size of the files that are downloading right now.
const TICK: Duration = Duration::from_millis(300);
// A download whose size has not changed for this long is dropped quietly (the browser paused it).
const STALL: Duration = Duration::from_secs(20);
// How often we look at a file that appeared without a partial file (a direct save) to see if it stopped growing.
const DIRECT_CHECK: Duration = Duration::from_millis(500);
// A direct save that never settles is forgotten after this long.
const DIRECT_GIVE_UP: Duration = Duration::from_secs(60);
// More new files than this inside BURST_WINDOW means "a folder was unzipped or copied", not downloads.
const BURST_COUNT: usize = 5;
// The time window for counting new files.
const BURST_WINDOW: Duration = Duration::from_secs(2);
// After a burst, new files are ignored for this long.
const BURST_QUIET: Duration = Duration::from_secs(3);
// "Old name" and "new name" of one rename arrive as two reports; they belong together if they come this close.
const RENAME_PAIR: Duration = Duration::from_secs(1);
// Never send progress for one file more often than this (about 4 times a second at most).
const EMIT_MIN: Duration = Duration::from_millis(250);
// Even without a size change, say "still going" this often so the page keeps the pill alive.
const EMIT_HEARTBEAT: Duration = Duration::from_secs(1);
// When nothing is going on we sleep this long between wake-ups (the watcher wakes us sooner when a file changes).
const IDLE_WAIT: Duration = Duration::from_secs(60);
// At start, only partial files that changed within this long count as "a download in progress" (old abandoned ones are ignored).
const ADOPT_MAX_AGE: Duration = Duration::from_secs(5);
// While nothing is downloading we look again, this often, for new download folders (the user changed the folder in a browser, or installed another browser). It only reads a few small settings files, so it is cheap.
const RESCAN: Duration = Duration::from_secs(300);

// What we send to the page. "Serialize" lets Tauri turn it into JSON; "camelCase" keeps the names the same style as the other events.
#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadChanged {
    // A number that stays the same for the whole life of one download.
    pub id: u64,
    // The file name without the partial ending. Empty when the browser has not chosen a name yet ("Unconfirmed 123"): the page then says "Downloading".
    pub name: String,
    // What happened: "start", "progress", "done", "canceled" or "stalled" (stopped growing, end quietly).
    pub phase: &'static str,
    // Bytes saved so far.
    pub received: u64,
    // Bytes per second, smoothed (0 = not known yet).
    pub speed: f64,
    // Total size in bytes. 0 = unknown (a browser does not tell us), so the page must not show a percent.
    pub total: u64,
    // When it happened: milliseconds since 1970 (the page drops old events).
    pub at: u64,
}

// If this file name is a partial file, give back the name without the partial ending; otherwise None.
fn partial_base(name: &str) -> Option<String> {
    // Compare in small letters, so ".CRDOWNLOAD" counts too.
    let lower = name.to_lowercase();
    // Try every ending.
    for ending in PARTIAL_ENDINGS {
        // Found one? Cut it off the original name (the endings are plain ASCII, so the length is the same in both).
        if lower.ends_with(ending) {
            return Some(name[..name.len() - ending.len()].to_string());
        }
    }
    // Not a partial file.
    None
}

// The name to show: the real name, or "" when Chromium still uses its temporary "Unconfirmed 123" name.
fn display_name(base: &str) -> String {
    // "Unconfirmed " is what Chromium calls a file before it knows the real name.
    if base.to_lowercase().starts_with("unconfirmed ") {
        String::new()
    } else {
        base.to_string()
    }
}

// Files in the Downloads folder that are never a download (Windows housekeeping, hidden files, extra data streams).
fn is_ignored(name: &str) -> bool {
    // Small letters for comparing.
    let lower = name.to_lowercase();
    // Empty names, hidden files (".x"), a ":" (an NTFS side stream like Zone.Identifier), Office lock files ("~$x") and Windows' own files.
    name.is_empty() || name.starts_with('.') || name.contains(':') || name.starts_with("~$") || lower == "desktop.ini" || lower == "thumbs.db" || lower.ends_with(".tmp")
}

// The last part of a path as text (the file name). Empty if there is none.
fn file_name(path: &Path) -> String {
    path.file_name().and_then(|name| name.to_str()).unwrap_or("").to_string()
}

// One download that is running right now (it has a partial file).
struct Active {
    // Its number for the page.
    id: u64,
    // Where its partial file is now.
    path: PathBuf,
    // The name to show ("" = not known yet).
    name: String,
    // Bytes saved at the last look.
    received: u64,
    // Smoothed bytes per second.
    speed: f64,
    // When we last looked at the size.
    last_stat: Instant,
    // When the size last changed.
    last_change: Instant,
    // When we last told the page.
    last_emit: Instant,
}

// A file that appeared without a partial file. We wait until its size stops changing, then call it a finished download.
struct Pending {
    // Its size at the last look (u64::MAX = we have not looked yet).
    size: u64,
    // How many looks in a row gave the same size.
    same: u32,
    // When we first saw it.
    first_seen: Instant,
    // When we last looked at it.
    last_check: Instant,
}

// The brain: it gets file-change reports and clock ticks and decides what the page should hear. It never touches the disk itself (the caller hands it a "size_of" function), so the tests can run without real files.
pub struct Tracker {
    // The number the next download gets.
    next_id: u64,
    // Downloads running now, by the path of their partial file.
    active: HashMap<PathBuf, Active>,
    // Direct saves we are still watching, by path.
    pending: HashMap<PathBuf, Pending>,
    // The "old name" half of a rename that we are waiting to pair with its "new name" half.
    rename_from: Option<(PathBuf, Instant)>,
    // When the latest new files appeared (to spot an unzip).
    creates: VecDeque<Instant>,
    // While this moment is in the future, new files are ignored (an unzip is going on).
    burst_until: Option<Instant>,
}

// What the caller gives us to learn a file's size: Some(size) for a normal file, None if it is gone or not a file.
type SizeOf<'a> = &'a dyn Fn(&Path) -> Option<u64>;

impl Tracker {
    // A fresh tracker that knows nothing.
    pub fn new() -> Self {
        Tracker { next_id: 1, active: HashMap::new(), pending: HashMap::new(), rename_from: None, creates: VecDeque::new(), burst_until: None }
    }

    // Is there anything to look at soon? Then the loop wakes up every TICK; if not, it sleeps long.
    pub fn next_wait(&self) -> Duration {
        if self.active.is_empty() && self.pending.is_empty() {
            IDLE_WAIT
        } else {
            TICK
        }
    }

    // A partial file exists: start following it (does nothing if we already follow it).
    pub fn start_path(&mut self, path: &Path, now: Instant, size_of: SizeOf, out: &mut Vec<DownloadChanged>) {
        // Already following? Then nothing to do.
        if self.active.contains_key(path) {
            return;
        }
        // The name without the partial ending (if this is not a partial file at all, stop).
        let Some(base) = partial_base(&file_name(path)) else { return };
        // The size right now (0 if we cannot read it).
        let size = size_of(path).unwrap_or(0);
        // Give it its number.
        let id = self.next_id;
        self.next_id += 1;
        // The name for the page.
        let name = display_name(&base);
        // Tell the page it started.
        out.push(DownloadChanged { id, name: name.clone(), phase: "start", received: size, speed: 0.0, total: 0, at: 0 });
        // Remember it.
        self.active.insert(path.to_path_buf(), Active { id, path: path.to_path_buf(), name, received: size, speed: 0.0, last_stat: now, last_change: now, last_emit: now });
    }

    // One partial file became a finished file (the browser renamed it): tell the page "done" with the exact final name.
    fn finish(&mut self, from: &Path, to: &Path, size_of: SizeOf, out: &mut Vec<DownloadChanged>) {
        // The size of the finished file.
        let size = size_of(to).unwrap_or(0);
        // We may or may not have followed it from the start.
        let (id, received) = match self.active.remove(from) {
            Some(active) => (active.id, active.received.max(size)),
            None => {
                // We missed its start: give it a number now.
                let id = self.next_id;
                self.next_id += 1;
                (id, size)
            }
        };
        // The final name is the name of the new file.
        out.push(DownloadChanged { id, name: file_name(to), phase: "done", received, speed: 0.0, total: received, at: 0 });
    }

    // A file was renamed from `from` to `to`. This is where "done" is decided, exactly, without guessing.
    fn renamed(&mut self, from: &Path, to: &Path, now: Instant, size_of: SizeOf, out: &mut Vec<DownloadChanged>) {
        // Is the old name / the new name a partial file?
        let from_partial = partial_base(&file_name(from)).is_some();
        let to_partial = partial_base(&file_name(to)).is_some();
        if from_partial && !to_partial {
            // partial -> final name: the download is finished.
            if !is_ignored(&file_name(to)) {
                self.finish(from, to, size_of, out);
            } else {
                // A strange final name (like a ".tmp"): just stop following.
                self.active.remove(from);
            }
        } else if from_partial && to_partial {
            // partial -> another partial (Chromium swaps "Unconfirmed 123.crdownload" for the real name): keep the same download, only change its path and name.
            if let Some(mut active) = self.active.remove(from) {
                // The new name for the page.
                active.name = display_name(&partial_base(&file_name(to)).unwrap_or_default());
                // The new place.
                active.path = to.to_path_buf();
                // Tell the page the name now (as a progress message).
                out.push(DownloadChanged { id: active.id, name: active.name.clone(), phase: "progress", received: active.received, speed: active.speed, total: 0, at: 0 });
                // The page was just told: restart the "last told" clock.
                active.last_emit = now;
                // Remember it under the new path.
                self.active.insert(to.to_path_buf(), active);
            } else {
                // We did not follow the old one: follow the new one.
                self.start_path(to, now, size_of, out);
            }
        } else if !from_partial && to_partial {
            // something -> partial: a download begins under its partial name.
            self.start_path(to, now, size_of, out);
        }
        // final -> final is the user renaming a file: not a download, ignore it.
    }

    // The new-file burst rule: true if a folder is being unzipped / copied right now, so new files must be ignored.
    fn in_burst(&mut self, now: Instant) -> bool {
        // Count this new file.
        self.creates.push_back(now);
        // Forget the ones older than the window.
        while self.creates.front().is_some_and(|time| now.duration_since(*time) > BURST_WINDOW) {
            self.creates.pop_front();
        }
        // Too many in the window: a burst starts (and everything we were waiting on was probably part of it).
        if self.creates.len() > BURST_COUNT {
            self.burst_until = Some(now + BURST_QUIET);
            self.pending.clear();
        }
        // Are we inside a burst right now?
        self.burst_until.is_some_and(|until| now < until)
    }

    // One report from the file watcher.
    pub fn handle_event(&mut self, event: &Event, now: Instant, size_of: SizeOf, out: &mut Vec<DownloadChanged>) {
        match &event.kind {
            // A new file or folder appeared.
            EventKind::Create(_) => {
                for path in &event.paths {
                    let name = file_name(path);
                    if partial_base(&name).is_some() {
                        // A partial file: a download starts.
                        self.start_path(path, now, size_of, out);
                    } else if !is_ignored(&name) && !self.in_burst(now) {
                        // A normal file: maybe a direct save. We look at it again soon to see when it stops growing.
                        self.pending.insert(path.clone(), Pending { size: u64::MAX, same: 0, first_seen: now, last_check: now });
                    }
                }
            }
            // A file was deleted.
            EventKind::Remove(_) => {
                for path in &event.paths {
                    // A partial file deleted without a rename = the download was cancelled.
                    if let Some(active) = self.active.remove(path) {
                        out.push(DownloadChanged { id: active.id, name: active.name, phase: "canceled", received: active.received, speed: 0.0, total: 0, at: 0 });
                    }
                    // A direct save that vanished: forget it.
                    self.pending.remove(path);
                }
            }
            // The first half of a rename: remember the old name until the new name arrives.
            EventKind::Modify(ModifyKind::Name(RenameMode::From)) => {
                if let Some(path) = event.paths.first() {
                    self.rename_from = Some((path.clone(), now));
                }
            }
            // The second half of a rename: pair it with the first half if that came a moment ago.
            EventKind::Modify(ModifyKind::Name(RenameMode::To)) => {
                if let Some(to) = event.paths.first() {
                    // Take the remembered old name (and forget it).
                    let from = self.rename_from.take();
                    match from {
                        // A fresh old name: they belong together.
                        Some((from, when)) if now.duration_since(when) <= RENAME_PAIR => self.renamed(&from, to, now, size_of, out),
                        // No partner: only a new partial name means something (a download appears under its partial name).
                        _ => {
                            if partial_base(&file_name(to)).is_some() {
                                self.start_path(to, now, size_of, out);
                            }
                        }
                    }
                }
            }
            // Both halves in one report (the watcher sometimes joins them).
            EventKind::Modify(ModifyKind::Name(RenameMode::Both)) => {
                if let [from, to] = event.paths.as_slice() {
                    self.renamed(from, to, now, size_of, out);
                }
            }
            // Other renames we cannot read: ignore.
            EventKind::Modify(ModifyKind::Name(_)) => {}
            // The content or details of a file changed: if it is a partial file we do not follow yet (a resumed download), follow it now.
            EventKind::Modify(_) => {
                for path in &event.paths {
                    if partial_base(&file_name(path)).is_some() {
                        self.start_path(path, now, size_of, out);
                    }
                }
            }
            // Reads, access and anything else: not interesting.
            _ => {}
        }
    }

    // Called often (every TICK while something is going on): looks at sizes and decides progress / stalled / done for direct saves.
    pub fn tick(&mut self, now: Instant, size_of: SizeOf, out: &mut Vec<DownloadChanged>) {
        // Downloads that stopped growing for too long (collected here, removed after the loop).
        let mut stalled: Vec<PathBuf> = Vec::new();
        for active in self.active.values_mut() {
            // Looked a moment ago? Then wait.
            if now.duration_since(active.last_stat) < TICK {
                continue;
            }
            // The size right now. If we cannot read it, leave this one to the delete / rename reports.
            let Some(size) = size_of(&active.path) else { continue };
            // Seconds since the last look (never zero, so we never divide by zero).
            let seconds = now.duration_since(active.last_stat).as_secs_f64().max(0.001);
            // Did the file grow?
            let changed = size != active.received;
            if changed {
                // Speed since the last look (only if it really grew).
                if size > active.received {
                    // The speed in this slice of time.
                    let instant = (size - active.received) as f64 / seconds;
                    // Smooth it: 60 percent old, 40 percent new (the first time, take the new one as it is).
                    active.speed = if active.speed == 0.0 { instant } else { active.speed * 0.6 + instant * 0.4 };
                }
                // Remember the new size and the moment of the change.
                active.received = size;
                active.last_change = now;
            } else if now.duration_since(active.last_change) >= Duration::from_secs(2) {
                // Nothing came in for 2 seconds: the speed is 0.
                active.speed = 0.0;
            }
            // This look is done.
            active.last_stat = now;
            // Too long without any change: end it quietly.
            if now.duration_since(active.last_change) >= STALL {
                stalled.push(active.path.clone());
                continue;
            }
            // Tell the page when the size changed (but not too often), or once a second as a heartbeat.
            let since_emit = now.duration_since(active.last_emit);
            if (changed && since_emit >= EMIT_MIN) || since_emit >= EMIT_HEARTBEAT {
                out.push(DownloadChanged { id: active.id, name: active.name.clone(), phase: "progress", received: active.received, speed: active.speed, total: 0, at: 0 });
                active.last_emit = now;
            }
        }
        // Remove the stalled ones and tell the page to let go of them (no "failed" message: the browser only paused).
        for path in stalled {
            if let Some(active) = self.active.remove(&path) {
                out.push(DownloadChanged { id: active.id, name: active.name, phase: "stalled", received: active.received, speed: 0.0, total: 0, at: 0 });
            }
        }
        // Direct saves: a file that stops growing is a finished download.
        let mut done: Vec<(PathBuf, u64)> = Vec::new();
        let mut forget: Vec<PathBuf> = Vec::new();
        for (path, pending) in self.pending.iter_mut() {
            // Looked a moment ago? Then wait.
            if now.duration_since(pending.last_check) < DIRECT_CHECK {
                continue;
            }
            // Waiting for ever is pointless.
            if now.duration_since(pending.first_seen) > DIRECT_GIVE_UP {
                forget.push(path.clone());
                continue;
            }
            // The size now. Gone, or not a file (a folder): forget it.
            let Some(size) = size_of(path) else {
                forget.push(path.clone());
                continue;
            };
            // Same as the last look? Count it. Different? Start counting again.
            if size == pending.size {
                pending.same += 1;
            } else {
                pending.size = size;
                pending.same = 0;
            }
            pending.last_check = now;
            // Two looks with the same non-empty size: it is finished.
            if pending.same >= 1 && size > 0 {
                done.push((path.clone(), size));
            }
        }
        // Forget the ones we gave up on.
        for path in forget {
            self.pending.remove(&path);
        }
        // Report the finished direct saves.
        for (path, size) in done {
            self.pending.remove(&path);
            let id = self.next_id;
            self.next_id += 1;
            out.push(DownloadChanged { id, name: file_name(&path), phase: "done", received: size, speed: 0.0, total: size, at: 0 });
        }
    }
}

// The current time in milliseconds since 1970 (0 if the clock is somehow before 1970).
fn now_ms() -> u64 {
    // Time since 1970, in milliseconds.
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|time| time.as_millis() as u64).unwrap_or(0)
}

// The real size of a file on disk: Some(size) for a normal file, None if it is gone or is a folder.
fn real_size(path: &Path) -> Option<u64> {
    // Ask the disk.
    let meta = std::fs::metadata(path).ok()?;
    // Only normal files count.
    if meta.is_file() {
        Some(meta.len())
    } else {
        None
    }
}

// Where the Windows "Downloads" folder is (it can be moved to another drive or OneDrive, so we ask Windows instead of guessing).
fn downloads_dir() -> Option<PathBuf> {
    // The Windows functions we need: the "known folder" lookup, the Downloads folder's id, and the call that frees the answer.
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::UI::Shell::{FOLDERID_Downloads, SHGetKnownFolderPath, KF_FLAG_DEFAULT};
    // Ask Windows. This is a call into Windows itself, so it is "unsafe" (Rust cannot check it for us).
    let asked = unsafe { SHGetKnownFolderPath(&FOLDERID_Downloads, KF_FLAG_DEFAULT, None) };
    if let Ok(text) = asked {
        // Windows gave us a piece of memory holding the path: turn it into a normal Rust string.
        let path = unsafe { text.to_string() }.ok();
        // The memory belongs to Windows: give it back.
        unsafe { CoTaskMemFree(Some(text.0 as *const _)) };
        // If the folder really exists, use it.
        if let Some(path) = path {
            let folder = PathBuf::from(path);
            if folder.is_dir() {
                return Some(folder);
            }
        }
    }
    // Fallback: the usual place under the user's home folder.
    let fallback = PathBuf::from(std::env::var_os("USERPROFILE")?).join("Downloads");
    if fallback.is_dir() {
        Some(fallback)
    } else {
        None
    }
}

// The download folder a browser has chosen, read from the text of its "Preferences" file (None if it has none, i.e. it uses the Windows Downloads folder).
fn download_dir_from_prefs(text: &str) -> Option<PathBuf> {
    // The file is JSON. If it cannot be read (half written, damaged) we just have no answer.
    let json: serde_json::Value = serde_json::from_str(text).ok()?;
    // The folder sits at download -> default_directory.
    let dir = json.get("download")?.get("default_directory")?.as_str()?;
    // An empty text means "not set".
    if dir.is_empty() {
        None
    } else {
        Some(PathBuf::from(dir))
    }
}

// The download folders of every browser built on Chromium that is installed here (Chrome, Brave, Edge, Vivaldi, Chromium, Opera), for every profile. Many people (this PC included) save into a folder that is NOT the Windows Downloads folder.
fn browser_download_dirs() -> Vec<PathBuf> {
    // Where each browser keeps its profiles. Chrome-style browsers keep one sub-folder per profile ("Default", "Profile 1" ...); Opera keeps the Preferences file directly in its folder.
    let mut roots: Vec<PathBuf> = Vec::new();
    // "LOCALAPPDATA" is the Windows folder for per-user program data (C:\Users\name\AppData\Local).
    if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        for sub in ["Google\\Chrome\\User Data", "BraveSoftware\\Brave-Browser\\User Data", "Microsoft\\Edge\\User Data", "Vivaldi\\User Data", "Chromium\\User Data"] {
            roots.push(local.join(sub));
        }
    }
    // "APPDATA" is the roaming one (C:\Users\name\AppData\Roaming), where Opera lives.
    if let Some(roaming) = std::env::var_os("APPDATA").map(PathBuf::from) {
        for sub in ["Opera Software\\Opera Stable", "Opera Software\\Opera GX Stable"] {
            roots.push(roaming.join(sub));
        }
    }
    // The folders we found.
    let mut found: Vec<PathBuf> = Vec::new();
    for root in roots {
        // The places that may hold a Preferences file: the root itself and each profile folder inside it.
        let mut places: Vec<PathBuf> = vec![root.clone()];
        if let Ok(entries) = std::fs::read_dir(&root) {
            for entry in entries.flatten() {
                if entry.path().is_dir() {
                    places.push(entry.path());
                }
            }
        }
        for place in places {
            // Read the settings file (it is missing in folders that are not profiles: then we skip it).
            if let Ok(text) = std::fs::read_to_string(place.join("Preferences")) {
                if let Some(dir) = download_dir_from_prefs(&text) {
                    // Only folders that really exist can be watched.
                    if dir.is_dir() {
                        found.push(dir);
                    }
                }
            }
        }
    }
    found
}

// Every folder we should watch: the Windows Downloads folder first, then the browsers' own folders, with doubles removed (same folder in different letter case or with a closing slash).
fn all_download_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(dir) = downloads_dir() {
        dirs.push(dir);
    }
    dirs.extend(browser_download_dirs());
    // Keep only the first of each folder. The key is the path in small letters without a closing slash.
    let mut seen: HashSet<String> = HashSet::new();
    dirs.retain(|dir| seen.insert(dir.to_string_lossy().to_lowercase().trim_end_matches(['\\', '/']).to_string()));
    dirs
}

// Start watching every folder from the list that we do not watch yet. Fresh partial files in a new folder are followed at once (a download that was already running). Returns nothing; `watched` remembers what is done.
fn watch_new_dirs(watcher: &mut notify::RecommendedWatcher, watched: &mut HashSet<String>, tracker: &mut Tracker, out: &mut Vec<DownloadChanged>) {
    for dir in all_download_dirs() {
        // The same key as in all_download_dirs.
        let key = dir.to_string_lossy().to_lowercase().trim_end_matches(['\\', '/']).to_string();
        // Already watching this one.
        if watched.contains(&key) {
            continue;
        }
        // Start watching the folder itself (not its sub-folders). If Windows says no, say so in the console and go on with the others.
        if let Err(error) = watcher.watch(&dir, RecursiveMode::NonRecursive) {
            eprintln!("downloads: cannot watch {}: {error}", dir.display());
            continue;
        }
        // Remember it, so we do not watch it twice.
        watched.insert(key);
        // A download that was already running when we started watching: follow it, but only if its file changed in the last few seconds (old abandoned partial files stay quiet).
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                // Fresh file?
                let fresh = entry.metadata().ok().and_then(|meta| meta.modified().ok()).and_then(|time| time.elapsed().ok()).is_some_and(|age| age < ADOPT_MAX_AGE);
                if fresh {
                    // start_path only follows it if its name is a partial name.
                    tracker.start_path(&path, Instant::now(), &real_size, out);
                }
            }
        }
    }
}

// Watch the download folders for ever. It only returns (with the reason) when something goes wrong for good.
fn run(handle: &AppHandle) -> Result<(), String> {
    // The pipe: the file watcher sends every report into it, the loop below takes them out.
    let (sender, receiver) = mpsc::channel::<Event>();
    // The file watcher. Windows tells it about every change in the folder.
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<Event>| {
        // Only real reports (not errors); we do not care if nobody listens any more.
        if let Ok(event) = result {
            let _ = sender.send(event);
        }
    })
    .map_err(|error| error.to_string())?;
    // The folders we already watch (so a rescan only adds new ones).
    let mut watched: HashSet<String> = HashSet::new();
    // The brain.
    let mut tracker = Tracker::new();
    // Messages that wait to be sent to the page.
    let mut out: Vec<DownloadChanged> = Vec::new();
    // Watch the Windows Downloads folder and every browser's own download folder (and follow downloads that are already running).
    watch_new_dirs(&mut watcher, &mut watched, &mut tracker, &mut out);
    // Not even one folder could be watched: nothing to do.
    if watched.is_empty() {
        return Err("no download folder was found".to_string());
    }
    // When we last looked for new folders.
    let mut last_scan = Instant::now();
    // From now on: wait, look, report, wait ...
    loop {
        // Send what is waiting (stamp each message with the time).
        for mut message in out.drain(..) {
            message.at = now_ms();
            // "let _ =" means: we do not care if sending fails.
            let _ = handle.emit("download-changed", message);
        }
        // Wait for a report from the watcher, but wake up in time for the next size check.
        match receiver.recv_timeout(tracker.next_wait()) {
            // A report: let the brain read it, and read any others that already piled up.
            Ok(event) => {
                tracker.handle_event(&event, Instant::now(), &real_size, &mut out);
                while let Ok(more) = receiver.try_recv() {
                    tracker.handle_event(&more, Instant::now(), &real_size, &mut out);
                }
            }
            // Nothing came: time for the size check below. If nothing is downloading and it has been a while, also look for new download folders.
            Err(RecvTimeoutError::Timeout) => {
                if tracker.next_wait() == IDLE_WAIT && last_scan.elapsed() >= RESCAN {
                    watch_new_dirs(&mut watcher, &mut watched, &mut tracker, &mut out);
                    last_scan = Instant::now();
                }
            }
            // The watcher is gone: we cannot go on.
            Err(RecvTimeoutError::Disconnected) => return Err("the file watcher stopped".to_string()),
        }
        // Look at the sizes (it only really looks when enough time has passed).
        tracker.tick(Instant::now(), &real_size, &mut out);
    }
}

// Start watching downloads. main.rs calls this once at start. It runs on its own thread, so the island never waits for it.
pub fn start(handle: AppHandle) {
    // A background thread: a second worker that runs next to the window.
    std::thread::spawn(move || {
        // Watch for ever. If it stops, write the reason in the console: the island just never shows a download.
        if let Err(error) = run(&handle) {
            // The message appears in the console while developing.
            eprintln!("downloads watch stopped: {error}");
        }
    });
}

// Tests. Run them with: cargo test (in the src-tauri folder). They use a pretend disk, so no real files are touched.
#[cfg(test)]
mod tests {
    // Use everything from above.
    use super::*;
    // A table of pretend file sizes the tests can change.
    use std::cell::RefCell;
    // Builds the watcher reports the tests feed in.
    use notify::event::{CreateKind, RemoveKind};

    // A pretend disk: path -> size.
    struct Disk(RefCell<HashMap<PathBuf, u64>>);
    impl Disk {
        // An empty disk.
        fn new() -> Self {
            Disk(RefCell::new(HashMap::new()))
        }
        // Put a file with this size on the disk (or change its size).
        fn set(&self, path: &str, size: u64) {
            self.0.borrow_mut().insert(PathBuf::from(path), size);
        }
        // Take a file off the disk.
        fn del(&self, path: &str) {
            self.0.borrow_mut().remove(&PathBuf::from(path));
        }
        // The same question the real code asks.
        fn size_of(&self, path: &Path) -> Option<u64> {
            self.0.borrow().get(path).copied()
        }
    }

    // A "file created" report.
    fn created(path: &str) -> Event {
        Event::new(EventKind::Create(CreateKind::File)).add_path(PathBuf::from(path))
    }
    // A "file removed" report.
    fn removed(path: &str) -> Event {
        Event::new(EventKind::Remove(RemoveKind::File)).add_path(PathBuf::from(path))
    }
    // The first half of a rename.
    fn rename_from(path: &str) -> Event {
        Event::new(EventKind::Modify(ModifyKind::Name(RenameMode::From))).add_path(PathBuf::from(path))
    }
    // The second half of a rename.
    fn rename_to(path: &str) -> Event {
        Event::new(EventKind::Modify(ModifyKind::Name(RenameMode::To))).add_path(PathBuf::from(path))
    }

    // Partial endings are found (any letter case) and cut off; normal files are not partial.
    #[test]
    fn partial_names() {
        assert_eq!(partial_base("movie.mkv.crdownload"), Some("movie.mkv".to_string()));
        assert_eq!(partial_base("Setup.EXE.PART"), Some("Setup.EXE".to_string()));
        assert_eq!(partial_base("a.opdownload"), Some("a".to_string()));
        assert_eq!(partial_base("notes.txt"), None);
        assert_eq!(partial_base("x.tmp"), None);
    }

    // Chromium's temporary name gives an empty display name; real names stay.
    #[test]
    fn unconfirmed_has_no_name() {
        assert_eq!(display_name("Unconfirmed 123456"), "");
        assert_eq!(display_name("report.pdf"), "report.pdf");
    }

    // Windows housekeeping files are never downloads.
    #[test]
    fn ignored_names() {
        assert!(is_ignored("desktop.ini"));
        assert!(is_ignored("file.pdf:Zone.Identifier"));
        assert!(is_ignored("~$doc.docx"));
        assert!(is_ignored("x.tmp"));
        assert!(!is_ignored("photo.jpg"));
    }

    // The normal Chromium story: partial appears, grows, is renamed to the final name = done with the exact name.
    #[test]
    fn partial_to_done() {
        let disk = Disk::new();
        let size_of = |path: &Path| disk.size_of(path);
        let mut tracker = Tracker::new();
        let mut out = Vec::new();
        let t0 = Instant::now();
        // The partial file appears with 1000 bytes.
        disk.set("D/video.mp4.crdownload", 1000);
        tracker.handle_event(&created("D/video.mp4.crdownload"), t0, &size_of, &mut out);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].phase, "start");
        assert_eq!(out[0].name, "video.mp4");
        // 400 ms later it has grown by 400000 bytes: progress with a speed.
        disk.set("D/video.mp4.crdownload", 401_000);
        out.clear();
        tracker.tick(t0 + Duration::from_millis(400), &size_of, &mut out);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].phase, "progress");
        assert_eq!(out[0].received, 401_000);
        assert!(out[0].speed > 900_000.0);
        // The browser renames it: first half, second half.
        out.clear();
        disk.del("D/video.mp4.crdownload");
        disk.set("D/video.mp4", 500_000);
        tracker.handle_event(&rename_from("D/video.mp4.crdownload"), t0 + Duration::from_millis(500), &size_of, &mut out);
        tracker.handle_event(&rename_to("D/video.mp4"), t0 + Duration::from_millis(501), &size_of, &mut out);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].phase, "done");
        assert_eq!(out[0].name, "video.mp4");
        assert_eq!(out[0].received, 500_000);
        assert_eq!(out[0].total, 500_000);
        // Nothing is followed any more.
        assert_eq!(tracker.next_wait(), IDLE_WAIT);
    }

    // The partial file deleted without a rename = cancelled.
    #[test]
    fn partial_removed_is_canceled() {
        let disk = Disk::new();
        let size_of = |path: &Path| disk.size_of(path);
        let mut tracker = Tracker::new();
        let mut out = Vec::new();
        let t0 = Instant::now();
        disk.set("D/a.zip.crdownload", 10);
        tracker.handle_event(&created("D/a.zip.crdownload"), t0, &size_of, &mut out);
        out.clear();
        tracker.handle_event(&removed("D/a.zip.crdownload"), t0 + Duration::from_millis(100), &size_of, &mut out);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].phase, "canceled");
        assert_eq!(out[0].name, "a.zip");
    }

    // Chromium swaps "Unconfirmed 1.crdownload" for the real name: same download, new name, no second "start".
    #[test]
    fn unconfirmed_gets_real_name() {
        let disk = Disk::new();
        let size_of = |path: &Path| disk.size_of(path);
        let mut tracker = Tracker::new();
        let mut out = Vec::new();
        let t0 = Instant::now();
        disk.set("D/Unconfirmed 1.crdownload", 5);
        tracker.handle_event(&created("D/Unconfirmed 1.crdownload"), t0, &size_of, &mut out);
        assert_eq!(out[0].name, "");
        let first_id = out[0].id;
        out.clear();
        tracker.handle_event(&rename_from("D/Unconfirmed 1.crdownload"), t0 + Duration::from_millis(50), &size_of, &mut out);
        tracker.handle_event(&rename_to("D/setup.exe.crdownload"), t0 + Duration::from_millis(51), &size_of, &mut out);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].phase, "progress");
        assert_eq!(out[0].name, "setup.exe");
        assert_eq!(out[0].id, first_id);
    }

    // A partial file that stops growing for 20 seconds ends quietly with "stalled".
    #[test]
    fn stalled_ends_quietly() {
        let disk = Disk::new();
        let size_of = |path: &Path| disk.size_of(path);
        let mut tracker = Tracker::new();
        let mut out = Vec::new();
        let t0 = Instant::now();
        disk.set("D/big.iso.part", 100);
        tracker.handle_event(&created("D/big.iso.part"), t0, &size_of, &mut out);
        out.clear();
        tracker.tick(t0 + Duration::from_secs(10), &size_of, &mut out);
        assert!(out.iter().all(|message| message.phase == "progress"));
        out.clear();
        tracker.tick(t0 + Duration::from_secs(21), &size_of, &mut out);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].phase, "stalled");
        assert_eq!(tracker.next_wait(), IDLE_WAIT);
    }

    // A direct save (no partial file) is reported once its size stops changing.
    #[test]
    fn direct_save_done_when_stable() {
        let disk = Disk::new();
        let size_of = |path: &Path| disk.size_of(path);
        let mut tracker = Tracker::new();
        let mut out = Vec::new();
        let t0 = Instant::now();
        disk.set("D/photo.jpg", 100);
        tracker.handle_event(&created("D/photo.jpg"), t0, &size_of, &mut out);
        assert!(out.is_empty());
        // First look (sets the size), still growing, then two equal looks.
        tracker.tick(t0 + Duration::from_millis(500), &size_of, &mut out);
        disk.set("D/photo.jpg", 200);
        tracker.tick(t0 + Duration::from_millis(1000), &size_of, &mut out);
        assert!(out.is_empty());
        tracker.tick(t0 + Duration::from_millis(1500), &size_of, &mut out);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].phase, "done");
        assert_eq!(out[0].name, "photo.jpg");
        assert_eq!(out[0].received, 200);
    }

    // Many new files at once (an unzip) are not downloads.
    #[test]
    fn burst_is_ignored() {
        let disk = Disk::new();
        let size_of = |path: &Path| disk.size_of(path);
        let mut tracker = Tracker::new();
        let mut out = Vec::new();
        let t0 = Instant::now();
        // Ten files in 100 ms.
        for index in 0..10 {
            let path = format!("D/unzipped/file{index}.txt");
            disk.set(&path, 50);
            tracker.handle_event(&created(&path), t0 + Duration::from_millis(index * 10), &size_of, &mut out);
        }
        // Let plenty of looks pass: nothing may be announced.
        for step in 1..8 {
            tracker.tick(t0 + Duration::from_millis(500 * step), &size_of, &mut out);
        }
        assert!(out.is_empty());
        // Right after the burst, a new file is still ignored (quiet time) ...
        disk.set("D/late.txt", 5);
        tracker.handle_event(&created("D/late.txt"), t0 + Duration::from_millis(1500), &size_of, &mut out);
        assert_eq!(tracker.next_wait(), IDLE_WAIT);
        // ... but a normal file long after the burst counts again.
        disk.set("D/ok.pdf", 5);
        tracker.handle_event(&created("D/ok.pdf"), t0 + Duration::from_secs(30), &size_of, &mut out);
        assert_eq!(tracker.next_wait(), TICK);
    }

    // The browser's own download folder is found in its Preferences text; a missing or empty value gives nothing.
    #[test]
    fn folder_from_browser_preferences() {
        let text = r#"{"download":{"default_directory":"D:\\App\\Download","prompt_for_download":false}}"#;
        assert_eq!(download_dir_from_prefs(text), Some(PathBuf::from("D:\\App\\Download")));
        assert_eq!(download_dir_from_prefs(r#"{"download":{"default_directory":""}}"#), None);
        assert_eq!(download_dir_from_prefs(r#"{"other":1}"#), None);
        assert_eq!(download_dir_from_prefs("not json"), None);
    }

    // The user renaming a finished file is not a download.
    #[test]
    fn user_rename_is_ignored() {
        let disk = Disk::new();
        let size_of = |path: &Path| disk.size_of(path);
        let mut tracker = Tracker::new();
        let mut out = Vec::new();
        let t0 = Instant::now();
        disk.set("D/new name.pdf", 10);
        tracker.handle_event(&rename_from("D/old name.pdf"), t0, &size_of, &mut out);
        tracker.handle_event(&rename_to("D/new name.pdf"), t0 + Duration::from_millis(1), &size_of, &mut out);
        assert!(out.is_empty());
        assert_eq!(tracker.next_wait(), IDLE_WAIT);
    }
}

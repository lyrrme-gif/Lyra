// GAME MODE: tells the page when one of the user's games is running and whether it is in front.
// It is EVENT DRIVEN, nothing is checked on a timer:
//   * Windows tells us every time a different window comes to the front (a "WinEvent" hook, EVENT_SYSTEM_FOREGROUND).
//     It is "out of context": nothing is injected into the game, we only get a message in our own thread.
//   * When the program in front is one of the games, we open that program and wait on it: Windows wakes our
//     waiting thread the moment the game closes.
// Which programs are games: ONLY the list the page sends with set_games (built from the game scan + the user's own
// additions). Full-screen programs never count (user's decision).
// While a game runs, our Caps Lock keyboard hook is removed (lockkeys::pause), so nothing of ours sits in the game's
// keyboard path (some anti-cheat programs dislike keyboard hooks). It comes back when the game closes.
// The page gets the message "game-changed" {on, front, exe, name, at}:
//   on = a game is running, front = it is the window in front (Alt+Tab away = front false: the pill hides).

// HashMap = a lookup table (program name -> game name).
use std::collections::HashMap;
// Mutex = a lock (only one thread at a time may touch what is inside); OnceLock = a box filled once, readable anywhere.
use std::sync::{Mutex, OnceLock};
// Duration = a length of time (the slow fallback check waits 2 s between looks).
use std::time::Duration;
// AppHandle = a pointer to the running app; Emitter lets us send a message (an "event") to the pages.
use tauri::{AppHandle, Emitter};
// HWND = a window; CloseHandle closes a handle (an open program) when we are done with it.
use windows::Win32::Foundation::{CloseHandle, HWND};
// SetWinEventHook = ask Windows to tell us about window events; HWINEVENTHOOK = the handle of that request.
use windows::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
// GetForegroundWindow = which window is in front; GetWindowThreadProcessId = which program owns a window;
// GetMessageW + MSG = the waiting loop the event hook needs; EVENT_SYSTEM_FOREGROUND = "a new window came to the front";
// WINEVENT_OUTOFCONTEXT = deliver the event to our own thread, inject nothing.
use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetMessageW, GetWindowThreadProcessId, EVENT_SYSTEM_FOREGROUND, MSG, WINEVENT_OUTOFCONTEXT};
// OpenProcess = open a running program by its number; QueryFullProcessImageNameW = its file path;
// WaitForSingleObject = sleep until the program closes; GetExitCodeProcess = has it closed yet? (slow fallback);
// the access words say what we want to do with the program: only wait on it (SYNCHRONIZE) and read its name / state.
use windows::Win32::System::Threading::{GetExitCodeProcess, OpenProcess, QueryFullProcessImageNameW, WaitForSingleObject, INFINITE, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE};
// PWSTR = a pointer to a text buffer Windows writes into.
use windows::core::PWSTR;

// GetExitCodeProcess answers 259 ("still active") while the program has not closed.
const STILL_ACTIVE: u32 = 259;

// The app pointer, filled once in start(). The event hook function reads it to send messages.
static APP: OnceLock<AppHandle> = OnceLock::new();

// The games: lower-case program name ("cs2.exe") -> the game's name ("Counter-Strike 2"). Filled by set_games.
static GAMES: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

// The brain: which game is running (if any). Shared by the event hook and the waiting thread, so it sits behind a lock.
static TRACKER: Mutex<Tracker> = Mutex::new(Tracker { active: None });

// What we send to the page. "Serialize" turns it into JSON.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct GameChanged {
    // true = a game is running.
    pub on: bool,
    // true = the game is the window in front (false while the user has Alt+Tabbed away, or when no game runs).
    pub front: bool,
    // The game's program ("cs2.exe"), "" when no game runs.
    pub exe: String,
    // The game's name ("Counter-Strike 2"), "" when no game runs.
    pub name: String,
    // When it happened, in milliseconds since 1970.
    pub at: u64,
}

// The running game, as the brain remembers it.
#[derive(Clone, Debug, PartialEq)]
struct Active {
    // The game program's number (Windows gives every running program one).
    pid: u32,
    // Its program name.
    exe: String,
    // Its game name.
    name: String,
    // Is it in front right now?
    front: bool,
}

// What the brain decided after one event.
#[derive(Debug, PartialEq)]
enum Step {
    // Nothing to tell anyone.
    Nothing,
    // A game started: wait on this program number, pause the keyboard hook, tell the page.
    Started(u32, GameChanged),
    // The game came to the front or went behind: tell the page.
    Moved(GameChanged),
    // The game closed: resume the keyboard hook, tell the page.
    Ended(GameChanged),
}

// The brain. Pure logic (no Windows calls), so the tests can drive it with pretend events.
struct Tracker {
    // The running game, or None.
    active: Option<Active>,
}

// The current time in milliseconds since 1970 (0 if the clock is somehow before 1970).
fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|time| time.as_millis() as u64).unwrap_or(0)
}

impl Tracker {
    // The message that describes the current state.
    fn message(&self) -> GameChanged {
        // A game runs: describe it.
        match &self.active {
            Some(game) => GameChanged { on: true, front: game.front, exe: game.exe.clone(), name: game.name.clone(), at: now() },
            // No game: everything off and empty.
            None => GameChanged { on: false, front: false, exe: String::new(), name: String::new(), at: now() },
        }
    }

    // A window came to the front. `pid` is its program's number, `exe` its program name, `games` the game list.
    fn foreground(&mut self, pid: u32, exe: &str, games: &HashMap<String, String>) -> Step {
        // A game is already running: only its front / behind state can change. Another game coming to the front is ignored until this one closes.
        if let Some(game) = &mut self.active {
            // Is the window in front the game's own?
            let front = game.pid == pid;
            // Nothing changed: nothing to tell.
            if front == game.front {
                return Step::Nothing;
            }
            // Remember it and tell the page.
            game.front = front;
            return Step::Moved(self.message());
        }
        // No game yet: is the program in front one of the games? If not, nothing to do.
        let Some(name) = games.get(exe) else { return Step::Nothing };
        // It is: remember it as the running game, in front.
        self.active = Some(Active { pid, exe: exe.to_string(), name: name.clone(), front: true });
        // Wait on it, and tell the page.
        Step::Started(pid, self.message())
    }

    // A program closed. Only the running game's own closing matters.
    fn exited(&mut self, pid: u32) -> Step {
        // Not the game (or no game): nothing to do.
        if self.active.as_ref().map(|game| game.pid) != Some(pid) {
            return Step::Nothing;
        }
        // Forget it and tell the page.
        self.active = None;
        Step::Ended(self.message())
    }
}

// The lower-case file name of a running program ("cs2.exe"), or "" if Windows will not tell us.
fn exe_of(pid: u32) -> String {
    // Talking to Windows, which Rust cannot check: "unsafe".
    unsafe {
        // Open the program only to read its name. If that is refused, we cannot know.
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return String::new() };
        // A text buffer for the path (520 letters is more than any Windows path).
        let mut buffer = [0u16; 520];
        // How many letters fit; Windows changes it to how many it wrote.
        let mut length = buffer.len() as u32;
        // Ask for the full path, for example "D:\Games\CS2\cs2.exe".
        let ok = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut length).is_ok();
        // Close what we opened.
        let _ = CloseHandle(process);
        // Failed: no name.
        if !ok {
            return String::new();
        }
        // Turn the letters into text, keep only the part after the last backslash, in lower case.
        let path = String::from_utf16_lossy(&buffer[..length as usize]);
        path.rsplit('\\').next().unwrap_or_default().to_lowercase()
    }
}

// Hand a step to the outside world: send the message, pause / resume the keyboard hook, start the waiting thread.
fn act(step: Step) {
    // Which message to send (None = nothing happened).
    let message = match step {
        // Nothing happened.
        Step::Nothing => return,
        // A game started: wait on it, remove our keyboard hook.
        Step::Started(pid, message) => {
            wait_for_exit(pid);
            crate::lockkeys::pause();
            message
        }
        // It moved in front or behind: just tell the page.
        Step::Moved(message) => message,
        // It closed: put our keyboard hook back.
        Step::Ended(message) => {
            crate::lockkeys::resume();
            message
        }
    };
    // Measure the PC only while a game runs AND is in front (gamestats.rs sleeps otherwise).
    // The game's program number comes from the brain (0 when no game runs).
    let pid = TRACKER.lock().unwrap().active.as_ref().map(|game| game.pid).unwrap_or(0);
    crate::gamestats::set_active(message.on && message.front, pid);
    // In the console while developing: what changed.
    eprintln!("game mode: on {} front {} {}", message.on, message.front, message.exe);
    // Send "game-changed" to the pages.
    if let Some(handle) = APP.get() {
        // Tell the live wallpaper whether a game runs (it can pause its video, see the wallpaper settings).
        crate::wallpaper::set_game(handle, message.on);
        let _ = handle.emit("game-changed", message);
    }
}

// A window came to the front (called by Windows inside our waiting loop, and once by set_games).
fn check_window(window: HWND) {
    // No window (for example while the desktop switches): nothing to do.
    if window.0.is_null() {
        return;
    }
    // The program number that owns the window.
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(window, Some(&mut pid)) };
    // No program: nothing to do.
    if pid == 0 {
        return;
    }
    // The program's name.
    let exe = exe_of(pid);
    // Ask the brain, with the game list (an empty list until the page sends one).
    let step = {
        // The game list (lock it for a moment).
        let games = GAMES.lock().unwrap();
        // An empty table when the page has not sent the list yet.
        let empty = HashMap::new();
        // Let the brain decide (lock it for a moment too).
        TRACKER.lock().unwrap().foreground(pid, &exe, games.as_ref().unwrap_or(&empty))
    };
    // Do what it decided.
    act(step);
}

// The function Windows calls when a window comes to the front. Its arguments are fixed by Windows; we only need the window.
unsafe extern "system" fn on_event(_hook: HWINEVENTHOOK, _event: u32, window: HWND, _object: i32, _child: i32, _thread: u32, _time: u32) {
    // Look at the new front window.
    check_window(window);
}

// Start a thread that sleeps until the game program closes, then tells the brain.
fn wait_for_exit(pid: u32) {
    // A background thread just for this one game.
    std::thread::spawn(move || {
        // Talking to Windows: "unsafe".
        unsafe {
            // Best way: open the program for waiting; Windows wakes us the moment it closes.
            if let Ok(process) = OpenProcess(PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                // Sleep here until it closes (no checks, no timer).
                WaitForSingleObject(process, INFINITE);
                // Close what we opened.
                let _ = CloseHandle(process);
            // Some games run with higher rights and refuse "wait"; then look every 2 s whether it has closed.
            } else if let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                // The exit code ("still active" while it runs).
                let mut code = STILL_ACTIVE;
                // Look until it is no longer "still active" (or Windows stops answering).
                while GetExitCodeProcess(process, &mut code).is_ok() && code == STILL_ACTIVE {
                    std::thread::sleep(Duration::from_secs(2));
                }
                // Close what we opened.
                let _ = CloseHandle(process);
            }
            // If both failed the program has already closed (or we can never know): treat it as closed.
        }
        // Tell the brain and act on its answer.
        let step = TRACKER.lock().unwrap().exited(pid);
        act(step);
    });
}

// One game as the page sends it: its name and every program that belongs to it.
#[derive(serde::Deserialize)]
pub struct GameEntry {
    // The game's name.
    pub name: String,
    // Its programs ("cs2.exe" ...).
    pub exes: Vec<String>,
}

// Turn the page's list into the lookup table (program name in lower case, ".exe" added if the user forgot it).
fn table(games: Vec<GameEntry>) -> HashMap<String, String> {
    // The table.
    let mut out = HashMap::new();
    // Each game, each of its programs.
    for game in games {
        for exe in game.exes {
            // Lower case, no spaces around it.
            let mut exe = exe.trim().to_lowercase();
            // Skip empty names.
            if exe.is_empty() {
                continue;
            }
            // "valorant" works as well as "valorant.exe".
            if !exe.ends_with(".exe") {
                exe.push_str(".exe");
            }
            // Program -> game name.
            out.insert(exe, game.name.clone());
        }
    }
    // The table.
    out
}

// The command the page calls with the game list (at start and every time the list changes in the settings).
#[tauri::command]
pub fn set_games(games: Vec<GameEntry>) {
    // Store the new table.
    *GAMES.lock().unwrap() = Some(table(games));
    // A game may already be in front (started before our app, or just added to the list): look once now.
    check_window(unsafe { GetForegroundWindow() });
}

// Start game mode's watcher. main.rs calls this once. It runs on its own thread.
pub fn start(handle: AppHandle) {
    // Store the app pointer for the event function.
    let _ = APP.set(handle);
    // While developing only: ISLET_TEST_GAME=notepad.exe makes that program a pretend game, so detection can be tested without the page.
    if cfg!(debug_assertions) {
        if let Ok(test) = std::env::var("ISLET_TEST_GAME") {
            *GAMES.lock().unwrap() = Some(table(vec![GameEntry { name: "Test game".into(), exes: vec![test] }]));
        }
    }
    // A background thread with the waiting loop the event hook needs.
    std::thread::spawn(|| unsafe {
        // Ask Windows to tell us about EVENT_SYSTEM_FOREGROUND only, for every program (0, 0), delivered to this thread (out of context).
        let hook = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(on_event), 0, 0, WINEVENT_OUTOFCONTEXT);
        // Refused: write why in the console and give up (game mode just never turns on).
        if hook.0.is_null() {
            eprintln!("game mode watch stopped: Windows refused the window event hook");
            return;
        }
        // The window in front right now may already be a game (only matters with the test game above).
        check_window(GetForegroundWindow());
        // Wait for messages forever; Windows calls on_event inside this wait.
        let mut message = MSG::default();
        while GetMessageW(&mut message, None, 0, 0).as_bool() {}
    });
}

// Tests: drive the brain with pretend events.
#[cfg(test)]
mod tests {
    // Everything above.
    use super::*;

    // A game list with one game, two programs.
    fn games() -> HashMap<String, String> {
        table(vec![GameEntry { name: "NFS".into(), exes: vec!["NeedForSpeedUnbound.exe".into(), "needforspeedunboundtrial".into()] }])
    }

    // The whole story: other app, game starts, Alt+Tab away, back, closes.
    #[test]
    fn start_alt_tab_and_close() {
        let mut brain = Tracker { active: None };
        let list = games();
        // A normal app in front: nothing.
        assert_eq!(brain.foreground(10, "brave.exe", &list), Step::Nothing);
        // The game (its Trial program, written without .exe in the list) comes to the front: started, in front.
        let Step::Started(pid, message) = brain.foreground(20, "needforspeedunboundtrial.exe", &list) else { panic!("not started") };
        assert_eq!((pid, message.on, message.front, message.name.as_str()), (20, true, true, "NFS"));
        // Alt+Tab to the browser: still on, not in front.
        let Step::Moved(message) = brain.foreground(10, "brave.exe", &list) else { panic!("not moved") };
        assert_eq!((message.on, message.front), (true, false));
        // Another browser window: no change, nothing to tell.
        assert_eq!(brain.foreground(11, "brave.exe", &list), Step::Nothing);
        // Back to the game: in front again.
        let Step::Moved(message) = brain.foreground(20, "needforspeedunboundtrial.exe", &list) else { panic!("not moved") };
        assert!(message.front);
        // Some other program closes: nothing.
        assert_eq!(brain.exited(10), Step::Nothing);
        // The game closes: ended, everything off.
        let Step::Ended(message) = brain.exited(20) else { panic!("not ended") };
        assert_eq!((message.on, message.front, message.exe.as_str()), (false, false, ""));
    }

    // While one game runs, a second game in front does not take over (it counts as "not in front").
    #[test]
    fn second_game_ignored() {
        let mut brain = Tracker { active: None };
        let mut list = games();
        list.insert("undertale.exe".into(), "Undertale".into());
        assert!(matches!(brain.foreground(20, "needforspeedunbound.exe", &list), Step::Started(20, _)));
        let Step::Moved(message) = brain.foreground(30, "undertale.exe", &list) else { panic!("not moved") };
        assert_eq!((message.exe.as_str(), message.front), ("needforspeedunbound.exe", false));
    }
}

// lockkeys.rs: tells the page when Caps Lock is pressed, and whether its light is now on or off. It is EVENT DRIVEN: Windows tells us about every key press through a "keyboard hook", and we react only to this one key. Every other key is ignored on the spot: we never keep it, never log it, never send it anywhere. Windows only.

// "AtomicBool" is a true / false value that several threads can read and write safely without a lock. "AtomicU32" is the same for a whole number. "Ordering" says how strictly they must agree on the order (SeqCst = the strictest, simplest).
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
// "OnceLock" is a box that is filled ONE time and can then be read from anywhere (the hook function below cannot receive our app pointer as an argument, so it reads it from here).
use std::sync::OnceLock;
// "Duration" is a length of time, we need it to wait a moment before reading the lock state.
use std::time::Duration;
// "AppHandle" is a pointer to the running app, "Emitter" lets us send a message (an "event") to the pages.
use tauri::{AppHandle, Emitter};
// The basic Windows types the hook function uses: "HINSTANCE" (which program), "LPARAM" and "WPARAM" (the two extra values every Windows message carries), "LRESULT" (the answer a hook gives back).
use windows::Win32::Foundation::{HINSTANCE, LPARAM, LRESULT, WPARAM};
// GetModuleHandleW: asks Windows "which program am I?". The hook needs this.
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
// GetKeyState: asks "is this lock key switched on?". VK_CAPITAL is the key code of the Caps Lock key.
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_CAPITAL};
// The keyboard hook pieces: SetWindowsHookExW (install the hook), UnhookWindowsHookEx (remove it), CallNextHookEx (pass the key on to the next listener), GetMessageW + MSG (the waiting loop a hook thread needs), PostThreadMessageW (drop a message into another thread's loop), HHOOK (the hook's handle), KBDLLHOOKSTRUCT (what Windows tells us about a key), WM_APP (the first message number free for our own use), and the names of the key messages.
use windows::Win32::UI::WindowsAndMessaging::{CallNextHookEx, GetMessageW, PostThreadMessageW, SetWindowsHookExW, UnhookWindowsHookEx, HHOOK, KBDLLHOOKSTRUCT, MSG, WH_KEYBOARD_LL, WM_APP, WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN, WM_SYSKEYUP};
// GetCurrentThreadId: the number of the thread we run on, so other threads can send it messages.
use windows::Win32::System::Threading::GetCurrentThreadId;

// Our own message: "remove the hook for now" (game mode is on: some anti-cheat programs dislike keyboard hooks).
const PAUSE: u32 = WM_APP + 1;
// Our own message: "install the hook again" (the game closed).
const RESUME: u32 = WM_APP + 2;

// The number of the hook thread (0 = not started yet). pause() and resume() send their message there.
static THREAD: AtomicU32 = AtomicU32::new(0);

// Is the Caps Lock key physically held down right now? While you hold a key, Windows repeats "key down" many times; we want only the first one.
static HELD: AtomicBool = AtomicBool::new(false);

// The app pointer, filled once in start(). The hook function reads it to send messages to the page.
static APP: OnceLock<AppHandle> = OnceLock::new();

// What we send to the page when Caps Lock is pressed. "Serialize" lets Tauri turn it into JSON for the page.
#[derive(Clone, serde::Serialize)]
struct LockKeyChanged {
    // true = the light is on now, false = it is off now.
    on: bool,
    // When it happened, in milliseconds since 1970. The page drops events that are too old.
    at: u64,
}

// Tell the page about one Caps Lock press. It runs on its own tiny thread, so the keyboard hook can return at once (a slow hook would make typing feel laggy for the whole PC).
fn announce() {
    // A tiny background thread: a second worker that waits a moment and then reports.
    std::thread::spawn(|| {
        // Wait 30 ms. When the hook sees the key press, Windows has not switched the lock yet; a moment later it has.
        std::thread::sleep(Duration::from_millis(30));
        // Ask Windows for the key's state. The lowest bit says whether the lock is switched on (1) or off (0).
        let on = unsafe { GetKeyState(i32::from(VK_CAPITAL.0)) } & 1 != 0;
        // The current time in milliseconds since 1970 (0 if the clock is somehow before 1970).
        let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|time| time.as_millis() as u64).unwrap_or(0);
        // If the app pointer exists (it always does after start), send the message "lockkey-changed" to the pages.
        if let Some(handle) = APP.get() {
            // "let _ =" means: we do not care if sending fails.
            let _ = handle.emit("lockkey-changed", LockKeyChanged { on, at });
        }
    });
}

// The hook function. Windows calls it for EVERY key press on the whole PC, before the key reaches the program you are typing in. It must be very quick and must always pass the key on.
unsafe extern "system" fn hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    // A "code" below 0 means: Windows asks us not to touch this one. Otherwise it is a real key message.
    if code >= 0 {
        // Windows hands us a pointer to the key's details; read it.
        let info = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        // Only continue for Caps Lock. Any other key is ignored right here.
        if info.vkCode == u32::from(VK_CAPITAL.0) {
            // The kind of key message: pressed down, or let go (the "SYS" versions are the same, sent while Alt is held).
            let message = wparam.0 as u32;
            // The key goes down.
            if message == WM_KEYDOWN || message == WM_SYSKEYDOWN {
                // Mark it as held. "swap" gives back the old value: if it was NOT held before, this is the first press (not a repeat), so report it.
                if !HELD.swap(true, Ordering::SeqCst) {
                    // Tell the page (on its own thread, so we return quickly).
                    announce();
                }
            // The key comes back up.
            } else if message == WM_KEYUP || message == WM_SYSKEYUP {
                // Mark it as not held, so the next press counts again.
                HELD.store(false, Ordering::SeqCst);
            }
        }
    }
    // Always pass the key on to the next listener. We never swallow a key, so typing works exactly as before.
    CallNextHookEx(None, code, wparam, lparam)
}

// Install the hook and wait forever. It only returns (with an error) if Windows refuses the hook.
fn run() -> windows::core::Result<()> {
    // Everything here talks to Windows, which Rust cannot check, so it is "unsafe".
    unsafe {
        // Remember which thread we are, so pause() and resume() can reach this loop.
        THREAD.store(GetCurrentThreadId(), Ordering::SeqCst);
        // Ask Windows which program we are (None = this program).
        let module = GetModuleHandleW(None)?;
        // A small helper that installs the keyboard hook: "WH_KEYBOARD_LL" = hear every key on the whole PC, our function "hook" is what Windows calls, 0 = for all threads.
        let install = || SetWindowsHookExW(WH_KEYBOARD_LL, Some(hook), Some(HINSTANCE(module.0)), 0);
        // Install it now. "current" holds the hook while it is installed, None while game mode has removed it.
        let mut current: Option<HHOOK> = Some(install()?);
        // A box to receive the messages Windows sends this thread.
        let mut message = MSG::default();
        // Wait here forever. A keyboard hook only works while its thread waits for messages like this (Windows runs our function inside this wait). The loop ends only if Windows says the program is closing.
        while GetMessageW(&mut message, None, 0, 0).as_bool() {
            // Game mode asked us to step aside: remove the hook if it is installed. "take" empties the box and gives us what was in it.
            if message.message == PAUSE {
                if let Some(installed) = current.take() {
                    // Remove it. "let _ =" means: if Windows says it was already gone, that is fine too.
                    let _ = UnhookWindowsHookEx(installed);
                    // Forget a half-finished key press, so the first press after the game counts.
                    HELD.store(false, Ordering::SeqCst);
                }
            // The game closed: install the hook again, if it is not installed.
            } else if message.message == RESUME && current.is_none() {
                // Install it; if Windows refuses, write why in the console and stay without it.
                match install() {
                    // Keep it.
                    Ok(installed) => current = Some(installed),
                    // Tell the console.
                    Err(error) => eprintln!("lock key watch: could not come back after the game: {error}"),
                }
            }
        }
    }
    // Reached only when the program closes.
    Ok(())
}

// Send one of our own messages (PAUSE or RESUME) to the hook thread. Nothing happens if the thread has not started.
fn tell(order: u32) {
    // The hook thread's number.
    let thread = THREAD.load(Ordering::SeqCst);
    // Only if it is running.
    if thread != 0 {
        // Drop the message into its loop. "let _ =" means: if it fails (thread already gone), there is nothing to do.
        let _ = unsafe { PostThreadMessageW(thread, order, WPARAM(0), LPARAM(0)) };
    }
}

// Game mode went on: remove the keyboard hook, so nothing of ours sits in the game's keyboard path.
pub fn pause() {
    // Ask the hook thread to remove it (only that thread may).
    tell(PAUSE);
}

// The game closed: put the keyboard hook back.
pub fn resume() {
    // Ask the hook thread to install it again.
    tell(RESUME);
}

// Start watching Caps Lock. main.rs calls this once at start. It runs on its own thread, so the island never waits for it.
pub fn start(handle: AppHandle) {
    // Store the app pointer where the hook function can find it. If it is already set (start called twice), keep the first one.
    let _ = APP.set(handle);
    // A background thread: a second worker that runs next to the window.
    std::thread::spawn(|| {
        // Install the hook and wait. If Windows refuses, write the reason in the console and give up: the island just never shows a Caps Lock pop-up.
        if let Err(error) = run() {
            // The message appears in the console while developing.
            eprintln!("lock key watch stopped: {error}");
        }
    });
}

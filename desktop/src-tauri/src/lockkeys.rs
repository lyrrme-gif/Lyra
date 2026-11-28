// Caps Lock / Num Lock / Scroll Lock feed for the island's pop-up ("Caps Lock On").
//
// Every ~120 ms the toggle state of the three keys is read ON THE MAIN THREAD (GetKeyState follows the
// message queue of the thread that asks, so a plain worker thread could read a stale state) and the island
// window is told only when one of them changes. The first reading is just the baseline, so nothing pops up at
// start-up. Windows only: elsewhere `start` does nothing.

#[cfg(windows)]
mod imp {
    use std::sync::atomic::{AtomicU8, Ordering};
    use std::time::Duration;

    use serde::Serialize;
    use tauri::{AppHandle, Emitter};
    use ::windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_CAPITAL, VK_NUMLOCK, VK_SCROLL};

    use crate::island::WINDOW_LABEL;

    #[derive(Serialize, Clone)]
    struct LockPayload {
        /// "caps" | "num" | "scroll"
        key: &'static str,
        on: bool,
    }

    /// Bit 0 = Caps Lock, bit 1 = Num Lock, bit 2 = Scroll Lock. 255 = no baseline yet.
    static LAST: AtomicU8 = AtomicU8::new(255);

    const KEYS: [&str; 3] = ["caps", "num", "scroll"];

    fn read() -> u8 {
        let on = |vk: i32| -> u8 { unsafe { (GetKeyState(vk) & 1) as u8 } };
        on(VK_CAPITAL.0 as i32) | (on(VK_NUMLOCK.0 as i32) << 1) | (on(VK_SCROLL.0 as i32) << 2)
    }

    /// Runs on the main thread.
    fn check(app: &AppHandle) {
        let now = read();
        let before = LAST.swap(now, Ordering::SeqCst);
        if before == 255 {
            return; // baseline
        }
        for (i, key) in KEYS.iter().enumerate() {
            if ((before ^ now) >> i) & 1 == 1 {
                let _ = app.emit_to(WINDOW_LABEL, "lockkey", LockPayload { key, on: (now >> i) & 1 == 1 });
            }
        }
    }

    pub fn start(app: &AppHandle) {
        let app = app.clone();
        let spawned = std::thread::Builder::new()
            .name("lyra-lockkeys".into())
            .spawn(move || loop {
                std::thread::sleep(Duration::from_millis(120));
                let a = app.clone();
                let _ = app.run_on_main_thread(move || check(&a));
            });
        if let Err(err) = spawned {
            crate::log::line(format!("lock keys: could not start: {err}"));
        }
    }
}

#[cfg(windows)]
pub use imp::start;

#[cfg(not(windows))]
pub fn start(_app: &tauri::AppHandle) {}

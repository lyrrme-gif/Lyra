// audiolevel.rs: how loud the sound is right now, for the wave along the bottom of the Music tab. Windows only.
// It reads the "peak meter" of the default speaker (the loudest point of everything that is playing) about 30 times a second and sends it to the page.
// It only reads while the page asks for it (Music tab open and the wave switched on), so it costs nothing the rest of the time.

// A switch that can be flipped from any thread (the page's command thread and our reading thread).
use std::sync::atomic::{AtomicBool, Ordering};
// "Duration" is a length of time, used for the pauses between two readings.
use std::time::Duration;
// "AppHandle" is a pointer to the running app, "Emitter" lets us send a message (an "event") to the page.
use tauri::{AppHandle, Emitter};
// The peak meter of one audio device.
use windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation;
// The list of audio devices (enumerator) and the "default speaker" choices (eRender = playing sound, eConsole = normal use).
use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
// COM start-up (CoInitializeEx) and creating a COM object (CoCreateInstance), with the options we pass them.
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};

// True while the page wants the level. The reading thread sleeps when it is false.
static WANTED: AtomicBool = AtomicBool::new(false);

// Page -> Rust: start (true) or stop (false) sending the sound level.
#[tauri::command]
pub fn audio_level_watch(on: bool) {
    // Flip the switch; the reading thread looks at it on every round.
    WANTED.store(on, Ordering::Relaxed);
}

// Opens the peak meter of the current default speaker.
fn open_meter() -> windows::core::Result<IAudioMeterInformation> {
    // Everything here talks to Windows, which Rust cannot check, so it is "unsafe".
    unsafe {
        // Make the list of audio devices.
        let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        // Ask for the default speaker.
        let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole)?;
        // Ask the speaker for its peak meter.
        device.Activate(CLSCTX_ALL, None)
    }
}

// Starts the reading thread. main.rs calls this once at start-up.
pub fn start(handle: AppHandle) {
    // A thread of its own that lives as long as the app.
    std::thread::spawn(move || {
        // Windows' audio objects need COM switched on for this thread.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        // The meter we read (None = not opened yet, or nobody wants it).
        let mut meter: Option<IAudioMeterInformation> = None;
        // How many readings ago the meter was opened (it is opened again every ~2 seconds, so a new default speaker is followed).
        let mut age: u32 = 0;
        // Round and round, forever.
        loop {
            // Nobody wants the level: let go of the meter and sleep a while.
            if !WANTED.load(Ordering::Relaxed) {
                // Drop the meter.
                meter = None;
                // Check the switch again in a moment.
                std::thread::sleep(Duration::from_millis(200));
                // Next round.
                continue;
            }
            // No meter yet, or it is time to look for the current speaker again.
            if meter.is_none() || age >= 60 {
                // Open it (None when there is no speaker at all).
                meter = open_meter().ok();
                // Start counting again.
                age = 0;
            }
            // One more reading since it was opened.
            age += 1;
            // Read the loudest point right now (0.0 = silent, 1.0 = as loud as it gets) and send it to the page.
            if let Some(open) = &meter {
                // "unsafe" because it is a call into Windows; a failed reading counts as silence.
                let peak = unsafe { open.GetPeakValue() }.unwrap_or(0.0);
                // Send the message "audio-level" with the number.
                let _ = handle.emit("audio-level", peak);
            }
            // About 30 readings a second is plenty for a wave.
            std::thread::sleep(Duration::from_millis(33));
        }
    });
}

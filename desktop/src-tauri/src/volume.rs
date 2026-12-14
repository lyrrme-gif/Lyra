// volume.rs: tells the page when the speaker volume or the mute switch changes. It is EVENT DRIVEN: Windows calls us the moment something changes, so there is no checking in a loop and nothing is late. Windows only.

// "AppHandle" is a pointer to the running app, "Emitter" lets us send a message (an "event") to the pages.
use tauri::{AppHandle, Emitter};
// "implement" is a macro (a code writer) that turns our struct into a Windows COM object. "Result" is Windows' own result type.
use windows::core::{implement, Result, PCWSTR};
// The types of the "your devices changed" listener.
use windows::Win32::Media::Audio::{EDataFlow, ERole, IMMNotificationClient, IMMNotificationClient_Impl, DEVICE_STATE};
use windows::Win32::Foundation::PROPERTYKEY;
// The channel the listener uses to wake the watching thread.
use std::sync::mpsc::{channel, Sender};
// The volume interface of one audio device and the callback interface Windows calls on a change.
use windows::Win32::Media::Audio::Endpoints::{IAudioEndpointVolume, IAudioEndpointVolumeCallback, IAudioEndpointVolumeCallback_Impl};
// The list of audio devices (enumerator), the "default speaker" choices (eRender = playing sound, eConsole = normal use) and the data Windows hands us with a change.
use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator, AUDIO_VOLUME_NOTIFICATION_DATA};
// COM start-up (CoInitializeEx), creating a COM object (CoCreateInstance), and the two options we pass them.
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};

// What we send to the page when the volume changes. "Serialize" lets Tauri turn it into JSON for the page.
#[derive(Clone, serde::Serialize)]
struct VolumeChanged {
    // The volume from 0.0 (silent) to 1.0 (full).
    level: f32,
    // True when the speaker is muted.
    muted: bool,
    // When the change happened, in milliseconds since 1970. The page drops events that are too old (they would be out of date).
    at: u64,
}

// The object Windows calls when the volume changes. It only needs the app handle, to send the message to the pages.
#[implement(IAudioEndpointVolumeCallback)]
struct VolumeCallback {
    // The pointer to the running app.
    handle: AppHandle,
}

// The ONE function Windows calls on a change. "_Impl" is the name the "implement" macro expects for the code of the interface.
impl IAudioEndpointVolumeCallback_Impl for VolumeCallback_Impl {
    // Windows gives us a pointer to the new values. It can be empty (null) in theory, so we check.
    fn OnNotify(&self, notify: *mut AUDIO_VOLUME_NOTIFICATION_DATA) -> Result<()> {
        // A null pointer means there is nothing to read.
        if notify.is_null() {
            // Tell Windows all is fine.
            return Ok(());
        }
        // Read the values behind the pointer. "unsafe" because Rust cannot check a pointer from Windows; we checked for null above and Windows keeps the data alive during this call.
        let data = unsafe { &*notify };
        // The current time in milliseconds since 1970 (0 if the clock is somehow before 1970).
        let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|time| time.as_millis() as u64).unwrap_or(0);
        // Send the message "volume-changed" to the pages with the new values.
        let _ = self.handle.emit("volume-changed", VolumeChanged { level: data.fMasterVolume, muted: data.bMuted.as_bool(), at });
        // Tell Windows all is fine.
        Ok(())
    }
}

// Find the default speaker and ask Windows to call our callback whenever its volume or mute changes. It returns the objects that must stay alive for the callback to keep working.
fn register(handle: AppHandle) -> Result<(IAudioEndpointVolume, IAudioEndpointVolumeCallback)> {
    // Everything here talks to Windows, which Rust cannot check, so it is "unsafe".
    unsafe {
        // Make the list of audio devices.
        let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        // Ask for the default speaker (the device that plays sound for normal use).
        let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole)?;
        // Ask the speaker for its volume control.
        let endpoint: IAudioEndpointVolume = device.Activate(CLSCTX_ALL, None)?;
        // Make our callback object and turn it into the interface type Windows wants.
        let callback: IAudioEndpointVolumeCallback = VolumeCallback { handle }.into();
        // Tell Windows: call this callback on every change.
        endpoint.RegisterControlChangeNotify(&callback)?;
        // Give both back, so the caller can keep them alive.
        Ok((endpoint, callback))
    }
}

// Windows tells this object when sound devices change.
#[implement(IMMNotificationClient)]
struct DeviceWatch {
    // Wakes the watching thread.
    changed: Sender<()>,
}

// Windows requires all five messages; we only care about "the default speaker changed".
impl IMMNotificationClient_Impl for DeviceWatch_Impl {
    fn OnDefaultDeviceChanged(&self, flow: EDataFlow, role: ERole, _id: &PCWSTR) -> Result<()> {
        // Only the speaker (not the microphone) in its normal role.
        if flow == eRender && role == eConsole {
            // Do no work inside Windows' own call: just wake our thread.
            let _ = self.changed.send(());
        }
        Ok(())
    }
    fn OnDeviceStateChanged(&self, _id: &PCWSTR, _state: DEVICE_STATE) -> Result<()> {
        Ok(())
    }
    fn OnDeviceAdded(&self, _id: &PCWSTR) -> Result<()> {
        Ok(())
    }
    fn OnDeviceRemoved(&self, _id: &PCWSTR) -> Result<()> {
        Ok(())
    }
    fn OnPropertyValueChanged(&self, _id: &PCWSTR, _key: &PROPERTYKEY) -> Result<()> {
        Ok(())
    }
}

// Starts watching: follows the default speaker, also when you switch to headphones later.
pub fn start(handle: AppHandle) {
    // A thread of its own that lives as long as the app.
    std::thread::spawn(move || {
        // Windows' audio objects need COM switched on for this thread.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        // The channel between the listener and this thread.
        let (changed, wake) = channel();
        // Ask Windows to tell us about device changes. Both objects must stay alive, so we keep them.
        let _devices = (|| -> Result<(IMMDeviceEnumerator, IMMNotificationClient)> {
            unsafe {
                let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
                let client: IMMNotificationClient = DeviceWatch { changed }.into();
                enumerator.RegisterEndpointNotificationCallback(&client)?;
                Ok((enumerator, client))
            }
        })()
        .inspect_err(|error| eprintln!("volume: cannot watch for device changes: {error}"));
        // Listen to the volume of the current speaker (None when there is no speaker at all).
        let mut current = register(handle.clone()).inspect_err(|error| eprintln!("volume watch could not start: {error}")).ok();
        // Sleep until the default speaker changes.
        while wake.recv().is_ok() {
            // Stop listening to the old one.
            if let Some((endpoint, callback)) = current.take() {
                unsafe {
                    let _ = endpoint.UnregisterControlChangeNotify(&callback);
                }
            }
            // Listen to the new one.
            current = register(handle.clone()).inspect_err(|error| eprintln!("volume: new speaker not readable: {error}")).ok();
        }
        // Only reached if the listener could not be set up: stay alive so the first speaker keeps working.
        loop {
            std::thread::park();
        }
    });
}

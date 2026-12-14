// bluetooth.rs: tells the page when a paired Bluetooth device connects or disconnects. It is EVENT DRIVEN: Windows tells us the moment a device changes its connection state, we never check in a loop. We send only the device name and connected / disconnected (no battery, on purpose). Windows only.

// "Arc" lets several places share one box (the event handlers live on Windows' own threads). "Mutex" is a lock so only one of them touches the box at a time.
use std::sync::{Arc, Mutex};
// "Duration" is a length of time, "Instant" is a point in time we use to measure how long ago something happened.
use std::time::{Duration, Instant};
// "AppHandle" is a pointer to the running app, "Emitter" lets us send a message (an "event") to the pages.
use tauri::{AppHandle, Emitter};
// "HSTRING" is Windows Runtime's own text type, "IInspectable" is the "any object" type of the Windows Runtime, "Ref" is a borrowed object an event handler receives, "Result" is Windows' result type.
use windows::core::{IInspectable, Ref, Result, HSTRING};
// The two kinds of Bluetooth device (classic: most headphones, speakers; low energy: many mice, keyboards, earbuds) and the answer "connected or not".
use windows::Devices::Bluetooth::{BluetoothConnectionStatus, BluetoothDevice, BluetoothLEDevice};
// The device list: "DeviceInformation" describes one device, "DeviceWatcher" tells us when devices appear.
use windows::Devices::Enumeration::{DeviceInformation, DeviceWatcher};
// The event handler type of the Windows Runtime: a small function Windows calls when something happens.
use windows::Foundation::TypedEventHandler;
// COM start-up (needed once on every thread that talks to Windows).
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};

// If the same device reports the same state twice within this time (classic and low energy often both report it), we send only the first one.
const SAME_NEWS_WINDOW: Duration = Duration::from_millis(1500);

// What we send to the page when a device connects or disconnects. "Serialize" lets Tauri turn it into JSON for the page.
#[derive(Clone, serde::Serialize)]
struct BluetoothChanged {
    // The name of the device, for example "WH-1000XM5".
    name: String,
    // true = it just connected, false = it just disconnected.
    connected: bool,
    // When it happened, in milliseconds since 1970. The page drops events that are too old.
    at: u64,
}

// Everything the event handlers share. They run on Windows' own threads, so it lives in an Arc.
struct Shared {
    // The app pointer, to send messages to the page.
    handle: AppHandle,
    // The last news we sent (name, connected, when), to skip an identical one that comes right after.
    last: Mutex<Option<(String, bool, Instant)>>,
    // The classic devices we listen to. We must keep them alive, or Windows stops sending their events.
    classic: Mutex<Vec<BluetoothDevice>>,
    // The low energy devices we listen to (kept alive for the same reason).
    low_energy: Mutex<Vec<BluetoothLEDevice>>,
}

// Send one piece of news to the page, unless it is a copy of the news we just sent.
fn announce(shared: &Shared, name: String, connected: bool) {
    // The current moment, to compare with the last news.
    let now = Instant::now();
    // Lock the "last news" box (the other kind of device may be writing to it at the same time).
    let mut last = shared.last.lock().unwrap();
    // Was the same device just reported with the same state, less than 1.5 seconds ago? Then skip it.
    if let Some((last_name, last_connected, last_time)) = last.as_ref() {
        // All three must match: same name, same state, and it is recent.
        if *last_name == name && *last_connected == connected && now.duration_since(*last_time) < SAME_NEWS_WINDOW {
            // A copy: say nothing.
            return;
        }
    }
    // Remember this news as the newest one.
    *last = Some((name.clone(), connected, now));
    // Unlock the box before we send (sending does not need it).
    drop(last);
    // The current time in milliseconds since 1970 (0 if the clock is somehow before 1970).
    let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|time| time.as_millis() as u64).unwrap_or(0);
    // Send the message "bluetooth-changed" to the pages.
    let _ = shared.handle.emit("bluetooth-changed", BluetoothChanged { name, connected, at });
}

// Start listening to one classic Bluetooth device (found by its id).
fn hook_classic(shared: &Arc<Shared>, id: &HSTRING) -> Result<()> {
    // Open the device. ".get()" waits here for the answer (we are on a worker thread, so waiting is fine).
    let device = BluetoothDevice::FromIdAsync(id)?.get()?;
    // A second pointer to the shared box, for the handler below to own.
    let for_event = shared.clone();
    // Ask Windows to call our function whenever this device connects or disconnects.
    device.ConnectionStatusChanged(&TypedEventHandler::new(move |sender: Ref<BluetoothDevice>, _args: Ref<IInspectable>| {
        // "sender" is the device that changed. Only continue if it is really there.
        if let Some(changed) = sender.as_ref() {
            // Is it connected right now?
            let connected = changed.ConnectionStatus()? == BluetoothConnectionStatus::Connected;
            // Tell the page, with the device's name.
            announce(&for_event, changed.Name()?.to_string(), connected);
        }
        // Tell Windows the handler worked.
        Ok(())
    }))?;
    // Keep the device alive, so Windows keeps sending its events.
    shared.classic.lock().unwrap().push(device);
    // Done.
    Ok(())
}

// Start listening to one low energy Bluetooth device (found by its id). Same idea as above, with the low energy types.
fn hook_low_energy(shared: &Arc<Shared>, id: &HSTRING) -> Result<()> {
    // Open the device and wait for it.
    let device = BluetoothLEDevice::FromIdAsync(id)?.get()?;
    // A second pointer to the shared box, for the handler below to own.
    let for_event = shared.clone();
    // Ask Windows to call our function whenever this device connects or disconnects.
    device.ConnectionStatusChanged(&TypedEventHandler::new(move |sender: Ref<BluetoothLEDevice>, _args: Ref<IInspectable>| {
        // "sender" is the device that changed. Only continue if it is really there.
        if let Some(changed) = sender.as_ref() {
            // Is it connected right now?
            let connected = changed.ConnectionStatus()? == BluetoothConnectionStatus::Connected;
            // Tell the page, with the device's name.
            announce(&for_event, changed.Name()?.to_string(), connected);
        }
        // Tell Windows the handler worked.
        Ok(())
    }))?;
    // Keep the device alive, so Windows keeps sending its events.
    shared.low_energy.lock().unwrap().push(device);
    // Done.
    Ok(())
}

// Make a watcher that reports every paired device matching the "selector" (a Windows search text), and hook each one. "low_energy" says which kind this watcher is for. The watcher also reports devices paired LATER, so a new headset works without restarting the app.
fn watch_kind(shared: &Arc<Shared>, selector: HSTRING, low_energy: bool) -> Result<DeviceWatcher> {
    // Make the watcher for that selector.
    let watcher = DeviceInformation::CreateWatcherAqsFilter(&selector)?;
    // A second pointer to the shared box, for the handler below to own.
    let for_added = shared.clone();
    // Windows calls this once for every device that exists now, and again for every device that appears later.
    watcher.Added(&TypedEventHandler::new(move |_watcher: Ref<DeviceWatcher>, info: Ref<DeviceInformation>| {
        // "info" describes the device. Only continue if it is really there.
        if let Some(info) = info.as_ref() {
            // The device's id (its address in Windows).
            let id = info.Id()?;
            // Start listening to it, with the function for its kind.
            let result = if low_energy { hook_low_energy(&for_added, &id) } else { hook_classic(&for_added, &id) };
            // If one device cannot be opened, write the reason in the console and carry on with the others.
            if let Err(error) = result {
                // The message appears in the console while developing.
                eprintln!("bluetooth: could not listen to a device: {error}");
            }
        }
        // Tell Windows the handler worked.
        Ok(())
    }))?;
    // Begin watching.
    watcher.Start()?;
    // Give the watcher back: the caller must keep it alive.
    Ok(watcher)
}

// Set everything up, then wait forever (the events come in on Windows' own threads).
fn run(handle: AppHandle) -> Result<()> {
    // The box the handlers share.
    let shared = Arc::new(Shared { handle, last: Mutex::new(None), classic: Mutex::new(Vec::new()), low_energy: Mutex::new(Vec::new()) });
    // The search text for "all PAIRED classic devices" (true = paired).
    let classic_selector = BluetoothDevice::GetDeviceSelectorFromPairingState(true)?;
    // The search text for "all PAIRED low energy devices".
    let low_energy_selector = BluetoothLEDevice::GetDeviceSelectorFromPairingState(true)?;
    // Watch the classic devices. The variable name starts with "_" because we only keep it alive, we never use it.
    let _classic_watcher = watch_kind(&shared, classic_selector, false)?;
    // Watch the low energy devices.
    let _low_energy_watcher = watch_kind(&shared, low_energy_selector, true)?;
    // Sleep for ever. If this thread ended, the two watchers above would be dropped and the events would stop.
    loop {
        // "park" puts the thread to sleep without using the processor.
        std::thread::park();
    }
}

// Start watching Bluetooth. main.rs calls this once at start. It runs on its own thread, so the island never waits for it.
pub fn start(handle: AppHandle) {
    // A background thread: a second worker that runs next to the window.
    std::thread::spawn(move || {
        // Windows' COM system must be switched on once for every thread that uses it. The result is ignored on purpose: "already on" also counts as an error but is fine.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        // Watch. If Bluetooth is missing or switched off on this PC, write the reason in the console and give up: the island just never shows a Bluetooth pop-up.
        if let Err(error) = run(handle) {
            // The message appears in the console while developing.
            eprintln!("bluetooth watch stopped: {error}");
        }
    });
}

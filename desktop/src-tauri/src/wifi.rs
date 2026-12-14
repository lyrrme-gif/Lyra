// wifi.rs: tells the page when the PC connects to a Wi-Fi network or loses it. It is EVENT DRIVEN: Windows tells us the moment the network state changes, we never check in a loop. We send only the network name and connected / disconnected. Windows only.

// "Arc" lets the event handler share one box with this file, "Mutex" is a lock so only one place touches the box at a time.
use std::sync::{Arc, Mutex};
// "AppHandle" is a pointer to the running app, "Emitter" lets us send a message (an "event") to the pages.
use tauri::{AppHandle, Emitter};
// "Result" is Windows' result type, "IInspectable" is the "any object" type of the Windows Runtime, "Ref" is a borrowed object an event handler receives.
use windows::core::{IInspectable, Ref, Result};
// The network list of Windows: "NetworkInformation" tells us about every connection, the handler type is the small function Windows calls when the network changes, "NetworkConnectivityLevel" says how far a connection reaches (none, local, internet).
use windows::Networking::Connectivity::{NetworkConnectivityLevel, NetworkInformation, NetworkStatusChangedEventHandler};
// COM start-up (needed once on every thread that talks to Windows).
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};

// What we send to the page when the Wi-Fi connects or disconnects. "Serialize" lets Tauri turn it into JSON for the page.
#[derive(Clone, serde::Serialize)]
struct WifiState {
    // true = connected to a Wi-Fi network, false = the Wi-Fi was lost.
    connected: bool,
    // The name of the network (when we lose it: the name of the network we had).
    name: String,
    // When it happened, in milliseconds since 1970. The page drops events that are too old.
    at: u64,
}

// The name of the Wi-Fi network we are connected to right now, or None when there is none.
fn current_wifi() -> Result<Option<String>> {
    // Every network connection Windows knows.
    let profiles = NetworkInformation::GetConnectionProfiles()?;
    // Look at them one by one.
    for profile in profiles {
        // Skip the ones that are not Wi-Fi (cable, mobile data, VPN).
        if !profile.IsWlanConnectionProfile()? {
            continue;
        }
        // Skip a Wi-Fi profile that is not really connected (level "none" = no link at all).
        if profile.GetNetworkConnectivityLevel()? == NetworkConnectivityLevel::None {
            continue;
        }
        // The Wi-Fi details of this connection; the connected name (SSID) is in there.
        let name = profile.WlanConnectionProfileDetails()?.GetConnectedSsid()?.to_string();
        // Found one: give back its name.
        return Ok(Some(name));
    }
    // No Wi-Fi connection at all.
    Ok(None)
}

// Send one piece of news to the page.
fn announce(handle: &AppHandle, connected: bool, name: String) {
    // The current time in milliseconds since 1970 (0 if the clock is somehow before 1970).
    let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|time| time.as_millis() as u64).unwrap_or(0);
    // Send the message "wifi-state" to the pages.
    let _ = handle.emit("wifi-state", WifiState { connected, name, at });
}

// Start listening to the network. If the network list is not available on this PC, it gives back the error and the island just never shows a Wi-Fi pop-up.
fn run(handle: AppHandle) -> Result<()> {
    // What we know now (no news at start: the start itself never shows a pop-up).
    let last: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(current_wifi()?));
    // A second pointer to the box, for the handler below to own.
    let for_event = last.clone();
    // Ask Windows to call our function whenever any network changes (connects, disconnects, changes level).
    NetworkInformation::NetworkStatusChanged(&NetworkStatusChangedEventHandler::new(move |_sender: Ref<IInspectable>| {
        // Read the Wi-Fi state again. If Windows cannot answer right now, treat it as "no news".
        if let Ok(now) = current_wifi() {
            // Lock the box with what we knew before.
            let mut before = for_event.lock().unwrap();
            // Only a real change is news (Windows calls us for many small changes that are not ours).
            if *before != now {
                match (&*before, &now) {
                    // Now connected (to a new network, or from nothing): tell the page the new name.
                    (_, Some(name)) => announce(&handle, true, name.clone()),
                    // Now nothing, before there was a network: tell the page which one was lost.
                    (Some(old), None) => announce(&handle, false, old.clone()),
                    // Nothing before and nothing now cannot be a change (kept so the match is complete).
                    (None, None) => {}
                }
                // Remember the new state.
                *before = now;
            }
        }
        // Tell Windows the handler worked.
        Ok(())
    }))?;
    // Keep this thread alive for the whole run of the app: when it ends, Windows stops calling our handler.
    loop {
        std::thread::park();
    }
}

// Called once by main.rs when the app starts.
pub fn start(handle: AppHandle) {
    // A background thread: a second worker that runs next to the window.
    std::thread::spawn(move || {
        // Windows' COM system must be switched on once for every thread that uses it. The result is ignored on purpose: "already on" also counts as an error but is fine.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        // Watch. If it fails, write the reason in the console (while developing).
        if let Err(error) = run(handle) {
            eprintln!("wifi watch stopped: {error}");
        }
    });
}

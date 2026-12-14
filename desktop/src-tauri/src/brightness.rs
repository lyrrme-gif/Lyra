// brightness.rs: tells the page when the screen brightness changes. It is EVENT DRIVEN: we ask Windows (through WMI, its "ask the system" service) to tell us when a brightness event happens, then wait. There is no checking in a loop, so nothing is late and nothing is wasted. Windows only.

// "AppHandle" is a pointer to the running app, "Emitter" lets us send a message (an "event") to the pages.
use tauri::{AppHandle, Emitter};
// "BSTR" is Windows' own text type for WMI, "PCWSTR" a pointer to wide text, "VARIANT" a box that can hold any value, "Result" is Windows' result type, "w" writes a wide text constant.
use windows::core::{w, Result, BSTR};
// COM start-up (CoInitializeEx), creating a COM object (CoCreateInstance), the call that sets who may talk to a COM object (CoSetProxyBlanket) and the options we pass them.
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoSetProxyBlanket, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, EOAC_NONE, RPC_C_AUTHN_LEVEL_CALL, RPC_C_IMP_LEVEL_IMPERSONATE};
// The security names the call above needs: "use the Windows login" (WINNT) and "no extra authorisation" (NONE).
use windows::Win32::System::Rpc::{RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE};
// The value box (VARIANT) WMI hands us the brightness number in.
use windows::Win32::System::Variant::{VARIANT, VT_I4, VT_UI1};
// WMI: the locator (finds the WMI service), the flags for a one-way waiting query and the "wait forever" value.
use windows::Win32::System::Wmi::{IWbemLocator, WbemLocator, WBEM_FLAG_FORWARD_ONLY, WBEM_FLAG_RETURN_IMMEDIATELY, WBEM_INFINITE};

// What we send to the page when the brightness changes. "Serialize" lets Tauri turn it into JSON for the page.
#[derive(Clone, serde::Serialize)]
struct BrightnessChanged {
    // The brightness from 0.0 (darkest) to 1.0 (brightest).
    level: f32,
    // When the change happened, in milliseconds since 1970. The page drops events that are too old (they would be out of date).
    at: u64,
}

// Wait for brightness events forever and send each one to the page. It only returns (with an error) when something goes wrong while starting or waiting.
fn watch(handle: &AppHandle) -> Result<()> {
    // Everything here talks to Windows, which Rust cannot check, so it is "unsafe".
    unsafe {
        // Find the WMI service: make the "locator" that knows where it lives.
        let locator: IWbemLocator = CoCreateInstance(&WbemLocator, None, CLSCTX_INPROC_SERVER)?;
        // Connect to the "ROOT\WMI" area of WMI: that is where the screen brightness events live. The empty texts mean "current user, default language, default login".
        let services = locator.ConnectServer(&BSTR::from("ROOT\\WMI"), &BSTR::new(), &BSTR::new(), &BSTR::new(), 0, &BSTR::new(), None)?;
        // Tell COM that our calls to this service use the Windows login of the current user. Without it WMI answers "access denied".
        CoSetProxyBlanket(&services, RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE, None, RPC_C_AUTHN_LEVEL_CALL, RPC_C_IMP_LEVEL_IMPERSONATE, None, EOAC_NONE)?;
        // Ask WMI: "give me every brightness event". The answer is a list that fills up over time (one entry per event). FORWARD_ONLY + RETURN_IMMEDIATELY = do not wait here, do not keep old entries.
        let events = services.ExecNotificationQuery(&BSTR::from("WQL"), &BSTR::from("SELECT * FROM WmiMonitorBrightnessEvent"), WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY, None)?;
        // Repeat forever: wait for the next event, send it, wait again.
        loop {
            // A place for the event Windows gives us (up to one).
            let mut found = [None];
            // How many events we really got.
            let mut count = 0u32;
            // Wait here (no processor use) until a brightness event arrives. WBEM_INFINITE = no time limit.
            events.Next(WBEM_INFINITE, &mut found, &mut count).ok()?;
            // Nothing arrived (should not happen with an endless wait): ask again.
            let Some(event) = found[0].take() else { continue };
            // A box to receive the value of the property "Brightness" (a number from 0 to 100) of this event.
            let mut value = VARIANT::default();
            // Read the property "Brightness" out of the event into the box.
            event.Get(w!("Brightness"), 0, &mut value, None, None)?;
            // Turn the box into a plain number (0 to 100). The box says what type it holds ("vt"): WMI gives a small number (UI1) here, or a normal one (I4) on some drivers. Anything else: skip this event. (This sits inside the unsafe block above: Rust cannot check which part of the box is valid, so we check the type tag first.)
            let percent = {
                // The type tag and the content of the box.
                let inner = &value.Anonymous.Anonymous;
                // A small number: read it as one.
                if inner.vt == VT_UI1 { u32::from(inner.Anonymous.bVal) }
                // A normal number: read it as one (never negative here).
                else if inner.vt == VT_I4 { inner.Anonymous.lVal.max(0) as u32 }
                // Something else: skip this event.
                else { continue }
            };
            // The current time in milliseconds since 1970 (0 if the clock is somehow before 1970).
            let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|time| time.as_millis() as u64).unwrap_or(0);
            // Send the message "brightness-changed" to the pages with the new level (0.0 to 1.0).
            let _ = handle.emit("brightness-changed", BrightnessChanged { level: (percent.min(100) as f32) / 100.0, at });
        }
    }
}

// Start watching the brightness. main.rs calls this once at start. It runs on its own thread, so the island never waits for it.
pub fn start(handle: AppHandle) {
    // A background thread: a second worker that runs next to the window.
    std::thread::spawn(move || {
        // Windows' COM system must be switched on once for every thread that uses it. The result is ignored on purpose: "already on" also counts as an error but is fine.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        // Watch. If this PC has no brightness events (a desktop with a normal monitor), or WMI is unavailable, write the reason in the console and give up: the island just never shows a brightness pop-up.
        if let Err(error) = watch(&handle) {
            // The message appears in the console while developing.
            eprintln!("brightness watch stopped: {error}");
        }
    });
}

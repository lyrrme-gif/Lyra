// controls.rs: the data and the switches of the Controls tab. The page asks "controls_get" for everything at once and flips one thing with "controls_set". Volume, Wi-Fi and Bluetooth have real Windows switches; brightness goes through WMI; night light, focus and the power mode use the same places Windows Settings itself writes to. Windows only.

// "Serialize" turns our struct into JSON for the page.
use serde::Serialize;
// "w" writes a wide text constant, "BSTR" is the text type of WMI, "Result" is Windows' own result type.
use windows::core::{w, Result, BSTR};
// The speaker: the list of devices, "default speaker" choices and its volume control.
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
// COM start-up, creating a COM object, the call that sets who may talk to a COM object and the options we pass them.
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoSetProxyBlanket, CLSCTX_ALL, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, EOAC_NONE, RPC_C_AUTHN_LEVEL_CALL, RPC_C_IMP_LEVEL_IMPERSONATE};
// The security names the WMI call needs.
use windows::Win32::System::Rpc::{RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE};
// The value box WMI uses, and the type tags that say what is inside.
use windows::Win32::System::Variant::{VARIANT, VT_I4, VT_UI1};
// WMI: the locator, the services handle, and the flags for queries and method calls.
use windows::Win32::System::Wmi::{IWbemLocator, IWbemServices, WbemLocator, WBEM_FLAG_FORWARD_ONLY, WBEM_FLAG_RETURN_IMMEDIATELY};
// The radios of the PC (Wi-Fi, Bluetooth): their kind, their state and the switch.
use windows::Devices::Radios::{Radio, RadioKind, RadioState};
// The power mode ("overlay") functions and the battery status.
use windows::core::GUID;
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
// The two power mode functions are not in the "windows" library, so we load them by name from powrprof.dll ourselves: LoadLibraryW opens the file, GetProcAddress finds a function in it, PCSTR is a pointer to plain text.
use windows::core::PCSTR;
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
// The registry (night light and focus are stored there).
use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_BINARY};
use winreg::{RegKey, RegValue};

// Everything the Controls tab shows, in one box. A missing value (None) means "this PC has no such thing", and the page hides or greys the control.
#[derive(Clone, Default, Serialize)]
pub struct ControlsState {
    // Screen brightness 0 to 100, or None when there is no built-in screen with brightness control.
    brightness: Option<u32>,
    // Speaker volume 0 to 100.
    volume: u32,
    // True when the speaker is muted.
    muted: bool,
    // Wi-Fi switched on (Some(true)), off (Some(false)) or no Wi-Fi radio at all (None).
    wifi: Option<bool>,
    // Bluetooth switched on, off, or no Bluetooth radio (None).
    bluetooth: Option<bool>,
    // Night light on, off, or unreadable (None).
    night_light: Option<bool>,
    // Focus ("Do not disturb") on or off.
    focus: bool,
    // Power mode: 0 = best battery life, 1 = balanced, 2 = best performance. None when Windows does not answer.
    power_mode: Option<u8>,
    // True when the charger is plugged in.
    plugged: bool,
    // True when the battery is charging right now.
    charging: bool,
    // Battery percent, or None when there is no battery.
    battery: Option<u32>,
}

// The three power modes as Windows names them (the "overlay" ids of Windows 11).
const MODE_SAVER: GUID = GUID::from_u128(0x961cc777_2547_4f9d_8174_7d86181b8a7a);
// Balanced is the all-zero id.
const MODE_BALANCED: GUID = GUID::from_u128(0);
// Best performance.
const MODE_PERFORMANCE: GUID = GUID::from_u128(0xded574b5_45a0_4f42_8737_46345c09c238);

// The registry place where Windows keeps the night light switch, and the place of the "Do not disturb" switch.
const NIGHT_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\CloudStore\\Store\\DefaultAccount\\Current\\default$windows.data.bluelightreduction.bluelightreductionstate\\windows.data.bluelightreduction.bluelightreductionstate";
const FOCUS_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings";

// ---------- speaker ----------

// The volume control of the default speaker.
fn speaker() -> Result<IAudioEndpointVolume> {
    // Talking to Windows is "unsafe" (Rust cannot check it).
    unsafe {
        // The list of audio devices.
        let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        // The default speaker.
        let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole)?;
        // Its volume control.
        device.Activate(CLSCTX_ALL, None)
    }
}

// ---------- brightness (WMI) ----------

// Connect to the "ROOT\WMI" area of WMI, where the screen brightness lives.
fn wmi_services() -> Result<IWbemServices> {
    // Everything here talks to Windows.
    unsafe {
        // The locator that finds the WMI service.
        let locator: IWbemLocator = CoCreateInstance(&WbemLocator, None, CLSCTX_INPROC_SERVER)?;
        // Connect to the brightness area (empty texts = current user, default language).
        let services = locator.ConnectServer(&BSTR::from("ROOT\\WMI"), &BSTR::new(), &BSTR::new(), &BSTR::new(), 0, &BSTR::new(), None)?;
        // Use the Windows login of the current user for our calls (without it WMI says "access denied").
        CoSetProxyBlanket(&services, RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE, None, RPC_C_AUTHN_LEVEL_CALL, RPC_C_IMP_LEVEL_IMPERSONATE, None, EOAC_NONE)?;
        // Give the connection back.
        Ok(services)
    }
}

// Read the current screen brightness (0 to 100), or an error when this PC has no brightness control.
fn read_brightness() -> Result<u32> {
    // Everything here talks to Windows.
    unsafe {
        // Connect to WMI.
        let services = wmi_services()?;
        // Ask for the current brightness of the screen.
        let rows = services.ExecQuery(&BSTR::from("WQL"), &BSTR::from("SELECT CurrentBrightness FROM WmiMonitorBrightness"), WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY, None)?;
        // A place for the first row, and how many we got.
        let mut found = [None];
        let mut count = 0u32;
        // Wait at most 2 seconds for the row.
        rows.Next(2000, &mut found, &mut count).ok()?;
        // No row = no brightness control on this PC.
        let Some(row) = found[0].take() else { return Err(windows::core::Error::empty()) };
        // A box for the value of "CurrentBrightness".
        let mut value = VARIANT::default();
        // Read the value into the box.
        row.Get(w!("CurrentBrightness"), 0, &mut value, None, None)?;
        // The type tag and the content of the box.
        let inner = &value.Anonymous.Anonymous;
        // A small number or a normal number: read it as one; anything else is an error.
        if inner.vt == VT_UI1 { Ok(u32::from(inner.Anonymous.bVal)) }
        else if inner.vt == VT_I4 { Ok(inner.Anonymous.lVal.max(0) as u32) }
        else { Err(windows::core::Error::empty()) }
    }
}

// Put a plain whole number into a WMI value box (WMI turns it into the property's own number type).
fn number_box(number: i32) -> VARIANT {
    // An empty box.
    let mut value = VARIANT::default();
    // Everything here is raw memory, so it is "unsafe".
    unsafe {
        // Say "this box holds a normal number".
        (*value.Anonymous.Anonymous).vt = VT_I4;
        // Put the number in.
        (*value.Anonymous.Anonymous).Anonymous.lVal = number;
    }
    // Give the box back.
    value
}

// Set the screen brightness (0 to 100) through the WMI method "WmiSetBrightness".
fn write_brightness(percent: u32) -> Result<()> {
    // Everything here talks to Windows.
    unsafe {
        // Connect to WMI.
        let services = wmi_services()?;
        // Find the one object that owns the method (one per screen); we use the first.
        let rows = services.ExecQuery(&BSTR::from("WQL"), &BSTR::from("SELECT * FROM WmiMonitorBrightnessMethods"), WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY, None)?;
        let mut found = [None];
        let mut count = 0u32;
        rows.Next(2000, &mut found, &mut count).ok()?;
        let Some(row) = found[0].take() else { return Err(windows::core::Error::empty()) };
        // The path of that object (its address in WMI), read from its "__PATH" property.
        let mut path_box = VARIANT::default();
        row.Get(w!("__PATH"), 0, &mut path_box, None, None)?;
        // Take the text out of the box (a BSTR). The type tag is not checked: "__PATH" is always text.
        let path = BSTR::from_wide(&(*path_box.Anonymous.Anonymous.Anonymous.bstrVal));
        // The description of the class (to find the method's input shape).
        let mut class = None;
        services.GetObject(&BSTR::from("WmiMonitorBrightnessMethods"), Default::default(), None, Some(&mut class), None)?;
        let class = class.ok_or_else(windows::core::Error::empty)?;
        // The input shape of "WmiSetBrightness" (which values it wants).
        let mut input_shape = None;
        class.GetMethod(w!("WmiSetBrightness"), 0, &mut input_shape, std::ptr::null_mut())?;
        let input_shape = input_shape.ok_or_else(windows::core::Error::empty)?;
        // A fresh set of input values from that shape.
        let input = input_shape.SpawnInstance(0)?;
        // "Timeout" = how many seconds the change may take (1 = at once), "Brightness" = the new percent.
        input.Put(w!("Timeout"), 0, &number_box(1), 0)?;
        input.Put(w!("Brightness"), 0, &number_box(percent.min(100) as i32), 0)?;
        // Call the method on that object with those values.
        services.ExecMethod(&path, &BSTR::from("WmiSetBrightness"), Default::default(), None, &input, None, None)?;
        // Done.
        Ok(())
    }
}

// ---------- radios (Wi-Fi, Bluetooth) ----------

// Is the radio of this kind on? None = this PC has no such radio.
fn radio_state(kind: RadioKind) -> Option<bool> {
    // The list of radios (it is a Windows async call; "get" waits for the answer).
    let radios = Radio::GetRadiosAsync().ok()?.get().ok()?;
    // Look at them one by one.
    for radio in radios {
        // The one of our kind: report whether it is on.
        if radio.Kind().ok()? == kind {
            return Some(radio.State().ok()? == RadioState::On);
        }
    }
    // None of that kind.
    None
}

// Switch the radio of this kind on or off.
fn radio_set(kind: RadioKind, on: bool) -> Result<()> {
    // Windows wants us to ask for access to the radios first.
    Radio::RequestAccessAsync()?.get()?;
    // The list of radios.
    let radios = Radio::GetRadiosAsync()?.get()?;
    // Find ours and switch it.
    for radio in radios {
        if radio.Kind()? == kind {
            // On or off.
            radio.SetStateAsync(if on { RadioState::On } else { RadioState::Off })?.get()?;
        }
    }
    // Done.
    Ok(())
}

// ---------- night light (registry) ----------

// Read the night light blob (a small binary value Windows keeps) and say if the light is on. In the blob, byte 18 is 0x15 when on and 0x13 when off.
fn night_light_on() -> Option<bool> {
    // Open the key for reading.
    let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(NIGHT_KEY, KEY_READ).ok()?;
    // The bytes of the value "Data".
    let data = key.get_raw_value("Data").ok()?.bytes;
    // Byte 18 says it.
    data.get(18).map(|byte| *byte == 0x15)
}

// Switch the night light. The "on" blob is the "off" blob with byte 18 = 0x15 and two extra bytes (0x10, 0x00) after byte 22. Bytes 10 to 14 hold the time of the change (seconds since 1970 in 7-bit pieces): Windows only notices a change when this time is new.
fn night_light_set(on: bool) -> std::io::Result<()> {
    // Open the key for reading and writing.
    let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(NIGHT_KEY, KEY_READ | KEY_WRITE)?;
    // The current bytes.
    let mut data: Vec<u8> = key.get_raw_value("Data")?.bytes.to_vec();
    // A blob that is too short is not the one we know: leave it alone.
    if data.len() < 25 {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "night light blob too short"));
    }
    // Already in the wanted state: nothing to do.
    if (data[18] == 0x15) == on {
        return Ok(());
    }
    // Turning on: mark byte 18 and add the two extra bytes.
    if on {
        data[18] = 0x15;
        data.insert(23, 0x00);
        data.insert(23, 0x10);
    } else {
        // Turning off: mark byte 18 and remove the two extra bytes (only when they really are there).
        data[18] = 0x13;
        if data[23] == 0x10 && data[24] == 0x00 {
            data.drain(23..25);
        }
    }
    // The time now, in seconds since 1970.
    let mut seconds = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|time| time.as_secs()).unwrap_or(0);
    // Write it into bytes 10 to 14, 7 bits per byte, the first four bytes carry a "more follows" flag (0x80).
    for index in 0..5 {
        // The next 7 bits.
        let mut piece = (seconds & 0x7F) as u8;
        seconds >>= 7;
        // All but the last byte get the flag.
        if index < 4 {
            piece |= 0x80;
        }
        data[10 + index] = piece;
    }
    // Save the new bytes as a binary value.
    key.set_raw_value("Data", &RegValue { bytes: data.into(), vtype: REG_BINARY })
}

// ---------- focus ("Do not disturb") ----------

// Is focus on? In Windows 11 "Do not disturb" is the switch that turns toast banners off (value 0 = banners off = focus on).
fn focus_on() -> bool {
    // Open the key; when it is not there, banners are on and focus is off.
    let Ok(key) = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(FOCUS_KEY, KEY_READ) else { return false };
    // The number; a missing value also means "banners on".
    key.get_value::<u32, _>("NOC_GLOBAL_SETTING_TOASTS_ENABLED").map(|value| value == 0).unwrap_or(false)
}

// Switch focus on or off.
fn focus_set(on: bool) -> std::io::Result<()> {
    // Open (or make) the key for writing.
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(FOCUS_KEY)?;
    // Focus on = banners off (0), focus off = banners on (1).
    key.set_value("NOC_GLOBAL_SETTING_TOASTS_ENABLED", &(if on { 0u32 } else { 1u32 }))
}

// ---------- power mode ----------

// Find one function by name inside powrprof.dll (the file Windows keeps its power functions in). None when the file or the function is missing.
fn powrprof(name: PCSTR) -> Option<*const ()> {
    // Open the file (it is already loaded in every Windows program, so this is quick).
    let library = unsafe { LoadLibraryW(w!("powrprof.dll")) }.ok()?;
    // Look the function up and turn its address into a plain pointer.
    unsafe { GetProcAddress(library, name) }.map(|function| function as *const ())
}

// The power mode now: 0 = best battery life, 1 = balanced, 2 = best performance.
fn power_mode() -> Option<u8> {
    // A place for the id Windows gives us.
    let mut id = GUID::zeroed();
    // Find the function "PowerGetEffectiveOverlayScheme" in powrprof.dll and treat it as "takes a pointer to an id, gives back an error code (0 = fine)".
    let ask: unsafe extern "system" fn(*mut GUID) -> u32 = unsafe { std::mem::transmute(powrprof(PCSTR(b"PowerGetEffectiveOverlayScheme\0".as_ptr()))?) };
    // Ask Windows which mode is really in use.
    if unsafe { ask(&mut id) } != 0 {
        return None;
    }
    // Turn the id into our number. Any other id (for example "better performance") counts as balanced.
    Some(if id == MODE_SAVER { 0 } else if id == MODE_PERFORMANCE { 2 } else { 1 })
}

// Switch the power mode (0, 1 or 2).
fn power_mode_set(mode: u8) -> Result<()> {
    // The id of the wanted mode.
    let id = match mode { 0 => MODE_SAVER, 2 => MODE_PERFORMANCE, _ => MODE_BALANCED };
    // Find "PowerSetActiveOverlayScheme" in powrprof.dll: it takes the id and gives back an error code (0 = fine).
    let set = powrprof(PCSTR(b"PowerSetActiveOverlayScheme\0".as_ptr())).ok_or_else(windows::core::Error::empty)?;
    let set: unsafe extern "system" fn(GUID) -> u32 = unsafe { std::mem::transmute(set) };
    // Tell Windows; a code other than 0 is an error.
    let code = unsafe { set(id) };
    if code == 0 { Ok(()) } else { Err(windows::core::Error::from_hresult(windows::core::HRESULT::from_win32(code))) }
}

// ---------- everything together ----------

// Read every control. Runs on its own thread (the caller makes it).
fn read_all() -> ControlsState {
    // Windows' COM system must be switched on once for every thread that uses it; "already on" is fine, so the result is ignored.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    // Start from an empty box (everything off / missing).
    let mut state = ControlsState::default();
    // Speaker volume and mute (stay 0 / false when there is no speaker).
    if let Ok(speaker) = speaker() {
        unsafe {
            state.volume = (speaker.GetMasterVolumeLevelScalar().unwrap_or(0.0) * 100.0).round() as u32;
            state.muted = speaker.GetMute().map(|muted| muted.as_bool()).unwrap_or(false);
        }
    }
    // Brightness (None when there is no screen with brightness control).
    state.brightness = read_brightness().ok();
    // The two radios.
    state.wifi = radio_state(RadioKind::WiFi);
    state.bluetooth = radio_state(RadioKind::Bluetooth);
    // Night light, focus and the power mode.
    state.night_light = night_light_on();
    state.focus = focus_on();
    state.power_mode = power_mode();
    // Battery and charger.
    let mut power = SYSTEM_POWER_STATUS::default();
    if unsafe { GetSystemPowerStatus(&mut power) }.is_ok() {
        // ACLineStatus 1 = plugged in.
        state.plugged = power.ACLineStatus == 1;
        // BatteryFlag bit 8 = charging, bit 128 = no battery at all.
        state.charging = power.BatteryFlag != 255 && (power.BatteryFlag & 8) != 0;
        // 255 = unknown percent; no battery = None.
        state.battery = if power.BatteryFlag == 128 || power.BatteryLifePercent == 255 { None } else { Some(u32::from(power.BatteryLifePercent)) };
    }
    // Give the box back.
    state
}

// The page asks for everything. It runs on a blocking thread because the Windows calls wait for answers.
#[tauri::command]
pub async fn controls_get() -> ControlsState {
    // Run the reading on its own thread and wait for it; if it somehow fails, give an empty box.
    tauri::async_runtime::spawn_blocking(read_all).await.unwrap_or_default()
}

// Flip one control. "kind" names it, "value" is the new value: a percent for brightness / volume, 0 or 1 for the switches, 0 / 1 / 2 for the power mode. Gives back an error text for the page to show, or nothing.
#[tauri::command]
pub async fn controls_set(kind: String, value: f64) -> std::result::Result<(), String> {
    // Run on its own thread (the Windows calls wait for answers).
    tauri::async_runtime::spawn_blocking(move || -> std::result::Result<(), String> {
        // COM must be on for this thread (an "already on" answer is fine).
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        // The value as a switch (anything above 0.5 = on) and as a percent (kept between 0 and 100).
        let on = value > 0.5;
        let percent = value.round().clamp(0.0, 100.0) as u32;
        // Do what the kind says.
        match kind.as_str() {
            // Volume: set the level (0.0 to 1.0).
            "volume" => unsafe { speaker().and_then(|speaker| speaker.SetMasterVolumeLevelScalar(percent as f32 / 100.0, std::ptr::null())) }.map_err(|error| error.to_string()),
            // Mute switch.
            "mute" => unsafe { speaker().and_then(|speaker| speaker.SetMute(on, std::ptr::null())) }.map_err(|error| error.to_string()),
            // Brightness.
            "brightness" => write_brightness(percent).map_err(|error| error.to_string()),
            // The radios.
            "wifi" => radio_set(RadioKind::WiFi, on).map_err(|error| error.to_string()),
            "bluetooth" => radio_set(RadioKind::Bluetooth, on).map_err(|error| error.to_string()),
            // Night light, focus.
            "nightLight" => night_light_set(on).map_err(|error| error.to_string()),
            "focus" => focus_set(on).map_err(|error| error.to_string()),
            // Power mode (0, 1 or 2).
            "powerMode" => power_mode_set(percent.min(2) as u8).map_err(|error| error.to_string()),
            // Anything else is a mistake in the page.
            other => Err(format!("unknown control: {other}")),
        }
    })
    .await
    .unwrap_or_else(|error| Err(error.to_string()))
}

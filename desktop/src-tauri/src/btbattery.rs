// btbattery.rs: reads the battery level of the Bluetooth devices that are connected RIGHT NOW (headphones, mouse, controller). The Battery widget on Home asks for it with the command bluetooth_batteries. Windows keeps the number in the device list (the "PnP" list) under one special key; a classic device (headphones) stores it on its "Hands-Free" service entry, a low energy device (mouse, controller) on the device entry itself. Windows also keeps the LAST number of devices that are switched off, so we only report devices whose "is connected" flag is on. Windows only.

// "once" makes an iterator that gives one single value (we use it to add the closing 0 to Windows text).
use std::iter::once;
// "GUID" is Windows' 128 bit name of a property group, "PCWSTR" is a pointer to Windows text (16 bit letters).
use windows::core::{GUID, PCWSTR};
// The device list functions ("Configuration Manager"): list the device ids, find one device, read one property of it, and their answers.
use windows::Win32::Devices::DeviceAndDriverInstallation::{
    CM_Get_DevNode_PropertyW, CM_Get_Device_ID_ListW, CM_Get_Device_ID_List_SizeW, CM_Locate_DevNodeW, CM_GETIDLIST_FILTER_ENUMERATOR, CM_GETIDLIST_FILTER_PRESENT, CM_LOCATE_DEVNODE_NORMAL, CR_BUFFER_SMALL, CR_SUCCESS,
};
// The "key" type of one device property (a group name plus a number).
use windows::Win32::Devices::Properties::DEVPROPTYPE;
// The key type itself lives in the basic Windows types.
use windows::Win32::Foundation::DEVPROPKEY;

// The type numbers Windows uses for the property values we read: one byte, a yes / no, and text.
const TYPE_BYTE: u32 = 0x03;
// A yes / no value (0 = no, anything else = yes).
const TYPE_BOOLEAN: u32 = 0x11;
// A text value (16 bit letters, ends with 0).
const TYPE_STRING: u32 = 0x12;

// The key under which Windows keeps a Bluetooth device's battery percent (one byte, 0 to 100).
const KEY_BATTERY: DEVPROPKEY = DEVPROPKEY { fmtid: GUID::from_u128(0x104EA319_6EE2_4701_BD47_8DDBF425BBE5), pid: 2 };
// The key of the flag "this device is connected right now".
const KEY_CONNECTED: DEVPROPKEY = DEVPROPKEY { fmtid: GUID::from_u128(0x83DA6326_97A6_4088_9453_A1923F573B29), pid: 15 };
// The key of the device's friendly name (for example "Plattan 2 BT").
const KEY_FRIENDLY_NAME: DEVPROPKEY = DEVPROPKEY { fmtid: GUID::from_u128(0xA45C254E_DF1C_4EFD_8020_67D146A850E0), pid: 14 };
// The key of the device's plain description (used when there is no friendly name).
const KEY_DESCRIPTION: DEVPROPKEY = DEVPROPKEY { fmtid: GUID::from_u128(0xA45C254E_DF1C_4EFD_8020_67D146A850E0), pid: 2 };

// What we send to the page for each connected device that has a battery number. "Serialize" lets Tauri turn it into JSON.
#[derive(Clone, serde::Serialize)]
pub struct BtBattery {
    // The device's name, for example "Plattan 2 BT".
    name: String,
    // The battery percent, 0 to 100.
    percent: u8,
}

// Turn Rust text into the 0-ended 16 bit text Windows wants.
fn wide(text: &str) -> Vec<u16> {
    // Every letter as 16 bit, then one closing 0.
    text.encode_utf16().chain(once(0)).collect()
}

// All device ids (long names) of the devices that are present now and belong to one "enumerator" (for example "BTHENUM" = classic Bluetooth, "BTHLE" = Bluetooth low energy).
fn device_ids(enumerator: &str) -> Vec<String> {
    // The enumerator name as Windows text.
    let filter = wide(enumerator);
    // Ask for devices of this enumerator that are present (not just remembered).
    let flags = CM_GETIDLIST_FILTER_ENUMERATOR | CM_GETIDLIST_FILTER_PRESENT;
    // Windows functions are "unsafe" in Rust's eyes (raw pointers).
    unsafe {
        // First ask how long the answer will be.
        let mut length = 0u32;
        if CM_Get_Device_ID_List_SizeW(&mut length, PCWSTR(filter.as_ptr()), flags) != CR_SUCCESS {
            // No answer: no devices.
            return Vec::new();
        }
        // A buffer of that size to receive the list (all ids one after the other, each ending with 0).
        let mut buffer = vec![0u16; length as usize];
        // Fill the buffer.
        if CM_Get_Device_ID_ListW(PCWSTR(filter.as_ptr()), &mut buffer, flags) != CR_SUCCESS {
            // Could not read: no devices.
            return Vec::new();
        }
        // Cut the buffer at every 0, drop the empty pieces, and turn each piece into normal text.
        buffer.split(|letter| *letter == 0).filter(|piece| !piece.is_empty()).map(String::from_utf16_lossy).collect()
    }
}

// Read one property of one device: the value's type number and its raw bytes. None = the device or the property is not there.
fn read_property(id: &str, key: &DEVPROPKEY) -> Option<(u32, Vec<u8>)> {
    // The id as Windows text.
    let id_wide = wide(id);
    // Windows functions are "unsafe" in Rust's eyes (raw pointers).
    unsafe {
        // Find the device in the list (its "node" number).
        let mut node = 0u32;
        if CM_Locate_DevNodeW(&mut node, PCWSTR(id_wide.as_ptr()), CM_LOCATE_DEVNODE_NORMAL) != CR_SUCCESS {
            // Not found.
            return None;
        }
        // The type of the value and its size are filled in by Windows.
        let mut kind = DEVPROPTYPE(0);
        let mut size = 0u32;
        // First call with no buffer: Windows says "buffer too small" and tells us the size it needs.
        let first = CM_Get_DevNode_PropertyW(node, key, &mut kind, None, &mut size, 0);
        // Anything else than "too small" (or a clean answer) means the property is not there.
        if first != CR_BUFFER_SMALL && first != CR_SUCCESS {
            return None;
        }
        // An empty value is no value.
        if size == 0 {
            return None;
        }
        // A buffer of exactly that size.
        let mut data = vec![0u8; size as usize];
        // Second call: now it can hand over the bytes.
        if CM_Get_DevNode_PropertyW(node, key, &mut kind, Some(data.as_mut_ptr()), &mut size, 0) != CR_SUCCESS {
            return None;
        }
        // Keep only the bytes Windows really wrote.
        data.truncate(size as usize);
        // The type number and the bytes.
        Some((kind.0, data))
    }
}

// Read a yes / no property (for example "connected"). None = not there.
fn read_bool(id: &str, key: &DEVPROPKEY) -> Option<bool> {
    // The value must be a yes / no with at least one byte.
    match read_property(id, key) {
        Some((TYPE_BOOLEAN, data)) if !data.is_empty() => Some(data[0] != 0),
        _ => None,
    }
}

// Read a text property (for example the name). None = not there or empty.
fn read_text(id: &str, key: &DEVPROPKEY) -> Option<String> {
    // The value must be text.
    match read_property(id, key) {
        Some((TYPE_STRING, data)) => {
            // Two bytes make one 16 bit letter.
            let letters: Vec<u16> = data.chunks_exact(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]])).collect();
            // Back to normal text, without the closing 0 and spaces around.
            let text = String::from_utf16_lossy(&letters).trim_end_matches('\0').trim().to_string();
            // Empty text counts as nothing.
            if text.is_empty() { None } else { Some(text) }
        }
        _ => None,
    }
}

// The address of a device ("5CEB6871501A") out of its device entry id, or None when this id is not a device entry (it is a service entry). A device entry looks like BTHENUM\DEV_<address>\... or BTHLE\DEV_<address>\...
fn device_address(id: &str) -> Option<String> {
    // Compare in capitals so the case never matters.
    let upper = id.to_uppercase();
    // Cut the start off: classic or low energy.
    let rest = upper.strip_prefix("BTHENUM\\DEV_").or_else(|| upper.strip_prefix("BTHLE\\DEV_"))?;
    // The address ends at the next backslash.
    let address = rest.split('\\').next()?;
    // Empty is no address.
    if address.is_empty() { None } else { Some(address.to_string()) }
}

// Every connected Bluetooth device that reports a battery number (the real work; the command below and the test call it).
pub fn read_batteries() -> Vec<BtBattery> {
    // All classic devices and all low energy devices that are present.
    let mut ids = device_ids("BTHENUM");
    ids.extend(device_ids("BTHLE"));
    // The addresses we already handled (a dual mode device can have two entries).
    let mut seen: Vec<String> = Vec::new();
    // The answer.
    let mut found: Vec<BtBattery> = Vec::new();
    // Look at every entry.
    for id in &ids {
        // Only device entries have an address.
        let Some(address) = device_address(id) else { continue };
        // Handle each device once.
        if seen.contains(&address) {
            continue;
        }
        seen.push(address.clone());
        // Switched off or out of range: skip (Windows still remembers an old battery number for it).
        if read_bool(id, &KEY_CONNECTED) != Some(true) {
            continue;
        }
        // The battery sits on the device entry (low energy) or on one of its service entries (classic: the Hands-Free entry). Look at every entry that contains this address and take the first one that has the number.
        let percent = ids.iter().filter(|other| other.to_uppercase().contains(&address)).find_map(|other| match read_property(other, &KEY_BATTERY) {
            // One byte, 0 to 100.
            Some((TYPE_BYTE, data)) if !data.is_empty() && data[0] <= 100 => Some(data[0]),
            _ => None,
        });
        // A device without a battery number (for example the PC's own Bluetooth chip) is not shown.
        let Some(percent) = percent else { continue };
        // The name: the friendly one, else the description, else the address.
        let name = read_text(id, &KEY_FRIENDLY_NAME).or_else(|| read_text(id, &KEY_DESCRIPTION)).unwrap_or_else(|| address.clone());
        // Add it to the answer.
        found.push(BtBattery { name, percent });
    }
    // Hand the list to the page.
    found
}

// The command the page calls. "async" so it never blocks the window while Windows answers.
#[tauri::command]
pub async fn bluetooth_batteries() -> Vec<BtBattery> {
    // Do the reading (a few milliseconds).
    read_batteries()
}

// A test that asks Windows for real: it prints what it finds (run it with the headphones connected: cargo test btbattery -- --nocapture).
#[cfg(test)]
mod tests {
    // Everything of the file above.
    use super::*;

    // Prints every connected Bluetooth device with its battery percent.
    #[test]
    fn prints_real_batteries() {
        // Ask Windows.
        let found = read_batteries();
        // Show each one.
        for device in &found {
            println!("BATTERY {} = {}%", device.name, device.percent);
        }
        // Show how many we found.
        println!("BATTERY devices found: {}", found.len());
    }
}

// Spotify's own volume, through the Windows mixer.
//
// The media session (SMTC) that feeds the Music tab has no volume control, and Spotify's Web API volume needs
// Premium plus a login. Windows, however, keeps one audio session per app: this finds Spotify's session(s) on the
// default speakers and reads / sets their volume, exactly like moving Spotify's slider in the Windows volume mixer.
// Works for free accounts, needs no sign-in. Spotify only has a session once it has played sound, so both calls
// answer "nothing" until then.

use ::windows::core::Interface;
use ::windows::core::PWSTR;
use ::windows::Win32::Foundation::{CloseHandle, MAX_PATH};
use ::windows::Win32::Media::Audio::{
    eMultimedia, eRender, IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator,
    ISimpleAudioVolume, MMDeviceEnumerator,
};
use ::windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};
use ::windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};

/// File name (lower-case) of the process that owns an audio session, e.g. "spotify.exe".
fn exe_name(pid: u32) -> Option<String> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; MAX_PATH as usize];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
        let _ = CloseHandle(handle);
        if !ok {
            return None;
        }
        let path = String::from_utf16_lossy(&buf[..len as usize]);
        path.rsplit(['\\', '/']).next().map(|n| n.to_ascii_lowercase())
    }
}

/// Every Spotify audio session on the default playback device (normally one).
fn spotify_sessions() -> Vec<ISimpleAudioVolume> {
    let mut found = Vec::new();
    unsafe {
        // Already initialised on this thread is fine (S_FALSE); a different apartment mode is fine too.
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(enumerator) = CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL) else {
            return found;
        };
        let Ok(device) = enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia) else {
            return found;
        };
        let Ok(manager) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else {
            return found;
        };
        let Ok(sessions) = manager.GetSessionEnumerator() else {
            return found;
        };
        let count = sessions.GetCount().unwrap_or(0);
        for i in 0..count {
            let Ok(control) = sessions.GetSession(i) else { continue };
            let Ok(control2) = control.cast::<IAudioSessionControl2>() else { continue };
            let Ok(pid) = control2.GetProcessId() else { continue };
            if pid == 0 {
                continue;
            }
            if exe_name(pid).as_deref() != Some("spotify.exe") {
                continue;
            }
            if let Ok(volume) = control.cast::<ISimpleAudioVolume>() {
                found.push(volume);
            }
        }
    }
    found
}

/// Spotify's current volume, 0.0 ..= 1.0, or `None` if Spotify has no audio session yet.
pub fn get() -> Option<f32> {
    let sessions = spotify_sessions();
    let first = sessions.first()?;
    unsafe { first.GetMasterVolume().ok() }
}

/// Sets Spotify's volume (clamped to 0.0 ..= 1.0). Returns whether at least one session accepted it.
pub fn set(level: f32) -> bool {
    let level = if level.is_finite() { level.clamp(0.0, 1.0) } else { return false };
    let mut any = false;
    for volume in spotify_sessions() {
        unsafe {
            if volume.SetMasterVolume(level, std::ptr::null()).is_ok() {
                any = true;
            }
        }
    }
    any
}

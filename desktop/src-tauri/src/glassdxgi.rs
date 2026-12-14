// glassdxgi.rs: the live picture of the desktop BEHIND the island, for the Glass and Frost themes. (Ported from Lyra's glassdxgi.rs, which has the same idea as Lucent's liquid glass, MIT, github.com/Ayoub-Yone/Lucent.)
//
// How it works, in plain words:
//   1. Windows has a feature called "Desktop Duplication" (DXGI): it hands us the whole screen as a picture. We copy out only a small rectangle around the island.
//   2. The island window is marked "excluded from capture", so the picture shows what is BEHIND the island, not the island itself. (Side effect: screen recorders do not see the island while a glass theme is on.)
//   3. The picture (raw BGRA bytes) is served to the page at the address http://glass.localhost/capture, and the page is told "a new picture is ready" with the event "glass:frame". The page blurs and bends it in WebGL.
// DIFFERENCE to Lyra: here the window is as big as the WHOLE screen, so we must NOT copy everything (a 4K screen is 33 MB per picture). The page sends the small rectangle it wants with the command glass_set_region.
// It costs nothing while the theme is Default: the thread sleeps and no duplication exists. While a glass theme is on, a picture is skipped when the pixels did not change.

// The "atomic" types are numbers / flags that several threads may read and write at the same time without a lock.
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicIsize, AtomicU64, Ordering};
// "Condvar" lets the capture thread sleep until somebody wakes it. "Mutex" is a lock around data that several threads share.
use std::sync::{Condvar, Mutex};
// "Duration" is a length of time, "Instant" is a point in time (to measure how long something took).
use std::time::{Duration, Instant};

// The pieces to build the answer to the page's request for the picture (the answer and its status code like 200 = OK).
use tauri::http::{Response, StatusCode};
// "AppHandle" points to the running app, "Emitter" sends messages to the pages, "Manager" finds windows by name.
use tauri::{AppHandle, Emitter, Manager};
// "Interface" lets us ask a Windows object "are you also this other kind of object?" (the .cast() calls below).
use windows::core::Interface;
// Basic Windows types: HMODULE (a loaded program part), HWND (a window handle), RECT (a rectangle).
use windows::Win32::Foundation::{HMODULE, HWND, RECT};
// The word "unknown" driver type: we pass an existing graphics adapter, so Windows must not pick one itself.
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_UNKNOWN;
// Direct3D 11 is the graphics system we use only to copy the screen picture into normal memory.
use windows::Win32::Graphics::Direct3D11::{
    // The function that makes the graphics device, the device and its context (the "worker"), a texture (a picture on the graphics card), a box (a rectangle in a texture), and flags for reading it with the CPU.
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D, D3D11_BOX, D3D11_CPU_ACCESS_READ,
    // More flags and descriptions: BGRA pictures allowed, the answer of "Map" (the memory we read), read mode, the version number, the texture description and the "staging" usage (a texture the CPU may read).
    D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC,
    D3D11_USAGE_STAGING,
};
// The colour format (blue, green, red, alpha, one byte each), the "screen is not rotated" values, and the anti-jaggies setting (we use none).
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_MODE_ROTATION_IDENTITY, DXGI_MODE_ROTATION_UNSPECIFIED, DXGI_SAMPLE_DESC};
// DXGI is how Windows lists graphics cards and screens.
use windows::Win32::Graphics::Dxgi::{
    // Make the list of cards, one card, the list itself, one screen output, one running duplication, one shared resource, and the "nothing changed in time" answer.
    CreateDXGIFactory1, IDXGIAdapter1, IDXGIFactory1, IDXGIOutput1, IDXGIOutputDuplication, IDXGIResource, DXGI_ERROR_WAIT_TIMEOUT,
    // The info about a new frame, one "this part moved" box, and the description of a screen output.
    DXGI_OUTDUPL_FRAME_INFO, DXGI_OUTDUPL_MOVE_RECT, DXGI_OUTPUT_DESC,
};
// GDI is the older way to copy the screen. We keep it as a backup for laptops where the fast way does not work.
use windows::Win32::Graphics::Gdi::{
    // Copy a block of the screen, make a memory drawing surface, make a bitmap we can read, delete those, get / release the screen's drawing surface, choose what a surface draws on, the bitmap description.
    BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
    // Also copy see-through windows, the "colours" mode, the handle types, and the plain "copy" operation.
    CAPTUREBLT, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ, ROP_CODE, SRCCOPY,
};
// Window functions: read / set whether a window may be captured, a window's rectangle, whether it is visible.
use windows::Win32::UI::WindowsAndMessaging::{GetWindowDisplayAffinity, GetWindowRect, IsWindowVisible, SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE, WINDOW_DISPLAY_AFFINITY};

// The newest picture, kept in memory so the page can fetch it. "seq == 0" means "no picture yet".
struct Frame {
    // A counter that goes up with every new picture, so the page can tell a new picture from an old one.
    seq: u64,
    // The picture's width in real dots.
    width: u32,
    // The picture's height in real dots.
    height: u32,
    // The pixels: blue, green, red, alpha for each dot, row after row, no gaps (width * height * 4 bytes).
    bgra: Vec<u8>,
}

// True while a glass theme is on (the page switches it with the command glass_set_enabled).
static ENABLED: AtomicBool = AtomicBool::new(false);
// The raw handle of the island window (0 = not known yet).
static WINDOW: AtomicIsize = AtomicIsize::new(0);
// True when a fresh picture is needed even if nothing changed (just switched on, or the region changed).
static FORCE: AtomicBool = AtomicBool::new(true);
// Counts the pictures taken so far.
static SEQ: AtomicU64 = AtomicU64::new(0);
// The newest picture, behind a lock because the capture thread writes it and the page's request reads it.
static LATEST: Mutex<Frame> = Mutex::new(Frame { seq: 0, width: 0, height: 0, bgra: Vec::new() });
// The rectangle we copy: x, y, width, height in REAL DOTS, measured from the window's top-left corner. The page sets it (glass_set_region). Width 0 = nothing wanted yet.
static REGION: Mutex<(i32, i32, i32, i32)> = Mutex::new((0, 0, 0, 0));
// When the island was last excluded from capture (Windows applies that a moment later, so we wait a little before the first picture).
static EXCLUDED_AT: Mutex<Option<Instant>> = Mutex::new(None);
// The last DXGI error number we printed (0 = none), so a failing loop prints one line, not thousands.
static LAST_ERROR: AtomicI32 = AtomicI32::new(0);
// The place where the capture thread sleeps while there is nothing to do, and where it is woken.
static WAKE: (Mutex<()>, Condvar) = (Mutex::new(()), Condvar::new());

// At most this many pictures per second (60 = as often as a normal screen refreshes).
const MAX_FPS: u64 = 30; // was 60: glass.log showed up to 35 pictures per second of 1920x600 (4.6 MB each) while the mouse moved over the open island; the blur is soft, so 30 looks the same
// After excluding the window, wait this long before taking a picture, so the island is not in it.
const EXCLUDE_SETTLE: Duration = Duration::from_millis(150);
// How long a sleeping thread waits if nobody wakes it (every change also wakes it).
const PARK_TIMEOUT: Duration = Duration::from_secs(5);
// How long we wait for the desktop to change before looking again.
const ACQUIRE_TIMEOUT_MS: u32 = 250;
// The very first picture of a new duplication can be empty (black); we skip up to this many of them.
const EMPTY_FRAME_SKIPS: u32 = 3;
// The backup way (GDI) cannot tell what changed, so it takes this many pictures per second.
const GDI_FPS: u64 = 20;

// Wake the capture thread if it is sleeping.
fn wake() {
    // Take the sleeping place's lock (the thread must not be half way into going to sleep).
    let _guard = WAKE.0.lock();
    // Tell everybody waiting there to wake up.
    WAKE.1.notify_all();
}

// Is a glass theme on right now? (main.rs only sends the cursor position to the page while this is true.)
pub fn is_enabled() -> bool {
    ENABLED.load(Ordering::SeqCst)
}

// Switch the live capture on or off. The page calls this when the theme changes or the island hides.
pub fn set_enabled(app: &AppHandle, enabled: bool) {
    // Find the island window by its name and remember its raw handle, so the thread can use it.
    if let Some(win) = app.get_webview_window("main") {
        // Ask Windows for the window's handle. If it works, store it as a plain number.
        if let Ok(hwnd) = win.hwnd() {
            WINDOW.store(hwnd.0 as isize, Ordering::SeqCst);
        }
    }
    // Store the new on / off value and remember the old one.
    let was = ENABLED.swap(enabled, Ordering::SeqCst);
    // Nothing changed: nothing more to do.
    if was == enabled {
        return;
    }
    // A picture is owed right away after switching.
    FORCE.store(true, Ordering::SeqCst);
    // Hide the island from capture (on) or show it again (off).
    apply_affinity();
    // Leaving the glass theme: throw the picture away and give its memory back.
    if !enabled {
        // Lock the picture box (only if the lock works).
        if let Ok(mut frame) = LATEST.lock() {
            // "No picture" again.
            frame.seq = 0;
            // An empty list frees the old pixels.
            frame.bgra = Vec::new();
        }
    }
    // Wake the thread so it notices the change at once.
    wake();
}

// The island is excluded from capture only while a glass theme is on (WDA_NONE otherwise, so recorders see it normally).
fn apply_affinity() {
    // The window handle as a number (0 = not known yet).
    let raw = WINDOW.load(Ordering::SeqCst);
    // Without a handle there is nothing to set.
    if raw == 0 {
        return;
    }
    // What we want: excluded while a glass theme is on, normal otherwise.
    let wanted = if ENABLED.load(Ordering::SeqCst) { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE };
    // If the setting really changed to "excluded", remember the time (Windows needs a moment to apply it).
    if set_affinity(raw, wanted) && wanted == WDA_EXCLUDEFROMCAPTURE {
        // Lock the box that holds the time and write "now" into it.
        if let Ok(mut at) = EXCLUDED_AT.lock() {
            *at = Some(Instant::now());
        }
    }
}

// Set the capture setting on the window if it differs from what is there. Returns true when it was changed.
fn set_affinity(raw: isize, wanted: WINDOW_DISPLAY_AFFINITY) -> bool {
    // Turn the number back into a window handle.
    let hwnd = HWND(raw as *mut core::ffi::c_void);
    // Windows functions are marked "unsafe" in Rust because Rust cannot check them; we pass valid values.
    unsafe {
        // The current setting (starts at 0).
        let mut current = 0u32;
        // If we can read it and it already equals what we want, there is nothing to change.
        if GetWindowDisplayAffinity(hwnd, &mut current).is_ok() && current == wanted.0 {
            return false;
        }
        // Otherwise set it; true when Windows accepted it.
        SetWindowDisplayAffinity(hwnd, wanted).is_ok()
    }
}

// The rectangle we should copy, in real dots on the screen: the window's top-left corner plus the region the page asked for. None while the window is hidden or nothing is wanted.
fn wanted_rect(raw: isize) -> Option<RECT> {
    // No handle yet: nothing to copy.
    if raw == 0 {
        return None;
    }
    // Turn the number back into a window handle.
    let hwnd = HWND(raw as *mut core::ffi::c_void);
    // Read the region the page asked for (x, y, width, height), or give up if the lock is broken.
    let (x, y, w, h) = REGION.lock().ok().map(|r| *r)?;
    // A region this small means "nothing wanted yet".
    if w < 4 || h < 4 {
        return None;
    }
    unsafe {
        // A hidden window has nothing behind it worth copying.
        if !IsWindowVisible(hwnd).as_bool() {
            return None;
        }
        // Ask Windows where the window is on the screen.
        let mut rect = RECT::default();
        GetWindowRect(hwnd, &mut rect).ok()?;
        // The wanted rectangle = window corner + region offset, with the region's size.
        Some(RECT { left: rect.left + x, top: rect.top + y, right: rect.left + x + w, bottom: rect.top + y + h })
    }
}

// How long to wait before trying again after "failures" failures in a row: 250 ms, doubling each time, never more than 5 seconds.
fn backoff(failures: u32) -> Duration {
    Duration::from_millis((250u64 << failures.saturating_sub(1).min(5)).min(5_000))
}

// Is the point (x, y) inside the rectangle?
fn contains_point(r: &RECT, x: i32, y: i32) -> bool {
    x >= r.left && x < r.right && y >= r.top && y < r.bottom
}

// Do the two rectangles overlap?
fn intersects(a: &RECT, b: &RECT) -> bool {
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

// Are the two rectangles exactly the same?
fn same_rect(a: &RECT, b: &RECT) -> bool {
    a.left == b.left && a.top == b.top && a.right == b.right && a.bottom == b.bottom
}

// Every screen (DXGI calls it an "output") under the middle of "target", together with the graphics card that lists it.
// On a laptop with two graphics cards the same screen can be listed under BOTH, and only the one that really drives it can be copied the fast way, so the caller tries them one after the other.
fn find_outputs(target: &RECT) -> Vec<(IDXGIAdapter1, IDXGIOutput1, DXGI_OUTPUT_DESC)> {
    // The middle of the target rectangle.
    let cx = (target.left + target.right) / 2;
    let cy = (target.top + target.bottom) / 2;
    // The list we will return.
    let mut found = Vec::new();
    unsafe {
        // Ask Windows for the list of graphics cards. If it fails, return the empty list.
        let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else { return found };
        // Go through the cards one by one (a = card number).
        let mut a = 0;
        // EnumAdapters1 answers an error when the numbers run out, which ends the loop.
        while let Ok(adapter) = factory.EnumAdapters1(a) {
            // Go through that card's screens (o = screen number).
            let mut o = 0;
            // Same trick: an error means no more screens.
            while let Ok(output) = adapter.EnumOutputs(o) {
                // Read the screen's description (its position on the desktop and more).
                if let Ok(desc) = output.GetDesc() {
                    // Keep it only if it is attached to the desktop and the target's middle lies on it.
                    if desc.AttachedToDesktop.as_bool() && contains_point(&desc.DesktopCoordinates, cx, cy) {
                        // Ask the screen for its newer interface (the one with the duplication function).
                        if let Ok(output1) = output.cast::<IDXGIOutput1>() {
                            // Remember card + screen + description.
                            found.push((adapter.clone(), output1, desc));
                        }
                    }
                }
                // Next screen.
                o += 1;
            }
            // Next card.
            a += 1;
        }
    }
    // Hand back everything we found.
    found
}

// The card's name as text (used in the error line).
fn adapter_name(adapter: &IDXGIAdapter1) -> String {
    // Ask the card for its description; if that fails, use a question mark.
    match unsafe { adapter.GetDesc1() } {
        // The name comes as 16-bit letters padded with zeros; turn it into normal text and cut the zeros.
        Ok(d) => String::from_utf16_lossy(&d.Description).trim_end_matches('\0').to_string(),
        Err(_) => "?".to_string(),
    }
}

// A short text about the state of the capture ("running", "idle", "error: ..."), for the console.
static STATUS: Mutex<String> = Mutex::new(String::new());
// What the picture address answered last (0 = never, 200 = picture, 204 = no picture yet), so the log gets one line per change.
static LAST_SERVED: AtomicI32 = AtomicI32::new(0);

// Write one line to the console (only used for diagnosis). The same line twice in a row is written once.
fn log(text: &str) {
    // The last line we wrote, behind a lock.
    static LAST_LINE: Mutex<String> = Mutex::new(String::new());
    // If the lock works, compare and remember.
    if let Ok(mut last) = LAST_LINE.lock() {
        // Same line again: say nothing.
        if *last == text {
            return;
        }
        // Remember this line.
        *last = text.to_string();
    }
    // Print it with a prefix so it is easy to find.
    eprintln!("glass: {text}");
    // Also write it to a file, so it can be read without the console: %APPDATA%\Islet\glass.log (UTC time, and nothing more is written once the file passes 200 KB).
    if let Some(base) = Some(std::ffi::OsString::from("D:\\Projects\\Lyra\\data")) {
        let dir = std::path::PathBuf::from(base).join("LyraIsland");
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("glass.log");
        if std::fs::metadata(&path).map(|m| m.len() < 200_000).unwrap_or(true) {
            if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
                use std::io::Write;
                let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) % 86400;
                let _ = writeln!(file, "[{:02}:{:02}:{:02} UTC] {text}", secs / 3600, (secs / 60) % 60, secs % 60);
            }
        }
    }
}

// Pictures published since the last rate line, and when counting began (diagnosis only: it tells how many desktop pictures per second the page gets).
static PUB_COUNT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
static PUB_SINCE: Mutex<Option<Instant>> = Mutex::new(None);

// Called every time a new picture is published. About every 2 seconds of steady publishing it writes one line: pictures per second, which way (DXGI or GDI) and the picture size.
fn note_publish(way: &str, w: i32, h: i32) {
    let n = PUB_COUNT.fetch_add(1, Ordering::Relaxed) + 1;
    if let Ok(mut since) = PUB_SINCE.lock() {
        // The first picture after a quiet time starts a new count.
        if n == 1 {
            *since = Some(Instant::now());
        }
        if let Some(start) = *since {
            let secs = start.elapsed().as_secs_f32();
            if secs >= 2.0 {
                log(&format!("pictures/s: {:.1} via {way}, picture {w}x{h}", n as f32 / secs));
                PUB_COUNT.store(0, Ordering::Relaxed);
                *since = None;
            }
        }
    }
}

// Remember the new state text (and log it when it changed).
fn set_status(text: &str) {
    // Lock the text box.
    if let Ok(mut s) = STATUS.lock() {
        // Only act when the text really changed.
        if *s != text {
            // Store it.
            *s = text.to_string();
            // And log it.
            log(&format!("status: {text}"));
        }
    }
}

// The state text, for the command glass_status.
pub fn status() -> String {
    // Copy the text out (empty when the lock is broken).
    STATUS.lock().map(|s| s.clone()).unwrap_or_default()
}

// One running duplication of one screen, with the graphics device it needs.
struct Capture {
    // The graphics device (our "worker" on the graphics card).
    device: ID3D11Device,
    // The device's context: the thing that gives the device its orders (copy this, map that).
    context: ID3D11DeviceContext,
    // The duplication itself: Windows hands us the screen picture through it.
    duplication: IDXGIOutputDuplication,
    // The screen's rectangle on the big virtual desktop (all screens together).
    desktop: RECT,
    // One reused "staging" texture (a copy the CPU may read) and the size it has.
    staging: Option<(ID3D11Texture2D, u32, u32)>,
    // Scratch memory for the lists of "what changed".
    metadata: Vec<u8>,
}

// The things a Capture can do.
impl Capture {
    // Make a duplication for the screen under the middle of "target".
    fn create(target: &RECT) -> Result<Capture, String> {
        // All screens under the target (more than one on laptops with two graphics cards).
        let candidates = find_outputs(target);
        // None found: nothing to copy.
        if candidates.is_empty() {
            return Err("no monitor under the island".into());
        }
        // The last error, to report if every candidate fails.
        let mut last_err = String::new();
        // Try the candidates one after the other.
        for (adapter, output, desc) in candidates {
            // The card's name for the log.
            let name = adapter_name(&adapter);
            // A turned (rotated) screen is not supported.
            if desc.Rotation != DXGI_MODE_ROTATION_IDENTITY && desc.Rotation != DXGI_MODE_ROTATION_UNSPECIFIED {
                last_err = "rotated displays are not supported by Glass".into();
                continue;
            }
            // Try to start the duplication on this card + screen.
            match Capture::on_output(&adapter, &output, &desc) {
                // It worked: use it.
                Ok(capture) => {
                    log(&format!("duplication OK on adapter \"{name}\""));
                    return Ok(capture);
                }
                // It failed: remember why and try the next one.
                Err(err) => {
                    log(&format!("duplication failed on adapter \"{name}\": {err}"));
                    last_err = err;
                }
            }
        }
        // Every candidate failed.
        Err(last_err)
    }

    // Start the duplication on one specific card + screen.
    fn on_output(adapter: &IDXGIAdapter1, output: &IDXGIOutput1, desc: &DXGI_OUTPUT_DESC) -> Result<Capture, String> {
        unsafe {
            // Places for the device and its context to be filled in.
            let mut device: Option<ID3D11Device> = None;
            let mut context: Option<ID3D11DeviceContext> = None;
            // Make a graphics device on that card (BGRA pictures allowed).
            D3D11CreateDevice(
                adapter,
                D3D_DRIVER_TYPE_UNKNOWN,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
            .map_err(|e| format!("D3D11CreateDevice: {e}"))?;
            // Both must exist now.
            let device = device.ok_or("no D3D11 device")?;
            let context = context.ok_or("no D3D11 context")?;
            // Ask the screen to start handing us its picture.
            let duplication = output.DuplicateOutput(&device).map_err(|e| format!("DuplicateOutput: {e}"))?;
            // Bundle everything.
            Ok(Capture { device, context, duplication, desktop: desc.DesktopCoordinates, staging: None, metadata: Vec::new() })
        }
    }

    // "screen" cut down to this screen, measured from this screen's top-left corner. None when too small to matter.
    fn local_rect(&self, screen: &RECT) -> Option<RECT> {
        // Left edge, not further left than the screen, then shifted to screen coordinates.
        let left = screen.left.max(self.desktop.left) - self.desktop.left;
        // Top edge, same idea.
        let top = screen.top.max(self.desktop.top) - self.desktop.top;
        // Right edge, not further right than the screen.
        let right = screen.right.min(self.desktop.right) - self.desktop.left;
        // Bottom edge, same idea.
        let bottom = screen.bottom.min(self.desktop.bottom) - self.desktop.top;
        // Too small: nothing.
        if right - left < 4 || bottom - top < 4 { None } else { Some(RECT { left, top, right, bottom }) }
    }

    // True when anything that changed in this frame (a changed or a moved box) touches "local".
    fn region_changed(&mut self, info: &DXGI_OUTDUPL_FRAME_INFO, local: &RECT) -> bool {
        // How many bytes of "what changed" Windows has for this frame.
        let size = info.TotalMetadataBufferSize as usize;
        // Nothing changed at all.
        if size == 0 {
            return false;
        }
        // Make the scratch memory big enough.
        if self.metadata.len() < size {
            self.metadata.resize(size, 0);
        }
        unsafe {
            // First the boxes that MOVED.
            let mut required = 0u32;
            if self.duplication.GetFrameMoveRects(size as u32, self.metadata.as_mut_ptr() as *mut DXGI_OUTDUPL_MOVE_RECT, &mut required).is_ok() {
                // How many boxes came back.
                let count = required as usize / std::mem::size_of::<DXGI_OUTDUPL_MOVE_RECT>();
                // View the bytes as a list of boxes.
                let moves = std::slice::from_raw_parts(self.metadata.as_ptr() as *const DXGI_OUTDUPL_MOVE_RECT, count);
                // Does any moved box land on our region?
                if moves.iter().any(|m| intersects(&m.DestinationRect, local)) {
                    return true;
                }
            }
            // Then the boxes that CHANGED.
            let mut required = 0u32;
            if self.duplication.GetFrameDirtyRects(size as u32, self.metadata.as_mut_ptr() as *mut RECT, &mut required).is_ok() {
                // How many boxes came back.
                let count = required as usize / std::mem::size_of::<RECT>();
                // View the bytes as a list of boxes.
                let dirty = std::slice::from_raw_parts(self.metadata.as_ptr() as *const RECT, count);
                // Does any changed box touch our region?
                return dirty.iter().any(|d| intersects(d, local));
            }
        }
        // The lists could not be read: refresh to be safe.
        true
    }

    // The staging texture for a w x h region (made again only when the size changes).
    fn staging_for(&mut self, w: u32, h: u32) -> Result<ID3D11Texture2D, String> {
        // Reuse the old one when the size is the same.
        if let Some((tex, sw, sh)) = &self.staging {
            if *sw == w && *sh == h {
                return Ok(tex.clone());
            }
        }
        // Describe the texture we need: BGRA, readable by the CPU, no extras.
        let desc = D3D11_TEXTURE2D_DESC {
            Width: w,
            Height: h,
            MipLevels: 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
            Usage: D3D11_USAGE_STAGING,
            BindFlags: 0,
            CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
            MiscFlags: 0,
        };
        // A place for the new texture.
        let mut tex: Option<ID3D11Texture2D> = None;
        // Ask the device to make it.
        unsafe { self.device.CreateTexture2D(&desc, None, Some(&mut tex)) }.map_err(|e| format!("CreateTexture2D: {e}"))?;
        // It must exist now.
        let tex = tex.ok_or("no staging texture")?;
        // Remember it with its size.
        self.staging = Some((tex.clone(), w, h));
        Ok(tex)
    }

    // Copy the region into the shared picture. Returns the new picture number, or None when the pixels are identical to the picture we already have.
    // (That check keeps Glass quiet: when the island repaints itself, Windows still says "this box changed" even though the island is not in the picture. Without the check every picture would make the page repaint, and so on forever.)
    fn read_region(&mut self, frame_tex: &ID3D11Texture2D, local: &RECT) -> Result<Option<u64>, String> {
        // The region's size in dots.
        let w = (local.right - local.left) as u32;
        let h = (local.bottom - local.top) as u32;
        // The readable texture of that size.
        let staging = self.staging_for(w, h)?;
        // The box to copy out of the screen picture.
        let region = D3D11_BOX { left: local.left as u32, top: local.top as u32, front: 0, right: local.right as u32, bottom: local.bottom as u32, back: 1 };
        unsafe {
            // Copy that box from the screen picture into the readable texture.
            self.context.CopySubresourceRegion(&staging, 0, 0, 0, 0, frame_tex, 0, Some(&region));
            // Open the texture's memory for reading.
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            self.context.Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped)).map_err(|e| format!("Map: {e}"))?;
            // Bytes in one row of pixels.
            let row_bytes = w as usize * 4;
            // Where the memory starts.
            let src = mapped.pData as *const u8;
            // A helper: row number y as a list of bytes (rows may have padding between them, RowPitch says how far apart they start).
            let row = |y: usize| std::slice::from_raw_parts(src.add(y * mapped.RowPitch as usize), row_bytes);
            // Lock the shared picture.
            let mut frame = match LATEST.lock() {
                Ok(f) => f,
                Err(_) => {
                    // Close the memory again before giving up.
                    self.context.Unmap(&staging, 0);
                    return Err("picture lock poisoned".to_string());
                }
            };
            // Is there already a picture of exactly this size?
            let same_size = frame.seq != 0 && frame.width == w && frame.height == h && frame.bgra.len() == row_bytes * h as usize;
            // If every row is identical, nothing is new.
            if same_size && frame.bgra.chunks_exact(row_bytes).enumerate().all(|(y, old)| old == row(y)) {
                self.context.Unmap(&staging, 0);
                return Ok(None);
            }
            // Make the box the right size (no new memory unless the size changed).
            frame.bgra.resize(row_bytes * h as usize, 0);
            // Copy row by row without the padding.
            for (y, out) in frame.bgra.chunks_exact_mut(row_bytes).enumerate() {
                out.copy_from_slice(row(y));
            }
            // Close the memory.
            self.context.Unmap(&staging, 0);
            // Write down the size and the new number.
            frame.width = w;
            frame.height = h;
            frame.seq = SEQ.fetch_add(1, Ordering::SeqCst) + 1;
            Ok(Some(frame.seq))
        }
    }
}

// A reusable GDI bitmap the screen is copied into. This is the backup way for laptops where the fast way answers "unsupported" (two graphics cards). A window excluded from capture is left out of this copy too.
struct Gdi {
    // The memory drawing surface.
    dc: HDC,
    // The bitmap selected into it.
    bmp: HBITMAP,
    // Where the bitmap's pixels live in memory.
    bits: *mut u8,
    // The bitmap's width and height in dots.
    w: i32,
    h: i32,
}

// The things a Gdi can do.
impl Gdi {
    // Make a bitmap of w x h dots.
    fn new(w: i32, h: i32) -> Option<Gdi> {
        unsafe {
            // Borrow the screen's surface only to make a matching one in memory.
            let screen = GetDC(None);
            let dc = CreateCompatibleDC(Some(screen));
            ReleaseDC(None, screen);
            // Failed: nothing to return.
            if dc.is_invalid() {
                return None;
            }
            // Describe the bitmap: 32 bits per dot, rows from the top down (negative height).
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            // A place for the pixel memory's address.
            let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
            // Make the bitmap; on failure clean up.
            let Ok(bmp) = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0) else {
                let _ = DeleteDC(dc);
                return None;
            };
            // No memory came back: clean up.
            if bits.is_null() {
                let _ = DeleteObject(HGDIOBJ(bmp.0));
                let _ = DeleteDC(dc);
                return None;
            }
            // Make the surface draw into the bitmap.
            SelectObject(dc, HGDIOBJ(bmp.0));
            Some(Gdi { dc, bmp, bits: bits as *mut u8, w, h })
        }
    }

    // Copy the screen rectangle that starts at (x, y) into the bitmap.
    fn grab(&self, x: i32, y: i32) -> bool {
        unsafe {
            // Borrow the screen's surface.
            let screen = GetDC(None);
            // Copy (also see-through windows).
            let ok = BitBlt(self.dc, 0, 0, self.w, self.h, Some(screen), x, y, ROP_CODE(SRCCOPY.0 | CAPTUREBLT.0)).is_ok();
            // Give it back.
            ReleaseDC(None, screen);
            ok
        }
    }

    // The bitmap's pixels as bytes.
    fn bytes(&self) -> &[u8] {
        unsafe { std::slice::from_raw_parts(self.bits, self.w as usize * self.h as usize * 4) }
    }
}

// When a Gdi goes away, give its Windows objects back.
impl Drop for Gdi {
    fn drop(&mut self) {
        unsafe {
            let _ = DeleteObject(HGDIOBJ(self.bmp.0));
            let _ = DeleteDC(self.dc);
        }
    }
}

// One step of the backup way: take a picture of the wanted rectangle and publish it when it differs from the last one.
fn gdi_step(app: &AppHandle, rect: &RECT, gdi: &mut Option<Gdi>, last_region: &mut Option<RECT>) {
    // When this step began (to keep the pace).
    let started = Instant::now();
    // The rectangle's size.
    let (w, h) = (rect.right - rect.left, rect.bottom - rect.top);
    // Too small: wait a bit.
    if w < 4 || h < 4 {
        std::thread::sleep(Duration::from_millis(200));
        return;
    }
    // A picture is owed when asked for, or when the rectangle changed.
    let forced = FORCE.load(Ordering::SeqCst) || last_region.map_or(true, |r| !same_rect(&r, rect));
    // Give Windows time to apply a fresh exclusion, so the island is not in the picture.
    if forced && EXCLUDED_AT.lock().ok().and_then(|at| *at).is_some_and(|at| at.elapsed() < EXCLUDE_SETTLE) {
        std::thread::sleep(Duration::from_millis(30));
        return;
    }
    // Make a new bitmap when the size changed.
    if gdi.as_ref().map_or(true, |g| g.w != w || g.h != h) {
        *gdi = Gdi::new(w, h);
    }
    // No bitmap: report and wait.
    let Some(g) = gdi.as_ref() else {
        set_status("error: GDI bitmap could not be created");
        std::thread::sleep(Duration::from_millis(500));
        return;
    };
    // Copy the screen into it.
    if !g.grab(rect.left, rect.top) {
        set_status("error: GDI BitBlt failed");
        std::thread::sleep(Duration::from_millis(300));
        return;
    }
    // Remember which rectangle this picture is from.
    *last_region = Some(*rect);
    // Publish it unless it is identical to the one we have.
    let seq = match LATEST.lock() {
        Ok(mut frame) => {
            let bytes = g.bytes();
            let same = frame.seq != 0 && frame.width == w as u32 && frame.height == h as u32 && frame.bgra.as_slice() == bytes;
            if same {
                None
            } else {
                frame.bgra.clear();
                frame.bgra.extend_from_slice(bytes);
                frame.width = w as u32;
                frame.height = h as u32;
                frame.seq = SEQ.fetch_add(1, Ordering::SeqCst) + 1;
                Some(frame.seq)
            }
        }
        Err(_) => None,
    };
    // The owed picture is delivered.
    if forced {
        FORCE.store(false, Ordering::SeqCst);
    }
    // Tell the page there is a new picture.
    if let Some(seq) = seq {
        note_publish("GDI", w, h);
        let _ = app.emit_to("main", "glass:frame", seq);
    }
    // Keep to the slower pace of the backup way.
    let budget = Duration::from_millis(1000 / GDI_FPS);
    let spent = started.elapsed();
    if spent < budget {
        std::thread::sleep(budget - spent);
    }
}

// Start the capture thread. It lives as long as the app and sleeps while no glass theme is on.
pub fn start(app: AppHandle) {
    std::thread::Builder::new()
        .name("notch-glass".into())
        .spawn(move || {
            // The running duplication (none while off).
            let mut capture: Option<Capture> = None;
            // The rectangle the last picture was taken from (to notice when it changes).
            let mut last_region: Option<RECT> = None;
            // How many failures in a row (for the waiting time).
            let mut failures = 0u32;
            // How many empty first pictures were skipped since the duplication was made.
            let mut empty_skips = 0u32;
            // True when the fast way does not work on this PC and GDI is used instead.
            let mut use_gdi = false;
            // The GDI bitmap.
            let mut gdi: Option<Gdi> = None;
            loop {
                // Theme is not glass: let go of everything and sleep.
                if !ENABLED.load(Ordering::SeqCst) {
                    capture = None;
                    gdi = None;
                    use_gdi = false;
                    last_region = None;
                    empty_skips = 0;
                    set_status("idle");
                    let guard = WAKE.0.lock().unwrap();
                    // Check again under the lock so a wake-up is not missed.
                    if !ENABLED.load(Ordering::SeqCst) {
                        let _ = WAKE.1.wait_timeout(guard, PARK_TIMEOUT);
                    }
                    continue;
                }
                // Keep the island excluded from capture (a window style change can drop it).
                apply_affinity();
                // The rectangle to copy; none while hidden or no region was set.
                let Some(rect) = wanted_rect(WINDOW.load(Ordering::SeqCst)) else {
                    std::thread::sleep(Duration::from_millis(200));
                    continue;
                };
                // The backup way does its own step.
                if use_gdi {
                    gdi_step(&app, &rect, &mut gdi, &mut last_region);
                    continue;
                }
                // The screen under the rectangle changed (window moved to another screen): start again.
                let stale = capture.as_ref().is_some_and(|c| !contains_point(&c.desktop, (rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2));
                if capture.is_none() || stale {
                    match Capture::create(&rect) {
                        Ok(c) => {
                            capture = Some(c);
                            FORCE.store(true, Ordering::SeqCst);
                            set_status("running");
                        }
                        Err(err) => {
                            // The fast way is not available here: use GDI.
                            log(&format!("falling back to GDI screen copies: {err}"));
                            set_status("running (GDI fallback)");
                            capture = None;
                            use_gdi = true;
                            FORCE.store(true, Ordering::SeqCst);
                            continue;
                        }
                    }
                }
                // The duplication, and the rectangle in this screen's own coordinates.
                let Some(cap) = capture.as_mut() else { continue };
                let Some(local) = cap.local_rect(&rect) else {
                    std::thread::sleep(Duration::from_millis(200));
                    continue;
                };
                // A picture is owed when asked for, and when the rectangle moved or changed size.
                let forced = FORCE.load(Ordering::SeqCst) || last_region.map_or(true, |r| !same_rect(&r, &local));
                // Wait for a fresh exclusion to apply.
                if forced {
                    let settling = EXCLUDED_AT.lock().ok().and_then(|at| *at).is_some_and(|at| at.elapsed() < EXCLUDE_SETTLE);
                    if settling {
                        std::thread::sleep(Duration::from_millis(30));
                        continue;
                    }
                }
                // When this round began.
                let started = Instant::now();
                // Places for the frame's info and picture.
                let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
                let mut resource: Option<IDXGIResource> = None;
                // How long we wait for the desktop to change.
                let timeout = if forced { 200 } else { ACQUIRE_TIMEOUT_MS };
                // Ask Windows for the next screen picture.
                match unsafe { cap.duplication.AcquireNextFrame(timeout, &mut info, &mut resource) } {
                    Ok(()) => failures = 0,
                    // The desktop did not change in time.
                    Err(err) if err.code() == DXGI_ERROR_WAIT_TIMEOUT => {
                        // A picture is owed: a NEW duplication always gives the whole current image first, so start over.
                        if forced {
                            capture = None;
                            std::thread::sleep(Duration::from_millis(50));
                        }
                        continue;
                    }
                    // Access lost (screen mode change, lock screen) or similar: let go and retry after a pause.
                    Err(err) => {
                        let code = err.code().0;
                        if LAST_ERROR.swap(code, Ordering::Relaxed) != code {
                            eprintln!("glass: AcquireNextFrame failed 0x{:08X}", code as u32);
                        }
                        capture = None;
                        failures += 1;
                        let wait = backoff(failures);
                        set_status(&format!("lost (0x{:08X}), retry in {} ms", code as u32, wait.as_millis()));
                        std::thread::sleep(wait);
                        continue;
                    }
                }
                // "presented": the desktop picture really was updated in this frame (a frame that only moved the cursor is not).
                let presented = info.AccumulatedFrames > 0 && info.LastPresentTime != 0;
                // The very first frame of a new duplication can be an empty (black) one: skip up to EMPTY_FRAME_SKIPS of them.
                let empty_first = forced && !presented && empty_skips < EMPTY_FRAME_SKIPS;
                if empty_first {
                    empty_skips += 1;
                }
                // The frame as a texture.
                let texture = resource.as_ref().and_then(|r| r.cast::<ID3D11Texture2D>().ok());
                if let (Some(texture), false) = (texture.as_ref(), empty_first) {
                    // Which region to watch for changes.
                    let watch = last_region.unwrap_or(local);
                    // Copy when owed, or when something changed inside our region.
                    if forced || (presented && cap.region_changed(&info, &watch)) {
                        match cap.read_region(texture, &local) {
                            Ok(seq) => {
                                last_region = Some(local);
                                empty_skips = 0;
                                if forced {
                                    FORCE.store(false, Ordering::SeqCst);
                                }
                                // A new picture: tell the page.
                                if let Some(seq) = seq {
                                    note_publish("DXGI", local.right - local.left, local.bottom - local.top);
                                    let _ = app.emit_to("main", "glass:frame", seq);
                                }
                            }
                            Err(err) => set_status(&format!("error: {err}")),
                        }
                    }
                }
                // Let go of the frame so Windows can give the next one.
                drop(texture);
                drop(resource);
                unsafe {
                    let _ = cap.duplication.ReleaseFrame();
                }
                // Cap the loop: a video elsewhere on the screen would wake us at the refresh rate.
                let budget = Duration::from_millis(1000 / MAX_FPS);
                let spent = started.elapsed();
                if spent < budget {
                    std::thread::sleep(budget - spent);
                }
            }
        })
        .expect("spawn the glass capture thread");
}

// The answer to the page's request for http://glass.localhost/capture: raw BGRA bytes with the size in the headers. 204 (no content) while there is no picture.
pub fn capture_response() -> Response<Vec<u8>> {
    // The headers every answer gets (the page is on another address, so it must be allowed to read the answer and its headers).
    let builder = || {
        Response::builder()
            .header("Access-Control-Allow-Origin", "*")
            .header("Access-Control-Expose-Headers", "X-Width, X-Height, X-Seq")
            .header("Cache-Control", "no-store")
    };
    // Lock the picture and build the answer.
    let answer = match LATEST.lock() {
        // A picture exists: send it with its size and number.
        Ok(frame) if frame.seq != 0 => {
            if LAST_SERVED.swap(200, Ordering::Relaxed) != 200 {
                log(&format!("capture served a picture ({}x{}, seq {})", frame.width, frame.height, frame.seq));
            }
            builder()
                .status(StatusCode::OK)
                .header("Content-Type", "application/octet-stream")
                .header("X-Width", frame.width.to_string())
                .header("X-Height", frame.height.to_string())
                .header("X-Seq", frame.seq.to_string())
                .body(frame.bgra.clone())
        }
        // No picture yet: 204 = "nothing here".
        _ => {
            if LAST_SERVED.swap(204, Ordering::Relaxed) != 204 {
                log("capture asked, no picture yet (204)");
            }
            builder().status(StatusCode::NO_CONTENT).body(Vec::new())
        }
    };
    // If building failed, send an empty answer.
    answer.unwrap_or_else(|_| Response::new(Vec::new()))
}

// Page -> Rust: glass on / off. The page sends false when the theme is not a glass one or the island hides.
#[tauri::command]
pub fn glass_set_enabled(app: AppHandle, on: bool) {
    set_enabled(&app, on);
}

// Page -> Rust: which rectangle to copy, in real dots measured from the window's top-left corner (x, y, width, height).
#[tauri::command]
pub fn glass_set_region(x: i32, y: i32, w: i32, h: i32) {
    // Store it (when the lock works).
    if let Ok(mut r) = REGION.lock() {
        // Nothing to do when it is the same as before.
        if *r == (x, y, w, h) {
            return;
        }
        *r = (x, y, w, h);
    }
    // A new rectangle needs a fresh picture.
    FORCE.store(true, Ordering::SeqCst);
    wake();
}

// Page -> Rust: the state text of the capture ("running", "idle", "error: ...").
#[tauri::command]
pub fn glass_status() -> String {
    status()
}

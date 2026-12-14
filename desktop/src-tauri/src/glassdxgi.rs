// glassdxgi.rs: the live picture of the desktop BEHIND the island, for the "Glass" island theme.
//
// How it works (same idea as Lucent's liquid glass, MIT, github.com/Ayoub-Yone/Lucent, src-tauri/src/graphics/dxgi_capture.rs):
//   1. Windows' "Desktop Duplication" (DXGI) gives us the screen as a picture. We copy only the rectangle of the island window.
//   2. The island window is marked "excluded from capture" (WDA_EXCLUDEFROMCAPTURE), so the picture shows what is BEHIND the island,
//      not the island itself.
//   3. The picture (raw BGRA bytes) is served to the page through the custom address glass://capture (see capture_response),
//      and the page is told "a new picture is ready" with the event "glass:frame". The page blurs and bends it in WebGL.
//
// It costs nothing while the theme is not Glass: the thread sleeps and no duplication exists.
// While Glass is on, frames are skipped when the pixels behind the island did not change (see read_region).
// Windows only. Needs Windows 10 version 2004 or newer for the capture exclusion.

use std::sync::atomic::{AtomicBool, AtomicI32, AtomicIsize, AtomicU64, Ordering};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

use tauri::http::{Response, StatusCode};
use tauri::{AppHandle, Emitter};
use windows::core::Interface;
use windows::Win32::Foundation::{HMODULE, HWND, RECT};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_UNKNOWN;
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D, D3D11_BOX, D3D11_CPU_ACCESS_READ,
    D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC,
    D3D11_USAGE_STAGING,
};
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_MODE_ROTATION_IDENTITY, DXGI_MODE_ROTATION_UNSPECIFIED, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIAdapter1, IDXGIFactory1, IDXGIOutput1, IDXGIOutputDuplication, IDXGIResource, DXGI_ERROR_WAIT_TIMEOUT,
    DXGI_OUTDUPL_FRAME_INFO, DXGI_OUTDUPL_MOVE_RECT, DXGI_OUTPUT_DESC,
};
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
    CAPTUREBLT, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ, ROP_CODE, SRCCOPY,
};
use windows::Win32::UI::WindowsAndMessaging::{GetWindowDisplayAffinity, GetWindowRect, IsWindowVisible, SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE, WINDOW_DISPLAY_AFFINITY};

/// The newest picture. `seq == 0` means "no picture yet".
struct Frame {
    seq: u64,
    width: u32,
    height: u32,
    /// Tightly packed BGRA rows: width * height * 4 bytes.
    bgra: Vec<u8>,
}

/// Glass theme on (the page switches it with the command glass_set_enabled).
static ENABLED: AtomicBool = AtomicBool::new(false);
/// The raw handle of the island window (0 = not known yet).
static WINDOW: AtomicIsize = AtomicIsize::new(0);
/// A fresh picture is needed even if nothing changed (just switched on, window moved or resized).
static FORCE: AtomicBool = AtomicBool::new(true);
/// Counts the pictures, so the page can tell a new one from an old one.
static SEQ: AtomicU64 = AtomicU64::new(0);
static LATEST: Mutex<Frame> = Mutex::new(Frame { seq: 0, width: 0, height: 0, bgra: Vec::new() });
/// A short text about the state, for the console / a future settings readout.
static STATUS: Mutex<String> = Mutex::new(String::new());
/// When the island was last excluded from capture (Windows applies that a moment later).
static EXCLUDED_AT: Mutex<Option<Instant>> = Mutex::new(None);
/// The last DXGI error code that was logged (0 = none), so a failing loop writes one line, not thousands.
static LAST_ERROR: AtomicI32 = AtomicI32::new(0);
/// What glass://capture answered last (0 = never, 200 or 204), so the log gets one line per change.
static LAST_SERVED: AtomicI32 = AtomicI32::new(0);
/// Parks the capture thread while there is nothing to do.
static WAKE: (Mutex<()>, Condvar) = (Mutex::new(()), Condvar::new());

/// At most this many pictures per second.
const MAX_FPS: u64 = 60;
/// After excluding the window, wait this long before taking a picture, so the island is not in it.
const EXCLUDE_SETTLE: Duration = Duration::from_millis(150);
/// How long a parked thread sleeps if nobody wakes it (every state change also wakes it).
const PARK_TIMEOUT: Duration = Duration::from_secs(5);
/// How long AcquireNextFrame waits for the desktop to change.
const ACQUIRE_TIMEOUT_MS: u32 = 250;
/// How many "empty" first pictures are skipped on a fresh duplication (see the note in the loop).
const EMPTY_FRAME_SKIPS: u32 = 3;

/// One line into %APPDATA%\Lyra\glass.log (diagnosis only; stops growing at 200 KB). Seconds are since the epoch.
fn log(text: &str) {
    use std::io::Write;
    // The same line twice in a row (a loop that keeps re-creating the duplication) is written once.
    static LAST_LINE: Mutex<String> = Mutex::new(String::new());
    if let Ok(mut last) = LAST_LINE.lock() {
        if *last == text {
            return;
        }
        *last = text.to_string();
    }
    let Some(dir) = std::env::var_os("APPDATA") else { return };
    let path = std::path::Path::new(&dir).join("Lyra").join("glass.log");
    if std::fs::metadata(&path).map(|m| m.len() > 200_000).unwrap_or(false) {
        return;
    }
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{secs} {text}");
    }
}

fn set_status(text: &str) {
    if let Ok(mut s) = STATUS.lock() {
        if *s != text {
            *s = text.to_string();
            log(&format!("status: {text}"));
        }
    }
}

fn wake() {
    let _guard = WAKE.0.lock();
    WAKE.1.notify_all();
}

/// Switch the live capture on or off. Called by the page when the theme changes or the island hides.
pub fn set_enabled(app: &AppHandle, enabled: bool) {
    if let Some(win) = crate::island::window(app) {
        if let Ok(hwnd) = win.hwnd() {
            WINDOW.store(hwnd.0 as isize, Ordering::SeqCst);
        }
    }
    let was = ENABLED.swap(enabled, Ordering::SeqCst);
    if was == enabled {
        return;
    }
    log(&format!("enabled = {enabled} (window handle {})", WINDOW.load(Ordering::SeqCst)));
    LAST_SERVED.store(0, Ordering::Relaxed);
    FORCE.store(true, Ordering::SeqCst);
    apply_affinity();
    if !enabled {
        // Leaving Glass: forget the picture and give its memory back.
        if let Ok(mut frame) = LATEST.lock() {
            frame.seq = 0;
            frame.bgra = Vec::new();
        }
    }
    wake();
}

/// The island is excluded from capture only while Glass is on (WDA_NONE otherwise, so recorders see it normally).
fn apply_affinity() {
    let raw = WINDOW.load(Ordering::SeqCst);
    if raw == 0 {
        return;
    }
    let wanted = if ENABLED.load(Ordering::SeqCst) { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE };
    if set_affinity(raw, wanted) && wanted == WDA_EXCLUDEFROMCAPTURE {
        if let Ok(mut at) = EXCLUDED_AT.lock() {
            *at = Some(Instant::now());
        }
    }
}

/// Set `wanted` on the window if it differs; true when it changed.
fn set_affinity(raw: isize, wanted: WINDOW_DISPLAY_AFFINITY) -> bool {
    let hwnd = HWND(raw as *mut core::ffi::c_void);
    unsafe {
        let mut current = 0u32;
        if GetWindowDisplayAffinity(hwnd, &mut current).is_ok() && current == wanted.0 {
            return false;
        }
        SetWindowDisplayAffinity(hwnd, wanted).is_ok()
    }
}

/// The island window's rectangle on the screen, in physical pixels (None while it is hidden or gone).
fn window_rect(raw: isize) -> Option<RECT> {
    if raw == 0 {
        return None;
    }
    let hwnd = HWND(raw as *mut core::ffi::c_void);
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() {
            return None;
        }
        let mut rect = RECT::default();
        GetWindowRect(hwnd, &mut rect).ok()?;
        Some(rect)
    }
}

pub fn status() -> String {
    STATUS.lock().map(|s| s.clone()).unwrap_or_default()
}

/// Wait time before trying again after `failures` failures in a row: 250 ms doubling up to 5 s.
fn backoff(failures: u32) -> Duration {
    Duration::from_millis((250u64 << failures.saturating_sub(1).min(5)).min(5_000))
}

fn contains_point(r: &RECT, x: i32, y: i32) -> bool {
    x >= r.left && x < r.right && y >= r.top && y < r.bottom
}

fn intersects(a: &RECT, b: &RECT) -> bool {
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

fn same_rect(a: &RECT, b: &RECT) -> bool {
    a.left == b.left && a.top == b.top && a.right == b.right && a.bottom == b.bottom
}

/// Every monitor (DXGI "output") under the centre of `target`, with the adapter that lists it.
///
/// More than one candidate is normal on a laptop with two GPUs (Intel + NVIDIA): depending on which GPU Windows gave this process,
/// the same screen can be listed under BOTH adapters, and only the one that really drives the screen can be duplicated
/// (the other answers DXGI_ERROR_UNSUPPORTED, 0x887A0004). So `Capture::create` tries them one after the other.
fn find_outputs(target: &RECT) -> Vec<(IDXGIAdapter1, IDXGIOutput1, DXGI_OUTPUT_DESC)> {
    let cx = (target.left + target.right) / 2;
    let cy = (target.top + target.bottom) / 2;
    let mut found = Vec::new();
    unsafe {
        let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else { return found };
        let mut a = 0;
        while let Ok(adapter) = factory.EnumAdapters1(a) {
            let mut o = 0;
            while let Ok(output) = adapter.EnumOutputs(o) {
                if let Ok(desc) = output.GetDesc() {
                    if desc.AttachedToDesktop.as_bool() && contains_point(&desc.DesktopCoordinates, cx, cy) {
                        if let Ok(output1) = output.cast::<IDXGIOutput1>() {
                            found.push((adapter.clone(), output1, desc));
                        }
                    }
                }
                o += 1;
            }
            a += 1;
        }
    }
    found
}

/// The adapter's name, for the log.
fn adapter_name(adapter: &IDXGIAdapter1) -> String {
    match unsafe { adapter.GetDesc1() } {
        Ok(d) => String::from_utf16_lossy(&d.Description).trim_end_matches('\0').to_string(),
        Err(_) => "?".to_string(),
    }
}

/// One running duplication of one monitor, with the graphics device it needs.
struct Capture {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    duplication: IDXGIOutputDuplication,
    /// The monitor's rectangle on the virtual desktop.
    desktop: RECT,
    /// One reused staging texture (the CPU-readable copy) and the size it has.
    staging: Option<(ID3D11Texture2D, u32, u32)>,
    /// Scratch space for the "what changed" lists.
    metadata: Vec<u8>,
}

impl Capture {
    fn create(target: &RECT) -> Result<Capture, String> {
        let candidates = find_outputs(target);
        if candidates.is_empty() {
            return Err("no monitor under the island".into());
        }
        let mut last_err = String::new();
        for (adapter, output, desc) in candidates {
            let name = adapter_name(&adapter);
            if desc.Rotation != DXGI_MODE_ROTATION_IDENTITY && desc.Rotation != DXGI_MODE_ROTATION_UNSPECIFIED {
                last_err = "rotated displays are not supported by Glass".into();
                continue;
            }
            match Capture::on_output(&adapter, &output, &desc) {
                Ok(capture) => {
                    log(&format!("duplication OK on adapter \"{name}\", output {:?}", desc.DesktopCoordinates));
                    return Ok(capture);
                }
                Err(err) => {
                    log(&format!("duplication failed on adapter \"{name}\", output {:?}: {err}", desc.DesktopCoordinates));
                    last_err = err;
                }
            }
        }
        Err(last_err)
    }

    fn on_output(adapter: &IDXGIAdapter1, output: &IDXGIOutput1, desc: &DXGI_OUTPUT_DESC) -> Result<Capture, String> {
        unsafe {
            let mut device: Option<ID3D11Device> = None;
            let mut context: Option<ID3D11DeviceContext> = None;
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
            let device = device.ok_or("no D3D11 device")?;
            let context = context.ok_or("no D3D11 context")?;
            let duplication = output.DuplicateOutput(&device).map_err(|e| format!("DuplicateOutput: {e}"))?;
            Ok(Capture { device, context, duplication, desktop: desc.DesktopCoordinates, staging: None, metadata: Vec::new() })
        }
    }

    /// `screen` clamped to this monitor, in monitor-relative coordinates (None if too small to matter).
    fn local_rect(&self, screen: &RECT) -> Option<RECT> {
        let left = screen.left.max(self.desktop.left) - self.desktop.left;
        let top = screen.top.max(self.desktop.top) - self.desktop.top;
        let right = screen.right.min(self.desktop.right) - self.desktop.left;
        let bottom = screen.bottom.min(self.desktop.bottom) - self.desktop.top;
        if right - left < 4 || bottom - top < 4 { None } else { Some(RECT { left, top, right, bottom }) }
    }

    /// True if anything that changed in this frame (a dirty or a moved rectangle) touches `local`.
    fn region_changed(&mut self, info: &DXGI_OUTDUPL_FRAME_INFO, local: &RECT) -> bool {
        let size = info.TotalMetadataBufferSize as usize;
        if size == 0 {
            return false;
        }
        if self.metadata.len() < size {
            self.metadata.resize(size, 0);
        }
        unsafe {
            let mut required = 0u32;
            if self.duplication.GetFrameMoveRects(size as u32, self.metadata.as_mut_ptr() as *mut DXGI_OUTDUPL_MOVE_RECT, &mut required).is_ok() {
                let count = required as usize / std::mem::size_of::<DXGI_OUTDUPL_MOVE_RECT>();
                let moves = std::slice::from_raw_parts(self.metadata.as_ptr() as *const DXGI_OUTDUPL_MOVE_RECT, count);
                if moves.iter().any(|m| intersects(&m.DestinationRect, local)) {
                    return true;
                }
            }
            let mut required = 0u32;
            if self.duplication.GetFrameDirtyRects(size as u32, self.metadata.as_mut_ptr() as *mut RECT, &mut required).is_ok() {
                let count = required as usize / std::mem::size_of::<RECT>();
                let dirty = std::slice::from_raw_parts(self.metadata.as_ptr() as *const RECT, count);
                return dirty.iter().any(|d| intersects(d, local));
            }
        }
        // The lists could not be read: refresh to be safe.
        true
    }

    /// The staging texture for a w x h region (re-made only when the size changes).
    fn staging_for(&mut self, w: u32, h: u32) -> Result<ID3D11Texture2D, String> {
        if let Some((tex, sw, sh)) = &self.staging {
            if *sw == w && *sh == h {
                return Ok(tex.clone());
            }
        }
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
        let mut tex: Option<ID3D11Texture2D> = None;
        unsafe { self.device.CreateTexture2D(&desc, None, Some(&mut tex)) }.map_err(|e| format!("CreateTexture2D: {e}"))?;
        let tex = tex.ok_or("no staging texture")?;
        self.staging = Some((tex.clone(), w, h));
        Ok(tex)
    }

    /// Copy the region into the shared picture. Returns the new number, or None when the pixels are identical to the
    /// picture already published.
    ///
    /// That identity check keeps Glass idle: when the island repaints itself, Windows still reports the island's rectangle as
    /// "changed" even though the island is excluded from the picture. Without the check every picture would make the page
    /// repaint, which makes Windows report a change, and so on forever.
    fn read_region(&mut self, frame_tex: &ID3D11Texture2D, local: &RECT) -> Result<Option<u64>, String> {
        let w = (local.right - local.left) as u32;
        let h = (local.bottom - local.top) as u32;
        let staging = self.staging_for(w, h)?;
        let region = D3D11_BOX { left: local.left as u32, top: local.top as u32, front: 0, right: local.right as u32, bottom: local.bottom as u32, back: 1 };
        unsafe {
            self.context.CopySubresourceRegion(&staging, 0, 0, 0, 0, frame_tex, 0, Some(&region));
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            self.context.Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped)).map_err(|e| format!("Map: {e}"))?;
            let row_bytes = w as usize * 4;
            let src = mapped.pData as *const u8;
            let row = |y: usize| std::slice::from_raw_parts(src.add(y * mapped.RowPitch as usize), row_bytes);
            let mut frame = match LATEST.lock() {
                Ok(f) => f,
                Err(_) => {
                    self.context.Unmap(&staging, 0);
                    return Err("picture lock poisoned".to_string());
                }
            };
            let same_size = frame.seq != 0 && frame.width == w && frame.height == h && frame.bgra.len() == row_bytes * h as usize;
            if same_size && frame.bgra.chunks_exact(row_bytes).enumerate().all(|(y, old)| old == row(y)) {
                self.context.Unmap(&staging, 0);
                return Ok(None);
            }
            // No new memory unless the size changed.
            frame.bgra.resize(row_bytes * h as usize, 0);
            for (y, out) in frame.bgra.chunks_exact_mut(row_bytes).enumerate() {
                out.copy_from_slice(row(y));
            }
            self.context.Unmap(&staging, 0);
            frame.width = w;
            frame.height = h;
            frame.seq = SEQ.fetch_add(1, Ordering::SeqCst) + 1;
            Ok(Some(frame.seq))
        }
    }
}

/// GDI fallback: pictures per second (it has no "what changed" list, so it polls).
const GDI_FPS: u64 = 20;

/// A reusable GDI bitmap the screen is copied into (the fallback when Desktop Duplication does not work, e.g. on laptops where
/// the process runs on the NVIDIA GPU while the Intel GPU drives the screen: DuplicateOutput answers DXGI_ERROR_UNSUPPORTED).
/// A window excluded with WDA_EXCLUDEFROMCAPTURE is left out of this copy too.
struct Gdi {
    dc: HDC,
    bmp: HBITMAP,
    bits: *mut u8,
    w: i32,
    h: i32,
}

impl Gdi {
    fn new(w: i32, h: i32) -> Option<Gdi> {
        unsafe {
            let screen = GetDC(None);
            let dc = CreateCompatibleDC(Some(screen));
            ReleaseDC(None, screen);
            if dc.is_invalid() {
                return None;
            }
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h, // top-down rows
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
            let Ok(bmp) = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0) else {
                let _ = DeleteDC(dc);
                return None;
            };
            if bits.is_null() {
                let _ = DeleteObject(HGDIOBJ(bmp.0));
                let _ = DeleteDC(dc);
                return None;
            }
            SelectObject(dc, HGDIOBJ(bmp.0));
            Some(Gdi { dc, bmp, bits: bits as *mut u8, w, h })
        }
    }

    /// Copy the screen rectangle at (x, y) into the bitmap.
    fn grab(&self, x: i32, y: i32) -> bool {
        unsafe {
            let screen = GetDC(None);
            let ok = BitBlt(self.dc, 0, 0, self.w, self.h, Some(screen), x, y, ROP_CODE(SRCCOPY.0 | CAPTUREBLT.0)).is_ok();
            ReleaseDC(None, screen);
            ok
        }
    }

    fn bytes(&self) -> &[u8] {
        unsafe { std::slice::from_raw_parts(self.bits, self.w as usize * self.h as usize * 4) }
    }
}

impl Drop for Gdi {
    fn drop(&mut self) {
        unsafe {
            let _ = DeleteObject(HGDIOBJ(self.bmp.0));
            let _ = DeleteDC(self.dc);
        }
    }
}

/// One step of the GDI fallback: take a picture of the island's rectangle, publish it when it differs from the last one.
fn gdi_step(app: &AppHandle, rect: &RECT, gdi: &mut Option<Gdi>, last_region: &mut Option<RECT>) {
    let started = Instant::now();
    let (w, h) = (rect.right - rect.left, rect.bottom - rect.top);
    if w < 4 || h < 4 {
        std::thread::sleep(Duration::from_millis(200));
        return;
    }
    let forced = FORCE.load(Ordering::SeqCst) || last_region.map_or(true, |r| !same_rect(&r, rect));
    // Give Windows time to apply a fresh exclusion before taking the picture, so the island is not in it.
    if forced && EXCLUDED_AT.lock().ok().and_then(|at| *at).is_some_and(|at| at.elapsed() < EXCLUDE_SETTLE) {
        std::thread::sleep(Duration::from_millis(30));
        return;
    }
    if gdi.as_ref().map_or(true, |g| g.w != w || g.h != h) {
        *gdi = Gdi::new(w, h);
    }
    let Some(g) = gdi.as_ref() else {
        set_status("error: GDI bitmap could not be created");
        std::thread::sleep(Duration::from_millis(500));
        return;
    };
    if !g.grab(rect.left, rect.top) {
        set_status("error: GDI BitBlt failed");
        std::thread::sleep(Duration::from_millis(300));
        return;
    }
    *last_region = Some(*rect);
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
    if forced {
        FORCE.store(false, Ordering::SeqCst);
    }
    if let Some(seq) = seq {
        if seq <= 3 {
            log(&format!("GDI picture {seq}: {w}x{h}"));
        }
        let _ = app.emit_to(crate::island::WINDOW_LABEL, "glass:frame", seq);
    }
    let budget = Duration::from_millis(1000 / GDI_FPS);
    let spent = started.elapsed();
    if spent < budget {
        std::thread::sleep(budget - spent);
    }
}

/// Start the capture thread. It lives as long as the app and sleeps while Glass is off.
pub fn start(app: AppHandle) {
    std::thread::Builder::new()
        .name("lyra-glass".into())
        .spawn(move || {
            let mut capture: Option<Capture> = None;
            // The region the last picture was taken from (to notice the window moving or resizing).
            let mut last_region: Option<RECT> = None;
            let mut failures = 0u32;
            // How many empty first pictures were skipped since the duplication was made.
            let mut empty_skips = 0u32;
            // Desktop Duplication does not work on this PC (see gdi_step): take the pictures with GDI instead.
            let mut use_gdi = false;
            let mut gdi: Option<Gdi> = None;
            loop {
                if !ENABLED.load(Ordering::SeqCst) {
                    // Off: release the duplication and the device, then sleep until woken.
                    capture = None;
                    gdi = None;
                    use_gdi = false;
                    last_region = None;
                    empty_skips = 0;
                    set_status("idle");
                    let guard = WAKE.0.lock().unwrap();
                    if !ENABLED.load(Ordering::SeqCst) {
                        let _ = WAKE.1.wait_timeout(guard, PARK_TIMEOUT);
                    }
                    continue;
                }
                // Keep the capture exclusion in place (a window style change can drop it).
                apply_affinity();
                let Some(rect) = window_rect(WINDOW.load(Ordering::SeqCst)) else {
                    std::thread::sleep(Duration::from_millis(200));
                    continue;
                };

                // (Re)make the duplication when missing, or when the window moved to another monitor.
                if use_gdi {
                    gdi_step(&app, &rect, &mut gdi, &mut last_region);
                    continue;
                }
                let stale = capture.as_ref().is_some_and(|c| !contains_point(&c.desktop, (rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2));
                if capture.is_none() || stale {
                    match Capture::create(&rect) {
                        Ok(c) => {
                            capture = Some(c);
                            FORCE.store(true, Ordering::SeqCst);
                            // empty_skips is NOT reset here: on a still desktop every new duplication starts with an empty first
                            // frame, so resetting it made the skip loop run forever (no picture ever, a fully clear island).
                            set_status("running");
                        }
                        Err(err) => {
                            // Desktop Duplication is not available here (e.g. 0x887A0004 on an Intel + NVIDIA laptop): GDI instead.
                            log(&format!("falling back to GDI screen copies: {err}"));
                            set_status("running (GDI fallback)");
                            capture = None;
                            use_gdi = true;
                            FORCE.store(true, Ordering::SeqCst);
                            continue;
                        }
                    }
                }
                let Some(cap) = capture.as_mut() else { continue };
                let Some(local) = cap.local_rect(&rect) else {
                    std::thread::sleep(Duration::from_millis(200));
                    continue;
                };

                // A picture is owed when asked for, and when the window moved or changed size.
                let forced = FORCE.load(Ordering::SeqCst) || last_region.map_or(true, |r| !same_rect(&r, &local));
                // Give Windows time to apply a fresh exclusion before taking the picture.
                if forced {
                    let settling = EXCLUDED_AT.lock().ok().and_then(|at| *at).is_some_and(|at| at.elapsed() < EXCLUDE_SETTLE);
                    if settling {
                        std::thread::sleep(Duration::from_millis(30));
                        continue;
                    }
                }

                let started = Instant::now();
                let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
                let mut resource: Option<IDXGIResource> = None;
                let timeout = if forced { 200 } else { ACQUIRE_TIMEOUT_MS };
                match unsafe { cap.duplication.AcquireNextFrame(timeout, &mut info, &mut resource) } {
                    Ok(()) => failures = 0,
                    Err(err) if err.code() == DXGI_ERROR_WAIT_TIMEOUT => {
                        // Still desktop. When a picture is owed, a NEW duplication always hands over the whole current image
                        // on its first frame, so start over instead of waiting for a change that may never come.
                        if forced {
                            capture = None;
                            std::thread::sleep(Duration::from_millis(50));
                        }
                        continue;
                    }
                    Err(err) => {
                        // Access lost (display mode change, lock screen, UAC) or similar: release at once, retry after a pause.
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
                // The very first frame of a new duplication can be an EMPTY (black) surface with LastPresentTime 0 (measured on this
                // PC in 2026-12, the old Glass showed a black pane because of it). Skip up to EMPTY_FRAME_SKIPS of them, then accept.
                let empty_first = forced && !presented && empty_skips < EMPTY_FRAME_SKIPS;
                if empty_first {
                    empty_skips += 1;
                    log(&format!("skipped an empty first frame ({empty_skips}/{EMPTY_FRAME_SKIPS}) acc={} present={}", info.AccumulatedFrames, info.LastPresentTime));
                }
                let texture = resource.as_ref().and_then(|r| r.cast::<ID3D11Texture2D>().ok());
                if let (Some(texture), false) = (texture.as_ref(), empty_first) {
                    let watch = last_region.unwrap_or(local);
                    if forced || (presented && cap.region_changed(&info, &watch)) {
                        match cap.read_region(texture, &local) {
                            Ok(seq) => {
                                last_region = Some(local);
                                empty_skips = 0;
                                if forced {
                                    FORCE.store(false, Ordering::SeqCst);
                                }
                                if let Some(seq) = seq {
                                    if seq <= 3 {
                                        log(&format!("picture {seq}: {}x{} presented={presented} forced={forced}", local.right - local.left, local.bottom - local.top));
                                    }
                                    let _ = app.emit_to(crate::island::WINDOW_LABEL, "glass:frame", seq);
                                }
                            }
                            Err(err) => set_status(&format!("error: {err}")),
                        }
                    }
                }
                drop(texture);
                drop(resource);
                unsafe {
                    let _ = cap.duplication.ReleaseFrame();
                }
                // Cap the loop: changes elsewhere on the screen (a video, scrolling) would wake this thread at the refresh rate.
                let budget = Duration::from_millis(1000 / MAX_FPS);
                let spent = started.elapsed();
                if spent < budget {
                    std::thread::sleep(budget - spent);
                }
            }
        })
        .expect("spawn the glass capture thread");
}

/// The answer to glass://capture: raw BGRA bytes, with the size in the headers. 204 (no content) while there is no picture.
pub fn capture_response() -> Response<Vec<u8>> {
    let builder = || {
        Response::builder()
            .header("Access-Control-Allow-Origin", "*")
            .header("Access-Control-Expose-Headers", "X-Width, X-Height, X-Seq")
            .header("Cache-Control", "no-store")
    };
    let answer = match LATEST.lock() {
        Ok(frame) if frame.seq != 0 => {
            if LAST_SERVED.swap(200, Ordering::Relaxed) != 200 {
                log(&format!("glass://capture served a picture ({}x{}, seq {})", frame.width, frame.height, frame.seq));
            }
            builder()
                .status(StatusCode::OK)
                .header("Content-Type", "application/octet-stream")
                .header("X-Width", frame.width.to_string())
                .header("X-Height", frame.height.to_string())
                .header("X-Seq", frame.seq.to_string())
                .body(frame.bgra.clone())
        }
        _ => {
            if LAST_SERVED.swap(204, Ordering::Relaxed) != 204 {
                log("glass://capture asked, no picture yet (204)");
            }
            builder().status(StatusCode::NO_CONTENT).body(Vec::new())
        }
    };
    answer.unwrap_or_else(|_| Response::new(Vec::new()))
}

/// Page -> Rust: Glass on / off. The page sends false when the theme is another one or the island is hidden.
#[tauri::command]
pub fn glass_set_enabled(app: AppHandle, on: bool) {
    set_enabled(&app, on);
}

/// Page -> Rust: the state text of the capture ("running", "idle", "error: ...").
#[tauri::command]
pub fn glass_status() -> String {
    status()
}

/// Page -> Rust: the island window changed place or size, so the next picture must be a fresh one.
#[tauri::command]
pub fn glass_refresh() {
    FORCE.store(true, Ordering::SeqCst);
    wake();
}

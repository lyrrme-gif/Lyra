// Glass capture (GLASS-PORT): a live picture of the desktop BEHIND the island, for the Glass look.
//
// The island window is transparent, so the page cannot bend what is behind it (CSS only sees pixels inside the page). Same trick as
// the test app D:\Projects\glass-test (Electron): the island window is EXCLUDED from screen capture, the screen region under it is
// copied about 30 times a second and painted as a canvas BEHIND the glass component, so liquid-glass-react has a real picture to
// refract. Because the island is excluded the copy never contains the island itself (no feedback loop).
//
// Two commands, both used only while the Glass theme is on:
//   glass_exclude(on)            -> SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE) on the island window (Windows 10 2004+).
//   glass_frame(x, y, w, h)      -> the screen pixels under that rectangle (window client px, physical) as raw bytes:
//                                   [w: u32 LE][h: u32 LE][w*h*4 bytes RGBA, alpha 255]. Empty bytes = capture failed.
// Side effect while Glass is on: screenshots / screen recordings made by OTHER programs do not show the island.

use tauri::ipc::Response;
use tauri::AppHandle;

#[cfg(windows)]
mod imp {
    use ::windows::Win32::Foundation::{HWND, POINT};
    use ::windows::Win32::Graphics::Gdi::{
        BitBlt, ClientToScreen, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, GetDC, ReleaseDC, SelectObject,
        BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, HDC, HGDIOBJ, ROP_CODE, SRCCOPY,
    };
    use ::windows::Win32::UI::WindowsAndMessaging::{SetWindowDisplayAffinity, WINDOW_DISPLAY_AFFINITY};
    use std::sync::Mutex;

    /// WDA_EXCLUDEFROMCAPTURE (0x11): the window is drawn on screen but left out of every capture (Windows 10 2004+).
    const WDA_EXCLUDEFROMCAPTURE: WINDOW_DISPLAY_AFFINITY = WINDOW_DISPLAY_AFFINITY(0x11);
    const WDA_NONE: WINDOW_DISPLAY_AFFINITY = WINDOW_DISPLAY_AFFINITY(0);

    /// One reusable memory DC + DIB section (GLASS-PORT-2): creating a bitmap and converting it with GetDIBits for every frame was most
    /// of the cost. The BitBlt now writes straight into `bits`; the cache is rebuilt only when the size changes.
    struct Cache { w: i32, h: i32, dc: isize, bmp: isize, old: isize, bits: usize }
    static CACHE: Mutex<Option<Cache>> = Mutex::new(None);

    fn free(c: Cache) {
        unsafe {
            let dc = HDC(c.dc as *mut _);
            SelectObject(dc, HGDIOBJ(c.old as *mut _));
            let _ = DeleteObject(HGDIOBJ(c.bmp as *mut _));
            let _ = DeleteDC(dc);
        }
    }

    fn make(screen_dc: HDC, w: i32, h: i32) -> Option<Cache> {
        unsafe {
            let dc = CreateCompatibleDC(Some(screen_dc));
            if dc.is_invalid() {
                return None;
            }
            let mut bi = BITMAPINFO::default();
            bi.bmiHeader = BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h, // negative = top-down rows
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            };
            let mut bits: *mut std::ffi::c_void = std::ptr::null_mut();
            let bmp = match CreateDIBSection(Some(screen_dc), &bi, DIB_RGB_COLORS, &mut bits, None, 0) {
                Ok(b) => b,
                Err(_) => {
                    let _ = DeleteDC(dc);
                    return None;
                }
            };
            if bits.is_null() {
                let _ = DeleteObject(bmp.into());
                let _ = DeleteDC(dc);
                return None;
            }
            let old = SelectObject(dc, bmp.into());
            Some(Cache { w, h, dc: dc.0 as isize, bmp: bmp.0 as isize, old: old.0 as isize, bits: bits as usize })
        }
    }

    /// Free the cached bitmap (Glass left).
    pub fn release() {
        super::dd::release();
        if let Ok(mut g) = CACHE.lock() {
            if let Some(c) = g.take() {
                free(c);
            }
        }
    }

    pub fn exclude(handle: isize, on: bool) -> bool {
        if !on {
            release();
        }
        let hwnd = HWND(handle as *mut _);
        unsafe { SetWindowDisplayAffinity(hwnd, if on { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE }).is_ok() }
    }

    /// Copy the screen rectangle that lies under the window's client rectangle (x, y, w, h in physical px of the client area).
    /// `layered` = also copy layered windows (CAPTUREBLT): more complete but slower.
    pub fn capture_with(handle: isize, x: i32, y: i32, w: i32, h: i32, layered: bool) -> Option<Vec<u8>> {
        let hwnd = HWND(handle as *mut _);
        unsafe {
            let mut origin = POINT { x: 0, y: 0 };
            if !ClientToScreen(hwnd, &mut origin).as_bool() {
                return None;
            }
            let screen_dc = GetDC(None);
            if screen_dc.is_invalid() {
                return None;
            }
            let rop = if layered { ROP_CODE(SRCCOPY.0 | CAPTUREBLT.0) } else { SRCCOPY };
            let result = (|| {
                let mut guard = CACHE.lock().ok()?;
                if guard.as_ref().map_or(true, |c| c.w != w || c.h != h) {
                    if let Some(old) = guard.take() {
                        free(old);
                    }
                    *guard = make(screen_dc, w, h);
                }
                let c = guard.as_ref()?;
                BitBlt(HDC(c.dc as *mut _), 0, 0, w, h, Some(screen_dc), origin.x + x, origin.y + y, rop).ok()?;
                let _ = GdiFlush();
                let n = (w as usize) * (h as usize) * 4;
                let src = std::slice::from_raw_parts(c.bits as *const u8, n);
                let mut buf = Vec::with_capacity(8 + n);
                buf.extend_from_slice(&(w as u32).to_le_bytes());
                buf.extend_from_slice(&(h as u32).to_le_bytes());
                buf.extend_from_slice(src);
                // GDI gives BGRA with alpha 0: swap to RGBA and make it opaque.
                for px in buf[8..].chunks_exact_mut(4) {
                    px.swap(0, 2);
                    px[3] = 255;
                }
                Some(buf)
            })();
            ReleaseDC(None, screen_dc);
            result
        }
    }

    pub fn capture(handle: isize, x: i32, y: i32, w: i32, h: i32) -> Option<Vec<u8>> {
        if let Some(o) = client_origin(handle) {
            if let Some(b) = super::dd::capture(o.x + x, o.y + y, w, h) {
                return Some(b);
            }
        }
        capture_with(handle, x, y, w, h, LAYERED) // fallback
    }

    pub fn client_origin(handle: isize) -> Option<POINT> {
        let mut o = POINT { x: 0, y: 0 };
        unsafe { ClientToScreen(HWND(handle as *mut _), &mut o).as_bool().then_some(o) }
    }

    /// GDI fallback only: CAPTUREBLT costs nothing extra (glass_capture_speed: 16.6 ms either way), so layered windows are included.
    const LAYERED: bool = true;
}
/// DXGI Desktop Duplication (GLASS-PORT-2): the screen copy stays on the GPU. The GDI BitBlt measured ~70 ms for a 900x500 frame on
/// this hybrid-GPU laptop (about 14 fps); duplication hands over every new desktop frame at the screen's refresh rate and the region is
/// read back from one small staging texture. The newest frame is kept in `last`, so a call between two desktop changes still answers
/// at once. Windows with WDA_EXCLUDEFROMCAPTURE (the island) are left out of duplication too. Anything unusual (HDR format, access lost,
/// no frame yet) returns None and the caller falls back to the GDI copy.
#[cfg(windows)]
mod dd {
    use ::windows::core::Interface;
    use ::windows::Win32::Foundation::{HMODULE, RECT};
    use ::windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_UNKNOWN;
    use ::windows::Win32::Graphics::Direct3D11::*;
    use ::windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
    use ::windows::Win32::Graphics::Dxgi::*;
    use std::sync::Mutex;

    struct Dup {
        ctx: ID3D11DeviceContext,
        device: ID3D11Device,
        dup: IDXGIOutputDuplication,
        rect: RECT,             // desktop coordinates of the duplicated output
        last: ID3D11Texture2D,  // newest full desktop frame, on the GPU
        have: bool,
        staging: Option<(ID3D11Texture2D, i32, i32)>,
    }
    // Only ever used behind the STATE mutex (the immediate context is not free-threaded).
    unsafe impl Send for Dup {}
    static STATE: Mutex<Option<Dup>> = Mutex::new(None);

    unsafe fn init(px: i32, py: i32) -> Option<Dup> {
        let factory: IDXGIFactory1 = CreateDXGIFactory1().ok()?;
        let mut ai = 0;
        while let Ok(adapter) = factory.EnumAdapters1(ai) {
            ai += 1;
            let mut oi = 0;
            while let Ok(output) = adapter.EnumOutputs(oi) {
                oi += 1;
                let Ok(desc) = output.GetDesc() else { continue };
                let r = desc.DesktopCoordinates;
                if px < r.left || px >= r.right || py < r.top || py >= r.bottom {
                    continue;
                }
                // The device must live on the adapter that owns this output.
                let base: IDXGIAdapter = adapter.cast().ok()?;
                let mut device: Option<ID3D11Device> = None;
                let mut ctx: Option<ID3D11DeviceContext> = None;
                D3D11CreateDevice(
                    &base,
                    D3D_DRIVER_TYPE_UNKNOWN,
                    HMODULE::default(),
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                    None,
                    D3D11_SDK_VERSION,
                    Some(&mut device),
                    None,
                    Some(&mut ctx),
                )
                .ok()?;
                let (device, ctx) = (device?, ctx?);
                let out1: IDXGIOutput1 = output.cast().ok()?;
                let dup = out1.DuplicateOutput(&device).ok()?;
                let dd = dup.GetDesc();
                if dd.ModeDesc.Format != DXGI_FORMAT_B8G8R8A8_UNORM {
                    return None; // HDR / other format: let the GDI copy handle it
                }
                let td = D3D11_TEXTURE2D_DESC {
                    Width: dd.ModeDesc.Width,
                    Height: dd.ModeDesc.Height,
                    MipLevels: 1,
                    ArraySize: 1,
                    Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                    SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
                    Usage: D3D11_USAGE_DEFAULT,
                    ..Default::default()
                };
                let mut last: Option<ID3D11Texture2D> = None;
                device.CreateTexture2D(&td, None, Some(&mut last)).ok()?;
                return Some(Dup { ctx, device, dup, rect: r, last: last?, have: false, staging: None });
            }
        }
        None
    }

    pub fn release() {
        if let Ok(mut g) = STATE.lock() {
            *g = None;
        }
    }

    /// The screen rectangle (sx, sy = desktop coordinates, w x h physical px) as [w u32][h u32][RGBA]; None = use the GDI copy.
    pub fn capture(sx: i32, sy: i32, w: i32, h: i32) -> Option<Vec<u8>> {
        unsafe {
            let mut g = STATE.lock().ok()?;
            if g.as_ref().map_or(true, |d| sx < d.rect.left || sx >= d.rect.right || sy < d.rect.top || sy >= d.rect.bottom) {
                *g = init(sx, sy);
            }
            let mut lost = false;
            let out = (|| {
                let d = g.as_mut()?;
                // 1. take the newest desktop frame if there is one (wait a little only for the very first)
                let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
                let mut res: Option<IDXGIResource> = None;
                match d.dup.AcquireNextFrame(if d.have { 0 } else { 200 }, &mut info, &mut res) {
                    Ok(()) => {
                        if let Some(r) = res {
                            if let Ok(tex) = r.cast::<ID3D11Texture2D>() {
                                d.ctx.CopyResource(&d.last, &tex);
                                d.have = true;
                            }
                        }
                        let _ = d.dup.ReleaseFrame();
                    }
                    Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => {}
                    Err(_) => {
                        lost = true; // access lost (mode change, secure desktop ...): rebuild on the next call
                        return None;
                    }
                }
                if !d.have {
                    return None;
                }
                // 2. region of the newest frame -> staging texture (clamped to the output)
                let (tw, th) = (d.rect.right - d.rect.left, d.rect.bottom - d.rect.top);
                let (rx, ry) = (sx - d.rect.left, sy - d.rect.top);
                let (x0, y0, x1, y1) = (rx.max(0), ry.max(0), (rx + w).min(tw), (ry + h).min(th));
                if x1 <= x0 || y1 <= y0 {
                    return None;
                }
                if d.staging.as_ref().map_or(true, |s| s.1 != w || s.2 != h) {
                    let sd = D3D11_TEXTURE2D_DESC {
                        Width: w as u32,
                        Height: h as u32,
                        MipLevels: 1,
                        ArraySize: 1,
                        Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
                        Usage: D3D11_USAGE_STAGING,
                        CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                        ..Default::default()
                    };
                    let mut t: Option<ID3D11Texture2D> = None;
                    d.device.CreateTexture2D(&sd, None, Some(&mut t)).ok()?;
                    d.staging = Some((t?, w, h));
                }
                let st = d.staging.as_ref()?.0.clone();
                let bx = D3D11_BOX { left: x0 as u32, top: y0 as u32, front: 0, right: x1 as u32, bottom: y1 as u32, back: 1 };
                d.ctx.CopySubresourceRegion(&st, 0, (x0 - rx) as u32, (y0 - ry) as u32, 0, &d.last, 0, Some(&bx));
                // 3. read back, BGRA -> RGBA
                let mut m = D3D11_MAPPED_SUBRESOURCE::default();
                d.ctx.Map(&st, 0, D3D11_MAP_READ, 0, Some(&mut m)).ok()?;
                let (wu, hu) = (w as usize, h as usize);
                let mut buf = vec![0u8; 8 + wu * hu * 4];
                buf[0..4].copy_from_slice(&(w as u32).to_le_bytes());
                buf[4..8].copy_from_slice(&(h as u32).to_le_bytes());
                // BGRA (0xAARRGGBB as a little-endian u32) -> RGBA bytes, one 32-bit word per pixel
                for row in 0..hu {
                    let s = (m.pData as *const u8).add(row * m.RowPitch as usize) as *const u32;
                    let d = buf.as_mut_ptr().add(8 + row * wu * 4) as *mut u32;
                    for i in 0..wu {
                        let v = s.add(i).read_unaligned();
                        d.add(i).write_unaligned(0xFF00_0000 | (v & 0xFF00) | ((v & 0xFF) << 16) | ((v >> 16) & 0xFF));
                    }
                }
                d.ctx.Unmap(&st, 0);
                Some(buf)
            })();
            if lost {
                *g = None;
            }
            out
        }
    }
}
#[cfg(not(windows))]
mod imp {
    pub fn exclude(_handle: isize, _on: bool) -> bool { false }
    pub fn capture(_handle: isize, _x: i32, _y: i32, _w: i32, _h: i32) -> Option<Vec<u8>> { None }
}

fn island_handle(app: &AppHandle) -> Option<isize> {
    let win = crate::island::window(app)?;
    crate::platform::window_handle(&win)
}

/// Glass theme on / off: leave the island window out of screen capture (on) or back in (off).
#[tauri::command]
pub fn glass_exclude(app: AppHandle, on: bool) -> bool {
    match island_handle(&app) {
        Some(h) => imp::exclude(h, on),
        None => false,
    }
}

/// The desktop pixels under a rectangle of the island window (window client px, physical). Async on purpose: the copy takes a few
/// milliseconds and must not run on the UI thread that drives the webview.
#[tauri::command]
pub async fn glass_frame(app: AppHandle, x: i32, y: i32, w: i32, h: i32) -> Response {
    let w = w.clamp(1, 4096);
    let h = h.clamp(1, 4096);
    let bytes = island_handle(&app).and_then(|handle| imp::capture(handle, x, y, w, h)).unwrap_or_default();
    Response::new(bytes)
}

#[cfg(all(test, windows))]
mod bench_tests {
    /// Speed of one screen copy (GLASS-PORT-2). Run: cargo test glass_capture_speed -- --nocapture
    #[test]
    fn glass_capture_speed() {
        use ::windows::Win32::UI::WindowsAndMessaging::GetDesktopWindow;
        let h = unsafe { GetDesktopWindow() }.0 as isize;
        let n = 60;
        let _ = super::dd::capture(100, 100, 900, 500);
        let t = std::time::Instant::now();
        let mut ok = 0;
        for _ in 0..n {
            if super::dd::capture(100, 100, 900, 500).is_some() { ok += 1; }
        }
        eprintln!("GLASS_BENCH 900x500 DXGI: {ok}/{n} ok, {:.2} ms per frame", t.elapsed().as_secs_f64() * 1000.0 / n as f64);
        for layered in [false, true] {
            let _ = super::imp::capture_with(h, 100, 100, 900, 500, layered); // warm-up
            let t = std::time::Instant::now();
            let mut ok = 0;
            for _ in 0..n {
                if super::imp::capture_with(h, 100, 100, 900, 500, layered).is_some() { ok += 1; }
            }
            let ms = t.elapsed().as_secs_f64() * 1000.0 / n as f64;
            eprintln!("GLASS_BENCH 900x500 layered={layered}: {ok}/{n} ok, {ms:.2} ms per frame");
            assert!(ok > 0);
        }
    }
}
// Glass blur: the real blur of the desktop behind the island.
//
// The island window is transparent, so CSS `backdrop-filter` can only blur what is inside the page (nothing). The desktop is
// blurred by Windows: an accent policy (Windows 10 / 11, the same mechanism as Acrylic) on the island window, clipped to the
// island shapes with a window region, so the blur only shows where the island is. The shapes are the rounded rects the UI
// already reports for click-through (island, dock, side islands), so the blur follows the animation.
//
// The old call (DwmEnableBlurBehindWindow) is deprecated and draws nothing on Windows 11 for this kind of window.
// Only on while the Glass look is active (`set_glass_blur`); otherwise nothing is blurred and this costs nothing.
//
// Functions used by name at run time (no new crate): SetWindowCompositionAttribute (user32, undocumented but present on
// Windows 10 1607+ and 11), gdi32 region calls, SetWindowRgn.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

use tauri::AppHandle;

use crate::island::IslandRect;

static ON: AtomicBool = AtomicBool::new(false);
/// What Windows was last given, in physical px: skip the calls when the shapes did not move (a spring tail repeats the same numbers).
static LAST: Mutex<Option<Vec<[i32; 5]>>> = Mutex::new(None);
static HANDLE: OnceLock<isize> = OnceLock::new();

/// Glass fill from the design (rgba 130,170,255 at about 3 %): ABGR byte order, as the accent policy wants it.
#[cfg(windows)]
const GLASS_TINT: u32 = 0x08FF_AA82;
/// ACCENT_ENABLE_ACRYLICBLURBEHIND / ACCENT_DISABLED (undocumented values of the accent policy).
#[cfg(windows)]
const ACCENT_ACRYLIC: u32 = 4;
#[cfg(windows)]
const ACCENT_DISABLED: u32 = 0;
/// WCA_ACCENT_POLICY: the attribute of SetWindowCompositionAttribute that carries an accent policy.
#[cfg(windows)]
const WCA_ACCENT_POLICY: u32 = 19;
/// CombineRgn mode RGN_OR.
#[cfg(windows)]
const RGN_OR: i32 = 2;
/// OFF: the accent blur covers the WHOLE island window (a rectangle), SetWindowRgn does not clip it (seen 2026-12-06 on
/// Windows 11 25H2). Kept so it can be retried; with it off the Glass look is the clear fill only.
#[cfg(windows)]
const ACCENT_BLUR_ENABLED: bool = false;

fn handle(app: &AppHandle) -> Option<isize> {
    if let Some(h) = HANDLE.get() {
        return Some(*h);
    }
    let win = crate::island::window(app)?;
    let h = crate::platform::window_handle(&win)?;
    let _ = HANDLE.set(h);
    Some(h)
}

/// Turn the glass blur on or off. `shapes` = the current island shapes (window-logical px), applied at once when turning on.
pub fn set_enabled(app: &AppHandle, on: bool, shapes: &[IslandRect]) {
    ON.store(on, Ordering::Relaxed);
    *LAST.lock().unwrap() = None;   // force a fresh call
    if on {
        apply(app, shapes);
    } else if let Some(h) = handle(app) {
        native(h, &[], false);
    }
}

/// Re-shape the blur to the island shapes. Called from `set_island_rect` (on every change of the shapes). No-op while Glass is off.
pub fn apply(app: &AppHandle, shapes: &[IslandRect]) {
    if !ON.load(Ordering::Relaxed) {
        return;
    }
    let Some(h) = handle(app) else { return };
    let scale = crate::platform::native_box(h).map(|b| b.scale).unwrap_or(1.0);
    let mut rects: Vec<[i32; 5]> = Vec::with_capacity(shapes.len());
    for s in shapes {
        if s.w < 2.0 || s.h < 2.0 {
            continue;
        }
        let r = s.r.clamp(0.0, s.h / 2.0).min(s.w / 2.0);
        // A shape glued to the top of the screen has square top corners: stretch the rounded rect upwards, the part above the
        // window is clipped, so the top edge stays straight.
        let (y, hgt) = if s.y <= 0.5 { (s.y - r, s.h + r) } else { (s.y, s.h) };
        rects.push([
            (s.x * scale).round() as i32,
            (y * scale).round() as i32,
            ((s.x + s.w) * scale).round() as i32,
            ((y + hgt) * scale).round() as i32,
            (r * scale).round() as i32,
        ]);
    }
    {
        let mut last = LAST.lock().unwrap();
        if last.as_ref() == Some(&rects) {
            return;
        }
        *last = Some(rects.clone());
    }
    native(h, &rects, true);
}

#[cfg(windows)]
use std::ffi::c_void;

#[cfg(windows)]
#[link(name = "gdi32")]
extern "system" {
    fn CreateRectRgn(left: i32, top: i32, right: i32, bottom: i32) -> *mut c_void;
    fn CreateRoundRectRgn(left: i32, top: i32, right: i32, bottom: i32, ellipse_w: i32, ellipse_h: i32) -> *mut c_void;
    fn CombineRgn(dest: *mut c_void, src1: *mut c_void, src2: *mut c_void, mode: i32) -> i32;
    fn DeleteObject(obj: *mut c_void) -> i32;
}

#[cfg(windows)]
#[link(name = "user32")]
extern "system" {
    /// Window region: the window (and its blur) is shown only inside it. The window takes ownership of the region.
    fn SetWindowRgn(hwnd: *mut c_void, rgn: *mut c_void, redraw: i32) -> i32;
}

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn LoadLibraryA(name: *const u8) -> *mut c_void;
    fn GetProcAddress(module: *mut c_void, name: *const u8) -> *mut c_void;
}

#[cfg(windows)]
#[repr(C)]
struct AccentPolicy {
    state: u32,
    flags: u32,
    gradient: u32,
    anim_id: u32,
}

#[cfg(windows)]
#[repr(C)]
struct CompAttrData {
    attrib: u32,
    data: *mut c_void,
    size: usize,
}

#[cfg(windows)]
type SetCompAttr = unsafe extern "system" fn(*mut c_void, *mut CompAttrData) -> i32;

/// SetWindowCompositionAttribute, looked up once by name (it is not in the import library).
#[cfg(windows)]
fn comp_attr_fn() -> Option<SetCompAttr> {
    static ADDR: OnceLock<usize> = OnceLock::new();
    let addr = *ADDR.get_or_init(|| unsafe {
        let user32 = LoadLibraryA(b"user32.dll\0".as_ptr());
        if user32.is_null() {
            return 0;
        }
        GetProcAddress(user32, b"SetWindowCompositionAttribute\0".as_ptr()) as usize
    });
    if addr == 0 {
        None
    } else {
        Some(unsafe { std::mem::transmute::<usize, SetCompAttr>(addr) })
    }
}

#[cfg(windows)]
unsafe fn set_accent(hwnd: *mut c_void, state: u32, tint: u32) {
    let Some(f) = comp_attr_fn() else { return };
    let mut policy = AccentPolicy { state, flags: 0, gradient: tint, anim_id: 0 };
    let mut data = CompAttrData {
        attrib: WCA_ACCENT_POLICY,
        data: &mut policy as *mut AccentPolicy as *mut c_void,
        size: std::mem::size_of::<AccentPolicy>(),
    };
    f(hwnd, &mut data);
}

/// Union of the rounded shapes as one region (window px). The caller hands the region to SetWindowRgn, which owns it.
#[cfg(windows)]
unsafe fn build_region(rects: &[[i32; 5]]) -> *mut c_void {
    let rgn = CreateRectRgn(0, 0, 0, 0);
    for q in rects {
        let part = CreateRoundRectRgn(q[0], q[1], q[2] + 1, q[3] + 1, q[4] * 2, q[4] * 2);
        CombineRgn(rgn, rgn, part, RGN_OR);
        DeleteObject(part);
    }
    rgn
}

/// Put the blur on the island shapes (`on` + shapes), or take it all off (`!on`, or no shapes: an empty region would hide
/// the window, so the window is then left unclipped and un-blurred).
#[cfg(windows)]
fn native(handle: isize, rects: &[[i32; 5]], on: bool) {
    let hwnd = handle as *mut c_void;
    let active = ACCENT_BLUR_ENABLED && on && !rects.is_empty();
    unsafe {
        let rgn = if active { build_region(rects) } else { std::ptr::null_mut() };
        SetWindowRgn(hwnd, rgn, 1);
        set_accent(hwnd, if active { ACCENT_ACRYLIC } else { ACCENT_DISABLED }, GLASS_TINT);
    }
}

#[cfg(not(windows))]
fn native(_handle: isize, _rects: &[[i32; 5]], _on: bool) {}

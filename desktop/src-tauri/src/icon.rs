// icon.rs: finds the real ICON of an app (the little picture Windows shows for it) and gives it back as a PNG "data URL" (a picture written as text, which a web page can show directly). Notifications use it so the island shows Discord's own icon instead of a letter. Windows only. This follows what Lyra does (app_icons.py): ask the Windows shell for the app's 48 pixel icon, then recover the see-through parts by drawing the icon once on black and once on white.

// "Path" is a file location; we check whether an app id is really a file.
use std::path::Path;
// "c_void" is "a pointer to something of unknown type", which the Windows picture functions use. "size_of" tells how many bytes a type takes.
use std::ffi::c_void;
// Base64 turns the PNG bytes into text. "Engine" must be in scope to use .encode().
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
// The Windows pieces: COM start-up, picture (GDI) functions, the shell's icon functions and the icon drawing functions.
use windows::core::PCWSTR;
use windows::Win32::Graphics::Gdi::{CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, GetDC, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS};
use windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES;
use windows::Win32::System::Com::{CoInitializeEx, CoTaskMemFree, COINIT_APARTMENTTHREADED};
use windows::Win32::UI::Controls::IImageList;
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{SHGetFileInfoW, SHGetImageList, SHParseDisplayName, SHFILEINFOW, SHGFI_ICON, SHGFI_PIDL, SHGFI_SYSICONINDEX, SHIL_EXTRALARGE};
use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, DrawIconEx, DI_NORMAL, HICON};

// The side of the picture we make, in pixels (48 is the shell's "extra large" icon, sharp enough for the island even at 150 percent scaling).
const SIZE: i32 = 48;

// Start COM on the calling thread. The shell's app list (used for Store apps) only works on a thread that did this. Call it once at the start of the thread that asks for icons.
pub fn init_com() {
    // "None" = no special reserved value; APARTMENTTHREADED is the normal mode for the shell. We ignore the answer: "already started" is fine too.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    }
}

// Turn a Rust text into the "wide" text Windows wants (16-bit letters ending with a zero).
fn wide(text: &str) -> Vec<u16> {
    // Encode as 16-bit letters, then add the closing zero.
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

// Ask the shell for the app's icon. "app_id" is either a program path or an app id like "Claude_pzs8sxrjxfjjc!Claude". Returns the small icon (we must destroy it) and its number in the shell's big picture list.
fn shell_icon(app_id: &str) -> Option<(HICON, i32)> {
    // The answer block the shell fills in.
    let mut info = SHFILEINFOW::default();
    // Everything below talks to Windows directly, so it is "unsafe" (Rust cannot check it for us).
    unsafe {
        // A real file on disk: ask for its icon by path.
        if Path::new(app_id).is_file() {
            // The path as wide text.
            let path = wide(app_id);
            // Ask for the icon and its list number.
            SHGetFileInfoW(PCWSTR(path.as_ptr()), FILE_FLAGS_AND_ATTRIBUTES(0), Some(&mut info), size_of::<SHFILEINFOW>() as u32, SHGFI_ICON | SHGFI_SYSICONINDEX);
        } else {
            // Not a file: it is an app id. The shell lists every app in a virtual folder called AppsFolder, so we look the id up there.
            let name = wide(&format!("shell:AppsFolder\\{app_id}"));
            // The shell's inner address for that entry (a "PIDL"). It starts empty.
            let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
            // Find the entry. If the app is not in the list, there is no icon.
            SHParseDisplayName(PCWSTR(name.as_ptr()), None, &mut pidl, 0, None).ok()?;
            // Ask for the icon by that address (PIDL flag), not by path.
            SHGetFileInfoW(PCWSTR(pidl as *const u16), FILE_FLAGS_AND_ATTRIBUTES(0), Some(&mut info), size_of::<SHFILEINFOW>() as u32, SHGFI_PIDL | SHGFI_ICON | SHGFI_SYSICONINDEX);
            // The address was handed to us by the shell: give it back.
            CoTaskMemFree(Some(pidl as *const c_void));
        }
    }
    // No icon came back: nothing to show.
    if info.hIcon.is_invalid() {
        return None;
    }
    // Give the small icon and its list number back.
    Some((info.hIcon, info.iIcon))
}

// Draw the icon on a background of one plain colour and give back the pixels (blue, green, red, unused; 4 bytes per pixel). "fill" is the background byte (0 = black, 255 = white).
fn render(hicon: HICON, fill: u8) -> Option<Vec<u8>> {
    // Everything below talks to Windows directly.
    unsafe {
        // The screen's drawing surface, only used as a template.
        let screen = GetDC(None);
        // A private drawing surface in memory.
        let memory = CreateCompatibleDC(Some(screen));
        // Describe the picture we want: 48 x 48, 32 bits per pixel. A NEGATIVE height means "top row first".
        let info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: SIZE, biHeight: -SIZE, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() }, ..Default::default() };
        // Where Windows tells us the pixels live.
        let mut bits: *mut c_void = std::ptr::null_mut();
        // Make the picture ("DIB section"): its pixels are memory we can read and write directly.
        let bitmap = CreateDIBSection(Some(screen), &info, DIB_RGB_COLORS, &mut bits, None, 0);
        // The answer we will build.
        let mut result = None;
        // Only go on when the picture was really made.
        if let Ok(bitmap) = bitmap {
            // Put the picture into our private surface (and remember what was there before).
            let old = SelectObject(memory, bitmap.into());
            // The pixels as a list of bytes (48 x 48 x 4).
            let pixels = std::slice::from_raw_parts_mut(bits as *mut u8, (SIZE * SIZE * 4) as usize);
            // Paint the whole background with the plain colour.
            pixels.fill(fill);
            // Draw the icon on top, at full size, in the normal way.
            let _ = DrawIconEx(memory, 0, 0, hicon, SIZE, SIZE, 0, None, DI_NORMAL);
            // Make sure Windows finished drawing before we read.
            let _ = GdiFlush();
            // Keep a copy of the pixels.
            result = Some(pixels.to_vec());
            // Put the old picture back, then throw ours away.
            SelectObject(memory, old);
            let _ = DeleteObject(bitmap.into());
        }
        // Clean up the surfaces.
        let _ = DeleteDC(memory);
        ReleaseDC(None, screen);
        // Give the pixels back (or nothing).
        result
    }
}

// Turn an icon into a PNG with real see-through parts. Drawing on a normal picture loses the transparency, so we draw twice (on black and on white): where the two drawings differ, the icon is see-through.
fn icon_to_png(hicon: HICON) -> Option<Vec<u8>> {
    // The icon on black and on white.
    let on_black = render(hicon, 0)?;
    let on_white = render(hicon, 255)?;
    // The finished pixels: red, green, blue, see-through (4 bytes per pixel).
    let mut rgba = vec![0u8; (SIZE * SIZE * 4) as usize];
    // The strongest see-through value we found (0 means the picture is empty).
    let mut strongest = 0u8;
    // Go through the picture pixel by pixel.
    for pixel in 0..(SIZE * SIZE) as usize {
        // Where this pixel starts in the byte lists.
        let at = pixel * 4;
        // How much the white drawing is brighter than the black one, averaged over blue, green and red. 0 = solid, 255 = completely see-through.
        let difference = (0..3).map(|channel| on_white[at + channel] as f32 - on_black[at + channel] as f32).sum::<f32>() / 3.0;
        // Opacity from 0 (see-through) to 1 (solid).
        let alpha = (1.0 - difference / 255.0).clamp(0.0, 1.0);
        // The drawing on black has its colours already multiplied by the opacity: divide it out again. The tiny floor avoids dividing by zero.
        let divisor = alpha.max(0.001);
        // Red, green and blue (Windows stores them as blue, green, red).
        rgba[at] = (on_black[at + 2] as f32 / divisor).clamp(0.0, 255.0) as u8;
        rgba[at + 1] = (on_black[at + 1] as f32 / divisor).clamp(0.0, 255.0) as u8;
        rgba[at + 2] = (on_black[at] as f32 / divisor).clamp(0.0, 255.0) as u8;
        // The opacity as a byte.
        rgba[at + 3] = (alpha * 255.0).round() as u8;
        // Remember the strongest one.
        strongest = strongest.max(rgba[at + 3]);
    }
    // A completely empty picture is useless.
    if strongest == 0 {
        return None;
    }
    // The PNG file is built in this list of bytes.
    let mut png_bytes: Vec<u8> = Vec::new();
    {
        // The PNG writer: 48 x 48, red-green-blue-see-through, 8 bits each.
        let mut encoder = png::Encoder::new(&mut png_bytes, SIZE as u32, SIZE as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        // Write the header, then the pixels.
        let mut writer = encoder.write_header().ok()?;
        writer.write_image_data(&rgba).ok()?;
    }
    // Done.
    Some(png_bytes)
}

// The icon of an app as a data URL ("data:image/png;base64,..."), or None when Windows has no icon for it. "app_id" is a program path or an app id. The calling thread must have called init_com() first.
pub fn icon_data_url(app_id: &str) -> Option<String> {
    // Ask the shell for the app's icon.
    let (small, index) = shell_icon(app_id)?;
    // The sharper 48 pixel version from the shell's big picture list (None if that fails).
    let big = unsafe { SHGetImageList::<IImageList>(SHIL_EXTRALARGE as i32).ok().and_then(|list| list.GetIcon(index, 0).ok()) };
    // Use the big icon when we have it, else the small one.
    let png_bytes = big.and_then(icon_to_png).or_else(|| icon_to_png(small));
    // Give both icons back to Windows (they are ours to destroy).
    unsafe {
        let _ = DestroyIcon(small);
        if let Some(big) = big {
            let _ = DestroyIcon(big);
        }
    }
    // Turn the PNG into text a web page can show.
    Some(format!("data:image/png;base64,{}", STANDARD.encode(png_bytes?)))
}

// Tests. Run with: cargo test icon -- --ignored --nocapture
#[cfg(test)]
mod tests {
    // Use everything from above.
    use super::*;

    // Looks up the icons of a few real apps on this PC and saves each one as a PNG in C:\Users\Public (so we can look at them). Delete the files afterwards.
    #[test]
    #[ignore]
    fn dump_real_icons() {
        // The shell needs COM on this thread.
        init_com();
        // A Store app, a classic app (path) and a Squirrel app (Discord).
        for (name, id) in [("claude", "Claude_pzs8sxrjxfjjc!Claude"), ("discord", "com.squirrel.Discord.Discord"), ("sketch", "Microsoft.ScreenSketch_8wekyb3d8bbwe!App"), ("powershell", "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe"), ("nothing", "not.an.app")] {
            // Look it up.
            match icon_data_url(id) {
                Some(url) => {
                    // Cut the "data:image/png;base64," start and decode the rest.
                    let bytes = STANDARD.decode(url.trim_start_matches("data:image/png;base64,")).unwrap();
                    // Save it.
                    std::fs::write(format!("C:\\Users\\Public\\icon-test-{name}.png"), &bytes).unwrap();
                    println!("{name}: ok, {} bytes", bytes.len());
                }
                None => println!("{name}: no icon"),
            }
        }
    }
}

// Notification-area icon: Open Lyra, Settings, Show Mochi, the island material (Black / Frost / Glass / Clear), Quit.
// Show Mochi and the material are check items: a click is sent to the island window as a "tray" event
// ("mochi:on" / "mochi:off" / "material:black|frost|glass"), which applies it (windows/island/trayControls.ts)
// and then calls `tray_sync` so the checks always show the real state (also when Settings changed it).

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager};

use crate::island::WINDOW_LABEL;

/// The check items, kept so `tray_sync` and the click handler can change them.
pub struct TrayChecks {
    mochi: CheckMenuItem<tauri::Wry>,
    black: CheckMenuItem<tauri::Wry>,
    frost: CheckMenuItem<tauri::Wry>,
    glass: CheckMenuItem<tauri::Wry>,
    clear: CheckMenuItem<tauri::Wry>,
}

impl TrayChecks {
    fn set_material(&self, material: &str) {
        let _ = self.black.set_checked(material == "black");
        let _ = self.frost.set_checked(material == "frost");
        let _ = self.glass.set_checked(material == "glass");
        let _ = self.clear.set_checked(material == "clear");
    }
}

/// The island tells the tray what is really on: Show Mochi, and the material (black / frost / glass).
#[tauri::command]
pub fn tray_sync(app: AppHandle, mochi: bool, material: String) {
    if let Some(c) = app.try_state::<TrayChecks>() {
        let _ = c.mochi.set_checked(mochi);
        c.set_material(&material);
    }
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let title = MenuItem::with_id(app, "title", format!("Lyra  ·  v{}", app.package_info().version), false, None::<&str>)?;
    let open = MenuItem::with_id(app, "open", "Open Lyra", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "Settings…", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Lyra", true, None::<&str>)?;
    // Unchecked until the island reports the real state (tray_sync, a moment after start-up).
    let mochi = CheckMenuItem::with_id(app, "mochi", "Show Mochi", true, false, None::<&str>)?;
    let black = CheckMenuItem::with_id(app, "material:black", "Black", true, false, None::<&str>)?;
    let frost = CheckMenuItem::with_id(app, "material:frost", "Frost", true, false, None::<&str>)?;
    let glass = CheckMenuItem::with_id(app, "material:glass", "Glass", true, false, None::<&str>)?;
    let clear = CheckMenuItem::with_id(app, "material:clear", "Clear", true, false, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let sep3 = PredefinedMenuItem::separator(app)?;
    let sep4 = PredefinedMenuItem::separator(app)?;

    let menu = Menu::with_items(
        app,
        &[&title, &sep1, &open, &settings, &sep2, &mochi, &sep3, &black, &frost, &glass, &clear, &sep4, &quit],
    )?;

    app.manage(TrayChecks { mochi, black, frost, glass, clear });

    let mut builder = TrayIconBuilder::with_id("lyra")
        .tooltip("Lyra")
        .menu(&menu)
        .on_menu_event(|app: &AppHandle, event| match event.id.as_ref() {
            "quit" => {
                // Let the UI play its closing animation first; force-quit if it never answers.
                let _ = app.emit_to(WINDOW_LABEL, "tray", "quit".to_string());
                let handle = app.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1500));
                    handle.exit(0);
                });
            }
            "mochi" => {
                // A check item flips itself on click: its new state is what the user asked for.
                let on = app.try_state::<TrayChecks>().and_then(|c| c.mochi.is_checked().ok()).unwrap_or(false);
                let _ = app.emit_to(WINDOW_LABEL, "tray", if on { "mochi:on" } else { "mochi:off" }.to_string());
            }
            id if id.starts_with("material:") => {
                // One of the three is always on (clicking the chosen one again must not clear it).
                if let Some(c) = app.try_state::<TrayChecks>() {
                    c.set_material(&id["material:".len()..]);
                }
                let _ = app.emit_to(WINDOW_LABEL, "tray", id.to_string());
            }
            id => {
                let _ = app.emit_to(WINDOW_LABEL, "tray", id.to_string());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}

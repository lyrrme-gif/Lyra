// This file runs BEFORE the real program is compiled. Cargo starts it automatically.
fn main() {
    // Ask tauri-build to read tauri.conf.json and prepare everything the window needs (icon, settings).
    tauri_build::build();
}

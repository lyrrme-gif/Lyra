// wallpaperBoot.ts: starts the last live wallpaper again when the app starts (task 101). Only when the setting "Wallpaper: start at launch" is on, the last use was a live video, and that video file still exists (otherwise the screen would turn black).

// invoke = call a Rust command.
import { invoke } from "@tauri-apps/api/core";
// Read the settings.
import { getSetting } from "./settingsStore";
// The remembered last wallpaper, and the place that says which live video plays.
import { getLast, setLast, setLive } from "./wallpaperState";

// One file of a folder list, as wallpaper.rs sends it (only the path matters here).
type WallFile = { path: string };

// Called once at start (from main.ts, after the settings are loaded).
export async function initWallpaperBoot(): Promise<void> {
  // The setting is off: do nothing.
  if (getSetting("wallpaperAutoStart") !== "on") return;
  // What was used last.
  const last = getLast();
  // Only a live video is started again (a picture wallpaper is kept by Windows itself).
  if (last.kind !== "video" || !last.path) return;
  // Reading the folder and starting the window can fail, so guard it. A failure just means: no live wallpaper this time.
  try {
    // The folder the video lives in (everything before the last slash).
    const folder = last.path.replace(/[\\/][^\\/]*$/, "");
    // Ask Rust for the videos of that folder.
    const files = await invoke<WallFile[]>("wallpaper_list", { folder, kind: "video" });
    // The video is gone (moved or deleted): forget it and stay with the normal wallpaper.
    if (!files.some((file) => file.path.toLowerCase() === last.path.toLowerCase())) {
      setLast("none", "");
      return;
    }
    // Start the live wallpaper, and remember that it plays.
    await invoke("wallpaper_start", { path: last.path });
    setLive(last.path);
  } catch {
    // Could not start: leave everything as it is.
  }
}

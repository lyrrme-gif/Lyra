// Bring in defineConfig: a helper that makes our settings get checked by TypeScript.
import { defineConfig } from "vite";
// "resolve" builds a full file path from pieces, so Vite knows exactly which HTML files are our pages.
import { resolve } from "path";

// Export the settings Vite (our dev server) should use.
export default defineConfig({
  // Settings for the dev server (the thing that serves the page while we work).
  server: {
    port: 1420,
    strictPort: true,
    // Settings for how the server watches files for changes.
    watch: {
      // Do NOT watch the src-tauri folder: Rust writes the compiled program there (src-tauri/target) and Windows reports those files as "busy", which printed the EBUSY errors. The page does not need anything from that folder.
      ignored: ["**/src-tauri/**"],
    },
  },
  // Settings for "npm run build" (the finished program).
  build: {
    // Rollup is the tool inside Vite that packs the files together.
    rollupOptions: {
      // Our two pages: the island (index.html) and the settings window (settings.html). Without this list the build would only pack the island.
      input: {
        // The island page. "import.meta.dirname" is the folder this config file lives in.
        main: resolve(import.meta.dirname, "index.html"),
        // The settings window page.
        settings: resolve(import.meta.dirname, "settings.html"),
        // The live wallpaper page (a muted video behind the desktop icons, see wallpaper.html and src-tauri/src/wallpaper.rs).
        wallpaper: resolve(import.meta.dirname, "wallpaper.html"),
      },
    },
  },
});

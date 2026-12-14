// Builds the REAL island (desktop/island-preview.html + the island's own code and CSS) into website/app/.
// The site embeds it in an iframe and plays its scenes, exactly like Settings does (windows/settings/livePreview.ts).
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.join(here, "..", "desktop");

export default {
  root: desktop,
  base: "./",            // relative asset paths: works on GitHub Pages and in any sub folder
  publicDir: false,      // do not copy desktop/public (the 9 x 28 sound files) into the site
  logLevel: "info",
  build: {
    outDir: path.join(here, "app"),
    emptyOutDir: true,
    target: "es2020",
    rollupOptions: { input: { "island-preview": path.join(desktop, "island-preview.html") } },
  },
};

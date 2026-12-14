// lockscreenMusic.ts (task 101, step 6): puts the album cover of the playing song on the Windows LOCK SCREEN.
// Windows only takes a STILL picture there, so we draw one: the cover blurred as a background, the sharp cover in the middle, the title and artist below. It is drawn on a canvas (a hidden drawing board), turned into a JPEG, and handed to Rust (lockscreen_set_art), which saves it and sets it as the lock screen picture.
// It only works while the setting "wallpaperLockMusic" is On. It changes the picture when the SONG changes, at most once every 15 seconds. When the music stops the last picture stays; the "Restore lock" button in the Wallpaper tab puts the original back.

// invoke = call a Rust command.
import { invoke } from "@tauri-apps/api/core";
// musicNow gives the song that the music pill shows (title, artist, cover, play state).
import { musicNow } from "./popups/music";
// getSetting reads a setting.
import { getSetting } from "./settingsStore";

// The size of the picture we draw (a normal full-HD screen; Windows fits it to the real screen).
const WIDTH = 1920;
const HEIGHT = 1080;
// The least time between two lock screen changes (milliseconds), so a quickly skipped playlist does not make Windows work all the time.
const MIN_GAP_MS = 15000;

// The song we already put on the lock screen ("title|artist"), "" = none yet.
let lastKey = "";
// When we last changed the lock screen (milliseconds since 1970).
let lastApply = 0;
// true while a picture is being drawn or sent (so two do not run at once).
let busy = false;
// true after a failed try: we stop trying until the setting is switched off and on again (a refused lock screen would otherwise fail every 15 seconds).
let failed = false;

// Load a picture from its address (a data URL) and wait until it is ready.
function loadImage(src: string): Promise<HTMLImageElement> {
  // A promise = "I will give you the picture when it is ready".
  return new Promise((resolve, reject) => {
    // The picture object.
    const image = new Image();
    // Ready: hand it over.
    image.onload = () => resolve(image);
    // Broken picture: say so.
    image.onerror = () => reject(new Error("The album picture could not be read."));
    // Start loading.
    image.src = src;
  });
}

// Cut a text with "..." until it is not wider than maxWidth (in pixels, with the font the canvas has now).
function fit(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  // Short enough already.
  if (ctx.measureText(text).width <= maxWidth) return text;
  // Cut one letter at a time until it fits (with the dots).
  let cut = text;
  while (cut.length > 1 && ctx.measureText(cut + "…").width > maxWidth) cut = cut.slice(0, -1);
  return cut + "…";
}

// Draw the lock screen picture and give it back as a JPEG data URL.
async function render(art: string, title: string, artist: string): Promise<string> {
  // The cover.
  const cover = await loadImage(art);
  // The drawing board.
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  // Its pen.
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No drawing board available.");
  // Black underneath (in case the blur leaves a thin edge).
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  // The blurred background: the cover stretched over the whole picture (a little too big, so the blurred edge is outside), strongly blurred.
  const scale = Math.max(WIDTH / cover.width, HEIGHT / cover.height) * 1.2;
  const bgW = cover.width * scale;
  const bgH = cover.height * scale;
  ctx.filter = "blur(60px)";
  ctx.drawImage(cover, (WIDTH - bgW) / 2, (HEIGHT - bgH) / 2, bgW, bgH);
  ctx.filter = "none";
  // A dark veil, so the text and the clock of the lock screen stay readable.
  ctx.fillStyle = "rgb(0 0 0 / 0.45)";
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  // The sharp cover in the middle: a rounded square with a soft shadow.
  const size = 520;
  const x = (WIDTH - size) / 2;
  const y = 170;
  ctx.save();
  ctx.shadowColor = "rgb(0 0 0 / 0.55)";
  ctx.shadowBlur = 60;
  ctx.shadowOffsetY = 20;
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, 36);
  ctx.fillStyle = "#000";
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, 36);
  ctx.clip();
  ctx.drawImage(cover, x, y, size, size);
  ctx.restore();
  // The title and the artist below the cover, centred.
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#fff";
  ctx.font = "600 56px system-ui, 'Segoe UI', sans-serif";
  ctx.fillText(fit(ctx, title, 1400), WIDTH / 2, y + size + 90);
  ctx.fillStyle = "rgb(255 255 255 / 0.75)";
  ctx.font = "400 38px system-ui, 'Segoe UI', sans-serif";
  ctx.fillText(fit(ctx, artist, 1400), WIDTH / 2, y + size + 150);
  // A JPEG keeps the file small (a PNG of a blurred picture would be huge).
  return canvas.toDataURL("image/jpeg", 0.9);
}

// Called once per second.
function tick(): void {
  // Setting off: forget everything, so switching it on again starts fresh (and tries again after a failure).
  if (getSetting("wallpaperLockMusic") !== "on") {
    lastKey = "";
    failed = false;
    return;
  }
  // Busy, or a failed try is waiting for the setting to be toggled.
  if (busy || failed) return;
  // The song right now (cheap, no lyrics).
  const song = musicNow(false);
  // Only a playing song with a cover counts (the cover arrives a little after the title, so we simply wait for it).
  if (!song || !song.playing || !song.art) return;
  // Which song is it, and is it already on the lock screen?
  const key = song.title + "|" + song.artist;
  if (key === lastKey) return;
  // Too soon after the last change: try again at a later tick.
  if (Date.now() - lastApply < MIN_GAP_MS) return;
  // Go: remember the song first, so the next ticks do not start it again.
  busy = true;
  lastKey = key;
  // Draw, send, and note the time.
  render(song.art, song.title, song.artist)
    .then((picture) => invoke("lockscreen_set_art", { data: picture }))
    .then(() => {
      lastApply = Date.now();
    })
    .catch((reason) => {
      // Windows refused or something broke: stop trying (until the setting is toggled) and leave a note in the console.
      failed = true;
      console.warn("Lock screen album art failed:", reason);
    })
    .finally(() => {
      busy = false;
    });
}

// Start it. main.ts calls this once.
export function initLockscreenMusic(): void {
  // Look once per second. It costs almost nothing while the setting is off.
  window.setInterval(tick, 1000);
}

// downloads.ts: the DOWNLOADS POP-UP. While a browser saves a file, the island grows a little and shows a download sign, the file name, how much is saved and how fast, and a small ring that keeps turning (the browser never tells us the total size, so there is no percent and no fake bar). When the file is finished the ring becomes a check mark for a moment; a cancelled download shows a cross. It has its own box and tells the activity manager (activities.ts) about itself; it never touches any other pop-up.

// Bring in listen: it lets this page hear the messages the Rust side sends (here "download-changed" from downloads.rs).
import { listen } from "@tauri-apps/api/event";
// Bring in the activity manager: registerActivity tells it this pop-up exists, showActivity asks it to show it, updateActivity says "my size or text changed", endActivity says "I am done".
import { registerActivity, showActivity, endActivity } from "../activities";
// Bring in getSetting: the pop-up reads its settings (on / off, how long) each time they are needed, so a change in the settings window works at once.
import { getSetting } from "../settingsStore";

// The size of the island while a download shows, in pixels. As tall as the notification pop-up, because it also has two lines of text.
const POPUP_SIZE = { width: 320, height: 52 };
// An event older than this (in milliseconds) is thrown away when it arrives: it would show something long over (for example after the PC woke from sleep).
const STALE_MS = 8000;
// While a download runs, Rust says "still going" at least once a second. If nothing is heard for this long (in milliseconds), the pop-up ends by itself, so a download that vanished without a message never keeps the island busy.
const WATCHDOG_MS = 5000;

// What the Rust side sends (see downloads.rs).
type DownloadMessage = {
  // The same number for the whole life of one download.
  id: number;
  // The file name ("" = the browser has not chosen one yet).
  name: string;
  // What happened: "start", "progress", "done", "canceled" or "stalled".
  phase: string;
  // Bytes saved so far.
  received: number;
  // Bytes per second (0 = not known yet).
  speed: number;
  // When it happened, in milliseconds since 1970.
  at: number;
};

// One download that is running right now.
type Run = {
  // The file name ("" = not known yet).
  name: string;
  // Bytes saved so far.
  received: number;
  // Bytes per second.
  speed: number;
  // The last time we heard about it (performance.now), so a silent one can be forgotten.
  seen: number;
};

// The downloads that run now, by number. A Map keeps them in the order they started, so the first one in it is the oldest.
const running = new Map<number, Run>();
// A finished or cancelled download that is being shown for a moment (the "chip"), or null. While it shows, running downloads wait behind it.
let chip: { state: "done" | "canceled"; name: string; received: number } | null = null;

// The box of this pop-up. It is built here once and put into the island by the manager.
const box = document.createElement("div");
// Give it an id, so style.css can style it.
box.id = "download-popup";
// Its content, on a 24 x 24 grid: the download sign (an arrow into a tray), two lines of text (the name, then the numbers), a "+N" count for more downloads, and a status sign on the right (a turning ring, a check mark or a cross; style.css shows one of them).
box.innerHTML = `
  <svg id="download-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 4.5v9.5M7.8 10.2 12 14.4l4.2-4.2M5.5 19h13" />
  </svg>
  <span id="download-text">
    <span id="download-title"></span>
    <span id="download-body"></span>
  </span>
  <span id="download-count"></span>
  <svg id="download-status" viewBox="0 0 24 24" aria-hidden="true">
    <path class="ring" d="M12 4.5a7.5 7.5 0 1 1-7.5 7.5" />
    <path class="check" d="M5.6 12.6l4.2 4.2 8.6-8.8" />
    <path class="cross" d="M7.2 7.2l9.6 9.6M16.8 7.2l-9.6 9.6" />
  </svg>
`;

// The first line: the file name.
const title = box.querySelector<HTMLElement>("#download-title")!;
// The second line: how much is saved and how fast.
const body = box.querySelector<HTMLElement>("#download-body")!;
// The "+N" that says how many more downloads run.
const count = box.querySelector<HTMLElement>("#download-count")!;

// Turn a number of bytes into short text: "812 KB", "12.4 MB", "1.3 GB".
function formatSize(bytes: number): string {
  // The units, smallest first.
  const units = ["B", "KB", "MB", "GB", "TB"];
  // Start with the bytes themselves.
  let value = Math.max(0, bytes);
  // Which unit we are at.
  let unit = 0;
  // Divide by 1024 until the number is small enough (or the units run out).
  while (value >= 1024 && unit < units.length - 1) {
    // One unit bigger.
    value /= 1024;
    // Move to the next unit name.
    unit += 1;
  }
  // Bytes have no decimals; a number under 100 gets one decimal ("12.4 MB"); bigger numbers are rounded ("512 MB").
  const text = unit === 0 || value >= 100 ? String(Math.round(value)) : value.toFixed(1);
  // Put the unit behind it.
  return `${text} ${units[unit]}`;
}

// Write the right thing into the box: the chip if there is one, otherwise the oldest running download.
function fill(): void {
  // A finished or cancelled download is being shown.
  if (chip) {
    // Tell style.css which sign to show (the check mark or the cross).
    box.dataset.state = chip.state;
    // The file name.
    title.textContent = chip.name;
    // What happened to it.
    body.textContent = chip.state === "done" ? `Saved${chip.received > 0 ? ` · ${formatSize(chip.received)}` : ""}` : "Canceled";
    // No count while a chip shows.
    count.textContent = "";
    // Done.
    return;
  }
  // The oldest download that still runs.
  const first = running.values().next().value as Run | undefined;
  // None runs: nothing to write (the pop-up is about to end).
  if (!first) return;
  // The turning ring.
  box.dataset.state = "running";
  // The file name, or a plain word when the browser has not chosen a name yet.
  title.textContent = first.name === "" ? "Downloading…" : first.name;
  // The numbers: how much is saved, and the speed once it is known.
  body.textContent = first.received > 0 ? `${formatSize(first.received)}${first.speed > 1024 ? ` · ${formatSize(first.speed)}/s` : ""}` : "Starting…";
  // "+1" when one more download runs besides this one, "+2" for two more, nothing when it is alone.
  count.textContent = running.size > 1 ? `+${running.size - 1}` : "";
}

// Forget the running downloads we have not heard of for a while (their messages stopped without a goodbye).
function forgetSilent(): void {
  // The time now.
  const now = performance.now();
  // Look at every running download.
  for (const [id, run] of [...running]) {
    // Not heard of for too long: forget it.
    if (now - run.seen > WATCHDOG_MS) running.delete(id);
  }
}

// Tell the manager about this pop-up. priority 3: lower than the quick pop-ups (10) and than notifications (5), because a download can run for many minutes and must never keep a notification or a volume change away. waits: true = when a stronger pop-up takes the island, the download waits and comes back afterwards. ms: the default time on screen (the watchdog). onEnd: when the pop-up ends (a chip is over, or nothing was heard for 5 seconds), show the downloads that still run.
registerActivity({
  id: "downloads",
  priority: 3,
  waits: true,
  ms: WATCHDOG_MS,
  element: box,
  size: () => POPUP_SIZE,
  onEnd: () => {
    // The chip (if there was one) is over.
    chip = null;
    // Forget the downloads that went silent.
    forgetSilent();
    // Some still run: show them again.
    if (running.size > 0) {
      // Write the oldest one.
      fill();
      // Show it, with the watchdog time.
      showActivity("downloads", WATCHDOG_MS);
    }
  },
});

// Handle one message about a download. "at" is when it happened (milliseconds since 1970); the console test leaves it out, which means now.
export function showDownload(m: { id: number; name: string; phase: string; received: number; speed: number; at?: number }): void {
  // The setting "off" means: never show this pop-up.
  if (getSetting("downloadsEnabled") === "off") return;
  // Drop events that are too old.
  if (Date.now() - (m.at ?? Date.now()) > STALE_MS) return;
  // A download started or moved on.
  if (m.phase === "start" || m.phase === "progress") {
    // Remember (or update) it.
    running.set(m.id, { name: m.name, received: m.received, speed: m.speed, seen: performance.now() });
    // A chip is on the island: the running download only waits behind it (the chip's onEnd shows it later). Do not interrupt the chip.
    if (chip) return;
    // Write it into the box.
    fill();
    // Show it (or keep it showing, and start the watchdog again).
    showActivity("downloads", WATCHDOG_MS);
    // Done.
    return;
  }
  // A download finished or was cancelled: it is not running any more.
  if (m.phase === "done" || m.phase === "canceled") {
    // Take it out of the running ones. If it was only on the list because we missed its start, the name comes from the message.
    const known = running.get(m.id);
    // Forget it.
    running.delete(m.id);
    // Make the chip: the name we know, the size from the last numbers.
    chip = { state: m.phase, name: m.name !== "" ? m.name : (known?.name ?? ""), received: m.received };
    // A cancelled download whose name we never learned would show an empty line: say what it was in plain words.
    if (chip.name === "") chip.name = "Download";
    // Write it into the box.
    fill();
    // Show it for the time from the settings (seconds to milliseconds).
    showActivity("downloads", Number(getSetting("downloadsSeconds")) * 1000);
    // Done.
    return;
  }
  // "stalled": the browser paused it. No message, no chip: just stop showing it.
  if (m.phase === "stalled") {
    // Forget it.
    running.delete(m.id);
    // A chip is showing: leave it alone, the chip's onEnd deals with what is left.
    if (chip) return;
    // Others still run: show the oldest of them.
    if (running.size > 0) {
      // Write it.
      fill();
      // Show it.
      showActivity("downloads", WATCHDOG_MS);
    } else {
      // Nothing runs any more: end the pop-up (it does nothing if it is not showing).
      endActivity("downloads");
    }
  }
}

// A counter that gives every console test download its own number when the test does not choose one.
let testId = 1;

// Console test: notch.download("video.mp4") shows a running download; add a phase as the second word ("start", "progress", "done", "canceled", "stalled"), the bytes saved as the third and the speed (bytes per second) as the fourth; the fifth is the download's number, so two tests with different numbers run side by side. Example: notch.download("movie.mkv", "progress", 734003200, 4200000, 2).
export function testDownload(name = "video.mp4", phase = "progress", received = 12_400_000, speed = 3_200_000, id = testId): void {
  // Send it through the same door as a real message.
  showDownload({ id, name, phase, received, speed });
}

// Start listening to the Rust side. main.ts calls this once.
export function initDownloads(): void {
  // Rust sends "download-changed" with id, name, phase, received, speed, total and at. The ".catch" keeps a plain browser tab (no Tauri) from showing an error: there are simply no downloads to hear there.
  listen<DownloadMessage>("download-changed", (event) => showDownload(event.payload)).catch(() => {});
}

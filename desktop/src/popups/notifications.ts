// notifications.ts: the NOTIFICATIONS POP-UP. When ANY app on the PC shows a Windows notification (Discord, mail, the browser ...), the island grows a little and shows who it is from and what it says. Several notifications that arrive close together wait in a line (a "queue") and are shown one after another. Every notification that is still waiting makes the pill a little taller and adds a small "+N". It has its own box and tells the activity manager (activities.ts) about itself; it never touches any other pop-up.

// Bring in listen: it lets this page hear the messages the Rust side sends (here "notification-arrived" from notifications.rs).
import { listen } from "@tauri-apps/api/event";
// Bring in the activity manager: registerActivity tells it this pop-up exists, showActivity asks it to show it, updateActivity says "my size changed", endActivity says "I am done".
import { registerActivity, showActivity, updateActivity, endActivity } from "../activities";
// Bring in getSetting: the pop-up reads its settings (on / off, how long) each time they are needed, so a change in the settings window works at once.
import { getSetting } from "../settingsStore";

// The width of the island while a notification shows, in pixels.
const POPUP_WIDTH = 340;
// The height of the island for ONE notification, in pixels.
const POPUP_HEIGHT = 58;
// How much taller the island gets for every notification that is still waiting, in pixels.
const GROW_PER_WAITING = 6;
// The most notifications we keep at the same time (the one showing plus the ones waiting).
const QUEUE_MAX = 5;
// A notification that waited this long (in milliseconds) without being shown is thrown away: it is old news.
const DROP_AFTER_MS = 60000;
// An event older than this (in milliseconds) is thrown away when it arrives: it would announce something long over (for example after the PC woke from sleep).
const STALE_MS = 8000;

// One notification in the queue.
type Item = {
  // Its number from Windows' database (unique). The same number twice is the same notification.
  id: number;
  // The name to show for the app, for example "Discord".
  appName: string;
  // The first line (for a chat, the sender).
  title: string;
  // The rest of the text (can be empty).
  body: string;
  // "message", "call" or "reminder": style.css colours the round sign differently for each.
  kind: string;
  // The app's own icon as a PNG data URL, or an empty text when Windows has none (then the app's first letter is shown).
  icon: string;
  // The browser's number for its "drop after 60 seconds" timer, so we can cancel it.
  timer: number;
};

// The line of notifications. The first one (index 0) is the one on the island now, or the one that comes back when a stronger pop-up is gone.
const queue: Item[] = [];

// The box of this pop-up. It is built here once and put into the island by the manager.
const box = document.createElement("div");
// Give it an id, so style.css can style it.
box.id = "notification-popup";
// Its content: a round sign with the first letter of the app, two lines of text (title, then message) and the "+N" count on the right.
box.innerHTML = `
  <span id="notification-badge"></span>
  <span id="notification-text">
    <span id="notification-title"></span>
    <span id="notification-body"></span>
  </span>
  <span id="notification-count"></span>
`;

// The round sign with the app's first letter (real app icons may come later).
const badge = box.querySelector<HTMLElement>("#notification-badge")!;
// The first line of the notification.
const title = box.querySelector<HTMLElement>("#notification-title")!;
// The second line of the notification.
const body = box.querySelector<HTMLElement>("#notification-body")!;
// The "+N" that says how many more are waiting.
const count = box.querySelector<HTMLElement>("#notification-count")!;

// How many notifications wait behind the one that shows.
function waiting(): number {
  // The whole line minus the one on the island (never below 0).
  return Math.max(0, queue.length - 1);
}

// Put the first notification of the line into the box, and the "+N" count.
function fill(): void {
  // The one to show.
  const head = queue[0];
  // Nothing in the line: nothing to write.
  if (!head) return;
  // The app has an icon: show the picture (and tell style.css, so the grey circle goes away).
  if (head.icon !== "") {
    // A picture element with the icon (an empty alt text: the app name is already written next to it).
    const picture = document.createElement("img");
    // The icon, written as text.
    picture.src = head.icon;
    // No description needed.
    picture.alt = "";
    // Put it into the sign, replacing what was there.
    badge.replaceChildren(picture);
    // Mark the sign as holding a picture.
    badge.dataset.icon = "true";
  } else {
    // No icon: the sign shows the app's first letter or digit in capitals ("•" if the name has none).
    badge.textContent = (head.appName.match(/[A-Za-z0-9]/)?.[0] ?? "•").toUpperCase();
    // Mark the sign as a plain letter.
    badge.dataset.icon = "false";
  }
  // Tell style.css what kind it is (message, call or reminder).
  box.dataset.kind = head.kind;
  // The first line. A notification without any title still shows the app's name.
  title.textContent = head.title === "" ? head.appName : head.title;
  // The second line: the message. When there is none, show the app's name so the line is never empty.
  body.textContent = head.body === "" && head.title !== "" ? head.appName : head.body;
  // The count: "+2" when two more are waiting, nothing when none are.
  count.textContent = waiting() > 0 ? `+${waiting()}` : "";
}

// Tell the manager about this pop-up. priority 5: lower than the quick pop-ups (volume, brightness ... have 10), because those answer something you just did and must show at once. waits: true = when a stronger pop-up takes the island, the notification waits and comes back afterwards. ms: the default time on screen; showNotification replaces it with the setting. onEnd: when one notification is over, show the next one in the line.
registerActivity({
  id: "notifications",
  priority: 5,
  waits: true,
  ms: 4000,
  element: box,
  // The pill gets a little taller for every notification that waits.
  size: () => ({ width: POPUP_WIDTH, height: POPUP_HEIGHT + GROW_PER_WAITING * waiting() }),
  onEnd: () => {
    // The one that was on the island is done: take it out of the line and stop its timer.
    const done = queue.shift();
    // Cancel its "drop after 60 seconds" timer (a missing one does nothing).
    if (done) window.clearTimeout(done.timer);
    // If another one is waiting, show it now.
    if (queue.length > 0) {
      // Write it into the box.
      fill();
      // Ask the manager to show it for the time from the settings.
      showActivity("notifications", Number(getSetting("notificationsSeconds")) * 1000);
    }
  },
});

// A notification waited 60 seconds without being shown: throw it away.
function expire(item: Item): void {
  // It is the one at the front: end the pop-up, which takes it out and shows the next one.
  if (queue[0] === item) {
    endActivity("notifications");
    return;
  }
  // Find it in the line.
  const index = queue.indexOf(item);
  // Already gone: nothing to do.
  if (index < 0) return;
  // Take it out.
  queue.splice(index, 1);
  // The "+N" and the height changed.
  fill();
  updateActivity("notifications");
}

// Add one notification to the line (and show it when it is the only one). "at" is when it happened (milliseconds since 1970); it defaults to now, which is what the console test uses.
export function showNotification(n: { id: number; appName: string; title: string; body: string; kind: string; icon?: string | null; at?: number }): void {
  // The setting "off" means: never show this pop-up.
  if (getSetting("notificationsEnabled") === "off") return;
  // Drop events that are too old.
  if (Date.now() - (n.at ?? Date.now()) > STALE_MS) return;
  // The same notification twice (same number): ignore the second one.
  if (queue.some((item) => item.id === n.id)) return;
  // Make the line's entry. Its timer throws it away after 60 seconds if it is still there.
  const item: Item = { id: n.id, appName: n.appName, title: n.title, body: n.body, kind: n.kind, icon: n.icon ?? "", timer: 0 };
  // Start the 60 second timer.
  item.timer = window.setTimeout(() => expire(item), DROP_AFTER_MS);
  // Put it at the end of the line.
  queue.push(item);
  // The line is too long: throw away the OLDEST one that is only waiting (index 1), so the newest news is kept. The one on the island (index 0) stays.
  if (queue.length > QUEUE_MAX) {
    // Take it out of the line.
    const [dropped] = queue.splice(1, 1);
    // Stop its timer.
    window.clearTimeout(dropped.timer);
  }
  // It is the only one: write it and ask the manager to show it for the time from the settings.
  if (queue.length === 1) {
    // Write it into the box.
    fill();
    // Show it.
    showActivity("notifications", Number(getSetting("notificationsSeconds")) * 1000);
  } else {
    // Others are already there: only the "+N" and the height change. The one on the island keeps its time.
    fill();
    // Tell the manager the size changed.
    updateActivity("notifications");
  }
}

// A counter that makes every console test notification unique.
let testCounter = 0;

// Console test: notch.notification("Discord", "Mira", "Are we on tonight?") shows a notification. The fourth word can be "call" or "reminder" to see the other colours; a fifth value (a picture written as a data URL) shows an icon.
export function testNotification(appName: string, title: string, text = "", kind = "message", icon = ""): void {
  // A made-up number that cannot clash with a real one (real ones are small; this one is the time plus a counter).
  showNotification({ id: Date.now() * 1000 + ++testCounter, appName, title, body: text, kind, icon });
}

// Start listening to the Rust side. main.ts calls this once.
export function initNotifications(): void {
  // Rust sends "notification-arrived" with id, appName, title, body, kind, icon and at. The ".catch" keeps a plain browser tab (no Tauri) from showing an error: there are simply no Windows notifications there.
  listen<{ id: number; appName: string; title: string; body: string; kind: string; icon: string | null; at: number }>("notification-arrived", (event) => showNotification(event.payload)).catch(() => {});
}

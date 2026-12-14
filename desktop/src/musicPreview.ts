// musicPreview.ts: the PREVIEW PILL of the Music settings. It is a small copy of the music pill. The user drags the album art, the song name and the wave to the left, middle or right place of the pill, or out of the pill to remove them.
// It only changes the three settings musicArtPlace, musicTextPlace and musicWavePlace; the island window hears the change and rearranges the real pill (music.ts).
// It uses pointer events (mouse down / move / up) and not the browser's own drag and drop, because Tauri's window can swallow that on Windows.

// Bring in the store: read a setting, change one, put one back to its default.
import { getSetting, setSetting, resetSetting } from "./settingsStore";

// The three parts the user can move. "setting" is the setting that remembers the place of that part.
const PARTS = [
  // The album picture.
  { id: "art", setting: "musicArtPlace", label: "Album art" },
  // The song name (and artist).
  { id: "text", setting: "musicTextPlace", label: "Song name" },
  // The moving bars.
  { id: "wave", setting: "musicWavePlace", label: "Wave" },
];
// The three places inside the pill, from left to right.
const PLACES = ["left", "middle", "right"];

// Make a small element with a CSS class and some text.
export function make(tag: string, className = "", text = ""): HTMLElement {
  // Create it.
  const element = document.createElement(tag);
  // Its class.
  element.className = className;
  // Its text (never read as HTML).
  element.textContent = text;
  // Hand it back.
  return element;
}

// Build the picture of one part (what the user sees and grabs).
function makePart(id: string, label: string): HTMLElement {
  // The grab-able box, with its name as a tip.
  const part = make("div", `mp-part mp-${id}`);
  // Remember which part it is.
  part.dataset.part = id;
  // The tip when the mouse rests on it.
  part.title = `${label}: drag me`;
  // The picture part: a record behind (only drawn in the record styles) and a grey cover with a note in front.
  if (id === "art") {
    // The record.
    const disc = make("i", "mp-disc");
    // The cover with the note.
    const cover = make("span", "mp-cover");
    // The note inside the cover.
    cover.append(make("span", "mp-note", "\u266A"));
    // Record first, so the cover is drawn in front of it.
    part.append(disc, cover);
  }
  // The text part: a sample title.
  if (id === "text") part.append(make("span", "mp-title", "Song name \u00B7 Artist"));
  // The wave part: four bars that move.
  if (id === "wave") for (let i = 0; i < 4; i++) part.append(make("i"));
  // Done.
  return part;
}

// Build the whole preview panel.
export function makeMusicPreview(): HTMLElement {
  // The panel box.
  const panel = make("div", "mp");
  // The chosen looks of the album art and the wave: settingsWindow.css reads these two words, so the preview shows the same styles as the real pill (the page is redrawn when a setting changes).
  panel.dataset.art = String(getSetting("musicArtStyle"));
  // The wave look.
  panel.dataset.wave = String(getSetting("musicWaveStyle"));
  // Its title.
  panel.append(make("div", "mp-heading", "Layout"));
  // What the user can do here.
  panel.append(make("div", "help", "This is the music pill. Drag the album art, the song name and the wave to the left, the middle or the right. Drag one down to the box below to remove it."));
  // The black pill.
  const pill = make("div", "mp-pill");
  // The three places inside it (also called zones when something is dropped on them).
  const zones: { element: HTMLElement; value: string }[] = [];
  // One place per name.
  for (const place of PLACES) {
    // The place box.
    const slot = make("div", `mp-slot mp-${place}`);
    // Remember it as a drop target that means this place.
    zones.push({ element: slot, value: place });
    // Into the pill.
    pill.append(slot);
  }
  // The box for removed parts.
  const tray = make("div", "mp-tray");
  // A small title inside it.
  tray.append(make("div", "mp-tray-title", "Removed (drop here to remove)"));
  // The part holder inside the tray.
  const trayParts = make("div", "mp-tray-parts");
  // Into the tray.
  tray.append(trayParts);
  // The tray is a drop target that means "off".
  zones.push({ element: tray, value: "off" });
  // Put each part where its setting says.
  for (const part of PARTS) {
    // The part.
    const element = makePart(part.id, part.label);
    // Where it is now.
    const value = String(getSetting(part.setting));
    // Find the place (-1 = "off" or unknown).
    const index = PLACES.indexOf(value);
    // In a place of the pill, or in the tray.
    (index >= 0 ? zones[index].element : trayParts).append(element);
    // Label of the part, only shown inside the tray (see the css).
    element.dataset.label = part.label;
    // Start dragging when the mouse goes down on it.
    element.addEventListener("pointerdown", (down) => startDrag(down, element, part.setting, zones));
  }
  // Put the pill, the tray and a reset button into the panel.
  panel.append(pill, tray);
  // The reset button for the whole layout.
  const reset = make("button", "reset", "Reset layout") as HTMLButtonElement;
  // A plain button.
  reset.type = "button";
  // Put the three places back to their defaults.
  reset.addEventListener("click", () => PARTS.forEach((part) => resetSetting(part.setting)));
  // Under the tray.
  panel.append(reset);
  // Done.
  return panel;
}

// Find the zone under a screen point (or null).
function zoneAt(x: number, y: number, zones: { element: HTMLElement; value: string }[]): { element: HTMLElement; value: string } | null {
  // The first zone whose box contains the point. The pill's places are narrow, so they get a little extra room around them.
  return zones.find(({ element }) => {
    // The box of the zone.
    const box = element.getBoundingClientRect();
    // Extra room on every side (the tray needs none).
    const pad = element.classList.contains("mp-slot") ? 8 : 0;
    // Inside the grown box?
    return x >= box.left - pad && x <= box.right + pad && y >= box.top - pad && y <= box.bottom + pad;
  }) ?? null;
}

// Drag one part: it follows the mouse as a copy, the zone under it lights up, and letting go saves the new place.
export function startDrag(down: PointerEvent, element: HTMLElement, setting: string, zones: { element: HTMLElement; value: string }[], onTap?: () => void): void {
  // Only the main (left) mouse button or a finger.
  if (down.button !== 0) return;
  // Do not select text while dragging.
  down.preventDefault();
  // A copy that follows the mouse.
  const ghost = element.cloneNode(true) as HTMLElement;
  // The copy's class (css makes it float).
  ghost.classList.add("mp-ghost");
  // Show it on the page.
  document.body.append(ghost);
  // The real part gets dim while it is carried.
  element.classList.add("mp-dragging");
  // The zone that is lit up now.
  let hot: { element: HTMLElement; value: string } | null = null;
  // Did the mouse really travel (more than 4 px)? If not, letting go is a plain click (a "tap").
  let moved = false;
  // Move the copy to the mouse and light up the zone below it.
  const move = (event: PointerEvent): void => {
    // Remember when the mouse went further than a tiny wobble.
    if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > 4) moved = true;
    // Centre the copy on the mouse.
    ghost.style.left = `${event.clientX - ghost.offsetWidth / 2}px`;
    // Slightly above the mouse tip.
    ghost.style.top = `${event.clientY - ghost.offsetHeight / 2}px`;
    // The zone under the mouse.
    const found = zoneAt(event.clientX, event.clientY, zones);
    // Changed zone: move the light.
    if (found !== hot) {
      // Switch the old one off.
      hot?.element.classList.remove("mp-hot");
      // Switch the new one on.
      found?.element.classList.add("mp-hot");
      // Remember it.
      hot = found;
    }
  };
  // Put the copy at the start position.
  move(down);
  // Letting go (or cancelling) ends the drag.
  const finish = (): void => {
    // Stop listening.
    window.removeEventListener("pointermove", move);
    // Stop listening for the end too.
    window.removeEventListener("pointerup", finish);
    // The same for a cancelled drag.
    window.removeEventListener("pointercancel", finish);
    // Remove the copy.
    ghost.remove();
    // Un-dim the real part.
    element.classList.remove("mp-dragging");
    // Switch the light off.
    hot?.element.classList.remove("mp-hot");
    // A plain click (no real movement): tell the caller, if it wants to know (the idle preview cycles the style).
    if (!moved && onTap) { onTap(); return; }
    // Dropped on a zone and it is a new place: save it. The settings window redraws itself when the store announces the change.
    if (hot && getSetting(setting) !== hot.value) setSetting(setting, hot.value);
  };
  // Follow the mouse anywhere in the window.
  window.addEventListener("pointermove", move);
  // The end of the drag.
  window.addEventListener("pointerup", finish);
  // A drag the system cancels.
  window.addEventListener("pointercancel", finish);
}

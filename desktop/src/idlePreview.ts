// idlePreview.ts: the PREVIEW PILL of Settings > Idle. A small copy of the closed pill. The user drags the clock, the date, the battery and the weather to the left, middle or right place of the pill (or out of it to remove them), and a plain CLICK on a part switches it to its next style.
// It only changes settings (the four place settings and the four style settings); the island window hears the change and rearranges the real pill (idle.ts).
// It reuses the dragging of the music preview (musicPreview.ts), so both previews work the same way.

// Bring in the store: read a setting, change one, put one back to its default.
import { getSetting, setSetting, resetSetting } from "./settingsStore";
// Bring in the settings list, to find the styles a part can have (for the click that switches to the next one).
import { SETTINGS } from "./settings";
// Bring in the small helpers of the music preview: making an element, and dragging a part with a click callback.
import { make, startDrag } from "./musicPreview";
// Bring in how the date and the time are written (the same as on the island).
import { dateText, timeText } from "./idleText";
// Bring in the weather (the same picture and temperature as the island shows; a sample when there is no weather yet).
import { formatTemp, getWeatherNow, weatherIcon } from "./home/weather";

// The four parts the user can move. "place" = the setting that remembers where it sits, "style" = the setting that remembers how it looks.
const PARTS = [
  // The clock.
  { id: "clock", place: "idleClockPlace", style: "idleClockStyle", label: "Clock" },
  // The date.
  { id: "date", place: "idleDatePlace", style: "idleDateFormat", label: "Date" },
  // The battery.
  { id: "battery", place: "idleBatteryPlace", style: "idleBatteryStyle", label: "Battery" },
  // The weather.
  { id: "weather", place: "idleWeatherPlace", style: "idleWeatherStyle", label: "Weather" },
];
// The place settings (settingsWindow.ts shows no drop-down row for them, the preview edits them).
export const IDLE_PLACES = PARTS.map((part) => part.place);
// The three places inside the pill, from left to right.
const PLACES = ["left", "middle", "right"];

// Read a setting as plain text.
function word(id: string): string {
  // The store may give a number or nothing.
  return String(getSetting(id) ?? "");
}

// The picture of the clock: two hands (and a thin ring in the "face" style), set to the real time now.
function clockSvg(face: boolean): string {
  // The real time: the minute hand turns 6 degrees per minute, the hour hand 30 per hour plus half a degree per minute.
  const now = new Date();
  const minute = now.getMinutes() * 6;
  const hour = (now.getHours() % 12) * 30 + now.getMinutes() * 0.5;
  // The same drawing as the island (a 20 x 20 grid).
  return `<svg class="ip-clock" viewBox="0 0 20 20" aria-hidden="true">${face ? '<circle class="ip-face" cx="10" cy="10" r="8.6" />' : ""}<line class="ip-hand" x1="10" y1="10" x2="10" y2="4" transform="rotate(${hour} 10 10)" /><line class="ip-hand" x1="10" y1="10" x2="10" y2="1.5" transform="rotate(${minute} 10 10)" /></svg>`;
}

// Fill one part with what its style shows.
function fillPart(part: HTMLElement, id: string): void {
  // The style word of this part.
  const style = word(PARTS.find((p) => p.id === id)!.style);
  // The clock.
  if (id === "clock") {
    // Digital: the time as text.
    if (style === "digital") part.append(make("span", "ip-text", timeText(new Date(), word("clockFormat"))));
    // Hands, with or without the ring.
    else part.insertAdjacentHTML("beforeend", clockSvg(style === "face"));
  }
  // The date, in the chosen format.
  if (id === "date") part.append(make("span", "ip-text", dateText(new Date(), style)));
  // The battery, shown as 80 percent.
  if (id === "battery") {
    // The number.
    if (style === "percent") part.append(make("span", "ip-text", "80%"));
    // The bar.
    else if (style === "bar") part.insertAdjacentHTML("beforeend", '<svg class="ip-bar" viewBox="0 0 28 14" aria-hidden="true"><rect class="ip-bar-frame" x="1" y="1" width="23" height="12" rx="3.5" /><rect class="ip-bar-nub" x="25" y="5" width="2" height="4" rx="1" /><rect class="ip-bar-fill" x="3" y="3" width="15.2" height="8" rx="2" /></svg>');
    // The ring.
    else part.insertAdjacentHTML("beforeend", '<svg class="ip-ring" viewBox="0 0 20 20" aria-hidden="true"><circle class="ip-track" cx="10" cy="10" r="8" /><circle class="ip-level" cx="10" cy="10" r="8" pathLength="100" stroke-dasharray="80 100" /></svg>');
  }
  // The weather: the real one when we know it, else a sample (a cloudy sun and 21 degrees).
  if (id === "weather") {
    // What the weather source knows (null = nothing yet).
    const weather = getWeatherNow();
    // The picture box.
    const icon = make("span", "ip-wicon");
    // The picture's drawing (an svg text made by weather.ts, never typed by a user).
    icon.innerHTML = weather ? weatherIcon(weather.kind, weather.night) : weatherIcon("partly", false);
    // The temperature.
    const temp = make("span", "ip-text", formatTemp(weather ? weather.temp : 21));
    // Only what the style shows.
    if (style !== "temp") part.append(icon);
    if (style !== "icon") part.append(temp);
  }
}

// The next style of a part: the next option of its style setting, round and round.
function nextStyle(styleId: string): void {
  // The setting's description, with its list of options.
  const options = SETTINGS.find((s) => s.id === styleId)?.options ?? [];
  // Nothing to switch between.
  if (options.length < 2) return;
  // Where the current one is in the list (-1 = unknown, then we start at the first).
  const index = options.findIndex((o) => o.value === word(styleId));
  // The next one, back to the first after the last.
  setSetting(styleId, options[(index + 1) % options.length].value);
}

// Build the whole preview panel.
export function makeIdlePreview(): HTMLElement {
  // The panel box. It uses the same "mp" look as the music preview (the heading, the black pill, the places, the tray).
  const panel = make("div", "mp ip");
  // Its title.
  panel.append(make("div", "mp-heading", "Layout"));
  // What the user can do here.
  panel.append(make("div", "help", "This is the closed pill. Drag the clock, the date, the battery and the weather to the left, the middle or the right. Drag one down to the box below to remove it. Click a part to switch to its next style. The real pill is as wide as what is on it."));
  // The black pill.
  const pill = make("div", "mp-pill");
  // The three places inside it (also the drop targets).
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
    // The part, with its picture.
    const element = make("div", `mp-part ip-part ip-${part.id}`);
    // The tip when the mouse rests on it.
    element.title = `${part.label}: drag to move, click for the next style`;
    // Label of the part, only shown inside the tray (see the css).
    element.dataset.label = part.label;
    // Fill it with the picture of its style.
    fillPart(element, part.id);
    // Where it is now.
    const index = PLACES.indexOf(word(part.place));
    // In a place of the pill, or in the tray (off or unknown).
    (index >= 0 ? zones[index].element : trayParts).append(element);
    // Start dragging when the mouse goes down on it; a click without moving switches the style.
    element.addEventListener("pointerdown", (down) => startDrag(down, element, part.place, zones, () => nextStyle(part.style)));
  }
  // Put the pill and the tray into the panel.
  panel.append(pill, tray);
  // The reset button for the whole layout (places only; styles have their own rows).
  const reset = make("button", "reset", "Reset layout") as HTMLButtonElement;
  // A plain button.
  reset.type = "button";
  // Put the four places back to their defaults.
  reset.addEventListener("click", () => PARTS.forEach((part) => resetSetting(part.place)));
  // Under the tray.
  panel.append(reset);
  // Done.
  return panel;
}

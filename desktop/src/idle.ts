// idle.ts: the parts of the CLOSED pill (clock, date, battery, weather) with REAL data. Each part sits left, in the middle, right, or is off (settings in the Idle section), has its own styles, and the pill is made exactly as wide as what is on it.

// Bring in the settings (to read them and to hear when one changes).
import { getSetting, onSettingChange } from "./settingsStore";
// Bring in the function that gives the closed pill its width.
import { setClosedAutoWidth } from "./notch";
// Bring in how the date and the time are written (shared with the preview pill in the settings window).
import { dateText, timeText } from "./idleText";
// Bring in the weather data (the same source as the Weather widget on Home).
import { formatTemp, getWeatherNow, onWeather, setWeatherWanted, weatherIcon } from "./home/weather";

// The shape of the battery object the browser gives us (TypeScript does not know it yet, so we describe only the parts we use).
type BatteryInfo = {
  // The charge as a number from 0 (empty) to 1 (full).
  level: number;
  // Lets us ask the browser to tell us when the level changes.
  addEventListener: (type: string, listener: () => void) => void;
};

// The three places a part can be put, from left to right.
const PLACES = ["left", "middle", "right"] as const;

// The space (px) between two holders and between two parts in the same holder. style.css (.idle-slot, #idle) uses the same 10.
const GAP = 10;
// The space (px) between a picture and its text inside one part. style.css (.idle-part) uses the same 4.
const INNER_GAP = 4;
// The space (px) at both ends of the pill. style.css (#idle padding) uses the same 12.
const SIDE = 12;
// The narrowest the closed pill may get (when every part is off or has nothing to show).
const MIN_WIDTH = 60;
// How wide a little picture is (the battery ring, the weather picture), px. style.css uses the same numbers.
const ICON = 20;
// How wide the clock picture is (it is bigger because bare hands look small), px.
const CLOCK_ICON = 28;
// How wide the battery bar is, px.
const BAR = 28;
// How wide the charged part of the battery bar is at 100 percent (grid units of the 28 x 14 drawing, see index.html).
const BAR_FILL_FULL = 19;

// A hidden drawing surface, used only to measure how wide a text really is (it is never shown).
const measurer = document.createElement("canvas").getContext("2d");
// The same font the texts use in style.css, so the measured width is the real width.
const TEXT_FONT = '600 13px system-ui, "Segoe UI", sans-serif';

// What we know about the battery: the level from 0 to 1, or null when the browser gives no battery information (then the part takes no room).
let batteryLevel: number | null = null;
// true until the browser has answered about the battery. While we wait, the battery part still counts for its room, so the pill does not change its width a moment later (that would glide at start).
let batteryPending = true;

// One part of the pill: its box in index.html, the settings that choose its place and style, and a function that says how wide it is right now (0 = nothing to show, so it takes no room).
type Part = { el: HTMLElement; placeId: string; styleId: string; width: () => number };

// The parts (filled in by initIdle). They stay in this order inside a holder: clock, date, battery, weather.
let parts: Part[] = [];
// The row that holds the holders (the div with id "idle" in index.html).
let row: HTMLElement | null = null;
// The small pieces we write into, found ONCE at the start. (A part that is off is taken out of the page, and then document.querySelector would no longer find its pieces, so we keep our own references.)
type Pieces = { date: Element; time: Element; hourHand: Element; minuteHand: Element; ringArc: Element; barFill: Element; percent: Element; weatherIcon: Element; weatherTemp: Element };
// Filled in by initIdle.
let pieces: Pieces | null = null;
// The three holders (left, middle, right). They are built once, in initIdle.
let slots: HTMLElement[] = [];

// The width of a text in the pill's font, rounded up, plus 1 px so the last letter is never cut.
function textWidth(text: string): number {
  // No drawing surface (should not happen): guess 7 px per letter.
  if (!measurer) return text.length * 7;
  // Use the pill's font.
  measurer.font = TEXT_FONT;
  // The real width, rounded up.
  return Math.ceil(measurer.measureText(text).width) + 1;
}

// Read a setting as plain text.
function word(id: string): string {
  // The store may give a number or nothing; turn it into text.
  return String(getSetting(id) ?? "");
}

// Turn a line (a clock hand) around the middle of the clock picture (10, 10) by a number of degrees. 0 degrees = pointing up (12 o'clock).
function turnHand(hand: Element, degrees: number): void {
  // The SVG attribute "transform" with rotate(angle centreX centreY) spins the line around the point (10, 10).
  hand.setAttribute("transform", `rotate(${degrees} 10 10)`);
}

// Look up one element by selector inside the page, or stop with a clear message when index.html is wrong.
function need<T extends Element>(selector: string): T {
  // Ask the page for it.
  const found = document.querySelector<T>(selector);
  // Missing = index.html is wrong, so say exactly which one.
  if (!found) throw new Error(`Idle part ${selector} not found in index.html`);
  // Give it back.
  return found;
}

// Write the real date, the digital time and the clock hands. Safe to call any time.
function updateTime(): void {
  // Ask the computer for the current moment.
  const now = new Date();
  // Not started yet.
  if (!pieces) return;
  // The date in its box.
  pieces.date.textContent = dateText(now, word("idleDateFormat"));
  // The digital time.
  pieces.time.textContent = timeText(now, word("clockFormat"));
  // The minute hand: 60 minutes = 360 degrees, so 6 degrees per minute.
  turnHand(pieces.minuteHand, now.getMinutes() * 6);
  // The hour hand: 12 hours = 360 degrees, so 30 degrees per hour ("% 12" turns 13:00 into 1:00), plus half a degree per minute so it creeps between the numbers like a real clock.
  turnHand(pieces.hourHand, (now.getHours() % 12) * 30 + now.getMinutes() * 0.5);
}

// Show the battery level in all three looks (ring, bar, number). They are all kept up to date; the style only chooses which one is visible.
function updateBattery(): void {
  // No battery information (or not started yet): nothing to write (the part takes no room, see its width function).
  if (batteryLevel === null || !pieces) return;
  // The level as a whole percent number (0 to 100).
  const percent = Math.round(batteryLevel * 100);
  // The ring counts as 100 (pathLength="100" in index.html), so "percent" is how much of it is drawn, then a gap of 100.
  pieces.ringArc.setAttribute("stroke-dasharray", `${percent} 100`);
  // The bar: the charged part is as wide as the level, in the 28 x 14 drawing (never a negative width).
  pieces.barFill.setAttribute("width", String(Math.max(0, (BAR_FILL_FULL * percent) / 100)));
  // The number.
  pieces.percent.textContent = `${percent}%`;
}

// Show the weather in the picture box and the temperature box (when there is weather).
function updateWeather(): void {
  // Not started yet.
  if (!pieces) return;
  // What the weather source knows now (null = nothing yet).
  const weather = getWeatherNow();
  // Nothing yet: keep the boxes empty (the part takes no room, see its width function).
  if (!weather) {
    pieces.weatherIcon.innerHTML = "";
    pieces.weatherTemp.textContent = "";
    return;
  }
  // The picture of this kind of weather (an svg text) and the temperature in the unit of the settings.
  pieces.weatherIcon.innerHTML = weatherIcon(weather.kind, weather.night);
  pieces.weatherTemp.textContent = formatTemp(weather.temp);
}

// Put every part into the holder chosen in the settings, write its style, and give the closed pill the width all of it needs.
function layout(): void {
  // Not started yet.
  if (!row) return;
  // The parts that are shown, with their place and width (a part that is off, or has nothing to show, is left out).
  const shown: { part: Part; place: string; width: number }[] = [];
  // Look at every part.
  for (const part of parts) {
    // Its style word goes on the part, so style.css shows the right pieces (written only when different).
    const style = word(part.styleId);
    if (part.el.dataset.style !== style) part.el.dataset.style = style;
    // Its place from the settings.
    const place = word(part.placeId);
    // Not one of the three places (= "off"): not shown.
    if (!PLACES.some((p) => p === place)) continue;
    // How wide it is right now; 0 = nothing to show.
    const width = part.width();
    if (width <= 0) continue;
    // It is shown.
    shown.push({ part, place, width });
  }
  // The width of everything: the two ends, plus the holders that have something in them.
  let total = SIDE * 2;
  // The holders that have something in them (left to right).
  const filled: HTMLElement[] = [];
  // Go through the three places.
  PLACES.forEach((place, index) => {
    // The parts that belong in this place.
    const here = shown.filter((s) => s.place === place);
    // Empty place: it takes no room and is not in the row.
    if (here.length === 0) return;
    // Its width: the parts side by side with a gap between them.
    const slotWidth = here.reduce((sum, s) => sum + s.width, 0) + (here.length - 1) * GAP;
    // The holder joins the row, and the row grows by its width (plus the gap to the holder before it).
    total += slotWidth + (filled.length > 0 ? GAP : 0);
    filled.push(slots[index]);
    // Move the parts into the holder only when they are not already there in this order (moving an element restarts its animation, and it would flicker).
    const wanted = here.map((s) => s.part.el);
    const inside = Array.from(slots[index].children);
    if (wanted.length !== inside.length || wanted.some((el, i) => el !== inside[i])) slots[index].replaceChildren(...wanted);
  });
  // A part that is not shown must be in no holder at all (remove() does nothing when it is already out).
  for (const part of parts) if (!shown.some((s) => s.part === part)) part.el.remove();
  // The row holds exactly the filled holders, in order (written only when different).
  const rowNow = Array.from(row.children);
  if (filled.length !== rowNow.length || filled.some((el, i) => el !== rowNow[i])) row.replaceChildren(...filled);
  // The pill is as wide as its content, but never narrower than the minimum.
  const width = Math.max(MIN_WIDTH, total);
  // The row gets the same width (style.css reads --idle-w), and the closed pill glides to it.
  row.style.setProperty("--idle-w", `${width}px`);
  setClosedAutoWidth(width);
}

// Redraw everything that shows data, then lay it out again (a new text can be wider or narrower).
function refreshAll(): void {
  // The date, the time, the hands.
  updateTime();
  // The battery.
  updateBattery();
  // The weather.
  updateWeather();
  // The weather source only keeps itself fresh while the pill wants it: ask for it exactly when the weather part is on.
  setWeatherWanted(word("idleWeatherPlace") !== "off");
  // Place the parts and size the pill.
  layout();
}

// Start everything: call this once when the page loads, BEFORE the island starts, so the pill already has its width on the very first drawing.
export function initIdle(): void {
  // The row that holds the holders.
  row = need<HTMLElement>("#idle");
  // Find every small piece once, now, while all parts are still in the page.
  const found: Pieces = { date: need("#idle-date"), time: need("#idle-time"), hourHand: need("#idle-hour"), minuteHand: need("#idle-minute"), ringArc: need("#idle-battery .level"), barFill: need("#idle-bar-fill"), percent: need("#idle-percent"), weatherIcon: need("#idle-wicon"), weatherTemp: need("#idle-wtemp") };
  pieces = found;
  // Build the three holders once (left, middle, right).
  slots = PLACES.map((place) => {
    // A plain box for the parts of this place.
    const slot = document.createElement("div");
    // style.css (.idle-slot) lays the parts out side by side.
    slot.className = `idle-slot idle-${place}`;
    // Give it back.
    return slot;
  });
  // Describe the four parts: the box, the setting for its place, the setting for its style, and how wide it is right now.
  parts = [
    // CLOCK: the two-hand picture (28 px), with or without a ring, or the digital time.
    { el: need("#idle-part-clock"), placeId: "idleClockPlace", styleId: "idleClockStyle", width: () => (word("idleClockStyle") === "digital" ? textWidth(found.time.textContent ?? "") : CLOCK_ICON) },
    // DATE: its text.
    { el: need("#idle-part-date"), placeId: "idleDatePlace", styleId: "idleDateFormat", width: () => textWidth(found.date.textContent ?? "") },
    // BATTERY: the ring (20 px), the bar (28 px) or the number. No battery information = 0 (no room).
    { el: need("#idle-part-battery"), placeId: "idleBatteryPlace", styleId: "idleBatteryStyle", width: () => (batteryLevel === null && !batteryPending ? 0 : word("idleBatteryStyle") === "bar" ? BAR : word("idleBatteryStyle") === "percent" ? textWidth(found.percent.textContent ?? "") : ICON) },
    // WEATHER: picture (20 px) and/or temperature text. No weather yet = 0 (no room).
    { el: need("#idle-part-weather"), placeId: "idleWeatherPlace", styleId: "idleWeatherStyle", width: () => {
      // Nothing yet.
      if (!getWeatherNow()) return 0;
      // The temperature text as written now.
      const temp = textWidth(found.weatherTemp.textContent ?? "");
      // Only the picture, only the temperature, or both with the small gap.
      const style = word("idleWeatherStyle");
      return style === "icon" ? ICON : style === "temp" ? temp : ICON + INNER_GAP + temp;
    } },
  ];
  // The first drawing: the real values and the layout.
  refreshAll();

  // The date and the clock only change once a minute: wait until the next full minute, update, and wait again (this repeats forever).
  const scheduleNextMinute = (): void => {
    // Ask the computer for the current moment.
    const now = new Date();
    // How many milliseconds are left until the next minute starts (+ 50 so we land just after the change, not just before it).
    const wait = 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 50;
    // After that wait, run this block once.
    window.setTimeout(() => {
      // Update the date, the time and the hands, and lay out again (the text may be wider).
      updateTime();
      layout();
      // Plan the next update.
      scheduleNextMinute();
    }, wait);
  };
  // Start the minute-by-minute updating.
  scheduleNextMinute();

  // A changed setting of the pill (place or style of a part, the date format) or the 12 / 24-hour choice: draw everything again.
  onSettingChange((id) => {
    // Only our own settings and the clock format matter here (the weather source listens to its own city and unit settings).
    if (id.startsWith("idleClock") || id.startsWith("idleDate") || id.startsWith("idleBattery") || id.startsWith("idleWeather") || id === "clockFormat") refreshAll();
  });
  // New weather (or the same weather written in another unit): show it and lay out again.
  onWeather(() => {
    // The picture and the temperature.
    updateWeather();
    // The width may have changed (or the part may have appeared).
    layout();
  });

  // The battery function is only in some browsers (WebView2 is Chromium, like Chrome, so it should be there). We look for it by hand because TypeScript does not know it.
  const getBattery = (navigator as unknown as { getBattery?: () => Promise<BatteryInfo> }).getBattery;
  // No battery information in this browser: the battery part takes no room (batteryLevel stays null).
  if (!getBattery) {
    // Say why in the console for the developer.
    console.warn("idle: navigator.getBattery does not exist here, battery part hidden");
    // The wait is over: no battery, no room for it.
    batteryPending = false;
    layout();
    // Nothing more to do for the battery.
    return;
  }
  // Ask the browser for the battery (it answers later, so we get a "promise" and use .then when it arrives). call() keeps "this" pointing at navigator, which getBattery needs.
  getBattery.call(navigator).then((battery) => {
    // Remember the level, show it and lay out again (the battery part appears now).
    batteryLevel = battery.level;
    batteryPending = false;
    updateBattery();
    layout();
    // And every time the browser says the level changed, show the new level (the number may be wider or narrower).
    battery.addEventListener("levelchange", () => {
      // Remember the new level.
      batteryLevel = battery.level;
      // Show it and lay out again.
      updateBattery();
      layout();
    });
  }).catch(() => {
    // The browser refuses (for example no battery on a desktop PC): the battery part stays out, we never show a wrong value.
    batteryPending = false;
    layout();
  });
}

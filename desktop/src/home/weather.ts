// weather.ts: the WEATHER WIDGET of the Home tab (a widget only, there is no Weather tab). It shows the weather of one city: a picture, the temperature, the city, the condition and today's high and low. Three looks (home.ts writes the size name on the box as data-size, weather.css shows the right parts): small (1 x 1: picture and temperature), medium (2 x 2: city, picture, temperature, condition, high and low) and big (3 x 2: the same, and the next hours in a row under it). The data comes from Open-Meteo (free, no key), the same service Lyra uses, asked straight from the page. The answer is kept 15 minutes, and also saved, so the widget is never empty at start. Settings (Settings > Home): the city (empty = found by the internet address, like Lyra) and Celsius / Fahrenheit.

// Bring in the Widget type, so the checker knows what a Home widget must have.
import type { Widget } from "./widgets";
// Bring in the reader of one saved setting, and the listener for changes.
import { getSetting, onSettingChange } from "../settingsStore";

// The kinds of weather the widget can draw a picture for.
type Kind = "clear" | "partly" | "cloud" | "fog" | "rain" | "snow" | "storm";

// One hour of the forecast.
type Hour = { hour: number; temp: number; kind: Kind; night: boolean };

// The weather, always in Celsius (the widget converts when it shows it).
type Weather = { city: string; temp: number; condition: string; kind: Kind; night: boolean; hi: number; lo: number; hourly: Hour[]; at: number };

// The weather codes of Open-Meteo (WMO) turned into a word and a kind of picture (the same table as Lyra's).
const CODES: Record<number, [string, Kind]> = {
  0: ["Clear", "clear"], 1: ["Mostly clear", "clear"], 2: ["Partly cloudy", "partly"], 3: ["Cloudy", "cloud"],
  45: ["Fog", "fog"], 48: ["Fog", "fog"], 51: ["Drizzle", "rain"], 53: ["Drizzle", "rain"], 55: ["Drizzle", "rain"],
  56: ["Freezing drizzle", "rain"], 57: ["Freezing drizzle", "rain"], 61: ["Light rain", "rain"], 63: ["Rain", "rain"],
  65: ["Heavy rain", "rain"], 66: ["Freezing rain", "rain"], 67: ["Freezing rain", "rain"], 71: ["Light snow", "snow"],
  73: ["Snow", "snow"], 75: ["Heavy snow", "snow"], 77: ["Snow grains", "snow"], 80: ["Showers", "rain"],
  81: ["Showers", "rain"], 82: ["Heavy showers", "rain"], 85: ["Snow showers", "snow"], 86: ["Snow showers", "snow"],
  95: ["Thunderstorm", "storm"], 96: ["Thunderstorm", "storm"], 99: ["Thunderstorm", "storm"],
};

// How long an answer is fresh (15 minutes, in milliseconds), and the shortest wait before trying again after a failure.
const FRESH_MS = 15 * 60_000;
const RETRY_MS = 30_000;
// The name under which the last answer is saved in the browser storage.
const KEY = "islet-weather";

// ---- Pictures (24 x 24, soft round shapes, colours of their own) ----
// A cloud shape (the colour is given by the caller).
const cloud = (fill: string) => `<path d="M7.500 19a4.500 4.500 0 010-9 6 6 0 0111.300 1.500A3.800 3.800 0 0118 19z" fill="${fill}"/>`;
// A sun: a round disc with eight short rays (cx, cy = centre, r = disc radius).
const sun = (cx: number, cy: number, r: number) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#ffd60a"/>` + Array.from({ length: 8 }, (_, i) => { const a = (i * Math.PI) / 4; return `<path d="M${(cx + Math.cos(a) * (r + 2)).toFixed(2)} ${(cy + Math.sin(a) * (r + 2)).toFixed(2)}L${(cx + Math.cos(a) * (r + 4)).toFixed(2)} ${(cy + Math.sin(a) * (r + 4)).toFixed(2)}" stroke="#ffd60a" stroke-width="1.600" stroke-linecap="round"/>`; }).join("");
// A crescent moon.
const moon = `<path d="M15.500 4.500A8 8 0 1019.500 15 6.500 6.500 0 0115.500 4.500z" fill="#e5e5ea"/>`;

// The picture for one kind of weather, as an svg text. night = the moon instead of the sun.
function icon(kind: Kind, night: boolean): string {
  // What goes inside the 24 x 24 picture.
  let inner: string;
  switch (kind) {
    // Clear: the sun or the moon, big.
    case "clear": inner = night ? moon : sun(12, 12, 4.500); break;
    // Partly cloudy: a small sun or moon behind a cloud.
    case "partly": inner = (night ? `<g transform="translate(-3 -3) scale(0.7)">${moon}</g>` : sun(9, 9, 3)) + cloud("#d1d1d6"); break;
    // Cloudy: one grey cloud.
    case "cloud": inner = cloud("#c7c7cc"); break;
    // Fog: three soft lines.
    case "fog": inner = `<path d="M5 9h14M4 13h16M7 17h11" stroke="#c7c7cc" stroke-width="2" stroke-linecap="round"/>`; break;
    // Rain: a darker cloud with three blue drops.
    case "rain": inner = cloud("#aeaeb2") + `<path d="M8.500 20.500l-.8 2M12.500 20.500l-.8 2M16.500 20.500l-.8 2" stroke="#64d2ff" stroke-width="1.800" stroke-linecap="round"/>`; break;
    // Snow: a cloud with three white dots.
    case "snow": inner = cloud("#c7c7cc") + `<g fill="#fff"><circle cx="8.500" cy="21.500" r="1.200"/><circle cx="12.500" cy="21.500" r="1.200"/><circle cx="16.500" cy="21.500" r="1.200"/></g>`; break;
    // Storm: a dark cloud with a yellow bolt.
    default: inner = cloud("#8e8e93") + `<path d="M12.800 15.500l-2.500 4h2.200l-1 3 3.500-4.500h-2.300z" fill="#ffd60a"/>`;
  }
  // The finished svg.
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;
}

// ---- The data ----
// The latest weather (null = none yet), when we last tried, and whether a request is running now.
let data: Weather | null = null;
let lastTry = 0;
let loading = false;
// The city the data belongs to (so a changed setting throws old data away).
let dataCity = "";

// Ask a web address and give back its answer as an object. Gives up after 7 seconds.
async function getJson<T>(url: string): Promise<T> {
  // A stop switch for a slow answer.
  const stop = new AbortController();
  const timer = window.setTimeout(() => stop.abort(), 7000);
  try {
    // Ask, and read the answer.
    const response = await fetch(url, { signal: stop.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()) as T;
  } finally {
    // The timer is not needed any more.
    window.clearTimeout(timer);
  }
}

// Find the weather of a city (empty = the city of the internet address) and give it back in the widget's own shape.
async function load(city: string): Promise<Weather> {
  // Where: latitude, longitude and the name to show.
  let lat: number, lon: number, name: string;
  if (city) {
    // A typed city: ask the geocoding service for it.
    const g = await getJson<{ results?: { latitude: number; longitude: number; name: string }[] }>(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1`);
    if (!g.results?.length) throw new Error("city not found");
    ({ latitude: lat, longitude: lon, name } = g.results[0]);
  } else {
    // No city typed: find the place by the internet address (one small request).
    const g = await getJson<{ latitude: number; longitude: number; city?: string }>("https://ipwho.is/");
    lat = g.latitude;
    lon = g.longitude;
    name = g.city || "";
  }
  // The forecast: now, the next hours (with day / night) and today's high and low.
  const d = await getJson<{
    current: { temperature_2m: number; weather_code: number; is_day: number; time: string };
    hourly: { time: string[]; temperature_2m: number[]; weather_code: number[]; is_day: number[] };
    daily: { temperature_2m_max: number[]; temperature_2m_min: number[] };
  }>(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&timezone=auto&forecast_days=2&current=temperature_2m,weather_code,is_day&hourly=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min`);
  // The word and the kind of picture for now.
  const [condition, kind] = CODES[d.current.weather_code] ?? ["", "cloud"];
  // The first hour after now (the forecast hours are named like "2026-12-11T14:00").
  const nowKey = d.current.time.slice(0, 13);
  const start = Math.max(0, d.hourly.time.findIndex((t) => t.slice(0, 13) >= nowKey)) + 1;
  // The next six hours.
  const hourly: Hour[] = d.hourly.time.slice(start, start + 6).map((t, i) => ({
    hour: Number(t.slice(11, 13)),
    temp: d.hourly.temperature_2m[start + i],
    kind: (CODES[d.hourly.weather_code[start + i]] ?? ["", "cloud"])[1],
    night: !d.hourly.is_day[start + i],
  }));
  // Everything together.
  return { city: name, temp: d.current.temperature_2m, condition, kind, night: !d.current.is_day, hi: d.daily.temperature_2m_max[0], lo: d.daily.temperature_2m_min[0], hourly, at: Date.now() };
}

// ---- The widget ----
// The box and its parts (found once, in build()).
let box: HTMLElement | undefined;
let iconEl: HTMLElement | undefined;
let tempEl: HTMLElement | undefined;
let cityEl: HTMLElement | undefined;
let condEl: HTMLElement | undefined;
let rangeEl: HTMLElement | undefined;
let hoursEl: HTMLElement | undefined;
// Is the widget on screen right now? Only then does it ask for new data.
let active = false;
// The number of the repeating timer. 0 = none.
let timer = 0;
// What the picture shows right now (so it is only redrawn when it changes).
let lastIcon = "";

// The city typed in the settings (empty = automatic).
const wantedCity = (): string => String(getSetting("weatherCity") ?? "").trim();

// A temperature in the chosen unit, rounded, with the degree sign.
function deg(celsius: number): string {
  // Fahrenheit or Celsius.
  const value = getSetting("weatherUnit") === "F" ? (celsius * 9) / 5 + 32 : celsius;
  return `${Math.round(value)}°`;
}

// The name of an hour for the hourly row ("14" in 24-hour mode, "2 PM" in 12-hour mode; it follows the clock setting).
function hourName(hour: number): string {
  // 24-hour: two digits and a colon.
  if (getSetting("clockFormat") !== "12") return `${String(hour).padStart(2, "0")}:00`;
  // 12-hour: 0 and 12 are "12".
  return `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? "AM" : "PM"}`;
}

// Write a text only when it changed.
function put(el: HTMLElement, text: string): void {
  // Only touch the page when the text is different.
  if (el.textContent !== text) el.textContent = text;
}

// Show the weather in the widget (or a quiet "No weather" line when there is none).
function paint(): void {
  // Not built yet: nothing to write.
  if (!box || !iconEl || !tempEl || !cityEl || !condEl || !rangeEl || !hoursEl) return;
  // No data: a quiet empty look.
  if (!data) {
    box.dataset.state = "empty";
    put(tempEl, "--°");
    put(cityEl, loading ? "Loading…" : "No weather");
    put(condEl, loading ? "" : "Tap to try again");
    put(rangeEl, "");
    hoursEl.replaceChildren();
    return;
  }
  // There is data.
  box.dataset.state = "ok";
  // The picture (only redrawn when the kind or day / night changed).
  const key = `${data.kind}-${data.night}`;
  if (key !== lastIcon) {
    lastIcon = key;
    iconEl.innerHTML = icon(data.kind, data.night);
  }
  // The texts.
  put(tempEl, deg(data.temp));
  // One line: "Sunny · London".
  put(cityEl, data.city || "Here");
  put(condEl, data.condition);
  put(rangeEl, `H ${deg(data.hi)}  L ${deg(data.lo)}`);
  // The hourly row (big look): a small column per hour with its name, picture and temperature.
  hoursEl.replaceChildren(
    ...data.hourly.map((h) => {
      // One column.
      const col = document.createElement("div");
      col.className = "wwx-hour";
      col.innerHTML = `<span>${hourName(h.hour)}</span><i>${icon(h.kind, h.night)}</i><b>${deg(h.temp)}</b>`;
      return col;
    }),
  );
}

// Ask for new weather. Does nothing when the data is fresh (unless force), when a request is already running, or when a failed try was too recent.
async function refresh(force = false): Promise<void> {
  // The city wanted now. A different city than the data's: the old data is wrong, throw it away.
  const city = wantedCity();
  if (data && city.toLowerCase() !== dataCity) data = null;
  // Fresh enough: nothing to do.
  if (!force && data && Date.now() - data.at < FRESH_MS) return;
  // Busy, or a try that failed a moment ago: wait.
  if (loading || (!force && Date.now() - lastTry < RETRY_MS)) return;
  // Start.
  loading = true;
  lastTry = Date.now();
  paint();
  try {
    // Ask. If the setting changed while we waited, the answer belongs to the old city and is dropped.
    const fresh = await load(city);
    if (city === wantedCity()) {
      data = fresh;
      dataCity = city.toLowerCase();
      // Save it, so the next start shows it at once.
      try { localStorage.setItem(KEY, JSON.stringify({ city: dataCity, data })); } catch { /* storage full or off: not important */ }
    }
  } catch {
    // Offline or a wrong city: keep what we had (the widget shows it) or the quiet empty look.
  } finally {
    loading = false;
    paint();
    // Tell the idle pill (and anyone else listening) that the data may have changed.
    notify();
  }
}

// Read the saved answer (if it belongs to the wanted city) so the widget is never empty at start.
function loadSaved(): void {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as { city: string; data: Weather };
    // Only use it when it is for the same city and looks right.
    if (saved.city === wantedCity().toLowerCase() && typeof saved.data?.temp === "number" && Array.isArray(saved.data?.hourly)) {
      data = saved.data;
      dataCity = saved.city;
    }
  } catch { /* broken saved text: start empty */ }
}

// The Weather widget: its id, its name, its sizes on the Home grid and the functions that build and run it.
export const weatherWidget: Widget = {
  // The name for the code (also used in the saved layout, so never change it).
  id: "weather",
  // The name people read.
  label: "Weather",
  // The three sizes on the Home grid (columns x rows): small 1 x 1 (picture and temperature), medium 2 x 2 (city, temperature, condition, high and low), big 3 x 2 (and the next hours).
  sizes: [
    { id: "small", cols: 1, rows: 1 },
    { id: "medium", cols: 2, rows: 2 },
    { id: "big", cols: 3, rows: 2 },
  ],
  // The smallest (one cell) and the biggest (3 x 2 cells) the weather widget may be made.
  limits: { minCols: 1, minRows: 1, maxCols: 3, maxRows: 2 },
  // Builds the box once.
  build: () => {
    // Make the box.
    box = document.createElement("div");
    // Its class, so weather.css can style it.
    box.className = "wwx";
    // The parts: the info (picture, temperature, city, condition, range) and the hourly row.
    box.innerHTML = `
      <div class="wwx-info">
        <div class="wwx-icon"></div>
        <div class="wwx-temp"></div>
        <div class="wwx-text">
          <div class="wwx-city"></div>
          <div class="wwx-cond"></div>
          <div class="wwx-range"></div>
        </div>
      </div>
      <div class="wwx-hours"></div>`;
    // Find the parts and remember them.
    iconEl = box.querySelector<HTMLElement>(".wwx-icon") ?? undefined;
    tempEl = box.querySelector<HTMLElement>(".wwx-temp") ?? undefined;
    cityEl = box.querySelector<HTMLElement>(".wwx-city") ?? undefined;
    condEl = box.querySelector<HTMLElement>(".wwx-cond") ?? undefined;
    rangeEl = box.querySelector<HTMLElement>(".wwx-range") ?? undefined;
    hoursEl = box.querySelector<HTMLElement>(".wwx-hours") ?? undefined;
    // A click asks again (after a failure this is the "try again").
    box.addEventListener("click", () => { void refresh(true); });
    // Read the saved answer and start listening to the settings (once), then show what we have.
    ensureInit();
    paint();
    // Give the box back to home.ts.
    return box;
  },
  // Called by home.ts: true = on screen (ask now if the data is old, then check every minute), false = not (stop).
  setActive: (on) => {
    // Remember it, and stop an old timer first.
    active = on;
    window.clearInterval(timer);
    timer = 0;
    // Not on screen: nothing more to do.
    if (!on) return;
    // Show what we have, ask if it is old, and look again every minute (refresh itself decides if it is time).
    paint();
    void refresh();
    timer = window.setInterval(() => { void refresh(); }, 60_000);
  },
};

// ---- Shared with the idle pill (src/idle.ts): the weather can also be shown on the CLOSED pill, even when no Weather widget is on Home. ----
// The weather a listener may read (temperature in Celsius, the kind of picture, day or night, the city), or null when there is none yet.
export type WeatherNow = { temp: number; kind: string; night: boolean; city: string };

// The functions that want to hear when the weather (or how it is shown) changed.
const listeners = new Set<() => void>();
// Does the idle pill want weather right now? Then this file keeps it fresh by itself (see setWeatherWanted).
let pillWanted = false;
// The repeating timer of the pill's own refresh. 0 = none.
let pillTimer = 0;
// Has ensureInit run? (It only runs once.)
let started = false;

// Tell every listener.
function notify(): void {
  // Call each one.
  for (const fn of listeners) fn();
}

// Once: read the saved answer and listen to the settings. Called by whoever needs the weather first (the widget or the pill).
function ensureInit(): void {
  // Already done.
  if (started) return;
  started = true;
  // Show the saved answer at once.
  loadSaved();
  // A changed setting (city, unit, clock format): the city asks again, the others only redraw.
  onSettingChange((id) => {
    if (id === "weatherCity") {
      // The old data belongs to another city.
      data = null;
      lastTry = 0;
      paint();
      notify();
      // Ask again when somebody is looking at it (the widget or the pill).
      if (active || pillWanted) void refresh(true);
    } else if (id === "weatherUnit" || id === "clockFormat") {
      // Same data, other way of writing it.
      paint();
      notify();
    }
  });
}

// The weather now (or null when there is none).
export function getWeatherNow(): WeatherNow | null {
  // Make sure the saved answer was read.
  ensureInit();
  // Nothing yet.
  if (!data) return null;
  // The parts a listener needs.
  return { temp: data.temp, kind: data.kind, night: data.night, city: data.city };
}

// Ask to be told when the weather changes. Gives back a function that stops the listening.
export function onWeather(fn: () => void): () => void {
  // Remember it.
  listeners.add(fn);
  // The stop function.
  return () => listeners.delete(fn);
}

// A temperature in the unit chosen in the settings, for example "14°".
export function formatTemp(celsius: number): string {
  // The same writing as the widget.
  return deg(celsius);
}

// The picture for one kind of weather (an svg text on a 24 x 24 grid).
export function weatherIcon(kind: string, night: boolean): string {
  // The same pictures as the widget.
  return icon(kind as Kind, night);
}

// The idle pill says whether it wants weather. true = keep the weather fresh (check every minute, it only asks the internet when the data is older than 15 minutes); false = stop.
export function setWeatherWanted(on: boolean): void {
  // Make sure the saved answer was read.
  ensureInit();
  // Remember it, and stop an old timer first.
  pillWanted = on;
  window.clearInterval(pillTimer);
  pillTimer = 0;
  // Not wanted: nothing more to do.
  if (!on) return;
  // Ask now if the data is old, and look again every minute.
  void refresh();
  pillTimer = window.setInterval(() => { void refresh(); }, 60_000);
}
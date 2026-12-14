// power.ts: the POWER POP-UP. When the charger is plugged in or pulled out, or the battery falls to the "low" limit, the island grows a little and shows a battery sign, a short word ("Charging", "On battery", "Low battery") and the percent. It has its own box and tells the activity manager (activities.ts) about itself; it never touches any other pop-up. The data comes from the browser's battery object (navigator.getBattery), the same one idle.ts uses, so there is no Rust code here.

// Bring in the activity manager: registerActivity tells it this pop-up exists, showActivity asks it to show the pop-up.
import { registerActivity, showActivity } from "../activities";
// Bring in getSetting: the pop-up reads its settings each time it is needed, so a change in the settings window works at once.
import { getSetting } from "../settingsStore";

// The size of the island while the power pop-up shows, in pixels. The same as the volume, brightness and Bluetooth pop-ups, so the island does not change size when you switch between them.
const POPUP_SIZE = { width: 272, height: 46 };

// The shape of the battery object the browser gives us (TypeScript does not know it yet, so we describe only the parts we use).
type BatteryInfo = {
  // The charge from 0 to 1.
  level: number;
  // true while the charger is plugged in.
  charging: boolean;
  // Lets us hear about changes ("levelchange", "chargingchange").
  addEventListener: (type: string, listener: () => void) => void;
};

// The box of this pop-up. It is built here once and put into the island by the manager.
const box = document.createElement("div");
// Give it an id, so power.css can style it.
box.id = "power-popup";
// Its content, on a 24 x 24 grid: a battery (frame, knob, charged part, and a small bolt that shows while charging), then the word, then the percent.
box.innerHTML = `
  <svg id="power-icon" viewBox="0 0 24 24" aria-hidden="true">
    <rect class="frame" x="2.5" y="7" width="16" height="10" rx="2.6" />
    <path class="knob" d="M21 10.5v3" />
    <rect class="fill" id="power-fill" x="4.5" y="9" width="12" height="6" rx="1.2" />
    <path class="bolt" d="M11.5 8.5l-2.4 3.7h3.2l-2.4 3.8" />
  </svg>
  <span id="power-name"></span>
  <span id="power-percent"></span>
`;

// The word ("Charging", "On battery" or "Low battery").
const nameEl = box.querySelector<HTMLElement>("#power-name")!;
// The percent on the right.
const percentEl = box.querySelector<HTMLElement>("#power-percent")!;
// The charged part of the little battery. Its width goes from 0 to 12 grid units.
const fillEl = box.querySelector<SVGElement>("#power-fill")!;

// Tell the manager about this pop-up. priority 10: it is a thing that just happened right now, like Bluetooth. waits: false = if something stronger takes the island, this news is dropped (it would be out of date later). ms: the default time on screen; showPower replaces it with the setting every time.
registerActivity({ id: "power", priority: 10, waits: false, ms: 3000, element: box, size: () => POPUP_SIZE });

// What kind of news the pop-up shows.
export type PowerKind = "charging" | "battery" | "low";

// Show the pop-up. kind says what happened, level is the charge from 0 to 1. The console test uses this too.
export function showPower(kind: PowerKind, level: number): void {
  // The setting "off" means: never show this pop-up.
  if (getSetting("powerPillEnabled") === "off") return;
  // Keep the level inside 0..1 and turn it into a whole percent.
  const percent = Math.round(Math.min(1, Math.max(0, level)) * 100);
  // The word that says what happened.
  nameEl.textContent = kind === "charging" ? "Charging" : kind === "low" ? "Low battery" : "On battery";
  // The percent with its sign.
  percentEl.textContent = `${percent}%`;
  // The charged part of the little battery: 12 grid units is full.
  fillEl.setAttribute("width", String(Math.max(0.5, 12 * (percent / 100))));
  // Tell power.css what to show (green for charging, red for low, plain white for on battery).
  box.dataset.kind = kind;
  // How long it stays on screen: the setting is in seconds, the manager wants milliseconds.
  showActivity("power", Number(getSetting("powerSeconds")) * 1000);
}

// Start listening to the battery. main.ts calls this once.
export function initPower(): void {
  // The battery function is only in some browsers (WebView2 is Chromium, so it should be there). We look for it by hand because TypeScript does not know it.
  const getBattery = (navigator as unknown as { getBattery?: () => Promise<BatteryInfo> }).getBattery;
  // No battery information here (for example a plain test browser): nothing to do.
  if (!getBattery) return;
  // Ask the browser for the battery (it answers later, so we get a "promise" and use .then when it arrives). call() keeps "this" pointing at navigator, which getBattery needs.
  getBattery.call(navigator).then((battery) => {
    // What we last knew: is the charger in? (This is only read here at the start, so the start itself never shows a pop-up.)
    let wasCharging = battery.charging;
    // true once we already announced "low" for this round of discharging, so it shows only ONCE and not at every percent.
    let lowShown = false;
    // The charger was plugged in or pulled out.
    battery.addEventListener("chargingchange", () => {
      // Ignore a "change" that is not a change (some systems repeat it).
      if (battery.charging === wasCharging) return;
      // Remember the new state.
      wasCharging = battery.charging;
      // A plugged-in charger means we can warn about low again next time.
      if (battery.charging) lowShown = false;
      // Show the news.
      showPower(battery.charging ? "charging" : "battery", battery.level);
    });
    // The charge changed a little.
    battery.addEventListener("levelchange", () => {
      // The limit from the settings, in percent (0 to 1 for the comparison).
      const limit = Number(getSetting("powerLowPercent")) / 100;
      // Above the limit (or charging) the warning is ready again.
      if (battery.charging || battery.level > limit) {
        lowShown = false;
        return;
      }
      // At or under the limit while discharging, and not yet announced: warn once.
      if (!lowShown) {
        lowShown = true;
        showPower("low", battery.level);
      }
    });
  }).catch(() => {
    // The browser refuses (for example a desktop PC with no battery): there is simply no power pop-up.
  });
}

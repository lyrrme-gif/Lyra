// calendar.ts: the CALENDAR WIDGET of the Home tab (the only calendar and the only date). Three looks: small (1 x 1: the DATE look from date.ts, the short weekday and a big day number), medium (2 x 2: the month grid, today marked) and big (4 x 2: the month grid and today's date big beside it). One box holds all the parts; home.css shows the right ones for the size (home.ts writes the size name on the box as data-size). The week starts on Monday. It only does work while it is on screen.

// Bring in the Widget type, so the checker knows what a Home widget must have.
import type { Widget } from "./widgets";
// Bring in the date look (the small form): building it and writing today's date into it.
import { buildDate, paintDate } from "./date";

// The month title (for example "December 2026").
let titleText: HTMLElement | undefined;
// The 42 day cells of the month grid (6 weeks x 7 days: the most a month can need).
let cells: HTMLElement[] = [];
// The three texts of the big size's side panel: weekday, day number, month and year.
let sideWeekday: HTMLElement | undefined;
let sideNum: HTMLElement | undefined;
let sideMonth: HTMLElement | undefined;
// What is written right now (the date as text). We only write again when the day changed.
let last = "";
// The number of the repeating timer (so we can stop it). 0 = no timer is running.
let timer = 0;

// Write this month and today into the widget (does nothing when the day is the same as before).
function paint(): void {
  // Not built yet: nothing to write.
  if (!titleText || !sideWeekday || !sideNum || !sideMonth) return;
  // Right now.
  const now = new Date();
  // The year, month (0 to 11) and day of today.
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();
  // The same day as last time: the screen is already right.
  const key = `${year}-${month}-${today}`;
  if (key === last) return;
  // Remember it.
  last = key;
  // The small look (weekday and day number).
  paintDate();
  // The title, for example "December 2026".
  titleText.textContent = now.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  // The side panel of the big size: the weekday, the day number, and the month with the year.
  sideWeekday.textContent = now.toLocaleDateString("en-GB", { weekday: "long" });
  sideNum.textContent = String(today);
  sideMonth.textContent = now.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  // How many empty cells come before the 1st: getDay() gives Sunday = 0 ... Saturday = 6, and "+ 6, % 7" turns it into Monday = 0 ... Sunday = 6.
  const lead = (new Date(year, month, 1).getDay() + 6) % 7;
  // How many days this month has: day 0 of the NEXT month is the last day of this one.
  const days = new Date(year, month + 1, 0).getDate();
  // Fill every cell of the month grid: cell number i shows day (i - lead + 1), or nothing when that is before the 1st or after the last day.
  cells.forEach((cell, i) => {
    // The day this cell shows (zero or less, or more than the month has, means "empty").
    const day = i - lead + 1;
    const valid = day >= 1 && day <= days;
    // The text: the number, or nothing.
    cell.textContent = valid ? String(day) : "";
    // Mark today (home.css draws a circle round it).
    cell.dataset.today = valid && day === today ? "true" : "false";
  });
}

// The Calendar widget: its id, its name, its sizes on the Home grid and the functions that build and run it.
export const calendarWidget: Widget = {
  // The name for the code (also used in the saved layout, so never change it).
  id: "calendar",
  // The name people read.
  label: "Calendar",
  // The three sizes on the Home grid (columns x rows): small 1 x 1 (the date), medium 2 x 2 (the month), big 4 x 2 (the month and today's date beside it).
  sizes: [
    { id: "small", cols: 1, rows: 1 },
    { id: "medium", cols: 2, rows: 2 },
    { id: "big", cols: 4, rows: 2 },
  ],
  // The smallest (one cell: just the date) and the biggest (4 x 2 cells: the month and today's date) the calendar may be made.
  limits: { minCols: 1, minRows: 1, maxCols: 4, maxRows: 2 },
  // Builds the box once.
  build: () => {
    // Make the box.
    const box = document.createElement("div");
    // Its class, so home.css can style it.
    box.className = "wcal";
    // The weekday letters (Monday first), one small box each, and 42 empty day boxes for the month (filled by paint()).
    const letters = ["M", "T", "W", "T", "F", "S", "S"];
    const monthHead = letters.map((letter) => `<span class="wcal-head">${letter}</span>`).join("");
    const monthDays = Array.from({ length: 42 }, () => `<span class="wcal-day"></span>`).join("");
    // The date look (small size, filled below), the main part (the title and the month grid) and the side panel on the right (only the big size shows it).
    box.innerHTML = `
      <div class="wcal-date"></div>
      <div class="wcal-main">
        <div class="wcal-title"></div>
        <div class="wcal-grid">${monthHead}${monthDays}</div>
      </div>
      <div class="wcal-side">
        <div class="wcal-side-weekday"></div>
        <div class="wcal-side-num"></div>
        <div class="wcal-side-month"></div>
      </div>`;
    // Put the date look into its place.
    box.querySelector(".wcal-date")?.appendChild(buildDate());
    // Find the title, the day boxes and the side texts and remember them.
    titleText = box.querySelector<HTMLElement>(".wcal-title") ?? undefined;
    cells = Array.from(box.querySelectorAll<HTMLElement>(".wcal-day"));
    sideWeekday = box.querySelector<HTMLElement>(".wcal-side-weekday") ?? undefined;
    sideNum = box.querySelector<HTMLElement>(".wcal-side-num") ?? undefined;
    sideMonth = box.querySelector<HTMLElement>(".wcal-side-month") ?? undefined;
    // Write everything once, so the box is never empty.
    paint();
    // Give the box back to home.ts.
    return box;
  },
  // Called by home.ts: true = on screen (check the day every minute, because midnight can pass), false = not (stop the timer).
  setActive: (on) => {
    // Always stop an old timer first, so there is never more than one.
    window.clearInterval(timer);
    // 0 = no timer.
    timer = 0;
    // Not on screen: nothing more to do.
    if (!on) return;
    // Show the month at once, then check again every minute.
    paint();
    timer = window.setInterval(paint, 60000);
  },
};

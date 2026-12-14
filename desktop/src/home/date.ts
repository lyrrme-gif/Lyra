// date.ts: the DATE LOOK. It is not a widget of its own any more: it is the SMALL form of the Calendar widget (calendar.ts puts it inside its box and shows it only when the calendar is small). It shows the short weekday (for example "FRI") and a big day number (for example "11"). The look is in home.css (.wdate).

// The two text pieces of the box (found once, in buildDate()).
let weekdayText: HTMLElement | undefined;
let numText: HTMLElement | undefined;
// What is written right now (weekday and number joined). We only write again when it is different.
let last = "";

// Write today's weekday and day number (does nothing when it is the same as before).
export function paintDate(): void {
  // Not built yet: nothing to write.
  if (!weekdayText || !numText) return;
  // Right now.
  const now = new Date();
  // The short weekday ("Fri") and the day number ("11").
  const weekday = now.toLocaleDateString("en-GB", { weekday: "short" });
  const num = String(now.getDate());
  // Both together are the "key": the same key means the screen is already right.
  const key = `${weekday}|${num}`;
  if (key === last) return;
  // Remember it and write both pieces.
  last = key;
  weekdayText.textContent = weekday;
  numText.textContent = num;
}

// Builds the date box once and gives it back (calendar.ts puts it inside the calendar).
export function buildDate(): HTMLElement {
  // Make the box.
  const box = document.createElement("div");
  // Its class, so home.css can style it.
  box.className = "wdate";
  // The weekday line on top, then the line with the day number.
  box.innerHTML = `<div class="wdate-weekday"></div><div class="wdate-line"><span class="wdate-num"></span></div>`;
  // Find the pieces and remember them.
  weekdayText = box.querySelector<HTMLElement>(".wdate-weekday") ?? undefined;
  numText = box.querySelector<HTMLElement>(".wdate-num") ?? undefined;
  // Write the date once, so the box is never empty.
  paintDate();
  // Give the box back.
  return box;
}

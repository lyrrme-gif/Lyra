// idleText.ts: how the date and the time are written on the idle pill. Shared by the island (idle.ts) and the preview pill in the settings window (idlePreview.ts), so both always write them the same way.

// The date written in a format: "wdm" = Wed 9 Dec (also anything unknown), "dm" = 9 Dec, "wd" = Wed 9, "num" = 09/12.
export function dateText(now: Date, format: string): string {
  // "9 Dec".
  if (format === "dm") return now.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  // "Wed 9".
  if (format === "wd") return now.toLocaleDateString("en-GB", { weekday: "short", day: "numeric" }).replace(",", "");
  // "09/12".
  if (format === "num") return now.toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit" });
  // Anything else = "Wed 9 Dec" (the weekday, the day number, the month; the comma en-GB may add is cut).
  return now.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
}

// The time for the digital clock: "3:05 PM" when clockFormat is "12", else "15:05".
export function timeText(now: Date, clockFormat: string): string {
  // 12-hour.
  if (clockFormat === "12") return now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
  // 24-hour.
  return now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
}

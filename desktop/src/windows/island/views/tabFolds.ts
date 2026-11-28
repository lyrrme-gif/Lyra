// Tabs that have no entry of their own in the tab bar / dots (they used to be listed here together with the removed dock scroller).

/** Houman (user: "too many tabs"): tabs that have no entry of their own in the tab bar / dots. Value = the tab whose icon stays lit while they are open.
 *  The 8 Home ones are reached from the icon row on the Home tab (tabs/mochi/home.ts), Calendar is reached from the Timer's bottom bar (Timer + Calendar = one "Time" entry).
 *  They all still exist as views (wheel, voice, the Home icons). */
export const FOLDED_INTO: Record<string, string> = {
  weather: "overview", recognition: "overview", prompt: "overview",
  camera: "overview", stats: "overview", record: "overview", volume: "overview", translate: "overview",
  calendar: "timer",
};
export const HOME_FOLDED = new Set<string>(Object.keys(FOLDED_INTO));

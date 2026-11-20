// Settings extras (phase 9): small helpers shared by the Meetings, Dictionary, Snippets, Voice shortcuts, Plugins and
// Activity log panels. Nothing here talks to the backend by itself; the panels use api() from panelBasics.

import { h } from "../../../shared/views/dom";
import { segmented } from "../uiKit";
import { select, type DictationKit } from "./panelBasics";

export type Kid = Node | string | null | undefined | false;
/** The building blocks main.ts already has (same ones the Dictation panels get). */
export type Kit = Pick<DictationKit, "card" | "item" | "toggle" | "confirmButton" | "flashSaved">;
type PrefVal = boolean | number | string;
/** What a backend preference group (main.ts loadPrefs) looks like from here. */
export interface PrefsLike { data: Record<string, PrefVal>; set(key: string, value: PrefVal): void }

/** 83 -> "1:23", 3725 -> "1:02:05". */
export function fmtClock(t: number): string {
  const x = Math.max(0, Math.round(t));
  const m = Math.floor(x / 60), s = x % 60;
  return x >= 3600 ? `${Math.floor(x / 3600)}:${String(m % 60).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** Unix seconds -> "Nov 15, 2026, 6:42 PM". */
export const fmtWhen = (sec: number): string => new Date(sec * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

/** "just now", "5 min ago", "yesterday", else the date. */
export function fmtAgo(sec: number): string {
  const d = Date.now() / 1000 - sec;
  if (d < 60) return "just now";
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86400) return `${Math.floor(d / 3600)} h ago`;
  if (d < 172800) return "yesterday";
  return new Date(sec * 1000).toLocaleDateString([], { dateStyle: "medium" });
}

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

/** Hands the user a small text file (the webview's own download). */
export function saveTextFile(name: string, text: string, mime = "text/markdown"): void {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: mime })), download: name });
  document.body.append(a);
  a.click();
  a.remove();
}

/** A switch bound to a backend preference; a missing value counts as `def`. */
export function prefSwitch(kit: Kit, p: PrefsLike, key: string, def: boolean): HTMLElement {
  return kit.toggle(p.data[key] === undefined ? def : p.data[key] !== false, (v) => p.set(key, v));
}

/** A dropdown bound to a backend preference, for a few ready-made values. A saved value that is not in the list stays selectable. */
export function prefPick(p: PrefsLike, key: string, options: Array<[string, string]>, fallback: string | number): HTMLSelectElement {
  const cur = String(p.data[key] ?? fallback);
  const list = options.some(([v]) => v === cur) ? options : [...options, [cur, cur] as [string, string]];
  return select(list, cur, (v) => p.set(key, typeof fallback === "number" ? Number(v) : v));
}

/**
 * One page, several sections, one pill switcher on top (like the Dictation page).
 * While the page is being searched every section shows, so a hit inside a hidden section is never lost.
 * Returns [switcher, ...sections]: append them to the page.
 */
export function sectionSwitcher(sections: Array<[string, string, HTMLElement]>, initial?: string): HTMLElement[] {
  let cur = initial ?? sections[0][0];
  const searchBox = (): HTMLInputElement | null => document.querySelector<HTMLInputElement>("input.search");
  const apply = (): void => {
    const searching = !!searchBox()?.value.trim();
    for (const [k, , el] of sections) el.hidden = !searching && k !== cur;
    sw.style.display = searching ? "none" : "";
  };
  const sw = segmented(sections.map(([k, label]) => [k, label] as [string, string]), cur, (v) => { cur = v; apply(); });
  sw.classList.add("p9-switch");
  // Searching (and leaving the search) happens in the sidebar, outside this page: follow it.
  document.addEventListener("input", (e) => { if ((e.target as HTMLElement | null)?.classList?.contains("search")) apply(); }, true);
  document.addEventListener("click", () => queueMicrotask(apply), true);
  document.addEventListener("keyup", (e) => { if (e.key === "Escape") queueMicrotask(apply); }, true);
  apply();
  return [sw, ...sections.map(([, , el]) => el)];
}

/** A small pill with a tone, for "Summary", "Bundled", "Undone" ... */
export function badge(text: string, tone: "ok" | "warn" | "info" | "idle" = "idle"): HTMLElement {
  return h("span", { class: `p9-badge ${tone}`, text });
}

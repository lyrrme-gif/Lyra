// Settings → Game mode → Game list: one game per row, with a remove button on each and a box to add another.
//
// The list is still stored the way the backend reads it: one text setting (`game_mode_apps`), names separated by
// commas (engine/core/game_mode.py splits on commas, semicolons and new lines). So an older, hand-typed list keeps
// working, and "Scan for games" can hand its result straight to `set()`.
//
//   const list = gameListEditor(savedText, (text) => featPrefs.set("game_mode_apps", text));
//   list.el            // put this in a row
//   list.set(newText)  // the list changed elsewhere (a scan): redraw it

import "./gameList.css";
import { h } from "../../shared/views/dom";

/** The engine treats "Valorant" and "valorant.exe" as the same program, so the list does too. */
const keyOf = (name: string): string => name.toLowerCase().replace(/\.exe$/i, "");

/** "cs2.exe, Valorant; apex" → ["apex", "cs2.exe", "Valorant"]: trimmed, no empties, no repeats (any case), A to Z. */
export function parseGames(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of String(raw ?? "").split(/[,;\n]/)) {
    const name = cleanName(part);
    const key = keyOf(name);
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

export const serializeGames = (games: string[]): string => games.join(", ");

/** What was typed or pasted, as a program name: quotes and a full path (C:\Games\cs2.exe) are cut down to cs2.exe. */
function cleanName(s: string): string {
  let n = String(s ?? "").trim().replace(/^["']+|["']+$/g, "").trim();
  n = n.replace(/^.*[\\/]/, "");              // keep the file name of a pasted path
  return n.replace(/[,;]/g, "").trim();
}

const PAD = `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 11h4M8 9v4"/><circle cx="15.5" cy="10.5" r=".6" fill="currentColor"/><circle cx="17.5" cy="12.5" r=".6" fill="currentColor"/><path d="M7.2 6h9.6a4.2 4.2 0 0 1 4.1 3.3l.9 4.4a3 3 0 0 1-5.3 2.4L15 14.5H9l-1.5 1.6a3 3 0 0 1-5.3-2.4l.9-4.4A4.2 4.2 0 0 1 7.2 6z"/></svg>`;
const CROSS = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`;

export interface GameListEditor {
  el: HTMLElement;
  /** Replace the list (text as stored) and redraw it. Does not call onChange. */
  set(raw: string): void;
}

export function gameListEditor(initial: string, onChange: (text: string) => void): GameListEditor {
  let games = parseGames(initial);

  const count = h("div", { class: "gl-count" });
  const list = h("div", { class: "gl-list", role: "list", "aria-label": "Games" });
  const empty = h("div", { class: "gl-empty", text: "No games yet. Press “Scan for games” above, or add one below." });
  const input = h("input", { class: "input gl-input", type: "text", placeholder: "Add a program, e.g. cs2.exe", "aria-label": "Add a game", spellcheck: "false", autocomplete: "off" }) as HTMLInputElement;
  const addBtn = h("button", { class: "btn gl-add-btn", type: "button", text: "Add" }) as HTMLButtonElement;
  const note = h("div", { class: "gl-note", role: "status", "aria-live": "polite" });

  const commit = (): void => onChange(serializeGames(games));

  const draw = (flash?: string): void => {
    list.replaceChildren();
    for (const name of games) {
      const m = /^(.*?)(\.exe)?$/i.exec(name);
      const row = h("div", { class: "gl-row", role: "listitem" },
        h("span", { class: "gl-ico", html: PAD }),
        h("span", { class: "gl-name", title: name }, m?.[1] ?? name, m?.[2] ? h("span", { class: "gl-ext", text: m[2] }) : null),
        h("button", {
          class: "gl-x", type: "button", title: `Remove ${name}`, "aria-label": `Remove ${name}`, html: CROSS,
          onclick: () => { games = games.filter((g) => g !== name); draw(); commit(); },
        }));
      if (flash && keyOf(name) === keyOf(flash)) {
        row.classList.add("flash");
        window.setTimeout(() => row.scrollIntoView({ block: "nearest" }), 0);
      }
      list.append(row);
    }
    empty.hidden = games.length > 0;
    list.hidden = games.length === 0;
    count.textContent = games.length === 0 ? "" : games.length === 1 ? "1 game" : `${games.length} games`;
  };

  const add = (): void => {
    const raw = input.value;
    // Several at once are fine too: "cs2.exe, valorant.exe" or one per line.
    const typed = parseGames(raw);
    if (!typed.length) { note.textContent = raw.trim() ? "That is not a program name." : ""; input.focus(); return; }
    const have = new Set(games.map(keyOf));
    const fresh = typed.filter((g) => !have.has(keyOf(g)));
    if (!fresh.length) {
      note.textContent = typed.length === 1 ? `${typed[0]} is already in the list.` : "Those are already in the list.";
      draw(games.find((g) => keyOf(g) === keyOf(typed[0])));   // flash the row that is already there
      input.select();
      return;
    }
    games = parseGames(serializeGames([...games, ...fresh]));
    input.value = "";
    note.textContent = "";
    draw(fresh[0]);
    commit();
    input.focus();
  };
  addBtn.addEventListener("click", add);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
  input.addEventListener("input", () => { note.textContent = ""; });

  const el = h("div", { class: "gl" },
    h("div", { class: "gl-head" }, h("span", { class: "gl-hint", text: "Programs that switch game mode on while they run. One game per line; the program name is enough, e.g. cs2.exe." }), count),
    list, empty,
    h("div", { class: "gl-add" }, input, addBtn),
    note);
  draw();

  return {
    el,
    set(raw: string) { games = parseGames(raw); note.textContent = ""; draw(); },
  };
}

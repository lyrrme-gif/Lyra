// gamesPanel.ts: the GAME LIST part of the settings window (under the Game mode settings). It shows every game game mode reacts to, lets the user switch one off, remove it, add a program by hand, and press "Scan for games" to find newly installed ones. It only edits the list (gameList.ts); the island window hears the change and tells Rust.

// Bring in the list functions: read the list, save it, scan for games, add one by hand.
import { loadGames, saveGames, scanForGames, addGame } from "./gameList";

// A short message under the scan button ("Found 2 new games", an error ...). It lives here so it survives a redraw of the panel.
let status = "";
// Is a scan running right now? (The button is disabled and says "Scanning...".)
let scanning = false;

// Make a small element with a CSS class and some text. A helper so the code below stays short.
function make<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  // Create the element.
  const element = document.createElement(tag);
  // Give it the class (when there is one).
  if (className) element.className = className;
  // Give it the text (when there is one). textContent is safe: it never reads text as HTML.
  if (text !== undefined) element.textContent = text;
  // Hand it back.
  return element;
}

// Build the whole panel. The settings window calls it again (to redraw) whenever the list changes.
// "redraw" is the function that redraws the panel: the scan button needs it to show "Scanning..." and the result.
export function makeGamesPanel(redraw: () => void): HTMLElement {
  // The panel box.
  const panel = make("div", "games");
  // The title line: "Games" on the left, the scan button on the right.
  const head = make("div", "games-head");
  // The title.
  head.append(make("div", "games-title", "Games"));
  // The scan button.
  const scan = make("button", "games-button", scanning ? "Scanning..." : "Scan for games");
  // A plain button, no form.
  scan.type = "button";
  // While a scan runs, it cannot be pressed again.
  scan.disabled = scanning;
  // Pressing it scans the PC. It only ADDS games it has not seen; nothing you changed is touched.
  scan.addEventListener("click", () => {
    // Remember that we are scanning and redraw, so the button changes at once.
    scanning = true;
    // Clear the old message.
    status = "";
    // Redraw.
    redraw();
    // The scan itself (a few seconds, done by Rust in the background).
    scanForGames()
      // It worked: say how many games are new.
      .then((added) => {
        // One of three messages.
        status = added === 0 ? "No new games found." : added === 1 ? "Found 1 new game." : `Found ${added} new games.`;
      })
      // It failed (for example this page is open in a plain browser, with no Rust behind it).
      .catch(() => {
        // Say so.
        status = "The scan could not run.";
      })
      // Either way, the scan is over: redraw with the final text.
      .finally(() => {
        // Not scanning any more.
        scanning = false;
        // Redraw.
        redraw();
      });
  });
  // Put the button into the title line.
  head.append(scan);
  // The title line is done.
  panel.append(head);
  // The message under it (empty text takes no room).
  panel.append(make("div", "help", status || "The first start scanned for games by itself. Game mode only reacts to the games switched on in this list."));
  // The games, as they are saved now.
  const games = loadGames();
  // An empty list gets a hint instead of nothing.
  if (games.length === 0) panel.append(make("div", "games-empty", "No games yet. Press \"Scan for games\" or add one below."));
  // One row per game, in the saved order.
  games.forEach((game, index) => {
    // The row box.
    const row = make("div", "game-row");
    // The checkbox: on = game mode reacts to this game.
    const check = make("input");
    // It is a checkbox.
    check.type = "checkbox";
    // Show whether the game is on.
    check.checked = game.enabled;
    // Switching it saves the list (the island window hears it and tells Rust).
    check.addEventListener("change", () => {
      // Read the list fresh (another window may have changed it), change this one, save.
      const list = loadGames();
      // The same game must still be at that position.
      if (list[index]) list[index].enabled = check.checked;
      // Save (this also redraws through the change listener).
      saveGames(list);
    });
    // The name and the program names under it.
    const text = make("div", "game-text");
    // The game's name.
    text.append(make("div", undefined, game.name));
    // Its programs and where it was found, in quiet small text.
    text.append(make("div", "help", `${game.exes.join(", ")}${game.source ? "  -  " + game.source : ""}`));
    // The remove button.
    const remove = make("button", "reset", "Remove");
    // A plain button, no form.
    remove.type = "button";
    // Removing deletes the game from the list. (A later scan may add it again if it is still installed: switch it off instead to keep it away.)
    remove.addEventListener("click", () => {
      // Read the list fresh, drop this entry, save.
      const list = loadGames();
      // Remove one entry at this position.
      list.splice(index, 1);
      // Save.
      saveGames(list);
    });
    // Put the three parts into the row.
    row.append(check, text, remove);
    // Put the row into the panel.
    panel.append(row);
  });
  // The "add by hand" line: a name box, a program box and a button.
  const add = make("div", "games-add");
  // The game's name (optional).
  const nameBox = make("input");
  // Plain text.
  nameBox.type = "text";
  // A hint inside the empty box.
  nameBox.placeholder = "Name (optional)";
  // The program's file name (needed).
  const exeBox = make("input");
  // Plain text.
  exeBox.type = "text";
  // A hint inside the empty box.
  exeBox.placeholder = "Program, e.g. cs2.exe";
  // The add button.
  const addButton = make("button", "games-button", "Add");
  // A plain button, no form.
  addButton.type = "button";
  // Pressing it adds the game (the list saves and redraws by itself when it worked).
  addButton.addEventListener("click", () => {
    // Try to add. False = nothing typed, or the program is already in the list.
    if (!addGame(nameBox.value, exeBox.value)) {
      // Tell the user why nothing happened.
      status = exeBox.value.trim() === "" ? "Type the program's file name first." : "That program is already in the list.";
      // Redraw to show the message.
      redraw();
    }
  });
  // Put the three controls into the add line.
  add.append(nameBox, exeBox, addButton);
  // Put the add line at the end of the panel.
  panel.append(add);
  // The finished panel.
  return panel;
}

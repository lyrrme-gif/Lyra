// THE SETTINGS WINDOW PAGE. It draws the sidebar (from SECTIONS) and the rows of the chosen section (from settingsOf), and writes every change with setSetting. It knows nothing about the island: the island will listen to the same store later (step 4).

// Bring in the sections and the helper that gives the settings of one section.
import { SECTIONS, settingsOf, type Setting } from "./settings";
// Bring in the games panel (the list of games under the Game mode settings) and the function that tells us when the list changes.
import { makeGamesPanel } from "./gamesPanel";
// Bring in onGamesChange: it calls us when the game list changes, here or in the island window.
import { onGamesChange } from "./gameList";
// Bring in the app list panel of the Music page, and the function that tells us when that list changes.
import { makeMusicPanel } from "./musicPanel";
// Bring in onAppsChange.
import { onAppsChange } from "./musicList";
// Bring in the preview pill of the Music page (drag the parts of the music pill to their places).
import { makeMusicPreview } from "./musicPreview";
// Bring in the preview pill of the Idle page (drag the clock, date, battery and weather to their places) and the place settings it edits.
import { makeIdlePreview, IDLE_PLACES } from "./idlePreview";
// Bring in the preview of the Edge docks page, and the "the user is dragging" flag it shares with the sliders.
import { makeEdgePreview, live } from "./edgePreview";
// Bring in how the settings are arranged in cards and which control each one gets.
import { groupOf, controlOf } from "./settingsGroups";
// The editor that builds a list of buttons by choosing them, and what is on the edge docks.
import { makeListEditor, type Choice } from "./listEditor";
import { BUILTIN, MAX_ITEMS, loadItems, saveValues, type Side } from "./edgeItems";
// invoke = call a Rust command (the folder window).
import { invoke } from "@tauri-apps/api/core";
// The settings that the preview pill edits, so the page shows no drop-down row for them.
const MUSIC_PLACES = ["musicArtPlace", "musicTextPlace", "musicWavePlace"];
// Bring in the store: read the current value, change one, reset one, reset all, and hear about changes.
import { loadSettings, getSetting, setSetting, resetSetting, resetAllSettings, onSettingChange } from "./settingsStore";

// Find an element on the page by its id. If it is missing the page is broken, so we stop with a clear message instead of failing later.
function byId<T extends HTMLElement>(id: string): T {
  // Ask the page for the element.
  const element = document.getElementById(id);
  // Not found: stop and say which one.
  if (!element) throw new Error("settings.html has no element with id " + id);
  // Found: hand it back (we trust the caller that it is the right kind of element).
  return element as T;
}

// The three boxes we fill, and the big reset button.
const sidebar = byId<HTMLElement>("sidebar");
// The big title of the chosen section.
const pageTitle = byId<HTMLElement>("page-title");
// The box that holds the rows.
const rows = byId<HTMLElement>("rows");
// The "Reset all settings" button.
const resetAllButton = byId<HTMLButtonElement>("reset-all");

// Which section is open now. It starts with the first one (Island).
let currentSection: string = SECTIONS[0].id;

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

// Things on the open page that can refresh themselves without rebuilding the page (sliders, the edge preview). Used while the user is dragging.
let syncers: (() => void)[] = [];

// A choice drawn as a row of buttons, the chosen one filled in.
function makeSegments(setting: Setting): HTMLElement {
  // The box around the buttons.
  const box = make("div", "seg");
  // One button per option.
  for (const option of setting.options ?? []) {
    // The button, marked when it is the current value.
    const button = make("button", getSetting(setting.id) === option.value ? "on" : "", option.label);
    // A plain button.
    button.type = "button";
    // A click chooses it.
    button.addEventListener("click", () => setSetting(setting.id, option.value));
    // Into the box.
    box.append(button);
  }
  // Done.
  return box;
}

// An on / off switch for a choice whose values are "on" and "off".
function makeToggle(setting: Setting): HTMLElement {
  // Is it on now?
  const on = getSetting(setting.id) === "on";
  // The switch is a button (the css draws the track and the knob).
  const button = make("button", on ? "switch on" : "switch");
  // A plain button.
  button.type = "button";
  // Tell screen readers it is a switch, its state and its name.
  button.setAttribute("role", "switch");
  button.setAttribute("aria-checked", String(on));
  button.setAttribute("aria-label", setting.label);
  // A click flips it.
  button.addEventListener("click", () => setSetting(setting.id, on ? "off" : "on"));
  // Done.
  return button;
}

// A slider for a number, with the value written next to it.
function makeSlider(setting: Setting): HTMLElement {
  // The box around the slider and its number.
  const box = make("div", "slider");
  // The slider itself.
  const input = make("input");
  input.type = "range";
  // Its limits and step.
  input.min = String(setting.min ?? 0);
  input.max = String(setting.max ?? 100);
  input.step = String(setting.step ?? 1);
  // Its name for screen readers.
  input.setAttribute("aria-label", setting.label);
  // The written value.
  const out = make("span", "slider-value");
  // Show the stored value on both.
  const sync = (): void => {
    input.value = String(getSetting(setting.id));
    out.textContent = `${getSetting(setting.id)} ${setting.unit ?? ""}`;
  };
  sync();
  // Refresh it too when something else changes the value during a drag.
  syncers.push(sync);
  // While it moves: save at once (the real island follows live), without rebuilding the page.
  input.addEventListener("input", () => {
    live.busy = true;
    setSetting(setting.id, Number(input.value));
    sync();
  });
  // Let go (or left with the keyboard): the page may rebuild again.
  for (const type of ["change", "pointerup", "pointercancel", "blur"]) input.addEventListener(type, () => (live.busy = false));
  // Done.
  box.append(input, out);
  return box;
}

// What a shortcut pill button can be, besides an app, file, folder or link. The values are the words shortcuts.ts understands.
const SHORTCUT_CHOICES: Choice[] = [
  { value: "shazam", label: "Shazam (find the song)" },
  { value: "record", label: "Record (start / stop)" },
  { value: "home", label: "Home tab" },
  { value: "music", label: "Music tab" },
  { value: "timer", label: "Timer tab" },
  { value: "todo", label: "To-do tab" },
  { value: "clipboard", label: "Clipboard tab" },
  { value: "tab:record", label: "Record tab" },
  { value: "controls", label: "Controls tab" },
];

// The list of buttons of one shortcut side. The saved value stays one text with | between the words.
function makeButtons(setting: Setting): HTMLElement {
  const read = (): string[] => String(getSetting(setting.id)).split("|").map((word) => word.trim()).filter(Boolean);
  return makeListEditor({ read, write: (values) => setSetting(setting.id, values.join("|")), choices: SHORTCUT_CHOICES, apps: true, max: 8 });
}

// A folder setting: the chosen folder and a button that opens the Windows folder window.
function makeFolder(setting: Setting): HTMLElement {
  const box = make("div", "folder");
  const chosen = String(getSetting(setting.id));
  const path = make("span", "folder-path", chosen || "OBS's own folder");
  path.title = chosen;
  const choose = make("button", "reset", "Choose folder...");
  choose.type = "button";
  choose.addEventListener("click", () => {
    // null = the window was closed without choosing.
    invoke<string | null>("pick_path", { kind: "folder" })
      .then((folder) => folder && setSetting(setting.id, folder))
      .catch(() => (path.textContent = "Restart the app and try again"));
  });
  box.append(path, choose);
  return box;
}

// The card with the buttons of one edge dock.
function dockCard(side: Side): HTMLElement[] {
  const card = make("div", "card");
  const row = make("div", "row stack");
  row.append(
    makeListEditor({
      read: () => loadItems(side).map((item) => (item.kind === "app" ? item.target : item.kind)),
      // The island window hears the change through the browser storage; this page redraws itself.
      write: (values) => {
        saveValues(side, values);
        renderPage();
      },
      choices: side === "right" ? BUILTIN : [],
      apps: side === "left",
      max: MAX_ITEMS,
    }),
  );
  card.append(row);
  return [make("h2", "group", side === "left" ? "Left dock buttons" : "Right dock buttons"), card];
}

// Build the control (number box, text box or choice list) for one setting.
function makeControl(setting: Setting): HTMLElement {
  // The special looks: asked for by the setting itself, or chosen from its kind (settingsGroups.ts).
  const look = controlOf(setting);
  if (look === "segments") return makeSegments(setting);
  if (look === "toggle") return makeToggle(setting);
  if (look === "slider") return makeSlider(setting);
  if (look === "buttons") return makeButtons(setting);
  if (look === "folder") return makeFolder(setting);
  // A number setting: a number box.
  if (setting.kind === "number") {
    // Create the box.
    const input = make("input");
    // It is a number box (with arrows).
    input.type = "number";
    // Copy the limits and the step from the setting (when it has them), so the arrows respect them.
    if (setting.min !== undefined) input.min = String(setting.min);
    // The biggest value.
    if (setting.max !== undefined) input.max = String(setting.max);
    // How much one arrow click changes the value.
    if (setting.step !== undefined) input.step = String(setting.step);
    // Show the current value.
    input.value = String(getSetting(setting.id));
    // "change" fires when the user finishes typing or clicks an arrow (not after every key), so a half-typed number is never rejected.
    input.addEventListener("change", () => {
      // Turn the typed text into a number and let the store make it safe (limits) and save it.
      setSetting(setting.id, Number(input.value));
      // Show the value the store really kept (for example the limit when the user typed too much).
      input.value = String(getSetting(setting.id));
    });
    // Done: the number box.
    return input;
  }
  // A text setting: a one-line text box.
  if (setting.kind === "text") {
    // Create the box.
    const input = make("input");
    // It is a plain text box.
    input.type = setting.secret ? "password" : "text";
    // Show the current value.
    input.value = String(getSetting(setting.id));
    // Do not let the browser guess or fill things in (ids and secrets are not words).
    input.autocomplete = "off";
    // "change" fires when the user leaves the box or presses Enter, so a half-pasted text is never saved.
    input.addEventListener("change", () => {
      // Send the text to the store, which cleans and saves it.
      setSetting(setting.id, input.value);
      // Show what the store really kept (for example without stray spaces).
      input.value = String(getSetting(setting.id));
    });
    // Done: the text box.
    return input;
  }
  // A choice setting: a drop-down list.
  const select = make("select");
  // Add one entry per allowed option.
  for (const option of setting.options ?? []) {
    // The entry shows the label and carries the value.
    const entry = make("option", undefined, option.label);
    // The value the store will receive.
    entry.value = option.value;
    // Put it into the list.
    select.append(entry);
  }
  // Select the current value.
  select.value = String(getSetting(setting.id));
  // When the user picks another entry, send it to the store.
  select.addEventListener("change", () => setSetting(setting.id, select.value));
  // Done: the drop-down.
  return select;
}

// Build one row: label (and help) on the left, control + unit + reset button on the right.
function makeRow(setting: Setting): HTMLElement {
  // The row box. A list of buttons needs the whole width, under its label.
  const row = make("div", setting.control === "buttons" ? "row stack" : "row");
  // The left part.
  const left = make("div");
  // The label text.
  left.append(make("div", undefined, setting.label));
  // The help text, only when the setting has one.
  if (setting.help) left.append(make("div", "help", setting.help));
  // The right part.
  const control = make("div", "control");
  // The number box or the drop-down.
  control.append(makeControl(setting));
  // The unit (for example px), or an empty space so the reset buttons line up. A slider writes its unit itself.
  if (!controlOf(setting)) control.append(make("span", "unit", setting.unit ?? ""));
  // The small reset button of this row.
  const reset = make("button", "reset", "Reset");
  // A button inside no form: say so, so it never tries to submit anything.
  reset.type = "button";
  // Put this one setting back to its default (the store announces the change, which redraws the rows).
  reset.addEventListener("click", () => resetSetting(setting.id));
  // Put the reset button into the right part.
  control.append(reset);
  // Put both parts into the row.
  row.append(left, control);
  // Done.
  return row;
}

// Draw the sidebar: one button per section, the open one marked.
function renderSidebar(): void {
  // Remove the old buttons.
  sidebar.replaceChildren();
  // One button per section, in order.
  for (const section of SECTIONS) {
    // The button shows the section's label.
    const button = make("button", section.id === currentSection ? "active" : "", section.label);
    // A plain button, no form.
    button.type = "button";
    // Clicking it opens that section.
    button.addEventListener("click", () => {
      // Remember which section is open.
      currentSection = section.id;
      // Redraw the sidebar (to move the mark) and the page.
      render();
    });
    // Put it into the sidebar.
    sidebar.append(button);
  }
}

// Draw the right side: the title and the rows of the open section.
function renderPage(): void {
  // Find the open section's entry to read its label.
  const section = SECTIONS.find((entry) => entry.id === currentSection);
  // Show the label as the title.
  pageTitle.textContent = section ? section.label : "";
  // Remove the old rows.
  rows.replaceChildren();
  // The old page's refreshers are gone with it.
  syncers = [];
  // The Edge docks page starts with its preview.
  if (currentSection === "edge") {
    const preview = makeEdgePreview();
    syncers.push(preview.update);
    rows.append(preview.element);
  }
  // The cards made so far, by group name.
  const cards = new Map<string, HTMLElement>();
  // Give the card of a group; the first time, write its small heading and make the card.
  const cardOf = (name: string): HTMLElement => {
    // Already made?
    let card = cards.get(name);
    // No: heading, then an empty card, both at the end of the page.
    if (!card) {
      card = make("div", "card");
      rows.append(make("h2", "group", name), card);
      cards.set(name, card);
    }
    // Hand it back.
    return card;
  };
  // One row per setting of this section.
  for (const setting of settingsOf(currentSection)) {
    // The three place settings of the music pill are edited in the preview pill, not with a drop-down: no row for them.
    if (MUSIC_PLACES.includes(setting.id)) continue;
    // The four place settings of the idle pill are edited in its preview pill too: no row for them, and the preview comes where the first one was.
    if (IDLE_PLACES.includes(setting.id)) {
      // Once, at the place of the first one, inside its card.
      if (setting.id === IDLE_PLACES[0]) cardOf(groupOf(setting)).append(makeIdlePreview());
      // No drop-down row.
      continue;
    }
    // The card of this setting.
    const card = cardOf(groupOf(setting));
    // The normal row.
    card.append(makeRow(setting));
    // The preview pill comes right under the on / off row of the music pill.
    if (setting.id === "musicPill") card.append(makeMusicPreview());
  }
  // The Edge docks page: the two button lists come right after the card with the on / off switches.
  if (currentSection === "edge") cards.get("Docks")?.after(...dockCard("left"), ...dockCard("right"));
  // The Game mode page also holds the list of games, under the settings (it redraws this page when it needs to show something new).
  if (currentSection === "gamemode") rows.append(makeGamesPanel(renderPage));
  // The Music page also holds the list of apps.
  if (currentSection === "music") rows.append(makeMusicPanel());
}

// Draw everything.
function render(): void {
  // The left side.
  renderSidebar();
  // The right side.
  renderPage();
}

// Load the saved values first, so the rows show what was really saved.
loadSettings();
// Draw the window for the first time.
render();
// Whenever a setting changes (a reset, or later another window), redraw so every box shows the true value.
onSettingChange(() => {
  // While the user drags a slider or a preview dock, only refresh the values (rebuilding would drop what is under the mouse).
  if (live.busy) for (const sync of syncers) sync();
  else renderPage();
});
// Redraw when the game list changes (a scan finished, a game switched off or removed).
onGamesChange(() => renderPage());
// Redraw when the music app list changes (a new app played, or one was switched).
onAppsChange(() => renderPage());
// "Reset all settings": put every setting back to its default.
resetAllButton.addEventListener("click", () => resetAllSettings());

// The close button (the window has no title bar). The import is here so a plain browser without Tauri can still draw the page.
document.getElementById("close")?.addEventListener("click", () => {
  // Ask Tauri to close this window; the tray menu opens a new one.
  import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().close()).catch(() => {});
});

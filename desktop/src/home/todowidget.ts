// todowidget.ts: the TO-DO WIDGET of the Home tab. It shows the SAME list as the To-do tab (the list lives in tabs/todoStore.ts). Three looks (home.ts writes the size name on the box as data-size, todowidget.css shows the right parts): small (1 x 1: the number of open to-dos and a progress bar), medium (2 x 2: a title and the list, tap a circle to tick) and big (3 x 2: the list and a field to add a new to-do). It only paints while it is on screen.

// Bring in the Widget type, so the checker knows what a Home widget must have.
import type { Widget } from "./widgets";
// Bring in the list and the things that change it (the same ones the To-do tab uses).
import { addTodo, clearDone, getTodos, onTodos, setTodoDone, todoCounts, TODO_MAX } from "../tabs/todoStore";

// The most rows the widget draws (the tile cuts off what does not fit, so more would only cost work).
const MAX_ROWS = 8;

// The box and its parts (found once, in build()).
let box: HTMLElement | undefined;
let bigNum: HTMLElement | undefined;
let bigLab: HTMLElement | undefined;
let barFill: HTMLElement | undefined;
let title: HTMLElement | undefined;
// The "Clear done" button next to the title (only there while something is ticked).
let clearBtn: HTMLButtonElement | undefined;
let listBox: HTMLElement | undefined;
let input: HTMLInputElement | undefined;
// Is the widget on screen right now? Only then does it paint (home.ts tells us).
let active = false;

// Write a text only when it changed.
function put(el: HTMLElement, text: string): void {
  // Only touch the page when the text is different.
  if (el.textContent !== text) el.textContent = text;
}

// Show the list and the numbers in the widget.
function paint(): void {
  // Nothing to paint before it is built or while it is hidden.
  if (!box || !bigNum || !bigLab || !barFill || !title || !clearBtn || !listBox || !active) return;
  // The list in show order (open ones first) and the counts.
  const items = getTodos();
  const { open, total } = todoCounts();
  // The small look: the big number and its line.
  put(bigNum, String(open));
  put(bigLab, total === 0 ? "to-dos" : open === 0 ? "all done" : "left");
  // The medium and big looks: the title line ("To-do" and how many are open).
  put(title, open === 0 ? "To do" : `To do ${open}`);
  // "Clear done" only exists while something is ticked.
  clearBtn.hidden = total - open === 0;
  // The progress bar: the share of ticked to-dos (nothing yet = empty).
  barFill.style.transform = `scaleX(${(total === 0 ? 0 : (total - open) / total).toFixed(4)})`;
  // A data-attribute so the CSS can colour the number when everything is done.
  box.dataset.state = total === 0 ? "empty" : open === 0 ? "done" : "open";
  // An empty list: one friendly line.
  if (items.length === 0) {
    listBox.replaceChildren(Object.assign(document.createElement("div"), { className: "wtd-none", textContent: "Nothing to do" }));
    return;
  }
  // One row per to-do (only the first few).
  const rows = items.slice(0, MAX_ROWS).map((it) => {
    // The row box ("done" = struck through).
    const row = document.createElement("div");
    row.className = `wtd-row${it.done ? " done" : ""}`;
    // The tick circle (a click ticks or unticks).
    const tick = document.createElement("button");
    tick.type = "button";
    tick.className = "wtd-check";
    tick.setAttribute("aria-label", it.done ? "Mark as not done" : "Mark as done");
    // The check mark inside the circle (drawn by the CSS only when ticked).
    tick.innerHTML = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.6 6.4l2.3 2.3 4.5-5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    tick.addEventListener("click", () => setTodoDone(it.id, !it.done));
    // The words (cut with "..." when too long).
    const text = document.createElement("span");
    text.className = "wtd-text";
    text.textContent = it.text;
    text.title = it.text;
    // Put the parts in the row.
    row.append(tick, text);
    return row;
  });
  // Swap the old rows for the new ones.
  listBox.replaceChildren(...rows);
}

// Add what is typed in the field of the big look, then empty the field.
function submit(): void {
  // No field yet: nothing to do.
  if (!input) return;
  // The store cleans the text and ignores empty ones.
  if (input.value.trim()) addTodo(input.value);
  // Empty the field (also when only spaces were typed).
  input.value = "";
}

// The To-do widget: its id, its name, its sizes on the Home grid and the functions that build and run it.
export const todoWidget: Widget = {
  // The name for the code (also used in the saved layout, so never change it).
  id: "todo",
  // The name people read.
  label: "To-do",
  // The three sizes on the Home grid (columns x rows): small 1 x 1 (the number), medium 2 x 2 (the list), big 3 x 2 (the list and the add field).
  sizes: [
    { id: "small", cols: 1, rows: 1 },
    { id: "medium", cols: 2, rows: 2 },
    { id: "big", cols: 3, rows: 2 },
  ],
  // The smallest (one cell: just the number) and the biggest (3 x 2 cells: the list and the add field) the to-do widget may be made.
  limits: { minCols: 1, minRows: 1, maxCols: 3, maxRows: 2 },
  // Builds the box once.
  build: () => {
    // Make the box.
    box = document.createElement("div");
    // Its class, so todowidget.css can style it.
    box.className = "wtd";
    // The small look (number, line, bar) and the list look (title, rows, add field). "data-keep-open" on the field keeps a click there from closing the island.
    box.innerHTML = `
      <div class="wtd-small">
        <div class="wtd-num"></div>
        <div class="wtd-lab"></div>
        <div class="wtd-bar"><b class="wtd-fill"></b></div>
      </div>
      <div class="wtd-main">
        <div class="wtd-head">
          <div class="wtd-title"></div>
          <button class="wtd-clear" type="button" hidden>Clear done</button>
          <button class="wtd-add" type="button" title="Add a to-do" aria-label="Add a to-do"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2.2v7.600M2.200 6h7.600" stroke="currentColor" stroke-width="1.800" stroke-linecap="round"/></svg></button>
        </div>
        <div class="wtd-list"></div>
        <div class="wtd-form" data-keep-open>
          <input class="wtd-in" type="text" maxlength="${TODO_MAX}" placeholder="Add a to-do…" spellcheck="false" autocomplete="off" />
        </div>
      </div>`;
    // Find the parts and remember them.
    bigNum = box.querySelector<HTMLElement>(".wtd-num") ?? undefined;
    bigLab = box.querySelector<HTMLElement>(".wtd-lab") ?? undefined;
    barFill = box.querySelector<HTMLElement>(".wtd-fill") ?? undefined;
    title = box.querySelector<HTMLElement>(".wtd-title") ?? undefined;
    clearBtn = box.querySelector<HTMLButtonElement>(".wtd-clear") ?? undefined;
    // "Clear done" deletes every ticked to-do (the tab and the widget both update, they share the list).
    clearBtn?.addEventListener("click", clearDone);
    // The round + button: in the medium look it opens the typing field, then puts the cursor in it.
    box.querySelector(".wtd-add")?.addEventListener("click", () => {
      if (!box) return;
      box.dataset.adding = box.dataset.adding === "true" ? "false" : "true";
      input?.focus();
    });
    listBox = box.querySelector<HTMLElement>(".wtd-list") ?? undefined;
    input = box.querySelector<HTMLInputElement>(".wtd-in") ?? undefined;
    // Enter adds. The key press stops here, so no other key handler on the page (for example the temporary "L" look switch) reacts to the typing.
    input?.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") submit();
      // Esc closes the field again.
      if (event.key === "Escape" && box) box.dataset.adding = "false";
    });
    // Whenever the list changes (here, or in the To-do tab) paint it. paint() itself does nothing while the widget is hidden.
    onTodos(paint);
    // Give the box back to home.ts.
    return box;
  },
  // Called by home.ts: true = on screen (show the list as it is now), false = not (stop painting).
  setActive: (on) => {
    // Remember it.
    active = on;
    // Coming on screen: paint at once.
    if (on) paint();
  },
};

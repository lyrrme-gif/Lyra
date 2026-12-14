// todo.ts: the To-do tab. Left: a small caption, a big number (how many are still open), a progress bar and a "Clear done" button. Right: a field to add a to-do (type, press Enter or the + button) and the list under it (tap the circle to tick, tap the x to delete). Ideas from Lyra's To-do tab (tick, x, type to add, done count), with the Timer tab's two-part look (todo.css). The list itself lives in todoStore.ts, so the To-do widget on Home shows the same list.

// Bring in the Tab type, so the checker knows what a tab must have.
import type { Tab } from "./tabs";
// Bring in the list and the things that change it.
import { addTodo, clearDone, dueLabel, getTodos, onTodos, removeTodo, setTodoDone, todoCounts, TODO_MAX } from "./todoStore";

// The page's parts. They are found once, in build().
// The box of the whole page.
let page: HTMLElement;
// The big number of open to-dos.
let bigNum: HTMLElement;
// The line under the big number ("left", "All done", "Nothing yet").
let bigLabel: HTMLElement;
// The coloured part of the progress bar.
let barFill: HTMLElement;
// The "Clear done" button.
let clearBtn: HTMLButtonElement;
// The typing field.
let input: HTMLInputElement;
// The box that holds the rows.
let listBox: HTMLElement;
// The date-and-time picker for the due time (hidden until the clock button is pressed), and the clock button itself.
let dueInput: HTMLInputElement;
let dueBtn: HTMLButtonElement;

// Is the tab on screen right now? Only then does it paint (the list is still kept up to date by the store).
let active = false;
// The ids of the rows that were on screen at the last paint, so a NEW row can pop in. null = nothing painted yet (the first paint is not "new").
let seen: Set<string> | null = null;

// Write a text only when it changed.
function put(el: HTMLElement, text: string): void {
  // Only touch the page when the text is different.
  if (el.textContent !== text) el.textContent = text;
}

// Show the list and the numbers on the page.
function paint(): void {
  // Nothing to paint before the page is built or while the tab is hidden.
  if (!page || !active) return;
  // The list in show order, and the counts.
  const items = getTodos();
  const { open, total } = todoCounts();
  // The big number and its line.
  put(bigNum, String(open));
  put(bigLabel, total === 0 ? "Nothing yet" : open === 0 ? "All done" : "left to do");
  // The progress bar: the share of ticked to-dos (nothing yet = empty).
  const share = total === 0 ? 0 : (total - open) / total;
  barFill.style.transform = `scaleX(${share.toFixed(4)})`;
  // "Clear done" only exists while something is ticked.
  clearBtn.hidden = total - open === 0;
  // The face as a data-attribute, so todo.css can colour things (for example the number when everything is done).
  page.dataset.state = total === 0 ? "empty" : open === 0 ? "done" : "open";
  // An empty list: one friendly line instead of rows.
  if (items.length === 0) {
    listBox.replaceChildren(Object.assign(document.createElement("div"), { className: "todo-none", textContent: "Nothing to do. Add something above." }));
    seen = new Set();
    return;
  }
  // Build one row per to-do.
  const rows = items.map((it) => {
    // The row box. It carries "done" (for the strike-through) and "new" (for the pop-in) as a class.
    const row = document.createElement("div");
    row.className = `todo-item${it.done ? " done" : ""}${seen && !seen.has(it.id) ? " new" : ""}`;
    // The tick circle.
    const tick = document.createElement("button");
    tick.type = "button";
    tick.className = "todo-check";
    tick.setAttribute("aria-label", it.done ? "Mark as not done" : "Mark as done");
    // The check mark inside the circle (only drawn when ticked, by todo.css).
    tick.innerHTML = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.6 6.4l2.3 2.3 4.5-5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    // A click ticks or unticks it.
    tick.addEventListener("click", () => setTodoDone(it.id, !it.done));
    // The words (the whole text is the tooltip, for the long ones that are cut with "...").
    const text = document.createElement("span");
    text.className = "todo-text";
    text.textContent = it.text;
    text.title = it.text;
    // The due time (only for to-dos that have one): a small label, red when it is past and still open.
    if (typeof it.due === "number") {
      const due = document.createElement("span");
      due.className = "todo-due" + (!it.done && it.due < Date.now() ? " late" : "");
      due.textContent = dueLabel(it.due);
      row.append(tick, text, due);
    } else {
      row.append(tick, text);
    }
    // The delete x.
    const del = document.createElement("button");
    del.type = "button";
    del.className = "todo-del";
    del.setAttribute("aria-label", "Delete");
    del.innerHTML = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`;
    // A click deletes it.
    del.addEventListener("click", () => removeTodo(it.id));
    // Put the parts in the row.
    row.append(del);
    return row;
  });
  // Swap the old rows for the new ones.
  listBox.replaceChildren(...rows);
  // Remember which rows are on screen now.
  seen = new Set(items.map((it) => it.id));
}

// Add what is typed, then empty the field and keep the cursor in it (so several can be added in a row).
function submit(): void {
  // The typed words (the store cleans them and ignores empty ones).
  const text = input.value;
  // Only spaces typed: add nothing, and empty the field so the placeholder shows again.
  if (!text.trim()) {
    input.value = "";
    return;
  }
  // The due time, if one was picked (the picker gives a local date and time as text).
  const picked = dueInput.value ? new Date(dueInput.value).getTime() : NaN;
  addTodo(text, Number.isNaN(picked) ? undefined : picked);
  input.value = "";
  // Reset the picker for the next to-do.
  dueInput.value = "";
  dueInput.hidden = true;
  dueBtn.classList.remove("set");
  // After adding, show the newest row (it is at the bottom of the open ones).
  listBox.scrollTop = listBox.scrollHeight;
}

// Find one element inside the page by its CSS selector. If it is missing the page was built wrong, so say so clearly.
function find<T extends Element>(selector: string): T {
  // Ask the page for it.
  const element = page.querySelector<T>(selector);
  // Not there: a mistake in the page text below, stop with a clear message.
  if (!element) throw new Error(`todo.ts: ${selector} is missing in the page`);
  // Give it back.
  return element;
}

// The To-do tab: its id, its name, its icon (a list with ticks, on a 20 x 20 grid) and the functions that build and run its page.
export const todoTab: Tab = {
  // The name for the code (the setting is "tabOn_todo").
  id: "todo",
  // The name people read.
  label: "To-do",
  // The icon: a rounded box with a check mark. "currentColor" means "use the text colour".
  icon: `<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M6.8 10.2l2.2 2.2 4.2-4.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  // Builds the page once, at start.
  build: () => {
    // Make the box of the page.
    page = document.createElement("div");
    // Its class, so todo.css can style it.
    page.className = "todo";
    // The content. Left: caption, big number, its line, progress bar, Clear done. Right: the add field with its + button, and the list.
    page.innerHTML = `
      <div class="todo-left">
        <div class="todo-cap">To-do</div>
        <div class="todo-num"></div>
        <div class="todo-lab"></div>
        <div class="todo-bar"><b class="todo-fill"></b></div>
        <button class="todo-clear" type="button" hidden>Clear done</button>
      </div>
      <div class="todo-right">
        <div class="todo-form">
          <input class="todo-in" type="text" maxlength="${TODO_MAX}" placeholder="Add a to-do…" spellcheck="false" autocomplete="off" />
          <button class="todo-due-btn" type="button" aria-label="Set a due time"><svg viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5.3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M7 4v3.2l2 1.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>
          <button class="todo-add" type="button" aria-label="Add"><svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 2.5v9M2.5 7h9" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg></button>
        </div>
        <input class="todo-due-in" type="datetime-local" hidden />
        <div class="todo-list"></div>
      </div>`;
    // Find the parts and remember them.
    bigNum = find(".todo-num");
    bigLabel = find(".todo-lab");
    barFill = find(".todo-fill");
    clearBtn = find(".todo-clear");
    input = find(".todo-in");
    listBox = find(".todo-list");
    dueInput = find(".todo-due-in");
    dueBtn = find(".todo-due-btn");
    // The clock button shows or hides the picker.
    dueBtn.addEventListener("click", () => {
      dueInput.hidden = !dueInput.hidden;
      // Opening it with nothing picked: suggest the next full hour, so one click is enough.
      if (!dueInput.hidden && !dueInput.value) {
        const next = new Date(Date.now() + 3600000);
        next.setMinutes(0, 0, 0);
        const pad = (n: number) => String(n).padStart(2, "0");
        dueInput.value = next.getFullYear() + "-" + pad(next.getMonth() + 1) + "-" + pad(next.getDate()) + "T" + pad(next.getHours()) + ":00";
      }
      // The button lights up while the picker is open.
      dueBtn.classList.toggle("set", !dueInput.hidden);
    });
    // Typing in the picker must not reach other key handlers.
    dueInput.addEventListener("keydown", (event) => event.stopPropagation());
    // "Clear done" deletes every ticked to-do.
    clearBtn.addEventListener("click", clearDone);
    // The + button adds what is typed.
    find<HTMLButtonElement>(".todo-add").addEventListener("click", () => {
      submit();
      // Give the cursor back to the field.
      input.focus();
    });
    // Enter adds too. The key press stops here, so no other key handler on the page (for example the temporary "L" look switch) reacts to the typing.
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") submit();
    });
    // Whenever the list changes (here, or from the widget on Home) paint it. paint() itself does nothing while the tab is hidden.
    onTodos(paint);
    // Give the page back to tabs.ts.
    return page;
  },
  // Called by tabs.ts: true = the To-do tab is on screen, false = it is not.
  setActive: (on) => {
    // Remember it.
    active = on;
    // Coming back on screen: show the list as it is now, and treat everything as "already seen" so rows do not all pop in again.
    if (on) {
      seen = null;
      paint();
    }
  },
};

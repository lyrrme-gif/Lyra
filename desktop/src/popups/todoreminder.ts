// todoreminder.ts: the TO-DO REMINDER POP-UP. When a to-do that has a due time reaches that time, the island grows a little and shows a bell, the to-do's words and "Due now". It shows only once per to-do. It has its own box and tells the activity manager (activities.ts) about itself; it never touches any other pop-up. Due times are set on the To-do tab (clock button next to the typing field).

// Bring in the activity manager: registerActivity tells it this pop-up exists, showActivity asks it to show the pop-up.
import { registerActivity, showActivity } from "../activities";
// Bring in getSetting: the pop-up reads its settings each time it is needed.
import { getSetting } from "../settingsStore";
// Bring in the to-do list: the reminders still waiting, how to mark one as shown, and how to hear about changes.
import { markReminded, onTodos, pendingReminders } from "../tabs/todoStore";

// The size of the island while the reminder shows, in pixels (the same as the other small pop-ups).
const POPUP_SIZE = { width: 272, height: 46 };
// A to-do that was already this late (milliseconds) when the app started is not announced: it would be old news. It still shows in red on the list.
const OLD_NEWS_MS = 10 * 60 * 1000;

// The box of this pop-up. It is built here once and put into the island by the manager.
const box = document.createElement("div");
// Give it an id, so todoreminder.css can style it.
box.id = "todo-popup";
// Its content, on a 24 x 24 grid: a bell, the to-do's words, and the short word "Due now".
box.innerHTML = `
  <svg id="todo-popup-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6 16.5v-5a6 6 0 0 1 12 0v5l1.5 1.5h-15z" />
    <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
  </svg>
  <span id="todo-popup-text"></span>
  <span id="todo-popup-state">Due now</span>
`;
// The to-do's words.
const textEl = box.querySelector<HTMLElement>("#todo-popup-text")!;

// Tell the manager about this pop-up. priority 30: a reminder matters more than the quick pop-ups (10) and the music (20). waits: true = if something stronger has the island, the reminder waits its turn instead of being lost.
registerActivity({ id: "todo-reminder", priority: 30, waits: true, ms: 5000, element: box, size: () => POPUP_SIZE });

// true for a moment while fire() marks a to-do, so the list change it causes does not start a second look.
let marking = false;
// The timer that wakes us at the next due time (null = none waiting).
let timer: number | null = null;

// Show the reminder for every to-do that is due now, one after the other.
function fire(): void {
  // Forget the old timer.
  timer = null;
  // Look at the reminders still waiting (soonest first).
  const next = pendingReminders()[0];
  // None waiting: nothing to do.
  if (!next) return;
  // The time now.
  const now = Date.now();
  // Not due yet: sleep until it is.
  if ((next.due as number) > now) {
    // setTimeout cannot wait longer than about 24 days; a longer wait just wakes up earlier and sleeps again.
    timer = window.setTimeout(fire, Math.min((next.due as number) - now + 50, 2_000_000_000));
    return;
  }
  // Mark it first, so it can never show twice.
  // (markReminded saves the list, which would call schedule() again; the flag makes schedule() wait.)
  marking = true;
  markReminded(next.id);
  marking = false;
  // Show it, unless the setting is off (it is still marked as shown, so it never pops up later when the setting is switched on again) or it is old news from before the app started.
  if (getSetting("todoReminderEnabled") !== "off" && now - (next.due as number) < OLD_NEWS_MS) {
    // The to-do's words.
    textEl.textContent = next.text;
    // How long it stays: the setting is in seconds, the manager wants milliseconds.
    const seconds = Number(getSetting("todoReminderSeconds"));
    showActivity("todo-reminder", seconds * 1000);
    // Another one may be due too: look again after this one is gone.
    timer = window.setTimeout(fire, seconds * 1000 + 600);
    return;
  }
  // Nothing shown: look at the next one at once.
  fire();
}

// Look again at the waiting reminders (called at start and whenever the list changes: a new due time, a tick, a delete).
function schedule(): void {
  // fire() is in the middle of its own work: it will look again by itself.
  if (marking) return;
  // Drop the old timer first, so two never run at the same time.
  if (timer !== null) window.clearTimeout(timer);
  timer = null;
  fire();
}

// Start watching the to-do list. main.ts calls this once.
export function initTodoReminder(): void {
  // Whenever the list changes, look again.
  onTodos(schedule);
  // And once now, for the to-dos saved from the last run.
  schedule();
}

// Console test: notch.todoReminder("Call mum") shows the pop-up with those words.
export function testTodoReminder(text = "Call mum"): void {
  // Put the words in and show it for the usual time.
  textEl.textContent = text;
  showActivity("todo-reminder", Number(getSetting("todoReminderSeconds")) * 1000);
}

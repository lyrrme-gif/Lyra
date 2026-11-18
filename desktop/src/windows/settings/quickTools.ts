// Settings → Features: the things Lyra could only do by voice, now with buttons.
//   • Game volume  "set Spotify to 20 when I play games" as a list you can read and edit   (engine/actions/game_volume.py)
//   • Downloads    "sort my downloads": the same plan, confirm and undo as the voice command (engine/actions/downloads_sort.py)
//   • Listen       "summarize what I'm hearing": start / stop with a length                  (engine/actions/listen_summary.py)
//   • Frame rate   one row for the Game mode card: what the pill's FPS is doing and how to fix it (engine/features/fps_meter.py)
// None of this is a stored setting: the presets live in game_volumes.json (the file the voice commands use) and the other
// buttons are actions, so nothing here needs a registry entry. Everything goes through the /p9/ routes, which only
// Lyra's own windows may call (engine/bridge/api_settings_extras.py). The voice commands keep working exactly as before.

import { h, clear } from "../../shared/views/dom";
import { whenVisible } from "./lazy";
import { api, button, select, statusLine, textInput } from "./panels/panelBasics";

type Kid = Node | string | null | undefined | false;

export interface QuickDeps {
  card: (title: string | null, ...children: Kid[]) => HTMLElement;
  item: (label: string, hint: string | HTMLElement | null, ...controls: Kid[]) => HTMLElement;
}

const BTN = "btn";
const BTN_MAIN = "btn primary";
const COLUMN_RIGHT = "display:flex;flex-direction:column;align-items:flex-end;gap:6px";

/** A status line that sits under right-aligned buttons. */
function sideNote(): ReturnType<typeof statusLine> {
  const n = statusLine();
  n.el.style.textAlign = "right";
  n.el.style.maxWidth = "26rem";
  return n;
}

// ── Game volume ──────────────────────────────────────────────────────────────────────────────

interface Preset { app: string; percent: number }

function percentInput(value: number): HTMLInputElement {
  return h("input", { type: "number", min: "0", max: "100", step: "1", value: String(value), "aria-label": "Volume in percent", style: "width:4.5rem" }) as HTMLInputElement;
}

function gameVolumeCard({ card, item }: QuickDeps): HTMLElement {
  const note = statusLine();
  const list = h("div", { style: "display:flex;flex-direction:column;gap:6px;width:100%" });

  const render = (presets: Preset[]): void => {
    clear(list);
    if (!presets.length) {
      list.append(h("div", { class: "hint", text: "No game volumes yet. Add one above, or say “set Spotify to 20 when I play games”." }));
      return;
    }
    for (const p of presets) list.append(row(p));
  };

  async function load(): Promise<void> {
    const r = await api("/p9/game-volumes");
    if (r.ok) render(r.data.presets as Preset[]);
    else { clear(list); note.show(r.error || "Could not read your game volumes. Is Lyra's backend running?", true); }
  }

  /** Sends one change; shows the list the backend kept (it may have trimmed the number to 0-100). */
  async function send(body: Record<string, unknown>, done: string): Promise<boolean> {
    const r = await api("/p9/game-volumes", body);
    if (r.ok) { render(r.data.presets as Preset[]); note.show(done); return true; }
    note.show(r.error || "Could not save that.", true);
    void load();
    return false;
  }

  function row(p: Preset): HTMLElement {
    const num = percentInput(p.percent);
    num.addEventListener("change", () => void send({ op: "set", app: p.app, percent: Number(num.value) }, "Saved."));
    const del = button("Remove", () => void send({ op: "delete", app: p.app }, `Removed ${p.app}.`), BTN);
    return h("div", { style: "display:flex;align-items:center;gap:8px" },
      h("span", { text: p.app, style: "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" }),
      num, h("span", { text: "%" }), del);
  }

  const nameIn = textInput("", "App, e.g. spotify", "11rem");
  nameIn.setAttribute("aria-label", "App name");
  const pctIn = percentInput(20);
  const addBtn = button("Add", async () => {
    if (await send({ op: "set", app: nameIn.value, percent: Number(pctIn.value) }, "Saved.")) nameIn.value = "";
  }, BTN);
  nameIn.addEventListener("keydown", (e) => { if (e.key === "Enter") addBtn.click(); });

  const c = card("Game volume",
    item("Add a game volume", "When Lyra notices that a game has started, she sets these apps to the volume you choose here, and tries again for a minute for apps that start late (Spotify, Discord). Type the app's name the way you would say it. You can also say “set Spotify to 20 when I play games”, “list my game volumes” or “clear my game volumes”.",
      nameIn, pctIn, h("span", { text: "%" }), addBtn),
    h("div", { class: "item" }, list, note.el));
  whenVisible(c, () => void load());
  return c;
}

// ── Downloads ────────────────────────────────────────────────────────────────────────────────

function downloadsCard({ card, item }: QuickDeps): HTMLElement {
  const note = sideNote();
  const buttons = h("div", { style: "display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap" });
  const sortBtn = button("Sort now", () => void preview(), BTN) as HTMLButtonElement;

  const show = (msg: string, bad: boolean, ...btns: HTMLElement[]): void => {
    note.show(msg, bad);
    clear(buttons);
    buttons.append(...btns);
  };
  const undoBtn = (): HTMLElement => button("Undo", () => void undo(), BTN);

  async function preview(): Promise<void> {
    sortBtn.disabled = true;
    note.show("Looking at your Downloads folder…");
    const r = await api("/p9/downloads-sort", { op: "preview" });
    sortBtn.disabled = false;
    if (!r.ok) { show(r.error || "Could not check your Downloads folder.", true, sortBtn); return; }
    const d = r.data as { count: number; message: string };
    if (!d.count) { show(d.message, false, sortBtn); return; }
    show(`${d.message} You have 3 minutes to confirm.`, false,
      button(`Move ${d.count} file${d.count === 1 ? "" : "s"}`, () => void move(), BTN_MAIN),
      button("Cancel", () => void cancel(), BTN));
  }

  async function move(): Promise<void> {
    note.show("Moving…");
    clear(buttons);
    const r = await api("/p9/downloads-sort", { op: "confirm" });
    if (!r.ok) { show(r.error || "Could not sort your Downloads.", true, sortBtn); return; }
    show(String(r.data.message || "Sorted."), false, undoBtn(), sortBtn);
  }

  async function cancel(): Promise<void> {
    await api("/p9/downloads-sort", { op: "cancel" });
    show("Nothing was moved.", false, sortBtn);
  }

  async function undo(): Promise<void> {
    const r = await api("/p9/downloads-sort", { op: "undo" });
    show(r.ok ? String(r.data.message || "Undone.") : r.error || "Could not undo.", !r.ok, sortBtn);
  }

  show("", false, sortBtn);
  const c = card("Downloads",
    item("Sort my Downloads", "Moves the loose files in your Downloads folder into folders by type (Images, Videos, Audio, Documents, Archives, Installers, Code). You see the plan first and nothing moves until you confirm. Folders, unfinished downloads, files changed in the last 10 minutes and files of an unknown type stay where they are. Nothing is deleted or overwritten. You can also say “sort my downloads”, then “yes sort them”, and “undo that” puts everything back.",
      h("div", { style: COLUMN_RIGHT }, buttons, note.el)));
  whenVisible(c, () => void api("/p9/downloads-sort").then((r) => {
    if (r.ok && r.data.can_undo) show("You sorted your Downloads earlier. Undo puts those files back.", false, undoBtn(), sortBtn);
  }));
  return c;
}

// ── Summarize what I'm hearing ───────────────────────────────────────────────────────────────

const LISTEN_LENGTHS: Array<[string, string]> = [["30", "30 seconds"], ["60", "1 minute"], ["120", "2 minutes"], ["180", "3 minutes"]];

function listenCard({ card, item }: QuickDeps): HTMLElement {
  const note = sideNote();
  const pick = select(LISTEN_LENGTHS, "60", () => {});
  pick.setAttribute("aria-label", "How long to listen");
  let state: "idle" | "listening" | "stopping" = "idle";
  let timer = 0;
  const btn = button("Start listening", () => void press(), BTN_MAIN) as HTMLButtonElement;

  const paint = (): void => {
    btn.textContent = state === "idle" ? "Start listening" : state === "listening" ? "Stop" : "Stopping…";
    btn.disabled = state === "stopping";
    pick.disabled = state !== "idle";
  };

  /** Asks every 2 seconds whether Lyra is still busy, until she is not (or this page was rebuilt). */
  function watch(): void {
    window.clearTimeout(timer);
    timer = window.setTimeout(async () => {
      if (!btn.isConnected) return;
      const r = await api("/p9/listen-summary");
      if (r.ok && r.data.busy) { watch(); return; }
      const stopped = state === "stopping";
      state = "idle";
      paint();
      if (!r.ok) note.show(r.error || "Lost touch with Lyra.", true);
      else note.show(stopped ? "Stopped. Nothing was summarized." : "Finished. The summary, or the reason there is none, is in Lyra's chat and on the island.");
    }, 2000);
  }

  async function press(): Promise<void> {
    if (state === "idle") {
      btn.disabled = true;
      const r = await api("/p9/listen-summary", { op: "start", seconds: Number(pick.value) });
      btn.disabled = false;
      if (!r.ok) { note.show(r.error || "Could not start listening.", true); return; }
      const label = LISTEN_LENGTHS.find(([v]) => v === pick.value)?.[1] ?? "a while";
      state = "listening";
      paint();
      note.show(`Listening to your PC's sound for ${label}. The summary will show up in Lyra's chat and on the island.`);
      watch();
    } else if (state === "listening") {
      const r = await api("/p9/listen-summary", { op: "stop" });
      if (!r.ok) { note.show(r.error || "Could not stop.", true); return; }
      state = "stopping";
      paint();
      note.show("Stopping. Nothing will be summarized. Lyra's capture of the sound ends by itself within the time you chose, then you can start again.");
      watch();
    }
  }

  paint();
  const c = card("Listen",
    item("Summarize what I'm hearing", "Listens to the sound your PC is playing (a video, a call, a lecture, a podcast), turns it into text on this PC and writes a short summary. It never uses your microphone and saves no sound. The text of what was heard goes to the AI model you chose under AI, just to write the summary. The summary appears in Lyra's chat and as an island notification. You can also say “summarize what I'm hearing”.",
      pick, btn),
    h("div", { class: "item" }, note.el));
  whenVisible(c, () => void api("/p9/listen-summary").then((r) => {
    if (!r.ok || !r.data.busy || state !== "idle") return;
    state = r.data.cancelling ? "stopping" : "listening";
    paint();
    note.show("Lyra is already listening to your PC's sound.");
    watch();
  }));
  return c;
}

// ── Game mode: the frame rate in the pill ────────────────────────────────────────────────────

/** [short state, what it means / how to fix it] for each state fps_meter can be in. */
const FPS_STATES: Record<string, [string, string]> = {
  off: ["Off", "Nothing to measure right now. It starts by itself when a game from your game list is running."],
  starting: ["Starting…", "Lyra is connecting to the game. This takes a few seconds."],
  ok: ["Working", ""],
  missing: ["Missing", "Lyra's small frame-rate tool (PresentMon.exe) was not found next to the program, so the pill shows “--”. Installing Lyra again puts it back. The rest of game mode works without it."],
  denied: ["Not allowed", "Windows only lets a program read frame rates when it runs as administrator or when your account is in the “Performance Log Users” group. Add your account to that group (Computer Management, Local Users and Groups, Groups), sign out and back in, then start the game again. Starting Lyra as administrator works too."],
  error: ["Problem", "The frame-rate tool stopped without frames, so the pill shows “--”. Everything else in game mode keeps working."],
};

/** The “Frame rate (FPS) in the pill” row of the Game mode card. */
export function gameFpsItem(item: QuickDeps["item"]): HTMLElement {
  const chip = h("span", { class: "hint", text: "Checking…", role: "status", "aria-live": "polite" });
  const fix = h("div", { class: "hint", style: "text-align:right;max-width:26rem" });
  const btn = button("Check now", () => void refresh(), BTN) as HTMLButtonElement;

  async function refresh(): Promise<void> {
    btn.disabled = true;
    const r = await api("/p9/game-mode");
    btn.disabled = false;
    if (!r.ok) { chip.textContent = "Unknown"; fix.textContent = r.error || "Could not reach Lyra. Is the backend running?"; return; }
    const d = r.data as { enabled: boolean; active: boolean; fps: number | null; fps_state: string };
    if (!d.enabled) { chip.textContent = "Off"; fix.textContent = "Game mode is switched off above, so no frame rate is measured."; return; }
    const [label, help] = FPS_STATES[d.fps_state] ?? FPS_STATES.error;
    chip.textContent = d.fps_state === "ok" && d.fps ? `Working: ${d.fps} FPS` : label;
    fix.textContent = help;
  }

  const el = item("Frame rate (FPS) in the pill",
    "While a game runs, the slim pill on the island can show the game's frames per second. It needs Lyra's small frame-rate tool, and Windows only allows it in some cases. This shows how it is doing right now.",
    h("div", { style: COLUMN_RIGHT }, h("div", { style: "display:flex;align-items:center;gap:10px" }, chip, btn), fix));
  void refresh();
  return el;
}

/** The three cards that go under Game mode on the Features page. */
export function quickToolCards(deps: QuickDeps): HTMLElement[] {
  return [gameVolumeCard(deps), downloadsCard(deps), listenCard(deps)];
}

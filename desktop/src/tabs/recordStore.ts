// recordStore.ts: the RECORDING state and the things that change it, in one place. The Record tab (tabs/record.ts) and the Record widget on Home (home/recordwidget.ts) both read it, so they always show the same recording. It owns the one connection to OBS Studio (obsClient.ts).
// The connection is only open while somebody needs it: the tab or the widget is on screen (holdObs). When nobody looks, nothing talks to OBS.

// The OBS connection.
import { ObsClient, type ObsLink } from "./obsClient";
// Starting the OBS program (a Rust command).
import { invoke } from "@tauri-apps/api/core";
// Read the settings and hear when one changes.
import { getSetting, onSettingChange } from "../settingsStore";

// The recording state, as the screens need it.
export type RecState = {
  // How the link to OBS is doing.
  link: ObsLink;
  // Is a recording running? Is it paused? Is OBS busy saving the file?
  recording: boolean;
  paused: boolean;
  saving: boolean;
  // Is a request to OBS in flight (so a double click does not send two)?
  busy: boolean;
  // Is OBS being started by us right now (the red button was pressed while OBS was off), with a recording to start as soon as it answers?
  launching: boolean;
};

// The state itself.
const state: RecState = { link: "connecting", recording: false, paused: false, saving: false, busy: false, launching: false };
// The recorded time as OBS last told us (milliseconds) and the moment we heard it, so we can count on by ourselves.
let baseMs = 0;
let baseAt = 0;
// The long explanation of the link state (OBS off, password ...), for tooltips.
let linkMessage = "";
// Who needs the connection right now ("tab", "widget").
const holders = new Set<string>();
// The OBS client (made the first time somebody holds the connection).
let obs: ObsClient | undefined;

// Everyone who wants to hear about a change, and everyone who wants to hear "a recording was saved".
const listeners = new Set<() => void>();
const savedListeners = new Set<() => void>();

// Tell everybody that something changed.
function emit(): void {
  for (const listener of listeners) listener();
}

// Listen for changes. Gives back a function that stops listening.
export function onRec(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Listen for "OBS finished saving a recording" (the Record tab then reads its list again).
export function onRecSaved(listener: () => void): () => void {
  savedListeners.add(listener);
  return () => savedListeners.delete(listener);
}

// A read-only look at the state.
export function recState(): Readonly<RecState> {
  return state;
}

// The long explanation of the link (empty when all is well).
export function recLinkMessage(): string {
  return linkMessage;
}

// The recorded seconds right now (counts on by itself while recording and not paused).
export function recSeconds(): number {
  if (state.recording && !state.paused) return (baseMs + (performance.now() - baseAt)) / 1000;
  return baseMs / 1000;
}

// Ask OBS something (for the folder, for example). Fails when OBS is not connected.
export function askObs(type: string): Promise<Record<string, unknown>> {
  if (!obs) return Promise.reject(new Error("OBS is not connected."));
  return obs.request(type);
}

// Where we remember the folder OBS had before we changed it, so "Reset" can give it back.
const OLD_FOLDER_KEY = "islet-record-obs-folder";

// Tell OBS to record into the folder from the settings. Gives back an error sentence, or "" when all is well.
export async function applyRecordFolder(): Promise<string> {
  // Only possible while OBS is connected (otherwise it happens at the next connection).
  if (!obs || state.link !== "ready") return "";
  // The folder chosen in Settings (empty = none chosen).
  const chosen = String(getSetting("recordFolder") ?? "").trim();
  // The folder OBS had before our first change (null = we never changed it).
  const before = localStorage.getItem(OLD_FOLDER_KEY);
  // Nothing chosen and nothing to give back: leave OBS alone.
  if (!chosen && before === null) return "";
  try {
    // Ask OBS where it records now.
    const answer = await obs.request("GetRecordDirectory");
    const current = String(answer.recordDirectory ?? "");
    // The folder OBS should use: the chosen one, or its own old one after a reset.
    const wanted = chosen || String(before);
    // Compare without caring about the kind of slash or capital letters.
    const plain = (path: string): string => path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    if (plain(current) !== plain(wanted)) {
      // Remember OBS' own folder before the first change.
      if (chosen && before === null) localStorage.setItem(OLD_FOLDER_KEY, current);
      // Change it in OBS.
      await obs.request("SetRecordDirectory", { recordDirectory: wanted });
    }
    // After a reset there is nothing left to remember.
    if (!chosen) localStorage.removeItem(OLD_FOLDER_KEY);
    return "";
  } catch (reason) {
    // OBS said no (while recording, for example).
    return `OBS did not take the folder: ${(reason as Error).message}`;
  }
}

// A new folder in Settings goes to OBS at once.
onSettingChange((id) => {
  if (id === "recordFolder") void applyRecordFolder();
});

// Read the OBS settings.
function config(): { host: string; port: number; password: string } {
  return {
    host: String(getSetting("obsHost") ?? "127.0.0.1").trim() || "127.0.0.1",
    port: Number(getSetting("obsPort")) || 4455,
    password: String(getSetting("obsPassword") ?? ""),
  };
}

// Ask OBS how the recording is now (running? paused? how long?).
export async function syncRecStatus(): Promise<void> {
  if (!obs) return;
  try {
    const status = await obs.request("GetRecordStatus");
    state.recording = Boolean(status.outputActive);
    state.paused = Boolean(status.outputPaused);
    baseMs = Number(status.outputDuration) || 0;
    baseAt = performance.now();
  } catch {
    // No answer: keep what is known.
  }
  emit();
}

// The link to OBS changed.
function onLink(next: ObsLink, message: string): void {
  state.link = next;
  linkMessage = message;
  if (next === "ready") {
    // Connected: make sure OBS records into the chosen folder.
    void applyRecordFolder();
    // And read the state.
    void syncRecStatus();
  } else {
    // Not connected: nothing is known about a recording any more.
    state.recording = false;
    state.paused = false;
    state.saving = false;
    baseMs = 0;
  }
  emit();
}

// OBS sent an event. We care about the recording state.
function onEvent(type: string, data: Record<string, unknown>): void {
  if (type !== "RecordStateChanged") return;
  const name = String(data.outputState ?? "");
  if (name === "OBS_WEBSOCKET_OUTPUT_STOPPING") {
    state.saving = true;
  } else if (name === "OBS_WEBSOCKET_OUTPUT_STOPPED") {
    state.saving = false;
    state.recording = false;
    state.paused = false;
    baseMs = 0;
    for (const listener of savedListeners) listener();
  } else if (name === "OBS_WEBSOCKET_OUTPUT_STARTED" || name === "OBS_WEBSOCKET_OUTPUT_RESUMED" || name === "OBS_WEBSOCKET_OUTPUT_PAUSED") {
    // Ask for the exact time, so the clock is right whoever pressed the button.
    void syncRecStatus();
    return;
  }
  emit();
}

// A screen says "I need OBS now" (true) or "I do not any more" (false). The connection is open while at least one screen needs it.
export function holdObs(who: string, on: boolean): void {
  if (on) holders.add(who);
  else holders.delete(who);
  if (holders.size > 0) {
    // First one in: make the client and connect.
    if (!obs) {
      obs = new ObsClient(config(), { onLink, onEvent });
      // A changed OBS setting reconnects.
      onSettingChange((id) => {
        if (id === "obsHost" || id === "obsPort" || id === "obsPassword") obs?.reconfigure(config());
      });
    }
    obs.open();
  } else if (obs) {
    // Last one out: close, and forget what we knew.
    obs.close();
    state.link = "connecting";
    state.recording = false;
    state.paused = false;
    state.saving = false;
    baseMs = 0;
    emit();
  }
}

// Start or stop. Gives back an error sentence, or "" when all went well.
export async function toggleRecord(): Promise<string> {
  if (!obs || state.busy || state.link !== "ready") return "";
  state.busy = true;
  emit();
  let problem = "";
  try {
    // Before a start: make sure the folder is right. If OBS refuses it, do not record into the wrong place.
    if (!state.recording) {
      const folderProblem = await applyRecordFolder();
      if (folderProblem) throw new Error(folderProblem);
    }
    // OBS answers at once; the real state arrives as an event a moment later.
    await obs.request(state.recording ? "StopRecord" : "StartRecord");
  } catch (reason) {
    problem = (reason as Error).message;
  }
  state.busy = false;
  await syncRecStatus();
  return problem;
}

// The red button while OBS is off: start the OBS program, wait until it answers (the connection tries again every few seconds by itself), then start a recording. Gives back an error sentence, or "" when all went well. Pressing again while it waits does nothing.
export async function launchAndRecord(): Promise<string> {
  // Already connected: this is just the normal start / stop.
  if (state.link === "ready") return toggleRecord();
  // Only when OBS is really off (not while a password is missing), and not twice.
  if (state.link !== "offline" || state.launching) return "";
  state.launching = true;
  emit();
  try {
    // Open OBS (Rust finds the program, see record.rs).
    await invoke<string>("record_launch_obs");
  } catch (reason) {
    state.launching = false;
    emit();
    return String(reason);
  }
  // Wait for the link: OBS needs a few seconds to start, and our own tries come every 3 seconds. At most 60 seconds, and not when nobody looks at a record screen any more.
  const started = performance.now();
  while ((state.link as ObsLink) !== "ready" && holders.size > 0 && performance.now() - started < 60000) {
    await new Promise((resolve) => window.setTimeout(resolve, 300));
  }
  state.launching = false;
  emit();
  // Nobody is looking any more: OBS is open, that is all.
  if (holders.size === 0) return "";
  if ((state.link as ObsLink) !== "ready") return "OBS did not answer in time. Is its WebSocket server on?";
  // Linked: start the recording (when it is not running yet).
  if (state.recording) return "";
  return toggleRecord();
}

// Pause or resume. Gives back an error sentence, or "".
export async function togglePause(): Promise<string> {
  if (!obs || state.busy || !state.recording) return "";
  state.busy = true;
  emit();
  let problem = "";
  try {
    await obs.request(state.paused ? "ResumeRecord" : "PauseRecord");
  } catch (reason) {
    problem = (reason as Error).message;
  }
  state.busy = false;
  await syncRecStatus();
  return problem;
}

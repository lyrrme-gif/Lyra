// Record tab, the parts the small card (views/peek.ts peekRecord) and the big tab (record.ts) share:
// the backend status type + the words under the red button, and the calls to the backend (screen_record.py via ui_bridge).
// Constants and plain functions only: no DOM, no state, so importing it costs nothing.

export const BASE = "http://127.0.0.1:8765";

export interface Status {
  ok?: boolean; recording?: boolean; paused?: boolean; stopping?: boolean; saving?: boolean;
  seconds?: number; size?: number; saved?: boolean; path?: string; error?: string; folder?: string;
  audio?: string; notice?: string; obs_ok?: boolean; obs_message?: string; capture?: string;
}

/** One finished (or running) recording, as `GET /record/list` reports it (the same list Settings -> Recordings shows). */
export interface Rec { name: string; size: number; mtime: number; current?: boolean; duration?: number; thumb?: boolean }

/** The last two parts of the save folder, e.g. "Videos / Lyra Recordings" (the full path is in the tooltip). */
export const shortFolder = (p: string) => p.split(/[\\/]+/).filter(Boolean).slice(-2).join(" / ");

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** What the two lines next to the red button say for a status (null = the backend could not be reached). */
export interface RecLine { t1: string; t2: string; rec: boolean; paused: boolean }

export function recLine(s: Status | null): RecLine {
  if (!s) return { t1: "Ready", t2: "Backend offline", rec: false, paused: false };
  const rec = !!s.recording;
  const paused = rec && !!s.paused;
  let t1: string;
  let t2: string;
  if (rec) { t1 = clock(s.seconds ?? 0); t2 = s.notice ? s.notice : paused ? "Paused" : "Recording"; }
  else if (s.stopping || s.saving) { t1 = "Saving"; t2 = "One moment"; }
  else if (s.error && !s.saved) { t1 = "Couldn't record"; t2 = s.error; }
  else if (s.saved) { t1 = "Saved"; t2 = s.error ? s.error : s.folder ? (shortFolder(s.folder).split(" / ").pop() || "Done") : "Done"; }
  else if (s.obs_ok === false && s.obs_message) { t1 = "Not ready"; t2 = s.obs_message; }
  else { t1 = "Ready"; t2 = "Tap to start"; }
  return { t1, t2, rec, paused };
}

/** GET (or POST with an empty body) a status endpoint: /record/status, /record/start, /record/stop, /record/pause, /record/resume. null = backend not reachable. */
export async function recCall(path: string, post = false): Promise<Status | null> {
  try {
    const r = await fetch(`${BASE}${path}`, post ? { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" } : undefined);
    return r.ok ? ((await r.json()) as Status) : null;
  } catch { return null; }
}

/** POST with a body (/record/open and /record/reveal take `{ name }`, /record/open-folder none). */
export async function recPost(path: string, body: Record<string, unknown> = {}): Promise<{ ok?: boolean; error?: string } | null> {
  try {
    const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return r.ok ? ((await r.json()) as { ok?: boolean; error?: string }) : null;
  } catch { return null; }
}

/** The recordings the backend knows (null = not reachable: the caller keeps what it shows). */
export async function recList(): Promise<Rec[] | null> {
  try {
    const r = await fetch(`${BASE}/record/list`);
    if (!r.ok) return null;
    const j = (await r.json()) as { items?: Rec[] };
    return Array.isArray(j.items) ? j.items : [];
  } catch { return null; }
}

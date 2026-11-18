// Settings → Recording → Meetings: the call notetaker (backend: engine/notetaker, routes /p7/notetaker/*).
// Records your microphone and what the PC plays, makes a transcript on this PC, deletes the audio and (only if you
// switched it on) writes a summary. This panel starts and stops it, lists and reads your meetings, and holds its settings.

import { h, clear } from "../../../shared/views/dom";
import { visiblePoll } from "../../../shared/core/visiblePoll";
import { Banner, Segmented, StatusPill } from "../uiKit";
import { api, button, select } from "./panelBasics";
import { badge, copyText, fmtClock, fmtWhen, saveTextFile, type Kit } from "./panelKit";

const P = "/p7/notetaker/";
const get = (route: string) => api(P + route);
const post = (route: string, body: Record<string, unknown> = {}) => api(P + route, body);

interface Row { id: string; title: string; started: number; duration: number; speakers: string[]; has_summary: boolean; diarized: boolean; preview: string; lines: number }
interface Line { speaker?: string; start?: number; text?: string }
interface Doc { id: string; title: string; started: number; duration: number; speakers?: string[]; diarized?: boolean; lines: Line[]; summary?: { text?: string; todos?: Array<{ text?: string; owner?: string }> } }
interface Diar { state: string; installed: boolean; downloading: boolean; progress: number; error: string; sherpa: boolean; approx_mb: number }
interface Status {
  recorder: { recording: boolean; id?: string; title?: string; elapsed?: number; system_audio?: boolean; levels?: Record<string, number>; warnings?: string[] };
  processing: { id?: string; stage?: string };
  queued: string[];
  pending: unknown[];
  reminder: string;
  settings: Record<string, number | boolean | string>;
  diarization: Diar;
}

const STAGE: Record<string, string> = { transcribing: "writing the transcript", speakers: "telling the speakers apart", summarizing: "writing the summary" };
const LANGS: Array<[string, string]> = [["", "Detect automatically"], ["en", "English"], ["fr", "Français"], ["es", "Español"], ["de", "Deutsch"], ["ar", "العربية"]];

const idOf = (p: unknown): string => (typeof p === "string" ? p : p && typeof p === "object" ? String((p as { id?: unknown }).id ?? "") : "");

function setSwitch(el: HTMLElement, on: boolean): void {
  el.classList.toggle("on", on);
  el.setAttribute("aria-checked", String(on));
  el.setAttribute("aria-pressed", String(on));
}

export function meetingsPanel(kit: Kit): HTMLElement {
  const root = h("div", { class: "p9-meetings" });
  let st: Status | null = null;
  let sig = "";
  let openId = "";

  // ── Recorder ────────────────────────────────────────────────────────────────
  const titleIn = h("input", { type: "text", class: "p9-input", placeholder: "Meeting title (optional)", maxlength: "80", spellcheck: "false", "aria-label": "Meeting title" }) as HTMLInputElement;
  const lang = select(LANGS, "", () => undefined);
  const live = h("div", { class: "p9-live" });
  const consent = h("div", {});
  const warn = h("div", {});
  const startBtn = button("Start recording", () => askConsent(), "primary");
  const stopBtn = button("Stop and make notes", () => void stop(), "danger");
  stopBtn.hidden = true;

  function askConsent(): void {
    clear(consent);
    const ok = button("I've told everyone: start", () => void start(), "primary");
    const no = button("Cancel", () => clear(consent));
    consent.append(Banner("warn", "Tell everyone you're recording", st?.reminder || "Tell everyone on the call that you are recording it. In many places you need their consent first.", ok, no));
  }

  async function start(): Promise<void> {
    clear(consent);
    const r = await post("start", { title: titleIn.value.trim(), acknowledged: true, language: lang.value });
    if (!r.ok) consent.append(Banner("err", "Could not start", r.error || String(r.data?.reminder ?? "Lyra could not start recording.")));
    await refresh();
  }
  async function stop(): Promise<void> {
    stopBtn.disabled = true;
    const r = await post("stop");
    stopBtn.disabled = false;
    if (!r.ok) consent.append(Banner("err", "Could not stop", r.error));
    await refresh();
  }

  function paintStatus(s: Status): void {
    const rec = s.recorder;
    clear(live);
    clear(warn);
    const busyId = s.processing?.id;
    if (rec.recording) {
      const levels = rec.levels ?? {};
      const meter = (label: string, v: number | undefined) => h("div", { class: "p9-meter", title: label },
        h("span", { class: "p9-meter-l", text: label }), h("span", { class: "p9-meter-t" }, h("i", { style: `width:${Math.min(100, Math.round((v ?? 0) * 320))}%` })));
      live.append(StatusPill("err", "Recording"), h("span", { class: "p9-clock", text: fmtClock(rec.elapsed ?? 0) }),
        h("span", { class: "p9-meters" }, meter("Mic", levels.mic), rec.system_audio ? meter("PC sound", levels.system) : null));
      for (const w of rec.warnings ?? []) warn.append(Banner("warn", w));
    } else if (busyId && s.processing.stage) {
      live.append(StatusPill("info", "Making notes"), h("span", { class: "hint", text: `${STAGE[s.processing.stage] ?? s.processing.stage}…${s.queued.length ? ` ${s.queued.length} more waiting` : ""}` }));
    } else {
      live.append(StatusPill("idle", "Ready"), h("span", { class: "hint", text: "Nothing is being recorded." }));
    }
    startBtn.hidden = rec.recording;
    stopBtn.hidden = !rec.recording;
    titleIn.disabled = rec.recording;
    lang.disabled = rec.recording;
  }

  const recorderCard = kit.card("Meeting notes",
    kit.item("Title", "Shown in your list below. You can rename it later.", titleIn),
    kit.item("Language", "What people will speak. Detect automatically works for most calls.", lang),
    kit.item("Recording", "Records your microphone and what the PC plays, then makes the transcript on this PC. The audio is deleted as soon as the transcript is ready.", live, startBtn, stopBtn),
    h("div", { class: "p9-pad" }, consent, warn));

  // ── Your meetings ───────────────────────────────────────────────────────────
  const list = h("div", { class: "p9-mlist" });
  const detail = h("div", { class: "p9-detail", hidden: "" });
  const working = h("div", {});
  const count = h("span", { class: "hint", text: "" });
  const sessionsCard = kit.card("Your meetings",
    h("div", { class: "item" }, h("div", { class: "row" }, count, button("Refresh", () => void loadSessions())), working, list, detail));

  async function loadSessions(): Promise<void> {
    const r = await get("sessions");
    clear(list);
    if (!r.ok) { list.append(h("div", { class: "hint", text: r.error || "Can't reach the notetaker." })); return; }
    const rows = (r.data.sessions ?? []) as Row[];
    const waiting = (st?.pending ?? []).map(idOf).filter((id) => id && !rows.some((x) => x.id === id) && id !== st?.recorder.id);
    count.textContent = rows.length ? `${rows.length} saved` : "";
    if (!rows.length && !waiting.length) list.append(h("div", { class: "hint", text: "No meetings yet. Press Start recording above, or say “Hey Lyra, start taking notes”." }));
    for (const id of waiting) {
      list.append(h("div", { class: "p9-mrow" },
        h("div", { class: "p9-mmain" }, h("div", { class: "p9-mtitle", text: "Waiting to be processed" }), h("div", { class: "hint", text: id })),
        h("div", { class: "p9-mbtns" }, button("Retry", async () => { await post("retry", { id }); void refresh(); }))));
    }
    for (const s of rows) list.append(sessionRow(s));
  }

  function sessionRow(s: Row): HTMLElement {
    const sub = [fmtWhen(s.started), fmtClock(s.duration), s.speakers?.length > 1 ? `${s.speakers.length} speakers` : ""].filter(Boolean).join(" · ");
    return h("div", { class: `p9-mrow${openId === s.id ? " on" : ""}` },
      h("div", { class: "p9-mmain" },
        h("div", { class: "p9-mtitle" }, s.title || "Meeting", s.has_summary ? badge("Summary", "ok") : null, s.diarized ? badge("Speakers", "info") : null),
        h("div", { class: "hint", text: sub }),
        s.preview ? h("div", { class: "p9-mprev", text: s.preview }) : null),
      h("div", { class: "p9-mbtns" }, button(openId === s.id ? "Close" : "Open", () => void toggleOpen(s.id))));
  }

  async function toggleOpen(id: string): Promise<void> {
    if (openId === id) { openId = ""; detail.hidden = true; clear(detail); void loadSessions(); return; }
    openId = id;
    void loadSessions();
    await showDoc(id);
  }

  async function showDoc(id: string): Promise<void> {
    const r = await get(`session?id=${encodeURIComponent(id)}`);
    clear(detail);
    detail.hidden = false;
    if (!r.ok) { detail.append(Banner("err", "Could not open this meeting", r.error)); return; }
    renderDoc(r.data.session as Doc);
  }

  function renderDoc(d: Doc): void {
    clear(detail);
    const msg = h("div", { class: "hint", role: "status" });
    const name = h("input", { type: "text", class: "p9-input p9-title-in", value: d.title || "", maxlength: "80", "aria-label": "Meeting title" }) as HTMLInputElement;
    name.addEventListener("change", async () => {
      const t = name.value.trim();
      if (!t) { name.value = d.title; return; }
      const r = await post("rename", { id: d.id, title: t });
      kit.flashSaved(r.ok);
      if (r.ok) { d.title = t; void loadSessions(); }
    });
    const exportMd = async (): Promise<string | null> => {
      const r = await get(`export?id=${encodeURIComponent(d.id)}`);
      return r.ok ? String(r.data.markdown ?? "") : null;
    };
    const summarizeOn = st?.settings.p7_summarize === true;
    const actions = h("div", { class: "p9-dactions" },
      button("Copy as Markdown", async () => { const md = await exportMd(); msg.textContent = md && (await copyText(md)) ? "Copied." : "Could not copy."; }),
      button("Save as .md", async () => {
        const md = await exportMd();
        if (md) saveTextFile(`${(d.title || "meeting").replace(/[^\w\- ]+/g, "").trim() || "meeting"}.md`, md);
        else msg.textContent = "Could not export.";
      }),
      button(d.summary ? "Write the summary again" : "Write a summary", async () => {
        const r = await post("summarize", { id: d.id });
        msg.textContent = r.ok ? "Writing the summary… it will appear here in a moment." : r.error;
        if (r.ok) window.setTimeout(() => void showDoc(d.id), 6000);
      }, summarizeOn ? "" : "dim"),
      kit.confirmButton("Delete", "Click again to delete", async () => {
        await post("delete", { id: d.id });
        openId = ""; detail.hidden = true; clear(detail);
        void refresh();
      }));
    detail.append(h("div", { class: "p9-dhead" }, name, h("div", { class: "hint", text: `${fmtWhen(d.started)} · ${fmtClock(d.duration)} · ${d.lines.length} lines` })), actions, msg);
    if (!summarizeOn && !d.summary) detail.append(h("div", { class: "hint", text: "Summaries are off. Turn them on under Notetaker settings below." }));

    const s = d.summary;
    if (s?.text || s?.todos?.length) {
      const box = h("div", { class: "p9-summary" }, h("h4", { text: "Summary" }), s.text ? h("p", { text: s.text }) : null);
      const todos = (s.todos ?? []).filter((t) => t.text);
      if (todos.length) {
        box.append(h("h4", { text: "To-dos" }));
        for (const t of todos) {
          const add = button("Add to my to-dos", async () => {
            const r = await api("/todos/add", { text: String(t.text) });
            add.textContent = r.ok ? "Added" : "Could not add";
            add.disabled = r.ok;
          });
          box.append(h("div", { class: "p9-todo" }, h("span", { text: `${t.text}${t.owner ? ` (${t.owner})` : ""}` }), add));
        }
      }
      detail.append(box);
    }

    const speakers = d.speakers ?? [];
    if (speakers.length) {
      const chips = h("div", { class: "p9-chips" });
      for (const sp of speakers) {
        const chip = button(sp, () => {
          const input = h("input", { type: "text", class: "p9-input", value: sp, maxlength: "40", "aria-label": `Rename ${sp}` }) as HTMLInputElement;
          chip.replaceWith(input);
          input.focus();
          input.select();
          let done = false;
          const finish = async (apply: boolean) => {
            if (done) return;
            done = true;
            const v = input.value.trim();
            if (apply && v && v !== sp) {
              const r = await post("rename-speaker", { id: d.id, old: sp, new: v });
              if (r.ok && r.data.session) { renderDoc(r.data.session as Doc); void loadSessions(); return; }
              msg.textContent = r.error || "Could not rename.";
            }
            input.replaceWith(chip);
          };
          input.addEventListener("keydown", (e) => { if (e.key === "Enter") void finish(true); else if (e.key === "Escape") void finish(false); });
          input.addEventListener("blur", () => void finish(true));
        }, "p9-chip");
        chip.title = "Click to rename this speaker";
        chips.append(chip);
      }
      detail.append(h("h4", { text: "Speakers" }), chips);
    }

    const tr = h("div", { class: "p9-transcript" });
    for (const l of d.lines) {
      tr.append(h("div", { class: "p9-line" }, h("span", { class: "p9-t", text: fmtClock(l.start ?? 0) }), h("b", { text: l.speaker ?? "" }), h("span", { text: l.text ?? "" })));
    }
    detail.append(h("h4", { text: "Transcript" }), d.lines.length ? tr : h("div", { class: "hint", text: "Nothing was recognised in this recording." }));
  }

  // ── Settings ────────────────────────────────────────────────────────────────
  const save = async (u: Record<string, unknown>): Promise<boolean> => {
    const r = await post("settings", u);
    kit.flashSaved(r.ok);
    if (r.ok && st && r.data.settings) { st.settings = r.data.settings as Status["settings"]; paintSettings(); }
    return r.ok;
  };
  const diarSwitch = kit.toggle(true, (v) => void save({ p7_diarize: v }));
  const sumSwitch = kit.toggle(false, (v) => { void save({ p7_summarize: v }); });
  const provider = Segmented<"local" | "key">([["local", "On this PC (Ollama)"], ["key", "My AI provider"]], "local", (v) => void save({ p7_summary_provider: v }), "Summary provider");
  const providerNote = h("div", { class: "hint" });
  const keep = select([["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["365", "1 year"], ["0", "Until I delete them"]], "30", (v) => void save({ p7_retention_days: Number(v) }));
  const maxH = select([["1", "1 hour"], ["2", "2 hours"], ["4", "4 hours"], ["8", "8 hours"], ["12", "12 hours"]], "4", (v) => void save({ p7_max_hours: Number(v) }));
  const modelState = h("span", { class: "p9-modelstate" });
  const modelBtns = h("span", { class: "p9-mbtns-inline" });

  function pickValue(el: HTMLSelectElement, v: unknown, label: (v: string) => string): void {
    const s = String(v);
    if (!Array.from(el.options).some((o) => o.value === s)) el.append(h("option", { value: s, text: label(s) }));
    el.value = s;
  }
  function paintSettings(): void {
    if (!st) return;
    const s = st.settings;
    setSwitch(diarSwitch, s.p7_diarize !== false);
    setSwitch(sumSwitch, s.p7_summarize === true);
    const prov = s.p7_summary_provider === "key" ? "key" : "local";
    provider.querySelectorAll<HTMLButtonElement>("button").forEach((b, i) => { const on = (i === 1) === (prov === "key"); b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); b.tabIndex = on ? 0 : -1; });
    providerNote.textContent = s.p7_summarize !== true
      ? "Off: nothing about your meetings leaves this PC."
      : prov === "local" ? "Only the transcript text goes to Ollama on this PC. Nothing leaves it."
        : "Only the transcript text (never audio) is sent to the AI provider you chose under AI.";
    pickValue(keep, s.p7_retention_days ?? 30, (v) => `${v} days`);
    pickValue(maxH, s.p7_max_hours ?? 4, (v) => `${v} hours`);
    const d = st.diarization;
    clear(modelState);
    clear(modelBtns);
    if (d.downloading) {
      modelState.append(StatusPill("info", `Downloading ${Math.round(d.progress * 100)}%`));
      modelBtns.append(button("Cancel", async () => { await post("diarization/cancel"); void refresh(); }));
    } else if (d.installed) {
      modelState.append(StatusPill("ok", "Installed"));
      modelBtns.append(kit.confirmButton("Remove", "Click again to remove", async () => { await post("diarization/delete"); void refresh(); }));
    } else {
      modelState.append(StatusPill(d.error ? "err" : "idle", d.error ? "Download failed" : "Not installed"));
      if (d.sherpa) modelBtns.append(button(`Download (about ${d.approx_mb} MB)`, async () => { await post("diarization/download"); void refresh(); }, "primary"));
    }
  }

  const settingsCard = kit.card("Notetaker settings",
    kit.item("Keep meetings for", "Older transcripts are deleted by themselves when Lyra starts. Only text is ever kept, never audio.", keep),
    kit.item("Longest recording", "A recording stops by itself after this long, in case you forget it.", maxH),
    kit.item("Tell speakers apart", "Labels the people on the other end (Speaker 1, Speaker 2). Needs a small extra model that is only downloaded if you press the button, and it runs on this PC.", diarSwitch),
    kit.item("Speaker model", "One-time download. Without it everyone who is not you is “Others”.", modelState, modelBtns),
    kit.item("Write summaries and to-dos", "Off by default. When on, Lyra turns the transcript text into a short summary and a to-do list.", sumSwitch),
    kit.item("Summary writer", providerNote, provider),
    kit.item("Delete every meeting", "Removes all saved transcripts and summaries from this PC.",
      kit.confirmButton("Delete all", "Click again to delete everything", async () => { await post("delete-all"); openId = ""; detail.hidden = true; clear(detail); void refresh(); })));

  // ── Keeping it current ──────────────────────────────────────────────────────
  async function refresh(): Promise<void> {
    const r = await get("status");
    if (!r.ok) {
      clear(live);
      live.append(StatusPill("err", "Unavailable"), h("span", { class: "hint", text: r.error || "The notetaker is not available." }));
      return;
    }
    st = r.data as unknown as Status;
    paintStatus(st);
    paintSettings();
    const next = JSON.stringify([st.processing, st.queued, st.pending, st.recorder.recording, st.recorder.id]);
    if (next !== sig) {
      const first = sig === "";
      sig = next;
      clear(working);
      if (st.processing?.id && st.processing.stage) working.append(Banner("info", "Making notes", `${STAGE[st.processing.stage] ?? st.processing.stage}…`));
      void loadSessions();
      if (!first && openId) void showDoc(openId);
    }
  }

  root.append(recorderCard, sessionsCard, settingsCard);
  void refresh();
  visiblePoll(() => refresh(), { ms: 2000, target: root });
  return root;
}

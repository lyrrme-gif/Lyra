// Settings > About (the "Lyra" card) and Advanced (logs, restart, diagnostics, reset).
// Tidy 4 A3: moved out of main.ts, text unchanged. Two differences: `advancedCards` gets a getter for the ResetUi (main() creates it later,
// so the page cannot hold the value itself), and the status chip state is `status` from ../statusStrip.ts.

import { h, clear } from "../../../shared/views/dom";
import { lyra, confirmButton, item, card } from "../pageKit";
import { version } from "../settingsStore";
import { type Prefs, prefSelect } from "../prefs";
import { status, renderStatus } from "../statusStrip";
import type { ResetUi } from "../resetUi";

export function aboutCard(): HTMLElement {
  const val = (text: string) => h("span", { class: "val wrap", text });
  const backendVer = val("…");
  const runtime = val("…");
  const uptime = val("…");
  const logFile = val("…");
  void lyra("/about").then((r) => {
    if (!r.ok) {
      for (const el of [backendVer, runtime, uptime, logFile]) el.textContent = "Backend offline";
      return;
    }
    const d = r.data;
    backendVer.textContent = `Python ${d.python}`;
    runtime.textContent = String(d.os || "");
    const m = Math.floor(Number(d.uptime_s) / 60);
    uptime.textContent = m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
    logFile.textContent = `${d.log_path} (${d.log_kb} KB)`;
  });
  return card(
    "Lyra",
    item("App version", "The Lyra UI you are running.", val(version || "1.0.0")),
    item("Backend", "The Python side that listens, thinks and speaks.", backendVer),
    item("System", null, runtime),
    item("Backend running for", "Since it last started.", uptime),
    item("Log file", "Where Lyra writes what she is doing.", logFile),
    item(
      "Privacy",
      "No telemetry. LLM keys go to Lyra’s local backend. Island sound/auto-close stay on this device.",
      h("span", { class: "val", text: "Local only" }),
    ),
  );
}

export function advancedCards(a: Prefs, getResetUi: () => ResetUi | null): HTMLElement[] {
  const note = h("div", {});
  const say = (text: string, kind: "ok" | "err" | "warn") => {
    clear(note);
    note.append(h("div", { class: `notice ${kind}`, text }));
  };

  const openLogs = h("button", { text: "Open log folder" });
  openLogs.addEventListener("click", async () => {
    const r = await lyra("/logs/open", {});
    if (!r.ok) say(r.error || "Could not open the log folder.", "err");
  });

  const checkBtn = h("button", { text: "Check for problems" });
  checkBtn.addEventListener("click", async () => {
    say("Checking…", "warn");
    const r = await lyra("/diagnostics");
    if (!r.ok) {
      say(r.error || "Could not reach the backend.", "err");
      return;
    }
    const problems = (r.data.problems as string[]) || [];
    if (problems.length === 0) {
      say("All good — models, microphone and API key look fine.", "ok");
    } else {
      clear(note);
      note.append(
        h("div", {
          class: "notice warn",
          text: problems.map((p, i) => `${i + 1}. ${p}`).join(" "),
        }),
      );
    }
  });

  const restart = confirmButton(
    "Restart backend",
    "Click again to restart",
    async () => {
      const r = await lyra("/backend/restart", {});
      if (!r.ok) return say(r.error || "Could not restart the backend.", "err");
      say("Restarting… Lyra is offline for a few seconds.", "warn");
      status.backendUp = false;
      renderStatus();
    },
    "",
  );

  // One reset for everything that has a default (registry.ts): island look, Live Activities, Mochi, notifications, AI style,
  // voice, privacy. API keys, sign-ins, shortcuts, memory and indexed folders are never touched. The backend's own reset
  // still runs in the same step, as before.
  const reset = h("button", { class: "danger", type: "button", text: "Reset to defaults" });
  reset.addEventListener("click", () => {
    void getResetUi()?.resetAll(async () => {
      const r = await lyra("/settings/reset", {});
      if (!r.ok) say(r.error || "Could not reset the backend part.", "err");
    }).then((done) => { if (done) { say("Reset done. Reloading\u2026", "ok"); window.setTimeout(() => location.reload(), 600); } });
  });

  return [
    card(
      "Logs",
      item(
        "Log level",
        "How much detail goes into the log file. Debug is chatty; use it only while chasing a problem. Applies right away.",
        prefSelect(a, "log_level", [
          ["WARNING", "Problems only"],
          ["INFO", "Normal"],
          ["DEBUG", "Debug"],
        ]),
      ),
      item("Log folder", "Opens the folder with ui.log, handy when sending a bug report.", openLogs),
    ),
    card(
      "Backend",
      item(
        "Restart backend",
        "Restarts Lyra’s Python process. Needed after changing the microphone or speaker if they do not apply on their own.",
        restart,
      ),
      item(
        "Diagnostics",
        "Lists missing voice models, a busy bridge port, a missing LLM key, or no microphone.",
        checkBtn,
      ),
      note,
    ),
    card(
      "Reset",
      item(
        "Reset all settings",
        "Puts notifications, AI style, voice, privacy and island options back to their defaults. API keys, shortcuts and memory are kept.",
        reset,
      ),
    ),
  ];
}

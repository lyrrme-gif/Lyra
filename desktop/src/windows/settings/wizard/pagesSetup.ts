// Setup wizard: the setup pages (voice models, API keys, privacy, ready).
// Tidy 4 B5: moved out of setupWizard.ts, text unchanged except that a page is now `xPage(k: WizardKit)` and reads the
// helpers (main, title, next, canContinue ...) from the kit instead of from the closure of showSetupWizard.

import { h, clear } from "../../../shared/views/dom";
import { Bridge } from "../../../shared/core/bridge";
import { PROVIDERS, ICON_LINK, icon, toggle, key, mb } from "./wizardData";
import type { WizardKit } from "./wizardKit";

export function modelsPage(k: WizardKit): void {
  const { main, title, sub, next, replay, lyra, choices, state, voicePrefs, onLeave, canContinue } = k;
  const { downloading } = state;
  interface Row { bar: HTMLElement; fill: HTMLElement; text: HTMLElement; btn: HTMLButtonElement; cancel?: HTMLButtonElement; pill: HTMLElement; note: HTMLElement }
  const mkRow = (name: string, desc: string, withCancel: boolean): { el: HTMLElement; r: Row } => {
    const pill = h("span", { class: "wz-pill", text: "Checking…" });
    const note = h("div", { class: "wz-model-note" });
    const fill = h("div", { class: "wz-bar-fill" });
    const bar = h("div", { class: "wz-bar" }, fill);
    const text = h("span", { class: "wz-model-text" });
    const btn = h("button", { class: "wz-testbtn", type: "button", text: "Download" }) as HTMLButtonElement;
    const cancel = withCancel ? h("button", { class: "wz-linkbtn", type: "button", text: "Cancel" }) as HTMLButtonElement : undefined;
    const el = h("div", { class: "wz-model" }, h("div", { class: "wz-model-head" }, h("div", { class: "wz-model-name" }, h("strong", { text: name }), h("small", { text: desc })), pill),
      h("div", { class: "wz-model-body" }, bar, text, btn, cancel ?? null), note);
    return { el, r: { bar, fill, text, btn, cancel, pill, note } };
  };
  const stt = mkRow(replay ? "Speech recognition" : "Speech recognition (required)", "Understands what you say. Runs on this PC, no audio is sent anywhere. About 700 MB, one time.", true);
  const tts = mkRow("Offline voice (optional)", "Lets Lyra speak without internet. Otherwise she uses Microsoft’s online voice. About 350 MB, one time.", false);
  const useOff = h("div", { class: "wz-row slim" }, h("div", { class: "wz-row-copy" }, h("strong", { text: "Speak with the offline voice" }), h("small", { text: "Available once it is downloaded." })),
    toggle(choices.ttsEngine === "offline", (v) => { choices.ttsEngine = v ? "offline" : "edge"; voicePrefs.set("tts_engine", choices.ttsEngine); }));
  useOff.style.display = "none";

  const paint = (r: Row, s: { ready: boolean; busy: boolean; pct: number; text: string; note?: string; none?: boolean }) => {
    r.pill.textContent = s.none ? "Lyra isn’t running" : s.ready ? "Ready ✓" : s.busy ? "Downloading…" : "Not downloaded";
    r.pill.classList.toggle("ok", s.ready); r.pill.classList.toggle("busy", s.busy);
    r.bar.style.display = s.busy ? "" : "none"; r.fill.style.width = `${Math.round(s.pct * 100)}%`;
    r.text.textContent = s.busy ? s.text : "";
    r.btn.style.display = !s.ready && !s.busy && !s.none ? "" : "none";
    if (r.cancel) r.cancel.style.display = s.busy ? "" : "none";
    r.note.textContent = s.note || "";
  };
  const getJson = async (path: string) => { try { const r = await fetch(`${lyra}${path}`); return r.ok ? await r.json() : null; } catch { return null; } };
  const post = async (path: string) => { try { await fetch(`${lyra}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); } catch { /* shown by the poll */ } };
  const refresh = async () => {
    const s = await getJson("/p1/voice/status");
    if (!s) { state.sttReady = false; paint(stt.r, { ready: false, busy: false, pct: 0, text: "", none: true }); }
    else {
      const p = s.parakeet || {};
      downloading.stt = !!s.downloading;
      // Ready when installed. If the speech package itself is missing the app falls back to Whisper, so never trap the person here.
      state.sttReady = !!p.installed || p.available === false;
      paint(stt.r, { ready: !!p.installed, busy: !!s.downloading, pct: s.progress || 0, text: p.bytes_total ? `${mb(p.bytes_done)} of ${mb(p.bytes_total)}${p.state === "verifying" ? " · verifying" : ""}` : "Starting…",
        note: s.error || p.error || (p.available === false ? "The speech package isn’t installed, so Whisper is used instead." : "") });
    }
    const o = await getJson("/voice/offline");
    if (!o) paint(tts.r, { ready: false, busy: false, pct: 0, text: "", none: true });
    else {
      downloading.tts = !!o.downloading;
      paint(tts.r, { ready: !!o.installed, busy: !!o.downloading, pct: o.total ? o.done / o.total : 0, text: `${mb(o.done || 0)} of ${mb(o.total || 0)}`, note: o.error ? `Download failed: ${o.error}` : "" });
      useOff.style.display = o.installed ? "" : "none";
    }
    next.disabled = !canContinue();
    gate.textContent = replay || state.sttReady ? "" : "Download the speech model to continue. It is the part that makes Lyra understand you well.";
  };
  const gate = h("p", { class: "wz-error" });
  stt.r.btn.addEventListener("click", async () => { stt.r.btn.disabled = true; await post("/p1/voice/download"); stt.r.btn.disabled = false; void refresh(); });
  stt.r.cancel?.addEventListener("click", async () => { await post("/p1/voice/cancel"); void refresh(); });
  tts.r.btn.addEventListener("click", async () => { tts.r.btn.disabled = true; await post("/voice/offline/download"); tts.r.btn.disabled = false; void refresh(); });
  void refresh();
  const iv = window.setInterval(() => void refresh(), 1000);
  onLeave(() => window.clearInterval(iv));
  main.append(title("Download the voice models"), sub(replay ? "Lyra listens and speaks on this PC. These are one-time downloads. Keep this window open while they run." : "Lyra listens on this PC, so speech recognition has to be downloaded once before anything else. Keep this window open while it runs."),
    h("div", { class: "wz-models" }, stt.el, tts.el, useOff), gate, h("p", { class: "wz-small", text: replay ? "The offline voice is optional; you can also download it later in Settings → Voice. Finishing the setup restarts Lyra and stops a running download." : "The offline voice is optional and can be downloaded later in Settings → Voice. Finishing the setup restarts Lyra and stops a running download." }));
}

export function keysPage(k: WizardKit): void {
  const { main, title, sub, card, next, lyra, choices, state, canContinue, syncKeysButton } = k;
  const { keyState } = state;
  const list = h("div", { class: "wz-providers" });
  const paintKeys = () => {
    clear(list);
    for (const p of PROVIDERS) {
      const local = p.id === "ollama";
      const used = choices.provider === p.id;
      const st = keyState[p.id];
      const input = h("input", { class: "wz-input", type: "password", placeholder: p.placeholder, autocomplete: "off", spellcheck: "false", value: choices.keys[p.key], "aria-label": `${p.name} API key` }) as HTMLInputElement;
      input.addEventListener("input", () => { choices.keys[p.key] = input.value; keyState[p.id] = { text: input.value ? "Not tested yet" : "", ok: null }; next.disabled = !canContinue(); syncKeysButton(); const s = card.querySelector(`[data-st="${p.id}"]`); if (s) s.textContent = keyState[p.id].text; });
      const open = h("button", { class: "wz-linkbtn", type: "button" }, local ? "Download Ollama" : `Get a ${p.name} key`, icon(ICON_LINK));
      open.addEventListener("click", () => { void Bridge.openUrl(p.url).catch(() => window.open(p.url, "_blank")); });
      const test = h("button", { class: "wz-testbtn", type: "button", text: "Test" }) as HTMLButtonElement;
      test.addEventListener("click", async () => {
        if (!local && !choices.keys[p.key].trim() && !state.hasSavedKey) { keyState[p.id] = { text: "Paste a key first", ok: false }; paintKeys(); return; }
        test.disabled = true; test.textContent = "Testing…";
        try {
          // The backend tests the saved key, so save what is typed first (blank fields keep the saved key).
          await fetch(`${lyra}/settings/llm`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: p.id, ...choices.keys }) });
          const r = await fetch(`${lyra}/settings/llm/test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: p.id }) });
          const d = await r.json().catch(() => ({}));
          keyState[p.id] = { text: d.ok ? `Works${d.ms ? ` · ${d.ms} ms` : ""}` : String(d.message || "That did not work").slice(0, 90), ok: !!d.ok };
          if (d.ok) { state.hasSavedKey = true; if (!used) choices.provider = p.id; }
        } catch { keyState[p.id] = { text: "Could not reach Lyra. Is it running?", ok: false }; }
        paintKeys(); next.disabled = !canContinue(); syncKeysButton();
      });
      const stEl = h("span", { class: "wz-pstatus" + (st?.ok === true ? " ok" : st?.ok === false ? " bad" : ""), "data-st": p.id, text: st?.text || "" });
      const use = h("button", { class: "wz-use" + (used ? " on" : ""), type: "button", text: used ? "In use" : "Use this" });
      use.addEventListener("click", () => { choices.provider = p.id; paintKeys(); next.disabled = !canContinue(); syncKeysButton(); });
      list.append(h("div", { class: "wz-prov" + (used ? " on" : "") },
        h("div", { class: "wz-prov-head" }, h("span", { class: "wz-prov-mark", text: p.name.slice(0, 1) }),
          h("div", { class: "wz-prov-name" }, h("strong", { text: p.name }), h("small", { text: p.note })), stEl, use),
        h("div", { class: "wz-prov-body" }, local ? h("span", { class: "wz-prov-steps", text: p.steps.join("  ·  ") }) : input, open, test),
        local ? null : h("ol", { class: "wz-prov-steps list" }, ...p.steps.map((s) => h("li", { text: s })))));
    }
  };
  paintKeys();
  main.append(title("Connect Lyra"),
    sub(state.hasSavedKey ? "You already have a key saved. Add another or just continue." : "Optional. Lyra uses an AI provider for answers and chat. Pick one, open its page, paste the key, and press Test. Keys stay on this PC."),
    h("div", { class: "wz-scroll" }, list),
    h("p", { class: "wz-small", text: "Don’t want a key right now? Press Skip for now. You can add one any time in Settings → AI." }),
    h("div", { class: "wz-error", text: state.finishError }));
  syncKeysButton();
}

export function privacyPage(k: WizardKit): void {
  const { main, title, sub, choices, state, spawn } = k;
  const sel = h("select", { class: "wz-select", "aria-label": "Microphone" }) as HTMLSelectElement;
  for (const name of ["Default Microphone", ...state.micList.filter((n) => n !== "Default Microphone")]) {
    const o = h("option", { value: name, text: name === "Default Microphone" ? "Default microphone" : name }) as HTMLOptionElement;
    if (name === choices.mic) o.selected = true;
    sel.append(o);
  }
  sel.addEventListener("change", () => { choices.mic = sel.value; });
  const row = (t: string, s: string, c: Node) => h("div", { class: "wz-row" }, h("div", { class: "wz-row-copy" }, h("strong", { text: t }), h("small", { text: s })), c);
  const slot = h("div", { class: "wz-hero-mochi small" });
  spawn(slot, 92);
  main.append(h("div", { class: "wz-center top" }, slot, title("Private by design"), sub("Everything runs on this PC. Your voice never leaves it.")),
    h("div", { class: "wz-list" },
      row("Start with Windows", "Lyra is ready when you sit down.", toggle(choices.autostart, (v) => { choices.autostart = v; })),
      row("Microphone", "Which one Lyra listens on when you hold Right Ctrl.", sel)),
    h("p", { class: "wz-small", text: "Change these any time in Settings." }));
}

export function readyPage(k: WizardKit): void {
  const { main, title, sub, next, replay, state } = k;
  const row = (kb: string, t: string) => h("div", { class: "wz-way" }, key(kb), h("span", { text: t }));
  main.append(title("You’re all set"), sub("Everything is on and ready. Here is how to reach Lyra."),
    h("div", { class: "wz-ways" },
      row("Right Ctrl", "Hold it, talk, let go."),
      row("Left Alt", "Hold it and dictate into any app."),
      row("Ctrl + CapsLock", "Open the tab wheel at your cursor."),
      row("Ctrl + Win", "Open Chat and type to Lyra."),
      row("Tray icon", "Settings, pause Lyra, or quit. Replay this tour from Settings → Features.")),
    h("div", { class: "wz-error", text: state.finishError }));
  next.textContent = replay ? "Save changes" : "Finish setup";
}

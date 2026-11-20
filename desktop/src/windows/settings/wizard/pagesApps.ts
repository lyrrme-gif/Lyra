// Setup wizard: the feature pages (one per group), screen recording and WhatsApp.
// Tidy 4 B4: moved out of setupWizard.ts, text unchanged except that a page is now `xPage(k: WizardKit)` and reads the
// helpers (main, title, spawn, lyra ...) from the kit instead of from the closure of showSetupWizard.

import { h, clear } from "../../../shared/views/dom";
import { FEATURES, FEATURE_GROUPS, type FeatureDef } from "../../../shared/core/features";
import { featurePreview } from "../featureScenes";
import { appsPost, fetchApps, type AppView } from "../../../shared/core/appsApi";
import { OWN_PAGE_IDS, toggle } from "./wizardData";
import type { WizardKit } from "./wizardKit";

/** How a message pop-up looks in the notch (Message pop-ups, on the helpers page). */
function notifDemo(k: WizardKit): HTMLElement {
  const { spawn, onLeave } = k;
  const apps = [
    { app: "WhatsApp", who: "Alex", text: "Lunch at 1?", color: "linear-gradient(135deg,#3fd16f,#13a04a)", letter: "W" },
    { app: "Discord", who: "Study group", text: "Anyone free to review chapter 3?", color: "linear-gradient(135deg,#7a8bff,#4a56d6)", letter: "D" },
    { app: "Telegram", who: "Sam", text: "See you at 6!", color: "linear-gradient(135deg,#4cc2ff,#1a8ad6)", letter: "T" },
  ];
  const toast = h("div", { class: "wz-toast" });
  const m = h("span", { class: "wz-isl-mochi" });
  const isl = h("div", { class: "wz-isl note" }, m, toast);
  spawn(m, 34);
  let i = 0;
  const show = () => {
    const a = apps[i % apps.length]; i++;
    isl.classList.remove("in"); void isl.offsetWidth;
    clear(toast);
    toast.append(h("span", { class: "wz-toast-ico", style: `background:${a.color}`, text: a.letter }), h("span", { class: "wz-toast-copy" }, h("b", { text: `${a.who} · ${a.app}` }), h("small", { text: a.text })));
    isl.classList.add("in");
  };
  show();
  const iv = window.setInterval(show, 3600);
  onLeave(() => window.clearInterval(iv));
  return h("div", { class: "wz-notif" }, h("div", { class: "wz-notif-desk" }, isl), h("div", { class: "wz-notif-copy" },
    h("strong", { text: "Message pop-ups" }), h("small", { text: "New Discord, WhatsApp and Telegram messages appear in the notch, then fold away." })));
}

export function featuresPage(k: WizardKit, group: FeatureDef["group"]): void {
  const { main, title, sub } = k;
  const g = FEATURE_GROUPS.find((x) => x.id === group)!;
  const list = h("div", { class: "wz-fgrid" });
  for (const f of FEATURES.filter((x) => x.group === group && !OWN_PAGE_IDS.has(x.id))) {
    const c = h("div", { class: "wz-fcard" },
      h("div", { class: "wz-fprev" }, featurePreview(f)),
      h("div", { class: "wz-fbody" },
        h("div", { class: "wz-fhead" }, h("strong", { text: f.name })),
        h("span", { class: "wz-fblurb", text: f.blurb }),
        h("em", { class: "wz-ftip", text: `Try: ${f.tip}` })));
    list.append(c);
  }
  main.append(title(g.title), sub(`${g.sub} Everything here is always on.`),
    h("div", { class: "wz-scroll" }, group === "helpers" ? notifDemo(k) : null, list),
    h("p", { class: "wz-small", text: group === "helpers" ? "Background helpers start when Lyra restarts, which happens when you finish." : "" }));
}

// ── Screen recording: a preview of the red pill, then the few things worth setting up (recorder, quality, folder, OBS) ──
export function recordPage(k: WizardKit): void {
  const { main, title, sub, lyra, onLeave, status } = k;
  // The preview: the island while you say "start / pause / stop recording".
  const seq: Array<{ say: string; label: string; cls: string; run: boolean }> = [
    { say: "Start recording", label: "Recording", cls: "", run: true },
    { say: "Pause recording", label: "Paused", cls: "paused", run: false },
    { say: "Stop recording", label: "Saved", cls: "done", run: false },
  ];
  const fmt = (n: number) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
  const tm = h("span", { class: "wz-rec-time", text: "0:00" });
  const lbl = h("span", { class: "wz-rec-lbl" });
  const isl = h("div", { class: "wz-rec-isl" }, h("i", { class: "wz-rec-dot" }), tm, lbl, h("i", { class: "wz-rec-pause" }), h("i", { class: "wz-rec-stop" }));
  const say = h("div", { class: "wz-rec-say" });
  let idx = 0, secs = 0, running = false;
  const apply = () => {
    const st = seq[idx];
    say.textContent = `Say “${st.say}”`;
    lbl.textContent = st.label;
    isl.className = `wz-rec-isl ${st.cls}`;
    running = st.run;
    if (idx === 0) { secs = 0; tm.textContent = fmt(0); }
  };
  apply();
  const tick = window.setInterval(() => { if (running) { secs++; tm.textContent = fmt(secs); } }, 1000);
  const cyc = window.setInterval(() => { idx = (idx + 1) % seq.length; apply(); }, 2800);
  onLeave(() => { window.clearInterval(tick); window.clearInterval(cyc); });
  const demo = h("div", { class: "wz-rec" }, h("div", { class: "wz-rec-desk" }, isl), say);

  // The setup. Recorder, quality and folder are saved the moment you change them (they live in Lyra's recording settings).
  const post = async (path: string, body: Record<string, unknown> = {}) => {
    try {
      const r = await fetch(`${lyra}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return (await r.json()) as { ok?: boolean; message?: string; error?: string; folder?: string };
    } catch { return { ok: false, error: "Lyra isn’t running yet, so this can be set later in Settings → Recording." }; }
  };
  const row = (name: string, note: string, ...controls: Node[]) =>
    h("div", { class: "wz-row" }, h("div", { class: "wz-row-copy" }, h("strong", { text: name }), h("small", { text: note })), ...controls);
  const pickOf = (label: string, options: Array<[string, string]>, onPick: (v: string) => void): HTMLSelectElement => {
    const sel = h("select", { class: "wz-select", "aria-label": label }) as HTMLSelectElement;
    for (const [v, t] of options) sel.append(h("option", { value: v, text: t }));
    sel.addEventListener("change", () => onPick(sel.value));
    return sel;
  };

  const obsNote = status();
  const obsBtn = h("button", { class: "wz-testbtn", type: "button", text: "Check OBS" }) as HTMLButtonElement;
  obsBtn.addEventListener("click", async () => {
    obsBtn.disabled = true; obsNote.classList.remove("ok"); obsNote.textContent = "Connecting to OBS…";
    const r = await post("/record/obs-test");
    obsNote.textContent = r.message ?? r.error ?? (r.ok ? "Connected." : "Couldn’t connect.");
    obsNote.classList.toggle("ok", !!r.ok);
    obsBtn.disabled = false;
  });
  const obsRow = row("Connect OBS", "Lyra records through OBS Studio. In OBS open Tools → WebSocket Server Settings and tick “Enable WebSocket server”. Leave the port as it is.", obsBtn);

  const showObs = (v: string) => { obsRow.style.display = v === "obs" ? "" : "none"; obsNote.style.display = v === "obs" ? "" : "none"; };
  const backend = pickOf("Recorder", [["obs", "OBS Studio (recommended)"], ["lyra", "Built-in (experimental)"]], (v) => {
    showObs(v);
    void post("/settings/recordings", { record_backend: v });
  });
  const quality = pickOf("Quality", [["obs", "OBS settings"], ["high", "High · 1080p · 60 fps"], ["medium", "Medium · 720p · 30 fps"], ["low", "Low · 480p · 30 fps"]],
    (v) => void post("/settings/recordings", { obs_quality: v }));

  const where = h("small", { text: "Videos\\Lyra Recordings" });
  const change = h("button", { class: "wz-testbtn", type: "button", text: "Change…" }) as HTMLButtonElement;
  change.addEventListener("click", async () => {
    change.disabled = true;
    const r = await post("/record/folder", { action: "pick" });
    if (r.ok !== false && r.folder) where.textContent = r.folder;
    change.disabled = false;
  });

  void fetch(`${lyra}/settings/recordings`).then((r) => (r.ok ? r.json() : null)).then((j: Record<string, unknown> | null) => {
    if (!j) return;
    backend.value = j.record_backend === "lyra" ? "lyra" : "obs";
    showObs(backend.value);
    const q = String(j.obs_quality ?? "obs");
    quality.value = ["obs", "high", "medium", "low"].includes(q) ? q : "obs";
  }).catch(() => undefined);
  void fetch(`${lyra}/record/folder`).then((r) => (r.ok ? r.json() : null)).then((j: { folder?: string } | null) => { if (j?.folder) where.textContent = j.folder; }).catch(() => undefined);

  const list = h("div", { class: "wz-list narrow" },
    row("Recorder", "OBS gives the smoothest result. The built-in recorder needs no OBS but is experimental.", backend),
    obsRow,
    row("Quality", "OBS settings means Lyra leaves OBS’s own video settings alone.", quality),
    h("div", { class: "wz-row" }, h("div", { class: "wz-row-copy" }, h("strong", { text: "Save recordings in" }), where), change));
  main.append(title("Record your screen", "Record"), sub("One tap on the island or one phrase, and Lyra records your screen. Pause, resume and stop the same way."),
    h("div", { class: "wz-scroll" }, demo, list, obsNote),
    h("p", { class: "wz-small", text: "You can change all of this later in Settings → Recording." }));
}

export function whatsappPage(k: WizardKit): void {
  const { main, title, sub, lyra, onLeave } = k;
  const box = h("div", { class: "wz-wa" });
  const stat = h("div", { class: "wz-wa-status", text: "Checking…" });
  let timer = 0, enabled = true, busy = false, lastTry = 0;
  // The QR code only exists once WhatsApp's helper is running. Settings → Apps starts it with its Connect button;
  // this page has no such button, so it starts the helper itself (safe to call twice) and retries now and then.
  const startWhatsApp = async (force = false) => {
    const now = Date.now();
    if (!force && now - lastTry < 8000) return;
    lastTry = now;
    await appsPost("/apps/connect", { id: "whatsapp" });
  };
  const paint = (s: { connected: boolean; account: string; qr?: AppView; down?: boolean; off?: boolean }) => {
    clear(box);
    if (s.down) { box.append(h("p", { class: "wz-small", text: "Lyra isn’t running yet, so WhatsApp can’t be linked now. You can do it later in Settings → Apps." })); return; }
    if (s.off) { box.append(h("p", { class: "wz-small", text: "WhatsApp is off. Turn it on above to link your phone." })); return; }
    if (s.connected) { box.append(h("div", { class: "wz-wa-ok" }, h("span", { text: "✓" }), h("div", {}, h("strong", { text: "WhatsApp is connected" }), h("small", { text: s.account ? `Linked as ${s.account}. Your chats show up in the island’s Apps tab.` : "Your chats show up in the island’s Apps tab." })))); return; }
    const steps = ["Open WhatsApp on your phone", "Settings → Linked devices → Link a device", "Point the phone at this code"];
    box.append(h("div", { class: "wz-wa-qr" },
      s.qr?.image ? h("img", { src: s.qr.image, alt: "QR code to scan", width: 188, height: 188 })
        : h("div", { class: "wz-wa-wait" },
            h("span", { text: !s.qr?.text || /press connect/i.test(s.qr.text) ? "Getting the code…" : s.qr.text }),
            h("button", { class: "wz-testbtn", type: "button", text: "Connect", onclick: () => { stat.textContent = "Starting WhatsApp…"; void startWhatsApp(true).then(() => poll()); } })),
      h("div", { class: "wz-wa-steps" }, h("strong", { text: "Scan to link" }), h("ol", {}, ...steps.map((t) => h("li", { text: t }))), h("small", { text: "The code refreshes by itself. This turns to a tick when it works." }))));
  };
  const poll = async () => {
    if (busy) return; busy = true;
    try {
      const data = await fetchApps();
      if (!data) { paint({ connected: false, account: "", down: true }); stat.textContent = ""; return; }
      const wa = data.apps.find((a) => a.id === "whatsapp");
      if (!enabled || !wa) { paint({ connected: false, account: "", off: true }); return; }
      if (wa.connected) { paint({ connected: true, account: wa.account }); stat.textContent = "Connected"; return; }
      stat.textContent = "Waiting for you to scan…";
      let res = await appsPost<{ ok: boolean; view?: AppView }>("/apps/view", { id: "whatsapp", route: "" });
      if (res?.view?.type !== "qr") {
        // No code yet: the helper is not running (or has stopped). Start it, then look again shortly.
        await startWhatsApp();
        await new Promise((r) => window.setTimeout(r, 700));
        res = await appsPost<{ ok: boolean; view?: AppView }>("/apps/view", { id: "whatsapp", route: "" });
      }
      paint({ connected: false, account: "", qr: res?.view });
    } finally { busy = false; }
  };
  const row = h("div", { class: "wz-row" }, h("div", { class: "wz-row-copy" }, h("strong", { text: "Use WhatsApp with Lyra" }), h("small", { text: "Read and answer your chats from the notch, with a pop-up for every new message." })),
    toggle(true, (v) => { enabled = v; void fetch(`${lyra}/plugins/toggle`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "WhatsApp", enabled: v }) }).then(() => poll()).catch(() => undefined); }));
  void fetch(`${lyra}/plugins`).then((r) => (r.ok ? r.json() : null)).then((d) => {
    const wa = (d?.plugins as Array<{ name: string; enabled: boolean }> | undefined)?.find((p) => p.name === "WhatsApp");
    if (wa) { enabled = wa.enabled; const sw = row.querySelector<HTMLElement>(".wz-switch"); sw?.classList.toggle("on", wa.enabled); sw?.setAttribute("aria-checked", String(wa.enabled)); }
  }).catch(() => undefined).finally(() => void poll());
  timer = window.setInterval(() => void poll(), 2600);
  onLeave(() => window.clearInterval(timer));
  main.append(h("div", { class: "wz-wa-logo", text: "W" }), title("Link WhatsApp"), sub("Optional. Link your phone once and Lyra shows your chats and new messages in the island."),
    h("div", { class: "wz-list narrow" }, row), box, stat);
}

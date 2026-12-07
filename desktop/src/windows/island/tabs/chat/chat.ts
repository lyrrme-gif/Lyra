// Chat tab: the "Search or ask Lyra" pill on the island. Answers also appear as subtitles at the bottom
// of the screen (caption window). Double-click the pill to open / close this session's conversation under
// it; rich search results appear here alone. Nothing is kept: closing the tab and reopening it starts empty.

import { h, svg, clear } from "../../../../shared/views/dom";
import { ICONS } from "../../../../shared/views/icons";
import { Sound } from "../../../../shared/core/sound";
import { State } from "../../../../shared/core/state";
import { sendChat } from "../../../../shared/lyra/client";
import { Bridge, IS_TAURI, onEvent } from "../../../../shared/core/bridge";
import { gazeToward, type Character, type EmoteName } from "../../../../shared/mascot/character";
import { getFeatures, onFeatures } from "../../../../shared/core/featuresCache";
import { isEco } from "../../../../shared/core/eco";
import { isReallyVisible } from "../../../../shared/core/visibility";
import "./chatExtra.css";
import "./searchDeck.css";
import "./approvalCard.css";
import "./terminalCard.css";
import { isSending, setSending, pushUser } from "../../../../shared/lyra/chatBus";
import { Chats } from "../../../../shared/lyra/chatStore";
import { buildDeck, buildPeek, deckEnter, deckStep, openNth, PEEK_H } from "./searchDeck";
import type { ViewHost } from "../../views/views";
import { attachPoke } from "../mochi/mochiPoke";
import { claimMochi, mochiEmote, mochiWantedHost, sharedMochi } from "../mochi/sharedMochi";
import type { SearchResult } from "../../../../shared/core/state";

/** The faces this panel gives the shared Mochi while Lyra works / a command runs: only these are ended when the panel goes back to plain idle. */
const CHAT_FACES = new Set<EmoteName>(["think", "focus", "sad", "happy"]);

function contextChip(label: string): HTMLElement {
  const chip = h("div", { class: "chip" }, h("i", { class: "chip-dot" }), h("span", { text: label }));
  requestAnimationFrame(() => chip.classList.add("settled"));
  return chip;
}

export function buildPrompt(onHeightChange: () => void): ViewHost {
  const chipRow = h("div", { class: "chip-row" });
  const stateLine = h("div", { class: "chat-state-line" });
  const empty = h("div", { class: "chat-empty cx-empty" });
  const quickRow = h("div", { class: "chat-quick-row" });
  // Holds the rich search results while there are any; empty otherwise.
  const log = h("div", { class: "chat-log" });
  const input = h("input", {
    type: "text",
    class: "chat-input",
    placeholder: "Search or ask Lyra",
    spellcheck: "false",
  }) as HTMLInputElement;
  const send = h("button", { class: "send-btn", title: "Send" }, svg(ICONS.arrowUp, 11));
  const mic = h("button", { class: "mic-btn", type: "button", title: "Talk to Lyra", "aria-label": "Talk to Lyra" }, svg(ICONS.mic, 15, { stroke: 2 }));
  mic.addEventListener("click", (e) => {
    e.stopPropagation();
    void fetch("http://127.0.0.1:8765/voice/toggle", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => undefined);
  });
  const extra = h("div", { class: "cx-extra" });
  const wave = h("span", { class: "cx-wave", "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i"), h("i"));
  const bar = h("div", { class: "chat-bar cx-bar" },
    input,
    wave,
    mic,
    send,
  );

  const closeBtn = h("button", { class: "cx-close", type: "button", title: "Close", "aria-label": "Close conversation" }, svg(ICONS.xmark, 13));
  // While search results are showing, the X closes only the results and goes back to the Chat tab (island.ts backToChat); otherwise it closes the island.
  closeBtn.addEventListener("click", (e) => { e.stopPropagation(); window.dispatchEvent(new CustomEvent(State.searchResult ? "lyra:search-back" : "lyra-collapse")); });
  // The approval card (State.approval): a question (a terminal command, or any other action as plain text) waits for OK. It covers the whole card while it is up.
  const apCmd = h("div", { class: "ap-cmd" });
  const apDeny = h("button", { class: "ap-btn", type: "button" }, h("span", { text: "Deny" }), h("kbd", { text: "N" }));
  const apAlways = h("button", { class: "ap-btn", type: "button", title: "Always allow this (until Lyra restarts)", text: "Always" });
  const apAllow = h("button", { class: "ap-btn primary", type: "button" }, h("span", { text: "Allow" }), h("kbd", { text: "Y" }));
  const apMochiHost = h("span", { class: "ap-mochi", "aria-hidden": "true" });
  let apMochi: Character | null = null;
  let apMood = "";                                 // the emote it shows now (set in sync())
  let apShape = "cloud";                           // the character it shows now (the poke reactions need it, see mochiPoke.ts)
  let wasOpen = false;                             // the Chat tab was open on the last sync()
  let big = false;                                 // the Chat tab is open and no search deck is showing: the big conversation panel
  function ensureApMochi(): void {                 // the ONE live Mochi (same engine as the notch), shared with the Mochi tab (sharedMochi.ts): made on first use by whichever tab asks first
    if (apMochi) return;
    apMochi = sharedMochi("chat", apMochiHost);    // no starting emote here: it arrives with the mood / anger it had on the other tab; sync() applies the panel's own mood
    const readShape = async (): Promise<void> => {
      const f = (await getFeatures()) as { mascot_shape?: string } | null;
      apShape = f?.mascot_shape ?? "cloud";
      apMochi?.setShape?.(apShape);
    };
    void readShape();
    onFeatures(() => void readShape());
  }
  // Its eyes follow the cursor, like the notch Mochi and Lyra's strip Mochi (same "cursor" feed: window-logical coordinates, (-10000, -10000) = no cursor).
  let cursor: { x: number; y: number } | null = null;
  const panelUp = () => big || !!State.approval || !!State.terminalRun;
  // Click the Mochi: the same poke reactions as on the Mochi tab (wave, happy, love, startled; the angry characters get angrier each time), then it goes back to the mood the panel wants.
  attachPoke({ host: apMochiHost, mochi: () => apMochi, shape: () => apShape, rest: () => (apMood || "idle") as EmoteName, enabled: panelUp });
  function aimMochi(): void {
    if (!apMochi || !panelUp()) return;
    if (apMochi.el.parentElement !== apMochiHost) return;   // the shared Mochi is in another tab's host (or in flight): that tab aims it
    if (!cursor || document.getElementById("island")?.classList.contains("game-mode")) { apMochi.look(0, 0); return; }   // no cursor / a game is in front: eyes in the middle
    const [gx, gy] = gazeToward(apMochiHost, cursor.x, cursor.y);
    apMochi.look(gx, gy);
  }
  const onCursor = (x: number, y: number) => {
    cursor = x > -5000 && y > -5000 ? { x, y } : null;
    aimMochi();
  };
  if (IS_TAURI) void onEvent<{ x: number; y: number }>("cursor", (c) => onCursor(c.x, c.y));
  else window.addEventListener("mousemove", (e) => onCursor(e.clientX, e.clientY));
  // The island opens / morphs under a standing mouse, so the gaze is re-aimed from the last position now and then (Eco Mode skips it: look() no-ops there).
  window.setInterval(() => { if (!isEco() && isReallyVisible()) aimMochi(); }, 400);
  const apCard = h("div", { class: "ap-card" },
    h("div", { class: "ap-main" },
      h("div", { class: "ap-head" }, h("i", { class: "ap-dot" }), h("span", { text: "Lyra" }), h("span", { class: "ap-sub", text: "needs permission" })),
      apCmd,
      h("div", { class: "ap-row" }, apDeny, apAllow, apAlways),
    ),
  );
  // The live terminal card (State.terminalRun): what a command prints while it runs, so the person sees what is going on.
  const trDot = h("span", { class: "tr-dot" });
  const trTitle = h("span", { class: "tr-title", text: "Running a command" });
  const trClose = h("button", { class: "tr-close", type: "button", title: "Close", "aria-label": "Close" }, svg(ICONS.xmark, 12));
  const trCmd = h("div", { class: "tr-cmd" });
  const trNow = h("div", { class: "tr-now" });   // the CURRENT step: the newest output line, "> " while it runs, "✓ " when done, "✕ " when failed
  const trOut = h("pre", { class: "tr-out" });
  const trCard = h("div", { class: "tr-card" }, h("div", { class: "tr-main" }, h("div", { class: "tr-head" }, trDot, trTitle, trClose), trCmd, trNow, trOut));
  // The panel (chat-big / card-on): Mochi in the LEFT gutter, the conversation on top, then the card (if any), the chat bar at the BOTTOM (CSS `order`, approvalCard.css).
  const cardEl = h("div", { class: "card chat-card" }, closeBtn, h("div", { class: "chat-body" },
    apMochiHost, stateLine, chipRow, empty, quickRow, log, bar, extra, apCard, trCard,
  ));
  const el = h("div", { class: "view" }, cardEl);

  let renderedKey = "";
  let wasSending = false;
  let hadResults = false;

  const quickActions: Array<[string, string]> = [
    ["Search the web", "Search the web for "],
    ["Open an app", "Open "],
    ["Set a timer", "Set a timer for "],
    ["What’s playing?", "What is playing right now?"],
  ];
  for (const [label, prompt] of quickActions) {
    const b = h("button", { class: "chat-quick", type: "button", text: label });
    b.addEventListener("click", () => {
      input.value = prompt;
      input.focus({ preventScroll: true });
      if (!prompt.endsWith(" ")) submit();
    });
    quickRow.append(b);
  }

  // ── This session's conversation, under the pill (the island grows a bit to fit, see State.chatExtra) ──
  type Turn = { q: string; a: string; ts: number; search?: SearchResult };
  let panel: "compose" | "chat" = "compose";
  let convo: Turn[] = [];       // every exchange of this run (memory only): the big Chat tab always shows it, closing the tab does not empty it
  let pending: { q: string; ts: number } | null = null;   // a question typed here that Lyra has not answered yet: shown at once as a pill + three dots under the list
  let pendingTimer = 0;
  let stale = false;            // her answer arrived while Chat was not open (the island was the small launch card / the notch): the list in the DOM still shows the dots, redraw it when Chat opens again
  let lastSeen = Chats.last()?.id ?? 0;   // answers that already existed when the tab opened are not part of it
  const MAX_TURNS = 12, MAX_PX = 172;   // MAX_PX: the old small conversation cap (the big panel ignores it, see chatExtra.css .chat-big)
  const SEARCH_JOIN_MS = 12_000;       // a search and the sentence Lyra says about it belong to one turn

  /** The tab was closed (or left): only what was typed is dropped; the conversation stays for the next opening. */
  function resetSession() {
    input.value = "";
    bar.classList.remove("has-text");
  }

  function renderExtra() {
    clear(extra);
    let px = 0;
    if (panel === "chat" && (convo.length || pending)) {
      const list = h("div", { class: "cx-convo" });
      let total = 0;
      for (const turn of convo.slice(-MAX_TURNS)) {
        if (turn.q) { list.append(h("div", { class: "cx-q", text: turn.q, title: turn.q })); total += 36; }
        if (turn.a) {
          const lines = turn.a.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 56)), 0);
          const ah = Math.max(40, Math.min(132, lines * 19 + 18));   // includes the bubble padding
          const a = h("div", { class: "cx-a", text: turn.a });
          a.style.maxHeight = `${ah}px`;
          list.append(a);
          total += ah + 6;
        }
        if (turn.search) {
          const result = turn.search;
          list.append(buildPeek(result, () => window.dispatchEvent(new CustomEvent("lyra:reopen-search", { detail: result }))));
          total += PEEK_H + 6;
        }
      }
      if (pending) {   // sent, not answered yet: his words at once, then the dots (they go when her answer joins the list)
        list.append(h("div", { class: "cx-q", text: pending.q, title: pending.q }));
        list.append(h("div", { class: "cx-typing", "aria-label": "Lyra is thinking" }, h("i"), h("i"), h("i")));
        total += 36 + 26;
      }
      const cap = Math.min(total, MAX_PX + (convo.some((t) => t.search) ? PEEK_H : 0));
      list.style.maxHeight = `${cap}px`;
      // (no "Lyra" name chip above the list any more: user asked for it to go; the .cx-name CSS in approvalCard.css is unused)
      extra.append(list);
      px = cap + 26;
      window.requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; });
    } else if (big && panel === "chat") {
      extra.append(h("div", { class: "cx-hint", text: "Your conversation with Lyra shows here" }));
      px = 26;
    }
    cardEl.classList.toggle("cx-extra-on", px > 0);
    cardEl.classList.toggle("cx-none", big && panel === "chat" && !convo.length && !pending);   // empty panel: the hint + the quick starters (approvalCard.css)
    if (State.chatExtra !== px) { State.chatExtra = px; onHeightChange(); }
  }
  const open = () => State.view === "prompt" && State.mode === "expanded";
  // A command typed here folds the island away while Lyra works: its answer joins the conversation when it arrives (even with Chat closed).
  const trim = () => { if (convo.length > MAX_TURNS) convo = convo.slice(-MAX_TURNS); };

  // Lyra's answer arrives while Chat is open: it joins the conversation and opens under the pill.
  Chats.onChange(() => {
    const ex = Chats.last();
    if (!ex || ex.id === lastSeen) return;
    lastSeen = ex.id;
    pending = null;   // her answer is here: the pill + dots of the unanswered question give way to the real exchange
    if (!open()) {   // Chat is closed: the answer is kept, it is there when the tab opens
      convo.push({ q: ex.q, a: ex.a, ts: ex.ts });
      trim();
      stale = true;   // LAUNCH-CHAT-STUCK: the DOM list still has the dots of the unanswered question; sync() redraws it when Chat is open again
      return;
    }
    const prev = convo[convo.length - 1];
    if (prev?.search && !prev.a && ex.ts - prev.ts < SEARCH_JOIN_MS) { prev.a = ex.a; if (!prev.q) prev.q = ex.q; }   // the sentence that goes with a search card
    else convo.push({ q: ex.q, a: ex.a, ts: ex.ts });
    trim();
    if (!State.searchResult) { panel = "chat"; renderExtra(); }
  });
  // A search came in: the deck is shown by the island; the conversation keeps a small card that reopens it.
  window.addEventListener("lyra:search-turn", (e) => {
    const result = (e as CustomEvent<SearchResult>).detail;
    if (!result || !open()) return;
    pending = null;   // a search is her answer: the deck / the small card in the list replaces the dots
    const prev = convo[convo.length - 1];
    if (prev && !prev.search && Date.now() - prev.ts < SEARCH_JOIN_MS) prev.search = result;
    else convo.push({ q: Chats.pending(), a: "", ts: Date.now(), search: result });
    trim();
  });

  /** Ask Lyra something from a button (related searches, Web <-> Videos): the same path as typing it. */
  function ask(text: string) {
    if (isSending()) return;
    input.value = text;
    submit();
  }

  function submit() {
    const query = input.value.trim();
    if (!query || isSending()) return;
    Chats.user(query);   // paired with the answer (spoken questions come from the backend feed)
    if (!State.searchResult) { pending = { q: query, ts: Date.now() }; panel = "chat"; renderExtra(); }   // his words show at once, with three dots until she answers
    input.value = "";
    bar.classList.remove("has-text");
    setSending(true);
    Sound.play("send");
    pushUser(query);
    onHeightChange();
    sendChat(query);
    // The island folds to the small notch (Thinking, then the voice wave) and comes back here when Lyra is done.
    window.dispatchEvent(new CustomEvent("lyra:chat-typed", { detail: query }));
    input.focus({ preventScroll: true });
  }

  input.addEventListener("input", () => bar.classList.toggle("has-text", !!input.value.trim()));

  // ── The approval card: Deny / Always allow / Allow, or the keys N / Y ──
  let apBusy = false;
  let apShownId = "";
  function answerApproval(choice: "allow" | "deny" | "always") {
    const ask = State.approval;
    if (!ask || apBusy) return;
    apBusy = true;
    void fetch("http://127.0.0.1:8765/approval/answer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: ask.id, choice }),
    })
      .catch(() => undefined)
      // Whatever the engine said (answered, or 409 = already answered somewhere else), this card is finished.
      .finally(() => { apBusy = false; window.dispatchEvent(new CustomEvent("lyra:approval-done", { detail: ask.id })); });
  }
  apDeny.addEventListener("click", (e) => { e.stopPropagation(); answerApproval("deny"); });
  apAlways.addEventListener("click", (e) => { e.stopPropagation(); answerApproval("always"); });
  apAllow.addEventListener("click", (e) => { e.stopPropagation(); answerApproval("allow"); });
  // N = Deny, Y = Allow. Only while the island already has the keyboard (no focus is taken: a Y typed in another app must never answer).
  window.addEventListener("keydown", (e) => {
    if (!State.approval || State.mode !== "expanded" || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.target as HTMLElement | null)?.closest?.("input, textarea")) return;
    const k = e.key.toLowerCase();
    if (k === "y") { e.preventDefault(); answerApproval("allow"); }
    else if (k === "n") { e.preventDefault(); answerApproval("deny"); }
  });
  // The live terminal card: Close button or Esc (a running command keeps running; only the card goes).
  const closeTerminal = () => {
    const run = State.terminalRun;
    if (run) window.dispatchEvent(new CustomEvent("lyra:terminal-close", { detail: run.id }));
  };
  trClose.addEventListener("click", (e) => { e.stopPropagation(); closeTerminal(); });
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !State.terminalRun || State.approval || State.mode !== "expanded") return;
    closeTerminal();
  });
  let trKey = "";
  function paintTerminal(run: NonNullable<typeof State.terminalRun>) {
    const key = `${run.id}|${run.phase}|${run.command}|${run.note}|${run.lines.join("\n")}`;
    if (key === trKey) return;
    const first = trKey.split("|")[0] !== run.id;
    trKey = key;
    trDot.className = `tr-dot ph-${run.phase}`;
    trCard.classList.remove("ph-running", "ph-done", "ph-failed");
    trCard.classList.add(`ph-${run.phase}`);   // the card's glow: amber while it runs, green when done, red when it failed (terminalCard.css)
    trTitle.textContent = run.phase === "running" ? "Running a command" : run.phase === "done" ? "Done" : "Failed";
    trCmd.textContent = run.command;
    trCmd.title = run.command;                      // the card shows ONE line of it; the whole command is the tooltip
    const lastLine = [...run.lines].reverse().find((l) => l.trim()) ?? "";
    const mark = run.phase === "running" ? "›" : run.phase === "done" ? "✓" : "✕";
    // Running: the newest output line. Done / failed: the result sentence (what Lyra says), else the last line. One place for it, so it is never shown twice.
    const nowText = run.phase === "running" ? (lastLine.trim() || "Starting…") : (run.note.trim() || lastLine.trim() || (run.phase === "done" ? "Finished" : "Stopped"));
    trNow.textContent = `${mark} ${nowText}`;
    trNow.title = nowText;
    trOut.textContent = run.lines.length ? run.lines.join("\n") : (run.phase === "running" ? "Starting…" : "");
    trOut.scrollTop = trOut.scrollHeight;
    if (first) input.blur();
  }
  const focusInput = () => {
    void Bridge.focusWindow(true);
    window.setTimeout(() => input.focus({ preventScroll: true }), 0);
  };
  for (const target of [bar, cardEl]) {
    target.addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      if (t.closest("button, a, .search-results-block, .tr-card, .ap-card")) return;
      if (window.getSelection()?.toString()) return;   // text is selected (copying her answer): moving the focus into the box would clear it
      focusInput();
    });
  }
  // (The old double-click that opened / closed the conversation is gone: the Chat tab is always the big conversation panel, see sync().)
  // 1-4 opens that result while a deck is on screen; Up/Down move the highlight, Enter opens it.
  window.addEventListener("keydown", (e) => {
    const res = State.searchResult;
    if (!res || State.view !== "prompt" || State.mode !== "expanded" || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.target as HTMLElement | null)?.closest?.("input, textarea")) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { if (deckStep(e.key === "ArrowDown" ? 1 : -1)) e.preventDefault(); return; }
    if (e.key === "Enter") { if (deckEnter()) e.preventDefault(); return; }
    const n = Number(e.key);
    if (n >= 1 && n <= 4 && openNth(res, n)) e.preventDefault();
  });
  send.addEventListener("click", () => submit());
  input.addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key === "Enter") {
      e.preventDefault();
      submit();
    }
    e.stopPropagation();
  });

  return {
    el,
    sync() {
      const file = State.droppedFile;
      const wantChip = file?.name ?? "";
      if (chipRow.dataset.label !== wantChip) {
        chipRow.dataset.label = wantChip;
        clear(chipRow);
        if (wantChip) chipRow.append(contextChip(wantChip));
      }

      // Closing the tab (or leaving Chat) empties it: the next opening is the empty pill again (a double-click on
      // it brings the last conversation back). A deck taking over only folds the conversation up; when the deck is
      // closed the conversation is there again, with the search as a card in it.
      const isOpen = State.view === "prompt" && State.mode === "expanded";
      big = isOpen && !State.searchResult;
      if (!isOpen) {
        if (input.value) resetSession();
        hadResults = false;
        wasOpen = false;
      } else if (State.searchResult) {
        hadResults = true;
        wasOpen = true;
        stale = false;
        if (panel !== "compose" || State.chatExtra) { panel = "compose"; renderExtra(); }
      } else if (hadResults || !wasOpen || stale) {
        // Opened (or the deck was closed, or her answer came while Chat was away): the big conversation panel with every old chat in it.
        hadResults = false;
        wasOpen = true;
        stale = false;
        panel = "chat";
        renderExtra();
      }
      const ap = State.approval;
      const tr = State.terminalRun && !ap ? State.terminalRun : null;   // a new question (approval) always wins over the live output
      cardEl.classList.toggle("ap-on", !!ap);
      cardEl.classList.toggle("tr-on", !!tr);
      // ONE Mochi in the left gutter of the panel (the "point" emote drew an orange "!" on it, so: idle / focus / happy / sad).
      const cardUp0 = !!(ap || tr);
      if (big || cardUp0) ensureApMochi();
      if ((big || cardUp0) && el.classList.contains("on")) {
        if (mochiWantedHost() !== apMochiHost) apMood = "";   // the Mochi comes from another tab, which may have changed its face: this panel's mood is applied again below
        claimMochi(apMochiHost);                              // the ONE Mochi lives in this panel now (moved here, or flown here by tabs/mochiFlight.ts)
      }
      apMochi?.setActive?.(big || cardUp0);        // it only draws while the panel is up
      if (ap && apShownId !== ap.id) { apShownId = ap.id; apBusy = false; apCmd.textContent = ap.command; apCmd.classList.toggle("ap-plain", ap.kind === "action"); input.blur(); }
      else if (!ap) apShownId = "";
      const mood = ap ? "focus" : tr ? (tr.phase === "done" ? "happy" : tr.phase === "failed" ? "sad" : "focus") : big ? (isSending() ? "think" : "idle") : "";
      if (mood && mood !== apMood) {
        apMood = mood;
        // A plain "idle" on arrival must not wipe what the shared Mochi is doing (a poke reaction, Grimm's anger, the groove ...): it only ends this panel's own working face.
        if (mood !== "idle" || CHAT_FACES.has(mochiEmote())) apMochi?.setEmote(mood as EmoteName);
      } else if (!mood) apMood = "";
      const res = State.searchResult;
      const hasResults = !!res && (res.items.length > 0 || !!res.card);
      if (tr) paintTerminal(tr); else trKey = "";
      // The card is part of the chat panel: the pill + the conversation stay (cx-small layout), the card is added under the old chats.
      const cardUp = !!(ap || tr);
      cardEl.classList.toggle("card-on", cardUp || big);   // the pill-on-top layout (approvalCard.css) for the cards AND for the plain big chat
      cardEl.classList.toggle("chat-big", big && !cardUp);   // no card: the conversation takes all the room under the pill
      cardEl.classList.toggle("cx-small", !hasResults);
      const isl = cardEl.closest<HTMLElement>("#island");
      if (isl) {
        isl.classList.toggle("chat-small", false);   // the resting one-line pill is gone: the Chat tab is always the big panel (or the search deck)
        if (!isl.dataset.chatClick) {
          isl.dataset.chatClick = "1";
          // The whole resting pill is the text field: a click anywhere on it starts typing.
          isl.addEventListener("click", (e) => {
            if (!isl.classList.contains("chat-small") || State.view !== "prompt" || State.mode !== "expanded") return;
            if ((e.target as HTMLElement).closest("button, a")) return;
            focusInput();
          });
        }
      }
      empty.hidden = hasResults;
      quickRow.hidden = hasResults;
      bar.style.display = hasResults ? "none" : ""; // results are shown alone
      stateLine.hidden = true;
      stateLine.textContent = "";

      const renderKey = hasResults ? `r:${res!.title}:${res!.provider ?? ""}:${res!.card?.title ?? ""}:${res!.items.map((i) => i.url || i.label).join("|")}:${(res!.related ?? []).join("|")}` : "none";
      if (renderKey !== renderedKey) {
        renderedKey = renderKey;
        clear(log);
        if (hasResults) {
          log.append(buildDeck(res!, ask));
          log.scrollTop = 0;
        }
      }
      log.classList.toggle("sd-busy", hasResults && isSending());

      // A question that was sent and never got an answer (an error, a silent reply): its pill + dots go a moment after she stopped working.
      if (pending && !isSending() && !pendingTimer) {
        pendingTimer = window.setTimeout(() => {
          pendingTimer = 0;
          if (pending && !isSending()) { pending = null; if (panel === "chat") renderExtra(); }
        }, 2500);
      }
      // She finished: the box was disabled while she worked, so it lost the keyboard; give it back (only if the island still has it, never steal focus from another app).
      const sendingNow = isSending();
      if (wasSending && !sendingNow && big && !State.approval && !State.terminalRun && document.hasFocus()) window.setTimeout(() => input.focus({ preventScroll: true }), 0);
      wasSending = sendingNow;

      input.placeholder = sendingNow ? "Lyra is thinking…" : big && convo.length ? "Continue…" : "Search or ask Lyra";
      input.disabled = isSending();
    },
    focus() {
      input.focus({ preventScroll: true });
      input.select();
    },
  };
}

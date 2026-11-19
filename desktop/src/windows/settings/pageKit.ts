// Settings: the small building blocks every page uses (rows, cards, switches, the "Saved" flash, the backend call helper).
// Moved out of main.ts (Tidy 4, A1) with the code unchanged.

import { h } from "../../shared/views/dom";
import { BACKEND_URL } from "../../shared/lyra/backend";

export const LYRA = BACKEND_URL;

export type Kid = Node | string | null | undefined | false;

// ── Auto-save indicator ───────────────────────────────────────────────────────

export const savedEl = h("span", { class: "saved" });
let savedTimer = 0;

export function flashSaved(ok = true) {
  savedEl.textContent = ok ? "Saved ✓" : "Not saved";
  savedEl.className = ok ? "saved show" : "saved show err";
  window.clearTimeout(savedTimer);
  savedTimer = window.setTimeout(() => savedEl.classList.remove("show"), ok ? 1600 : 3500);
}

export function toggle(on: boolean, onChange: (v: boolean) => void): HTMLElement {
  const el = h("button", { class: on ? "switch on" : "switch", "aria-pressed": on });
  el.addEventListener("click", () => {
    const next = !el.classList.contains("on");
    el.classList.toggle("on", next);
    onChange(next);
  });
  return el;
}

export function statusDot(ok: boolean | null): HTMLElement {
  const color = ok == null ? "#6b7079" : ok ? "#22c55e" : "#f4505e";
  return h("i", { class: "dot", style: `background:${color}` });
}

/** POST/GET JSON to Lyra's backend. Never throws: returns ok=false with a readable error. */
export async function lyra(path: string, body?: unknown): Promise<{ ok: boolean; data: any; error: string }> {
  try {
    const r = await fetch(`${LYRA}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, data, error: r.ok ? "" : String(data.error || r.statusText) };
  } catch {
    return { ok: false, data: {}, error: "Could not reach Lyra — is the backend running?" };
  }
}

/** Two-click button for anything destructive: the first click asks, the second does it. */
export function confirmButton(label: string, confirmLabel: string, onConfirm: () => void, cls = "danger"): HTMLElement {
  const b = h("button", { class: cls, text: label });
  let timer = 0;
  const reset = () => {
    b.textContent = label;
    b.classList.remove("armed");
  };
  b.addEventListener("click", () => {
    if (b.classList.contains("armed")) {
      window.clearTimeout(timer);
      reset();
      onConfirm();
      return;
    }
    b.textContent = confirmLabel;
    b.classList.add("armed");
    timer = window.setTimeout(reset, 4000);
  });
  return b;
}

// ── Layout building blocks ────────────────────────────────────────────────────

/** One searchable setting: label + controls on a row, short helper text underneath. */
export function item(label: string, hint: string | HTMLElement | null, ...controls: Kid[]): HTMLElement {
  const hintEl =
    hint == null ? null : typeof hint === "string" ? h("div", { class: "hint", text: hint }) : hint;
  const el = h("div", { class: "item" }, h("div", { class: "row" }, h("label", { text: label }), ...controls), hintEl);
  el.dataset.s = `${label} ${hintEl?.textContent ?? ""}`.toLowerCase();
  return el;
}

export function card(title: Kid, ...children: Kid[]): HTMLElement {
  // macOS grouped list: heading sits above an inset rounded group of rows.
  return h("section", { class: "card" }, title ? h("h3", {}, title) : null, h("div", { class: "group" }, ...children));
}

export function panel(title: string, sub: string, ...cards: Kid[]): HTMLElement {
  const el = h("div", { class: "panel" }, h("h2", { text: title }), h("p", { class: "sub", text: sub }), ...cards);
  el.dataset.title = title.toLowerCase();
  return el;
}

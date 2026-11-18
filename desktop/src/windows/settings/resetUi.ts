// Settings -> "changed from default" dots, Reset this page / Reset all, and the confirmation dialog.
// What counts as changed, and how to put it back, comes from registry.ts; this file is only the interface.
//   - a dot sits on a row while its value differs from the default; one click puts that row back
//   - every page ends with "N settings changed" and "Reset this page"
//   - Reset all (System > Advanced) goes through the same table
// Every reset asks first (a real <dialog>: focus is trapped, Esc cancels) and is announced to screen readers.

import "./resetUi.css";
import { h } from "../../shared/views/dom";
import type { Spec } from "./registry";

export interface ResetHooks {
  /** Build a page's cards again, so its controls show the new values. */
  rebuild(page: string): void;
  /** Visible name of a page (for the dialog text). */
  title(page: string): string;
  /** Save what the resets wrote (prefs flush, Settings object). */
  afterReset(): Promise<void>;
  /** Pages that exist (a reset all also rebuilds those that are already built). */
  pages(): string[];
}

/** A modal yes/no. Resolves true only on the confirm button. */
export function confirmDialog(title: string, body: string, confirmLabel: string): Promise<boolean> {
  return new Promise((resolve) => {
    const dlg = h("dialog", { class: "rs-dialog", "aria-labelledby": "rs-dlg-title" }) as HTMLDialogElement;
    const cancel = h("button", { class: "btn", type: "button", text: "Cancel" });
    const ok = h("button", { class: "btn primary", type: "button", text: confirmLabel });
    dlg.append(h("h4", { id: "rs-dlg-title", text: title }), h("p", { text: body }), h("div", { class: "rs-btns" }, cancel, ok));
    let answer = false;
    cancel.addEventListener("click", () => dlg.close());
    ok.addEventListener("click", () => { answer = true; dlg.close(); });
    dlg.addEventListener("close", () => { dlg.remove(); resolve(answer); });
    document.body.append(dlg);
    dlg.showModal();
    cancel.focus();   // the safe choice has the focus
  });
}

interface Bound { spec: Spec; dot: HTMLButtonElement }

export class ResetUi {
  private bound: Bound[] = [];
  private foots = new Map<string, { count: HTMLElement; btn: HTMLButtonElement }>();
  private live = h("div", { class: "rs-sr", role: "status", "aria-live": "polite" });
  private timer = 0;

  constructor(private specs: Spec[], private hooks: ResetHooks) {
    document.body.append(this.live);
    // Any control change can move a value away from (or back to) its default: re-check shortly after.
    for (const ev of ["change", "input", "click"]) document.addEventListener(ev, () => this.schedule(), true);
    window.addEventListener("storage", () => this.schedule());
  }

  private forPage(page: string): Spec[] { return this.specs.filter((s) => s.page === page); }
  changedIn(page?: string): Spec[] { return this.specs.filter((s) => (!page || s.page === page) && s.changed()); }

  private schedule(): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.refresh(), 120);
  }

  /** Called after a page was built (or rebuilt): puts a dot on its rows and the footer at its end. */
  decorate(page: string, panel: HTMLElement): void {
    this.bound = this.bound.filter((b) => b.dot.isConnected);
    const specs = this.forPage(page);
    if (!specs.length) return;
    for (const spec of specs) {
      if (!spec.label) continue;
      const row = this.findRow(panel, spec);
      if (!row || row.querySelector(":scope > .row > label .rs-dot")) continue;
      const lab = row.querySelector<HTMLElement>(":scope > .row > label");
      if (!lab) continue;
      const dot = h("button", { class: "rs-dot", type: "button", hidden: "", title: "Changed from default: click to reset this one", "aria-label": `Changed from default. Reset ${spec.label}` }, h("i", { "aria-hidden": "true" })) as HTMLButtonElement;
      dot.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); void this.resetOne(spec); });
      lab.append(dot);
      this.bound.push({ spec, dot });
    }
    // footer: how many are changed on this page, and Reset this page
    panel.querySelector(":scope > .rs-foot")?.remove();
    const count = h("span", { class: "rs-count" });
    const btn = h("button", { class: "btn", type: "button", text: "Reset this page" }) as HTMLButtonElement;
    btn.addEventListener("click", () => void this.resetPage(page));
    const foot = h("div", { class: "rs-foot" }, count, btn);
    const privacy = panel.querySelector(":scope > .p4-privacy");
    if (privacy) panel.insertBefore(foot, privacy); else panel.append(foot);
    this.foots.set(page, { count, btn });
    this.refresh();
  }

  private findRow(panel: HTMLElement, spec: Spec): HTMLElement | null {
    for (const card of panel.querySelectorAll<HTMLElement>(".card")) {
      if (spec.card && card.querySelector(":scope > h3")?.textContent?.trim() !== spec.card) continue;
      for (const it of card.querySelectorAll<HTMLElement>(".item")) {
        if (it.querySelector(":scope > .row > label")?.firstChild?.textContent?.trim() === spec.label) return it;
      }
    }
    return null;
  }

  refresh(): void {
    for (const b of this.bound) b.dot.hidden = !b.spec.changed();
    for (const [page, f] of this.foots) {
      const n = this.changedIn(page).length;
      f.count.textContent = n === 0 ? "Everything on this page is at its default." : `${n} setting${n === 1 ? "" : "s"} on this page differ${n === 1 ? "s" : ""} from the default.`;
      f.btn.disabled = n === 0;
    }
  }

  private announce(text: string): void { this.live.textContent = ""; window.setTimeout(() => { this.live.textContent = text; }, 30); }

  private async resetOne(spec: Spec): Promise<void> {
    spec.reset();
    await this.hooks.afterReset();
    this.hooks.rebuild(spec.page);
    this.refresh();
    this.announce(`${spec.label} is back to its default.`);
  }

  async resetPage(page: string): Promise<void> {
    const list = this.changedIn(page);
    if (!list.length) return;
    const ok = await confirmDialog(`Reset ${this.hooks.title(page)}?`, `${list.length} setting${list.length === 1 ? "" : "s"} on this page will go back to the default. Nothing else changes.`, "Reset this page");
    if (!ok) return;
    list.forEach((s) => s.reset());
    await this.hooks.afterReset();
    this.hooks.rebuild(page);
    this.refresh();
    this.announce(`${this.hooks.title(page)} is back to its defaults.`);
  }

  /** Reset all. `extra` runs in the same confirmed step (the old backend reset). Returns whether it happened. */
  async resetAll(extra?: () => Promise<void>): Promise<boolean> {
    const n = this.changedIn().length;
    const ok = await confirmDialog("Reset all settings?", `${n === 0 ? "Everything is already at its default." : `${n} setting${n === 1 ? "" : "s"} will go back to the default.`} Your API keys, sign-ins, memory, shortcuts, indexed folders and recordings are kept.`, "Reset all");
    if (!ok) return false;
    this.changedIn().forEach((s) => s.reset());
    if (extra) await extra();
    await this.hooks.afterReset();
    for (const p of this.hooks.pages()) this.hooks.rebuild(p);
    this.refresh();
    this.announce("All settings are back to their defaults.");
    return true;
  }
}

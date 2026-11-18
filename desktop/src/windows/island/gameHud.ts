// The island while a game runs (Settings -> Features -> Game mode): everything else steps aside and the notch is a slim
// pill with the Mochi and the PC's load, so it takes almost no room on the screen. The numbers come from the backend's
// light GET /stats/live (CPU, GPU, RAM) every 2 s, and only while game mode is on: no game, no polling.
//
// island.ts owns when the pill is allowed to show (compact notch, nothing else on it) and its size (islandGeometry.ts);
// this file draws the three numbers and polls.

import { h } from "../../shared/views/dom";

const BASE = "http://127.0.0.1:8765";

interface Cell { el: HTMLElement; v: HTMLElement; t: HTMLElement | null }

/** Class for a load number: calm up to 70 %, amber from 70, red from 90. */
export function levelClass(pct: number | null | undefined): "" | "warm" | "hot" {
  if (pct == null || !Number.isFinite(pct)) return "";
  return pct >= 90 ? "hot" : pct >= 70 ? "warm" : "";
}

export class GameHud {
  readonly el: HTMLElement;
  private readonly fps: Cell;
  private readonly cpu: Cell;
  private readonly gpu: Cell;
  private readonly ram: Cell;
  private timer = 0;
  private ticks = 0;

  /** `onTick` runs every second while game mode is on: island.ts re-checks whether the pill may show right now. */
  constructor(private readonly onTick: () => void) {
    this.fps = this.cell("FPS", false);
    this.cpu = this.cell("CPU", false);
    this.gpu = this.cell("GPU", true);
    this.ram = this.cell("RAM", false);
    this.el = h("div", { id: "island-gamehud", "aria-hidden": "true" }, this.fps.el, this.cpu.el, this.gpu.el, this.ram.el);
  }

  private cell(label: string, withTemp: boolean): Cell {
    const v = h("span", { class: "gh-v", text: "--" });
    const t = withTemp ? h("span", { class: "gh-t" }) : null;
    const el = h("span", { class: "gh-cell" }, h("span", { class: "gh-k", text: label }), v, ...(t ? [t] : []));
    return { el, v, t };
  }

  private paint(c: Cell, pct: number | null | undefined, temp?: number | null): void {
    c.v.textContent = pct == null ? "--" : `${Math.round(pct)}%`;
    c.v.className = `gh-v ${levelClass(pct)}`.trim();
    if (c.t) c.t.textContent = temp != null ? `${Math.round(temp)}\u00b0` : "";
  }

  private paintFps(fps: number | null | undefined): void {
    this.fps.v.textContent = fps == null || !Number.isFinite(fps) ? "--" : String(Math.round(fps));
    this.fps.v.className = "gh-v";
  }

  private async poll(): Promise<void> {
    try {
      const res = await fetch(`${BASE}/stats/live`, { signal: AbortSignal.timeout(1500) });
      if (!res.ok) return;
      const d = (await res.json()) as { ok?: boolean; cpu?: number; ram?: number | null; gpu?: { pct?: number; temp?: number | null } | null; fps?: number | null };
      if (!d.ok) return;
      this.paintFps(d.fps);
      this.paint(this.cpu, d.cpu);
      this.paint(this.ram, d.ram);
      this.paint(this.gpu, d.gpu?.pct, d.gpu?.temp);
    } catch { /* backend busy or not up: keep the last numbers */ }
  }

  /** Game mode went on: start polling. */
  start(): void {
    if (this.timer) return;
    this.ticks = 0;
    void this.poll();
    this.timer = window.setInterval(() => {
      this.onTick();
      if (++this.ticks % 2 === 0) void this.poll();
    }, 1000);
  }

  /** Game mode went off: stop polling and forget the numbers. */
  stop(): void {
    window.clearInterval(this.timer);
    this.timer = 0;
    this.paintFps(null);
    this.paint(this.cpu, null);
    this.paint(this.gpu, null);
    this.paint(this.ram, null);
  }

  /** Show or hide the pill (island.ts decides). */
  show(on: boolean): void {
    this.el.classList.toggle("on", on);
  }
}

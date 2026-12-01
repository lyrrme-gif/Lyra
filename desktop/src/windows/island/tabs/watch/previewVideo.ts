// The Watch tab's made-up video for the island preview (website). The real tab frames YouTube's player through the engine
// (GET /yt/embed on 127.0.0.1:8765); neither exists on a web page, so inside the preview watch.ts mounts THIS instead: a small
// animated picture (drawn on a canvas, no network, nothing copyrighted) with the same few controls and the same messages the
// real player page sends back ({state, t, d}), so the tab's own code (poster, play / pause, progress, Space / arrows) runs as usual.

export interface DemoVideo {
  el: HTMLElement;
  /** The same commands the real player page understands: play, pause, seek {t}. */
  command(m: Record<string, unknown>): void;
  destroy(): void;
}

const LENGTH_S = 212;   // 3:32; at its end the video starts again (a visitor may watch for minutes)
const fmt = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function createDemoVideo(title: string, channel: string | undefined, onState: (d: Record<string, unknown>) => void): DemoVideo {
  const root = document.createElement("div");
  root.className = "wv-frame";
  root.style.cssText = "background:#10131c;overflow:hidden;cursor:pointer;font-family:Inter,system-ui,sans-serif";
  const cv = document.createElement("canvas");
  cv.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
  root.append(cv);

  // The bar YouTube's own player shows when the mouse is over it: play / pause, the time, a progress line you can click.
  const bar = document.createElement("div");
  bar.style.cssText = "position:absolute;left:0;right:0;bottom:0;padding:18px 12px 8px;display:flex;align-items:center;gap:10px;color:#fff;font:600 11px Inter,system-ui,sans-serif;background:linear-gradient(transparent,rgba(0,0,0,.65));opacity:0;transition:opacity .2s";
  const pp = document.createElement("button");
  pp.type = "button";
  pp.style.cssText = "all:unset;cursor:pointer;width:20px;height:20px;display:grid;place-items:center";
  const time = document.createElement("span");
  time.style.cssText = "min-width:68px;font-variant-numeric:tabular-nums";
  const track = document.createElement("div");
  track.style.cssText = "flex:1;height:14px;display:flex;align-items:center;cursor:pointer";
  const line = document.createElement("div");
  line.style.cssText = "position:relative;width:100%;height:3px;border-radius:2px;background:rgba(255,255,255,.3)";
  const fill = document.createElement("div");
  fill.style.cssText = "position:absolute;left:0;top:0;bottom:0;border-radius:2px;background:#ff3b5c;width:0";
  line.append(fill); track.append(line);
  bar.append(pp, time, track);
  root.append(bar);
  root.addEventListener("pointerenter", () => { bar.style.opacity = "1"; });
  root.addEventListener("pointerleave", () => { bar.style.opacity = "0"; });

  let t = 0, playing = true, last = performance.now(), raf = 0, dead = false, emitAt = 0;
  const state = (): void => onState({ state: playing ? "playing" : "paused", t, d: LENGTH_S });
  const icon = (): void => {
    pp.innerHTML = playing
      ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="#fff"><rect x="5" y="4" width="5" height="16" rx="1.5"/><rect x="14" y="4" width="5" height="16" rx="1.5"/></svg>'
      : '<svg width="14" height="14" viewBox="0 0 24 24" fill="#fff"><path d="M7 4.5v15l13-7.5z"/></svg>';
  };
  const setPlaying = (on: boolean): void => { playing = on; last = performance.now(); icon(); state(); };
  const seek = (s: number): void => { t = Math.max(0, Math.min(LENGTH_S - 1, s)); state(); };
  const toggle = (): void => setPlaying(!playing);
  pp.addEventListener("click", (e) => { e.stopPropagation(); toggle(); });
  root.addEventListener("click", toggle);
  track.addEventListener("click", (e) => {
    e.stopPropagation();
    const r = line.getBoundingClientRect();
    if (r.width > 0) seek(((e.clientX - r.left) / r.width) * LENGTH_S);
  });
  icon();

  const g = cv.getContext("2d");
  const frame = (now: number): void => {
    if (dead) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    if (playing) {
      t += dt;
      if (t >= LENGTH_S) t = 0;
      if (now - emitAt > 500) { emitAt = now; state(); }
    }
    const w = cv.clientWidth, h = cv.clientHeight;
    if (!g || w < 2 || h < 2) return;
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const k = t;
    const grad = g.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, `hsl(${(260 + Math.sin(k / 9) * 30).toFixed(0)} 70% 38%)`);
    grad.addColorStop(0.65, `hsl(${(325 + Math.sin(k / 7) * 25).toFixed(0)} 75% 52%)`);
    grad.addColorStop(1, `hsl(${(28 + Math.sin(k / 11) * 12).toFixed(0)} 90% 66%)`);
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    g.fillStyle = "rgba(255,255,255,.2)";
    for (let i = 0; i < 4; i++) {   // soft clouds drifting past
      const r = h * (0.13 + 0.03 * i);
      const x = ((k * (9 + i * 5) + i * w * 0.37) % (w + r * 5)) - r * 2.5;
      const y = h * (0.2 + 0.2 * i) + Math.sin(k / 3 + i) * 5;
      for (const [dx, dy, s] of [[0, 0, 1], [r * 0.9, r * 0.15, 0.8], [-r * 0.9, r * 0.2, 0.7], [r * 0.35, -r * 0.45, 0.75]] as const) {
        g.beginPath(); g.arc(x + dx, y + dy, r * s, 0, Math.PI * 2); g.fill();
      }
    }
    g.textAlign = "center"; g.fillStyle = "#fff"; g.shadowColor = "rgba(0,0,0,.35)"; g.shadowBlur = 8;
    g.font = `700 ${Math.max(13, Math.round(h * 0.075))}px Inter, system-ui, sans-serif`;
    g.fillText(title.length > 38 ? `${title.slice(0, 36)}...` : title, w / 2, h * 0.5);
    g.font = `500 ${Math.max(10, Math.round(h * 0.05))}px Inter, system-ui, sans-serif`;
    g.fillStyle = "rgba(255,255,255,.85)";
    if (channel) g.fillText(channel, w / 2, h * 0.5 + Math.max(18, h * 0.085));
    g.shadowBlur = 0;
    fill.style.width = `${(t / LENGTH_S) * 100}%`;
    time.textContent = `${fmt(t)} / ${fmt(LENGTH_S)}`;
  };
  raf = requestAnimationFrame(frame);
  window.setTimeout(() => { if (!dead) state(); }, 700);   // "loading" for a moment, then it plays

  return {
    el: root,
    command(m) {
      if (m.cmd === "play") setPlaying(true);
      else if (m.cmd === "pause") setPlaying(false);
      else if (m.cmd === "seek") seek(Number(m.t) || 0);
    },
    destroy() { dead = true; cancelAnimationFrame(raf); root.remove(); },
  };
}

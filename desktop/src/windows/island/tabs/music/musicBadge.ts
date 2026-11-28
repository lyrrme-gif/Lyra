/** musicBadge — the little round mark on the bottom-right corner of the cover, in the pill, the small card and the big player.
 *  Music upgrade phase 1 (Luffy 2026-11-27): Spotify keeps its green logo; any other app that plays (Brave, VLC, Apple Music...) shows ITS OWN icon;
 *  no real cover or no known app = no badge. The three badge elements (`#spotify-compact-sp`, `.pk-sp-badge`, `.lm-sp-badge`) are built by island.ts / peek.ts / music.ts
 *  with the Spotify svg inside; this file only decides what they show (data-sb = "spotify" | "app" | "none") and adds the app `<img>`.
 *  The app icon comes from island.ts through `setBadgeIconProvider` (= IslandCompactMusic.sourceIconFor): real icon from /app/icon, else a letter tile.
 *  When the real icon arrives later (islandCompactMusic.ts dispatches "lyra:source-icon") every badge repaints. */
import "./musicBadge.css";
import { isSpotifySource } from "../../../../shared/spotify/model";

type IconFor = (source: string, title: string) => string;

let iconFor: IconFor | null = null;
/** Every badge painted so far with what it was painted for, so a late icon can repaint them. */
const painted = new Map<HTMLElement, { source: string; title: string; hasCover: boolean }>();

export function setBadgeIconProvider(fn: IconFor): void {
  iconFor = fn;
  repaintAll();
}

/**
 * @param source   the media session's app (`nowPlaying.source` / `spotifyState.source`), "" when nothing plays
 * @param title    the song title (some sources have no app name: sourceDisplayName falls back to it)
 * @param hasCover true only when a REAL cover is shown (without one the pill already uses the app icon AS the cover)
 */
export function paintSourceBadge(badge: HTMLElement, source: string, title: string, hasCover: boolean): void {
  painted.set(badge, { source, title, hasCover });
  const src = (source || "").trim();
  if (!src || !hasCover) { setMode(badge, "none"); return; }
  if (isSpotifySource({ source: src })) { setMode(badge, "spotify"); return; }
  const icon = iconFor ? iconFor(src, title) : "";
  if (!icon) { setMode(badge, "none"); return; }
  let img = badge.querySelector<HTMLImageElement>("img.sb-app");
  if (!img) {
    img = document.createElement("img");
    img.className = "sb-app";
    img.alt = "";
    img.draggable = false;
    badge.appendChild(img);
  }
  if (img.getAttribute("src") !== icon) img.setAttribute("src", icon);
  setMode(badge, "app");
}

function setMode(badge: HTMLElement, mode: "spotify" | "app" | "none"): void {
  if (badge.dataset.sb !== mode) badge.dataset.sb = mode;
}

function repaintAll(): void {
  for (const [badge, p] of painted) paintSourceBadge(badge, p.source, p.title, p.hasCover);
}

window.addEventListener("lyra:source-icon", repaintAll);

/** IslandCompactMusic — collaborator extracted from island.ts (Tidy 3, slice 2).
 *  The small Spotify / media pill: title + artwork (or the icon of the app that makes sound), the album-colour theme and glow of the
 *  compact island, and the two short cross-fades when the theme changes. Behaviour is unchanged.
 *  island.ts keeps thin delegates (syncSpotifyCompact, sourceDisplayName, sourceIconFor); isSpotifyMediaActive / isSpotifyCompactActive stay in island.ts. */
import type { Island } from "./island";
import { State, readExtras } from "../../shared/core/state";
import { BACKEND_URL } from "../../shared/lyra/backend";
import { isSpotifySource } from "../../shared/spotify/model";
import { themeForCover, cachedTheme } from "./tabs/music/musicTheme";
import { themeSwitchBusy } from "./tabs/music/musicSwitchFx";

export class IslandCompactMusic {
  constructor(private readonly i: Island) {}

  /** App name (lower case) -> icon (data URL) for media that has no artwork (WhatsApp, a browser...). */
  private srcIcons = new Map<string, string>();
  private srcIconAt = 0;
  /** Which cover the island-theme glow was last painted for ("" = none), so the same cover is not repainted every sync. */
  private glowArtKey = "";

  /** "5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App" -> "WhatsApp"; plain names pass through. */
  sourceDisplayName(src: string, title: string): string {
    const raw = (src || "").trim();
    if (!raw) return (title || "").trim();
    if (raw.includes("!") || /^[0-9A-Za-z]{6,}\.[A-Za-z]/.test(raw)) {
      let n = raw.split("!")[0].split("_")[0];
      if (n.includes(".")) n = n.slice(n.indexOf(".") + 1);
      n = n.replace(/Desktop$/i, "");
      if (n) return n;
    }
    return raw.replace(/\.exe$/i, "");
  }

  /** Icon for the app that is making sound when the media has no artwork (WhatsApp, a browser...). */
  sourceIconFor(name: string): string {
    const key = (name || "").trim().toLowerCase();
    if (!key) return "";
    const hit = this.srcIcons.get(key);
    if (hit) return hit;
    if (performance.now() - this.srcIconAt > 5000) {
      this.srcIconAt = performance.now();
      void this.loadSourceIcons(name.trim());
    }
    // Until the real icon arrives (or if the app has none): a letter tile, never an empty gap.
    const letter = (name.trim().charAt(0) || "?").toUpperCase();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="10" fill="#33363c"/><text x="20" y="27.5" font-family="Segoe UI, Arial, sans-serif" font-size="21" font-weight="700" text-anchor="middle" fill="#fff">${letter.replace(/[<>&]/g, "")}</text></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  }

  private async loadSourceIcons(name: string) {
    const key = name.toLowerCase();
    const BASE = BACKEND_URL;
    try {
      // 1) the installed app of that name (also finds Microsoft Store apps)
      const r1 = await fetch(`${BASE}/app/icon?name=${encodeURIComponent(name)}`);
      if (r1.ok) {
        const d1 = await r1.json();
        if (d1?.icon) {
          this.srcIcons.set(key, d1.icon);
          this.syncSpotifyCompact();
          return;
        }
      }
      // 2) an app that is making sound right now
      const res = await fetch(`${BASE}/volume/apps`);
      if (!res.ok) return;
      const data = await res.json();
      const apps: Array<{ name?: string; exe?: string; icon?: string | null }> = Array.isArray(data.apps) ? data.apps : [];
      const stem = (e: string) => e.toLowerCase().replace(/\.exe$/, "");
      const app = apps.find((a) => {
        if (!a.icon) return false;
        const n = (a.name || "").toLowerCase();
        const e = stem(a.exe || "");
        return (n && (n.includes(key) || key.includes(n))) || (e && (e.includes(key) || key.includes(e)));
      });
      if (app?.icon) {
        this.srcIcons.set(key, app.icon);
        this.syncSpotifyCompact();
      }
    } catch { /* backend not reachable: keep the letter tile */ }
  }

  syncSpotifyCompact() {
    const i = this.i;
    const s = i.spotifyState;
    const active = i.isSpotifyCompactActive();
    const downloadActive = i.volumeHudOn && i.volumeHud.dataset.activityKind === "download";
    i.spotifyCompact.classList.toggle("on", active);
    i.syncAmbientFx();
    i.spotifyCompact.classList.toggle("paused", active && s?.status === "paused");
    i.islandEl.classList.toggle("download-active", downloadActive);
    if (!s) return;
    const title = s.title || s.source || "Spotify";
    i.spotifyTitle.textContent = title;
    i.spotifyTitle.title = title;
    i.paintArtistLine();
    const artSrc = i.spotifyArtUrl || this.sourceIconFor(this.sourceDisplayName(s.source || "", title));
    if (artSrc) {
      if (i.spotifyArt.src !== artSrc) i.spotifyArt.src = artSrc;
      i.spotifyCompact.classList.add("has-art");
    } else {
      i.spotifyArt.removeAttribute("src");
      i.spotifyCompact.classList.remove("has-art");
    }
    // Spotify badge only when the media session is Spotify.
    const fromSpotify = isSpotifySource(s);
    i.spotifyCompact.classList.toggle("from-spotify", fromSpotify);
    // Follow album cover colours when Settings → music theme is "music" (toggle by clicking the art).
    // Game mode: the album colours are off everywhere (small islands, open island, glow) until game mode ends.
    const followCover = readExtras().musicTheme !== "island" && !i.gameOn;
    i.spotifyCompact.classList.toggle("cover-themed", followCover);
    // Also while another activity (the timer) owns the notch: the music colour is the island's colour, whoever is in front.
    const musicColoursNotch = State.mode === "compact" && !i.gameOn && i.isSpotifyMediaActive() && (!i.volumeHudOn || i.downloadIsSecondary()) && !i.appLaunchHudOn;
    i.islandEl.classList.toggle("cover-themed", followCover && musicColoursNotch);
    // The open island (every tab except Music, which has its own tint): black at the top, fading down into the cover colour
    // (styles/tokens.css, .music-fade). The small islands beside the notch wear the full colour (islandDownloads.ts tintSlot).
    i.islandEl.classList.toggle("music-fade", followCover && !!i.spotifyArtUrl && i.isSpotifyMediaActive() && State.mode === "expanded" && State.view !== "music");
    // Soft halo in the cover's colour round the compact island. Its own switch, independent of the light-show layers
    // (which stay off for Music): Settings -> Live Activities -> Glow for Music still turns it off. Eco removes shadows in CSS.
    if (followCover) i.islandEl.classList.toggle("music-glow", !!i.isSpotifyCompactActive() && State.glowOn("music"));
    i.spotifyArtWrap.title = followCover
      ? "Using album colours — click for island theme"
      : "Using island theme — click for album colours";
    const coverUrl = i.spotifyArtUrl;
    if (i.gameOn) {
      // Game mode: the island never wears the album colours or the music glow (the inline gradient too, not just the class).
      this.glowArtKey = "";
      this.clearCompactCoverTheme(false);
    } else if (followCover && coverUrl) {
      const cached = cachedTheme(coverUrl);
      if (cached) this.applyCompactCoverTheme(cached);
      else void themeForCover(coverUrl).then((t) => {
        if (t && !i.gameOn && i.spotifyArtUrl === coverUrl && readExtras().musicTheme !== "island") this.applyCompactCoverTheme(t);
      });
    } else {
      // Island theme on: the island keeps its own colours, but the glow still follows the album art (same glow as the colored island).
      const wantGlow = !followCover && !!coverUrl && !!i.isSpotifyCompactActive() && State.glowOn("music");
      const glowKey = wantGlow ? `${coverUrl!.length}:${coverUrl!.slice(-24)}` : "";
      const keepGlow = wantGlow && glowKey === this.glowArtKey && i.islandEl.classList.contains("music-glow");
      this.clearCompactCoverTheme(keepGlow);
      if (wantGlow && coverUrl && !keepGlow) {
        this.glowArtKey = glowKey;
        const paintGlow = (t: { vars: Record<string, string> }) => {
          if (i.gameOn || i.spotifyArtUrl !== coverUrl || readExtras().musicTheme !== "island") return;
          i.islandEl.style.setProperty("--cv-glow-rgb", t.vars["--cv-glow-rgb"]);
          i.islandEl.style.setProperty("--cv-light-rgb", t.vars["--cv-light-rgb"]);
          i.islandEl.classList.add("music-glow");
        };
        const cachedGlow = cachedTheme(coverUrl);
        if (cachedGlow) paintGlow(cachedGlow);
        else void themeForCover(coverUrl).then((t) => { if (t) paintGlow(t); });
      } else if (!wantGlow) {
        this.glowArtKey = "";
      }
    }
  }

  /** Brief crossfade when Settings changes the island theme. */
  playThemeSwitchAnim() {
    const i = this.i;
    const els = [i.islandEl, i.slots.left.el, i.slots.right.el, i.tabDock.el, i.spotifyCompact];
    for (const el of els) {
      if (!el) continue;
      el.classList.remove("theme-anim");
      void el.offsetWidth;
      el.classList.add("theme-anim");
    }
    window.setTimeout(() => {
      for (const el of els) el?.classList.remove("theme-anim");
    }, 560);
  }

  /** Brief crossfade when switching island theme ↔ album colours. */
  playColorSwitchAnim() {
    if (themeSwitchBusy()) return;   // a cover click is already playing the flip + colour wipe (tabs/music/musicSwitchFx.ts)
    const els = [this.i.islandEl, this.i.spotifyCompact];
    for (const el of els) {
      el.classList.remove("color-anim");
      void el.offsetWidth;
      el.classList.add("color-anim");
    }
    window.setTimeout(() => {
      for (const el of els) el.classList.remove("color-anim");
    }, 560);
  }

  private applyCompactCoverTheme(t: { vars: Record<string, string>; bgA: string; bgB: string }) {
    const targets = [this.i.spotifyCompact, this.i.islandEl];
    const grad = `linear-gradient(135deg, rgb(${t.bgA}) 0%, rgb(${t.bgB}) 100%)`;
    for (const el of targets) {
      for (const [k, v] of Object.entries(t.vars)) el.style.setProperty(k, v);
      el.style.setProperty("--sc-bg-a", t.bgA);
      el.style.setProperty("--sc-bg-b", t.bgB);
      // Inline style beats every !important rule that forces the island theme in compact mode.
      el.style.setProperty("background", grad);
      el.style.setProperty("background-image", grad);
    }
    this.i.spotifyCompact.style.setProperty("border-color", "rgba(255,255,255,.10)");
    this.i.islandEl.style.setProperty("border-color", "rgba(255,255,255,.10)");
  }

  private clearCompactCoverTheme(keepGlow = false) {
    const targets = [this.i.spotifyCompact, this.i.islandEl];
    const keys = ["--cv-rgb", "--cv-light-rgb", "--cv-dark-rgb", "--cv-hi-rgb", "--cv-bg-a", "--cv-bg-b", "--cv-glow-rgb", "--cv-glow-a", "--sc-bg-a", "--sc-bg-b"];
    for (const el of targets) {
      for (const k of keys) {
        if (keepGlow && el === this.i.islandEl && (k === "--cv-glow-rgb" || k === "--cv-light-rgb")) continue;
        el.style.removeProperty(k);
      }
      el.style.removeProperty("background");
      el.style.removeProperty("background-image");
      el.style.removeProperty("border-color");
    }
    this.i.islandEl.classList.remove("cover-themed");
    if (!keepGlow) this.i.islandEl.classList.remove("music-glow");
    this.i.spotifyCompact.classList.remove("cover-themed");
  }
}

// What is playing right now, shared between the island and Home's music widget.
// `source` is the app that owns the media session ("Spotify", "Brave", "VLC"...); empty when unknown.
export interface NowPlaying { running: boolean; status: string; title: string; artist: string; artUrl: string | null; source: string;
  /** What the media session accepts (ETU 2026-11-27, Music upgrade phase 1 step 4). Default true = show the button. */
  canToggle: boolean; canNext: boolean; canPrev: boolean }

export const nowPlaying: NowPlaying = { running: false, status: "stopped", title: "", artist: "", artUrl: null, source: "", canToggle: true, canNext: true, canPrev: true };
const listeners = new Set<() => void>();

export function setNowPlaying(next: Partial<NowPlaying>) {
  Object.assign(nowPlaying, next);
  for (const fn of listeners) fn();
}
/** True only while Spotify itself is playing. The Mochi grooves to Spotify and stays in its normal state for anything
 *  else the system is playing (a Brave / Chrome video, VLC...): `source` is the app that owns the media session. */
export function spotifyPlaying(): boolean {
  return nowPlaying.running && nowPlaying.status === "playing" && /spotify/i.test(nowPlaying.source);
}
export function onNowPlaying(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); }

// The in-tab strip for live activities, the same idea as Lyra's voice strip (lyraStatus.ts):
//
//   a tab is open  +  something happens (a notification, a call, a reminder, the volume ...)
//     ->  the island GROWS by a strip at the TOP of the tab (TAB_STRIP_ROOM), the activity is drawn in that strip, the tab sits under it
//     ->  when the activity is over, the island shrinks back to the normal tab size.
//
// island.ts owns the state (`tabStripKind`, `syncTabStrip()`), sets class `activity-tab` + `data-strip="<kind>"` on #island and
// islandGeometry.ts adds the room to the island height. This file only holds the shared size and the CSS that lays the activity out
// as a strip. Lyra's own strip always wins: while she listens / thinks / speaks nothing here shows (island.ts wantedStrip()).
//
// Kinds drawn as a strip so far: "toast" (message / call / reminder / dictation offer), "hud" (volume, brightness, battery, Bluetooth).

/** Height of the strip, before the Size setting (it is multiplied by --island-scale below, like the island's own height). Keep it equal to
 *  islandGeometry.ts VOICE_ROOM and lyraStatus.ts (60 px): both strips are the same size, so one can take over from the other without a jump. */
export const TAB_STRIP_ROOM = 60;

/** How long a strip stays in place while it fades out before the tab slides up and the island shrinks (island.ts syncTabStrip).
 *  Must be a little longer than the HUD's 90 ms fade below, so the strip is gone when the tab starts to move. */
export const STRIP_LEAVE_MS = 110;

export type TabStripKind = "" | "toast" | "hud" | "pulse";

const ROOM = `calc(${TAB_STRIP_ROOM}px * var(--island-scale,1))`;

const CSS = `
/* The tab moves down by the strip. style.css pins #content at top:10px (most tabs) or top:0 (Music, Camera) with more specific selectors on the
   attached island, so those two get their own lines (the same as lyraStatus.ts does for the voice strip). */
#island[data-mode="expanded"].activity-tab #content{top:${ROOM}}
#island[data-position="attached"][data-mode="expanded"].activity-tab #content{top:calc(${ROOM} + 10px) !important}
#island[data-position="attached"][data-mode="expanded"][data-view="music"].activity-tab #content,
#island[data-position="attached"][data-mode="expanded"][data-view="camera"].activity-tab #content{top:${ROOM} !important}

/* Notification toast: style.css makes it a small card (.in-panel) while the island is open; as a strip it is the full width of the island,
   no card, no border, the island's own black behind it. The call buttons / the click on it work as before. */
#island[data-mode="expanded"].activity-tab[data-strip="toast"] #notify-toast.in-panel{
  inset:0 0 auto 0;width:auto;height:${ROOM};margin:0;padding:0 22px;gap:14px;
  border-radius:0;border-top-left-radius:inherit;border-top-right-radius:inherit;background:transparent;box-shadow:none}
#island[data-mode="expanded"].activity-tab[data-strip="toast"] #notify-toast.in-panel.on{pointer-events:auto}

/* The strip sits ABOVE every tab, also the full-bleed ones (Music's cover background, Camera, Browser, Watch): z-index above anything a tab draws. */
#island[data-mode="expanded"].activity-tab[data-strip="toast"] #notify-toast.in-panel,
#island[data-mode="expanded"].activity-tab[data-strip="hud"] #volume-hud{z-index:60}

/* The volume / brightness / battery / Bluetooth HUD: icon, label and bar across the strip instead of the whole compact notch. */
#island[data-mode="expanded"].activity-tab[data-strip="hud"] #volume-hud{inset:0 0 auto 0;height:${ROOM};padding:0 24px;border-radius:0;border-top-left-radius:inherit;border-top-right-radius:inherit}

/* The "added" / "song found" banner: the strip, not a cover over the tab. The song's cover, text and Spotify button are sized for 60 px. */
#island[data-mode="expanded"].activity-tab[data-strip="pulse"] #island-pulse.banner{
  inset:0 0 auto 0;height:${ROOM};width:auto;padding:0 22px 0 14px;gap:12px;border-radius:0;border-top-left-radius:inherit;border-top-right-radius:inherit;z-index:60;animation:none !important;box-shadow:none}
#island[data-mode="expanded"].activity-tab[data-strip="pulse"] #island-pulse.banner[data-kind="song"] .pl-tile{width:42px;height:42px}
#island[data-mode="expanded"].activity-tab[data-strip="pulse"] #island-pulse.banner[data-kind="song"] .pl-flood{left:14px;width:42px;height:42px;margin-top:-21px}
#island[data-mode="expanded"].activity-tab[data-strip="pulse"] #island-pulse.banner[data-kind="song"] .pl-sparks{left:35px}
#island[data-mode="expanded"].activity-tab[data-strip="pulse"] #island-pulse.banner[data-kind="song"] .pl-title{font-size:14px}
#island[data-mode="expanded"].activity-tab[data-strip="pulse"] #island-pulse.banner[data-kind="song"] .pl-sub{font-size:11px}
#island[data-mode="expanded"].activity-tab[data-strip="pulse"] #island-pulse.banner[data-kind="song"] .pl-spot{width:32px;height:32px}
/* The HUD is shown over the banner for a moment: the banner hides meanwhile and comes back after. */
#island[data-mode="expanded"].activity-tab[data-strip="hud"] #island-pulse.banner{visibility:hidden}
/* No overlap with the tab (recording 2026-11-22): in the strip the HUD fades OUT fast (90 ms, before the tab slides back up, see STRIP_LEAVE_MS)
   and fades IN only after the tab has slid down out of its way (100 ms delay; the tab's own slide is 0.3 s but starts fast). */
#island[data-mode="expanded"].activity-tab[data-strip="hud"] #volume-hud{transition:opacity .09s linear}
#island[data-mode="expanded"].activity-tab[data-strip="hud"] #volume-hud.on{transition:opacity .12s ease .1s}
`;

if (typeof document !== "undefined" && !document.getElementById("tab-strip-css")) {
  const style = document.createElement("style");
  style.id = "tab-strip-css";
  style.textContent = CSS;
  document.head.appendChild(style);
}

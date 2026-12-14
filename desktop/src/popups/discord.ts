// discord.ts: the DISCORD VOICE PILL (page side). While you are in a Discord voice channel the island shows who is there: round pictures (at most 5), a green ring around whoever speaks, a dim picture for whoever is muted, "+N" for the rest, and the channel name.
// The Rust service (src-tauri/src/discord.rs) logs in to Discord's local pipe and sends one message, "discord-voice", that always holds the WHOLE picture (who is in your voice channel, who speaks, who is muted). This file only draws it.
// It has its own box and tells the activity manager (activities.ts) about itself; it never touches any other pop-up.

// Bring in listen: it lets this page hear the messages the Rust side sends.
import { listen } from "@tauri-apps/api/event";
// Bring in invoke: it calls a command written in Rust (here "discord_start").
import { invoke } from "@tauri-apps/api/core";
// Bring in the activity manager: registerActivity tells it this pill exists, showActivity / endActivity / updateActivity show, hide and resize it.
import { registerActivity, showActivity, endActivity, updateActivity } from "../activities";
// Bring in the settings store: getSetting reads a setting, onSettingChange tells us when one changes.
import { getSetting, onSettingChange } from "../settingsStore";

// One person in the voice channel, as Rust sends it. "avatar" is a picture address, or null when the person has no own picture.
type Member = { id: string; name: string; avatar: string | null; speaking: boolean; muted: boolean };
// The whole picture Rust sends (see to_json in discord.rs).
type Voice = { connected: boolean; inChannel: boolean; channel?: string | null; members?: Member[]; mute?: boolean; deaf?: boolean; reason?: string };

// The most pictures shown; everybody else is counted in "+N".
const MAX_AVATARS = 5;
// The width of one round picture in pixels.
const AVATAR = 22;
// How much of each picture is covered by the next one (so they overlap a little, like Lyra's).
const OVERLAP = 6;
// The space on the left and right of the content, away from the round ends of the island.
const SIDE = 18;
// The space between the pictures and the channel name.
const GAP = 10;
// The most width the channel name may take; longer names get "..." at the end.
const NAME_MAX = 110;
// The rough width of one letter of the channel name, used to size the island before the text is measured. 9 so even capital letters fit.
const LETTER = 9;
// The height of the pill, the same as the closed island.
const HEIGHT = 36;
// The width of one round hover button (mute, deafen, leave).
const BUTTON = 24;
// The space between two hover buttons.
const BUTTON_GAP = 4;
// The width of the whole row of three buttons: three buttons plus the two gaps between them.
const BUTTONS_WIDTH = BUTTON * 3 + BUTTON_GAP * 2;

// The three button pictures, drawn as small line icons. "currentColor" = they take the button's text colour from style.css.
// A microphone: the round-topped body, the holder curve under it, and the little stand.
const MIC_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/><path class="dc-slash" d="M4 4l16 16"/></svg>';
// Headphones: the band over the head and the two ear pieces.
const HEAD_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/><path class="dc-slash" d="M4 4l16 16"/></svg>';
// A phone lying down (the usual "hang up" picture).
const LEAVE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 14.5c5-4.7 13-4.7 18 0l-2.2 2.3-3.3-1.6v-2.4a11 11 0 0 0-7 0v2.4l-3.3 1.6z"/></svg>';

// The box of this pill. It is built here once and put into the island by the manager.
const box = document.createElement("div");
// Give it an id, so style.css can style it.
box.id = "discord-popup";
// Its content: a row for the pictures, then the channel name, then the three hover buttons (hidden until the cursor is on the island; style.css swaps the name for them). The pictures and the name are filled by paint().
box.innerHTML = '<div class="dc-faces"></div><span class="dc-name"></span>'
  // The buttons row. data-action is the word sent to Rust's discord_command; title is the small tip text.
  + `<div class="dc-buttons"><button class="dc-btn" data-action="mute" title="Mute">${MIC_ICON}</button><button class="dc-btn" data-action="deafen" title="Deafen">${HEAD_ICON}</button><button class="dc-btn dc-leave" data-action="leave" title="Leave">${LEAVE_ICON}</button></div>`;
// The row that holds the pictures.
const faces = box.querySelector<HTMLElement>(".dc-faces")!;
// The mute button (lit red while your microphone is off).
const muteButton = box.querySelector<HTMLElement>('[data-action="mute"]')!;
// The deafen button (lit red while your sound is off).
const deafButton = box.querySelector<HTMLElement>('[data-action="deafen"]')!;
// The channel name text.
const nameText = box.querySelector<HTMLElement>(".dc-name")!;

// The last picture Rust sent (null until the first one arrives).
let voice: Voice | null = null;
// A short text that says which people are shown in which order. While it stays the same we only change their ring and dimming, so the pictures never flicker.
let facesKey = "";
// Is the cursor on the island right now? Then the buttons show instead of the channel name.
let hovering = false;

// Is the pill switched on in the settings?
function enabled(): boolean {
  // The setting is the word "on" or "off".
  return getSetting("discordPill") === "on";
}

// Should the pill be on the island right now? Only when it is on, Discord talks to us, and you are in a voice channel.
function wanted(): boolean {
  // All three must be true.
  return enabled() && !!voice && voice.connected && voice.inChannel;
}

// The people of the channel (an empty list when we know nothing).
function members(): Member[] {
  // Rust always sends the list while you are in a channel.
  return voice?.members ?? [];
}

// The size the island needs for the pill with the people shown now.
function size(): { width: number; height: number } {
  // How many pictures we draw (at most 5).
  const shown = Math.min(members().length, MAX_AVATARS);
  // The "+N" bubble is one more round shape when somebody does not fit.
  const bubbles = shown + (members().length > MAX_AVATARS ? 1 : 0);
  // The row of overlapping pictures: the first is whole, every other one adds its width minus the overlap.
  const facesWidth = bubbles > 0 ? AVATAR + (bubbles - 1) * (AVATAR - OVERLAP) : 0;
  // The name: a rough width by its letters, never wider than NAME_MAX.
  const nameWidth = Math.min(NAME_MAX, (voice?.channel ?? "").length * LETTER);
  // The part right of the pictures: the name, or while hovering whichever is wider, the name or the buttons. Never narrower than the name, so the island does not shrink away from under the cursor (that would end the hover and flicker).
  const rightWidth = hovering ? Math.max(nameWidth, BUTTONS_WIDTH) : nameWidth;
  // Add it all up; the gap only exists when both parts exist.
  const width = SIDE * 2 + facesWidth + (facesWidth > 0 && rightWidth > 0 ? GAP : 0) + rightWidth;
  // The pill's size.
  return { width: Math.round(width), height: HEIGHT };
}

// Make one round picture for one person.
function makeFace(member: Member): HTMLElement {
  // The round box.
  const face = document.createElement("div");
  // Its class, so style.css can make it round.
  face.className = "dc-face";
  // Remember who it is, to find it again.
  face.dataset.id = member.id;
  // The first letter of the name, shown when there is no picture or it cannot load.
  const letter = document.createElement("span");
  // The letter text (uppercase; a name that starts with a symbol still works).
  letter.textContent = (member.name.trim()[0] ?? "?").toUpperCase();
  // Put the letter in first, the picture goes on top of it.
  face.appendChild(letter);
  // Only people with an own picture get an image.
  if (member.avatar) {
    // The image.
    const image = document.createElement("img");
    // Its address from Discord.
    image.src = member.avatar;
    // The name for screen readers.
    image.alt = member.name;
    // When the picture cannot load (no internet), remove it so the letter shows.
    image.onerror = () => image.remove();
    // Put it on top of the letter.
    face.appendChild(image);
  }
  // Give it back.
  return face;
}

// Put the newest picture of the channel onto the pill.
function paint(): void {
  // Nothing to draw without a picture.
  if (!voice) return;
  // The people we draw as pictures.
  const shown = members().slice(0, MAX_AVATARS);
  // The key: ids in order, plus how many people do not fit.
  const key = shown.map((m) => `${m.id}:${m.avatar ?? ""}`).join(",") + `|${members().length - shown.length}`;
  // The set of people changed: build the row again.
  if (key !== facesKey) {
    // Remember the new key.
    facesKey = key;
    // Throw the old row away.
    faces.replaceChildren();
    // One picture per person.
    for (const member of shown) faces.appendChild(makeFace(member));
    // The rest are counted in one bubble.
    if (members().length > shown.length) {
      // The bubble.
      const more = document.createElement("div");
      // It looks like a picture but holds text, so it gets its own extra class.
      more.className = "dc-face dc-more";
      // "+" and how many are left out.
      more.textContent = `+${members().length - shown.length}`;
      // Add it at the end of the row.
      faces.appendChild(more);
    }
  }
  // Update every picture's ring (speaking) and dimming (muted) without rebuilding it.
  for (const member of shown) {
    // Find its picture.
    const face = faces.querySelector<HTMLElement>(`[data-id="${CSS.escape(member.id)}"]`);
    // Missing (cannot happen after the rebuild above): skip.
    if (!face) continue;
    // Green ring while speaking.
    face.classList.toggle("speaking", member.speaking);
    // Dim while muted.
    face.classList.toggle("muted", member.muted);
  }
  // The channel name.
  nameText.textContent = voice.channel ?? "";
  // Light the mute button red while your microphone is off (Discord tells us in "mute").
  muteButton.classList.toggle("on", !!voice.mute);
  // Light the deafen button red while your sound is off (Discord tells us in "deaf").
  deafButton.classList.toggle("on", !!voice.deaf);
  // The small form too.
  paintSide();
}

// The SMALL form of the Discord pill: TWO round faces of the people who talk (the ones speaking now, then the ones who spoke last; each with its own green ring while that person speaks, dim while muted) and your MICROPHONE button. While something stronger owns the main pill (music, a recording ...) Discord shows like this as a side pill beside it. A click on the microphone turns your microphone off / on; a click anywhere else on the pill makes Discord the main pill. The microphone is red with a slash while you are muted or deafened. style: src/popups/sides.css.
const sideBox = document.createElement("div");
// Its class, so sides.css can style it.
sideBox.className = "dc-side";
// Its content: the row of faces (filled by paintSide) and the microphone drawing (the slash is only shown while muted).
sideBox.innerHTML = '<div class="dc-s-faces"></div><svg class="dc-s-mic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/><path class="dc-s-slash" d="M4 4l16 16"/></svg>';
// The row that holds the (at most two) small faces, and the microphone.
const sideFaces = sideBox.querySelector<HTMLElement>(".dc-s-faces")!;
const sideMic = sideBox.querySelector<SVGElement>(".dc-s-mic")!;

// The size numbers of the small form in pixels (sides.css draws the same): the height, the space left and right, the width of one face, how much the second face is covered by the first, the space before the microphone and the width of the microphone.
const SIDE_H = 30;
const S_PAD = 10;
const S_FACE = 22;
const S_OVERLAP = 6;
const S_GAP = 8;
const S_MIC = 18;
// How many faces the small form shows.
const SIDE_FACES = 2;
// The width of the small form: the padding, the faces (one whole, the next ones add their width minus the overlap), the gap and the microphone. Never narrower than the version with one face.
function sideWidth(): number {
  // How many faces are shown now (1 or 2; with nobody known yet we still count one).
  const shown = Math.max(1, Math.min(members().length, SIDE_FACES));
  // The row of overlapping faces.
  const facesWidth = S_FACE + (shown - 1) * (S_FACE - S_OVERLAP);
  // Add it all up.
  return S_PAD * 2 + facesWidth + S_GAP + S_MIC;
}
// The height of the small form.
function sideHeight(): number {
  return SIDE_H;
}

// Which people the small faces show now (ids and pictures), so the faces are only rebuilt when that changes.
let sideKey = "";

// When each person last spoke, in milliseconds (person id -> time). The small form uses it to show the people who talk now, then the ones who talked most recently.
const lastSpoke = new Map<string, number>();

// Pick the people the small form shows: everyone who speaks right now comes first, then the ones who spoke most recently, then the rest in the channel's own order. The chosen people are then put back into the channel's order, so two faces never swap places with each other, they only change when somebody new starts talking.
function sidePeople(): Member[] {
  // The people of the channel now.
  const all = members();
  // The time of this look.
  const now = Date.now();
  // Forget people who left the channel, so the list never grows.
  for (const id of [...lastSpoke.keys()]) if (!all.some((m) => m.id === id)) lastSpoke.delete(id);
  // Whoever speaks right now gets "now" as the time they last spoke.
  for (const m of all) if (m.speaking) lastSpoke.set(m.id, now);
  // Sort by last time spoken (newest first); equal times keep the channel's order (sort is stable). Nobody has spoken yet = everyone is 0 = the channel's order.
  const ranked = [...all].sort((a, b) => (lastSpoke.get(b.id) ?? 0) - (lastSpoke.get(a.id) ?? 0));
  // Keep the best few, and show them in the channel's own order.
  const best = new Set(ranked.slice(0, SIDE_FACES).map((m) => m.id));
  return all.filter((m) => best.has(m.id));
}

// Draw the small form from the newest picture Rust sent: the people who talk (or talked last) with their rings, and the microphone.
function paintSide(): void {
  // The people to show now (see sidePeople).
  const shown = sidePeople();
  // The key of those people.
  const key = shown.map((m) => `${m.id}:${m.avatar ?? ""}`).join(",");
  // New people: build the faces again (they are the same round faces as the big pill, only smaller).
  if (key !== sideKey) {
    sideKey = key;
    sideFaces.replaceChildren();
    for (const member of shown) {
      const face = makeFace(member);
      // Small version.
      face.classList.add("dc-s-face");
      sideFaces.appendChild(face);
    }
  }
  // Update the ring (speaking) and the dimming (muted) of each face without rebuilding it.
  for (const member of shown) {
    const face = sideFaces.querySelector<HTMLElement>(`[data-id="${CSS.escape(member.id)}"]`);
    if (!face) continue;
    face.classList.toggle("speaking", member.speaking);
    face.classList.toggle("muted", member.muted);
  }
  // Discord tells us about your own microphone in "mute" and "deaf" (deafened mutes you too).
  sideBox.dataset.muted = voice?.mute || voice?.deaf ? "yes" : "no";
}

// A click on the small form at the place (x, y). On the microphone (with a little room around it, it is small): the same as the mute button of the big pill (the lit state comes back by itself in the next "discord-voice" message) and we say "handled". Anywhere else: false, so the click makes Discord the main pill.
function tapSide(x: number, y: number): boolean {
  // Where the microphone is now.
  const r = sideMic.getBoundingClientRect();
  // Inside it, plus 6 pixels of room all round?
  if (x < r.left - 6 || x > r.right + 6 || y < r.top - 6 || y > r.bottom + 6) return false;
  // Mute / unmute.
  invoke("discord_command", { action: "mute" }).catch((error) => console.warn("discord_command failed:", error));
  return true;
}

// Tell the manager about this pill. priority 5: under EVERY music state (playing 20, paused 6), so music always takes the main pill and Discord becomes a side pill (two faces and a mic button) beside it (user, 2026-12-12). It is also under a plain timer (10), which has a small form too. The pop-ups, game mode and downloads have no small form, so they still cover it. waits: true = it stays alive as a side pill and comes back afterwards. ms: null = it stays as long as you are in the voice channel.
registerActivity({ id: "discord", priority: 5, waits: true, ms: null, element: box, size, side: { element: sideBox, width: sideWidth, height: sideHeight, tap: tapSide } });

// Decide whether the pill should be on the island right now, and show or hide it.
function refresh(): void {
  // Not wanted: take it off the island (does nothing when it is not there).
  if (!wanted()) {
    // End it.
    endActivity("discord");
    // Done.
    return;
  }
  // Draw the people.
  paint();
  // Show it (or keep it shown) and make the island the right size.
  showActivity("discord");
  // The number of people or the name may need another width.
  updateActivity("discord");
}

// Ask Rust to start the service, using the two texts from Settings > Discord. Rust ignores the call while an id is missing or the service already runs.
function start(): void {
  // The application id and the secret the user pasted.
  const clientId = String(getSetting("discordClientId") ?? "");
  const clientSecret = String(getSetting("discordClientSecret") ?? "");
  // Call Rust. The ".catch" keeps a plain browser tab (no Rust there) from showing an error.
  invoke("discord_start", { clientId, clientSecret }).catch(() => {});
}

// Show the pill with made-up people, for the console test (no Discord needed).
export function testDiscord(count = 4): void {
  // Some made-up names; the first one speaks, the second one is muted.
  const names = ["Lyrr", "Mira", "Omar", "Sofia", "Yassine", "Nadia", "Karim"];
  // Build as many made-up people as asked (no pictures, so the letters show).
  const people: Member[] = names.slice(0, Math.max(1, count)).map((name, index) => ({ id: String(index + 1), name, avatar: null, speaking: index === 0, muted: index === 1 }));
  // Pretend Rust sent this.
  voice = { connected: true, inChannel: true, channel: "GENERAL", members: people, mute: false, deaf: false };
  // Show it.
  refresh();
}

// The cursor came onto the island (true) or left it (false): swap the channel name for the buttons, or back.
function setHover(on: boolean): void {
  // Buttons switched off in Settings > Discord: a hover never shows them (leaving still works, to clean up).
  if (on && getSetting("discordButtons") !== "on") return;
  // Nothing changed: do nothing.
  if (hovering === on) return;
  // Remember it, size() reads it.
  hovering = on;
  // The class "hover" makes style.css hide the name and show the buttons.
  box.classList.toggle("hover", on);
  // The buttons may need a wider island; only resize while the pill is actually shown.
  if (wanted()) updateActivity("discord");
}

// Start the Discord part. main.ts calls this once.
export function initDiscord(): void {
  // The island itself: the hover area for the buttons is the whole island, not only the pill's box.
  const island = document.getElementById("notch");
  // The cursor touched the island: show the buttons.
  island?.addEventListener("mouseenter", () => setHover(true));
  // The cursor left the island: back to the channel name.
  island?.addEventListener("mouseleave", () => setHover(false));
  // One listener for all three buttons (a click on the icon inside a button also counts).
  box.querySelector(".dc-buttons")!.addEventListener("click", (event) => {
    // The button that was clicked (null when the click hit the gap between buttons).
    const button = (event.target as HTMLElement).closest<HTMLElement>(".dc-btn");
    // Stop the click here, so the island does not also open or close.
    event.stopPropagation();
    // No button hit: nothing to do.
    if (!button) return;
    // Send the word ("mute", "deafen" or "leave") to Rust. The lit state comes back by itself in the next "discord-voice" message, so nothing is changed here.
    invoke("discord_command", { action: button.dataset.action }).catch((error) => console.warn("discord_command failed:", error));
  });
  // Console test only (notch.discordOff() in main.ts sends this message): pretend you left the channel.
  window.addEventListener("discord-test-off", () => {
    // No picture any more.
    voice = null;
    // Take the pill off the island.
    refresh();
  });
  // Rust sends the whole picture whenever something changes (someone joins, speaks, mutes, you leave).
  listen<Voice>("discord-voice", (event) => {
    // Remember it.
    voice = event.payload;
    // Show, hide or repaint the pill.
    refresh();
  }).catch(() => {});
  // A setting changed (in the settings window or by reset).
  onSettingChange((id) => {
    // The two Discord texts: try to start again (does nothing when it already runs).
    if (id === "discordClientId" || id === "discordClientSecret") start();
    // The on / off switch: show or hide the pill.
    if (id === "discordPill") refresh();
    // The buttons switch was turned off while they show: put the channel name back.
    if (id === "discordButtons" && getSetting("discordButtons") !== "on") setHover(false);
  });
  // Start now with the saved values.
  start();
}

// wallpaper.ts: the Wallpaper tab (task 101, step 2a). You pick a folder with videos, the tab shows them as small pictures, and one click plays that video as your desktop wallpaper, behind the icons. The real work (the window behind the icons) is done by src-tauri/src/wallpaper.rs; this page only asks it with the commands wallpaper_list, wallpaper_start and wallpaper_stop.

// Bring in the Tab type.
import type { Tab } from "./tabs";
// setOpenExtraWidth / setOpenExtraHeight make the open island wider / taller while this tab shows.
import { setOpenExtraWidth, setOpenExtraHeight } from "../notch";
// How many pixels wider and taller than normal the island gets on this tab, so whole pictures fit.
const EXTRA_WIDTH = 200;
const EXTRA_HEIGHT = 70;
// True while this tab is the one that made the island bigger.
let grown = false;
// invoke = call a Rust command.
import { invoke } from "@tauri-apps/api/core";
// Read and write one setting (the videos folder).
import { getSetting, setSetting, onSettingChange } from "../settingsStore";
// What the tab remembers: the live video that plays, the last wallpaper used, and the favourites.
import { getLive, setLive, getLast, setLast, isFavourite, toggleFavourite } from "../wallpaperState";

// One video, as wallpaper.rs sends it.
type WallFile = { name: string; path: string; size: number };

// How many pictures the grid shows at most (the newest videos; more would make the tab heavy).
const MAX_SHOWN = 24;

// The page's parts (found once, in build()).
let page: HTMLElement;
let folderBtn: HTMLButtonElement;
let folderText: HTMLElement;
let stopBtn: HTMLButtonElement;
// The button that puts the old lock screen picture back (only shown once we changed it).
let restoreBtn: HTMLButtonElement;
let grid: HTMLElement;
let noteText: HTMLElement;

// Which of the two lists is on screen: the live videos or the pictures (the normal Windows wallpaper).
type Section = "video" | "picture";
// The section shown right now (it starts with the videos).
let section: Section = "video";
// The two switch buttons at the top (Videos | Pictures).
let videosBtn: HTMLButtonElement;
let picturesBtn: HTMLButtonElement;
// The picture that was set as the Windows wallpaper from this tab (empty = none). It is only kept while the app runs.
let currentPic = "";
// The video that is playing as the wallpaper right now (empty = none). It is only kept while the app runs.
let current = "";
// The list now on screen, as a short text, so an unchanged list is not drawn again.
let listKey = "";
// The files Rust gave for the shown section (before the favourites filter), and the ones actually drawn now (after it). Previous / next / shuffle walk through the drawn ones.
let allFiles: WallFile[] = [];
let shownFiles: WallFile[] = [];
// True = only the favourites are shown (the star button at the top). Only kept while the app runs.
let onlyFavs = false;
// The buttons next to the switch: favourites filter, previous, next, shuffle.
let favFilterBtn: HTMLButtonElement;
let prevBtn: HTMLButtonElement;
let nextBtn: HTMLButtonElement;
let shuffleBtn: HTMLButtonElement;
// The timer that wipes the short message.
let noteTimer = 0;

// Small icons (14 x 14 grid, drawn in the text colour).
const ICONS = {
  // A star (favourites). Drawn as an outline; the CSS fills it when it is lit.
  star: `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 1.8l1.6 3.3 3.6.5-2.6 2.5.6 3.6L7 10l-3.2 1.7.6-3.6L1.8 5.6l3.6-.5z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`,
  // A bar with a triangle pointing left (previous).
  prev: `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M10.6 3.2v7.6L5.2 7z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/><path d="M3.4 3.2v7.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`,
  // A triangle pointing right with a bar (next).
  next: `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3.4 3.2v7.6L8.8 7z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/><path d="M10.6 3.2v7.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`,
  // Two arrows that cross (shuffle).
  shuffle: `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2 4h2.2c3 0 3.6 6 6.6 6H12M2 10h2.2c1 0 1.7-.7 2.3-1.6M8.2 5.6c.6-.9 1.4-1.6 2.6-1.6H12M10.6 2.4L12 4l-1.4 1.6M10.6 8.4L12 10l-1.4 1.6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  // A padlock (the lock screen button).
  lock: `<svg viewBox="0 0 14 14" aria-hidden="true"><rect x="3" y="6.2" width="8" height="5.6" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M4.8 6.2V4.6a2.2 2.2 0 0 1 4.4 0v1.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`,
  // A folder.
  folder: `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2 4.2a1 1 0 0 1 1-1h2.4l1.2 1.3H11a1 1 0 0 1 1 1V10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>`,
  // A square (the stop button).
  stop: `<svg viewBox="0 0 14 14" aria-hidden="true"><rect x="3.4" y="3.4" width="7.2" height="7.2" rx="1.6" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`,
};

// Show a short message under the buttons for a few seconds. "bad" makes it red.
function note(text: string, bad = false): void {
  // Write it and colour it.
  noteText.textContent = text;
  noteText.dataset.bad = String(bad);
  // Wipe the older timer, then wipe this message after 4 seconds.
  window.clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() => (noteText.textContent = ""), 4000);
}

// The address the page can play a file from (Tauri's asset address; the folder and file name are turned into %xx codes).
function assetUrl(path: string): string {
  // Same address style as wallpaper.html.
  return "http://asset.localhost/" + encodeURIComponent(path);
}

// The name of the setting that holds the folder of the shown section.
function folderSetting(): string {
  // Videos and pictures each have their own folder.
  return section === "video" ? "wallpaperFolder" : "wallpaperPicFolder";
}

// The folder from the setting, or an empty text when none is chosen.
function folder(): string {
  // The setting can be missing, so turn it into text and cut off spaces.
  return String(getSetting(folderSetting()) ?? "").trim();
}

// Mark the lit picture (the playing video, or the picture set last), and enable or disable the stop button.
function paintCurrent(): void {
  // Take over what the rest of the app knows: the live video that plays now (the app may have started it at launch) and the last picture set.
  current = getLive();
  currentPic = getLast().kind === "picture" ? getLast().path : "";
  // Which path counts as "lit" in the shown section.
  const lit = section === "video" ? current : currentPic;
  // Every picture is lit when its path is that one.
  for (const tile of grid.querySelectorAll<HTMLElement>(".wp-tile")) tile.dataset.on = String(lit !== "" && tile.dataset.path === lit);
  // The stop button only works while a live video plays (it never touches a normal picture wallpaper).
  stopBtn.disabled = current === "";
  // The switch buttons: the one of the shown section is lit.
  videosBtn.dataset.on = String(section === "video");
  picturesBtn.dataset.on = String(section === "picture");
}

// Draw the grid of videos.
function paintList(files: WallFile[]): void {
  // Remember what Rust gave (the star filter can redraw from it without asking again).
  allFiles = files;
  // With the star filter on, only the favourites stay.
  const pool = onlyFavs ? files.filter((file) => isFavourite(file.path)) : files;
  // Only the newest ones.
  const shown = pool.slice(0, MAX_SHOWN);
  // Previous / next / shuffle walk through exactly these.
  shownFiles = shown;
  // A short text that changes when the list changes (section + filter + names + sizes), so switching section or filter always redraws.
  const key = section + ":" + onlyFavs + ":" + shown.map((file) => `${file.path}|${file.size}`).join(";");
  // Nothing new: only the lit picture may differ.
  if (key === listKey) {
    paintCurrent();
    return;
  }
  // Remember it.
  listKey = key;
  // Empty the grid.
  grid.textContent = "";
  // No files: say so (the words depend on the section).
  if (shown.length === 0) {
    // Star filter on and nothing starred yet: explain how to star something.
    if (onlyFavs) grid.innerHTML = `<div class="wp-empty">No favourites here yet.<br>Press the star on a tile to add it.</div>`;
    else grid.innerHTML = section === "video" ? `<div class="wp-empty">No videos in this folder.<br>mp4, webm and mov are shown.</div>` : `<div class="wp-empty">No pictures in ${folder() ? "this folder" : "the default Pictures\\Wallpapers folder"}.<br>${folder() ? "jpg, png and bmp are shown." : "Press Folder to choose where your pictures are."}</div>`;
    paintCurrent();
    return;
  }
  // One picture for each file.
  for (const file of shown) {
    // The picture is a button, so the keyboard can reach it too.
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "wp-tile";
    tile.dataset.path = file.path;
    tile.title = file.name;
    // The small picture. A video: the video itself, paused at 0.5 s ("#t=0.5" asks for that frame); "preload=metadata" loads almost nothing else. A picture: the image itself, loaded lazily (only when it scrolls near) and decoded off the main thread, so the grid stays light.
    tile.innerHTML =
      section === "video"
        ? `<video muted preload="metadata" playsinline src="${assetUrl(file.path)}#t=0.5"></video><span class="wp-name"></span>`
        : `<img loading="lazy" decoding="async" alt="" src="${assetUrl(file.path)}"><span class="wp-name"></span>`;
    // The name goes in as text (not as markup), so a strange file name cannot break the page.
    tile.querySelector<HTMLElement>(".wp-name")!.textContent = file.name.replace(/\.[^.]+$/, "");
    // A click plays this video, or sets this picture as the wallpaper.
    tile.addEventListener("click", () => void (section === "video" ? apply(file) : applyPicture(file)));
    // The star in the corner: a small round button (a span, because a button may not sit inside a button). It lights when the file is a favourite.
    const star = document.createElement("span");
    star.className = "wp-star";
    star.setAttribute("role", "button");
    star.title = "Favourite";
    star.innerHTML = ICONS.star;
    star.dataset.on = String(isFavourite(file.path));
    // A click on the star only toggles the favourite; it must not also apply the wallpaper (the tile's own click).
    star.addEventListener("click", (event) => {
      event.stopPropagation();
      // Flip it and light or unlight the star.
      star.dataset.on = String(toggleFavourite(file.path));
      // With the star filter on, an unstarred tile disappears at once: draw the list again.
      if (onlyFavs) paintList(allFiles);
    });
    tile.appendChild(star);
    // Pictures only: a small padlock in the other corner sets this picture as the Windows LOCK SCREEN picture (a still picture; Windows draws the lock screen itself).
    if (section === "picture") {
      const lock = document.createElement("span");
      lock.className = "wp-lock";
      lock.setAttribute("role", "button");
      lock.title = "Set as lock screen";
      lock.innerHTML = ICONS.lock;
      // A click only sets the lock screen; it must not also set the desktop wallpaper (the tile's own click).
      lock.addEventListener("click", (event) => {
        event.stopPropagation();
        void setLockScreen(file);
      });
      tile.appendChild(lock);
    }
    // Put it in the grid.
    grid.appendChild(tile);
  }
  // Light the playing one.
  paintCurrent();
}

// Ask Rust for the files of the folder (videos or pictures, by the shown section) and draw them.
async function refresh(): Promise<void> {
  // The folder from the setting.
  const dir = folder();
  // The section this answer is for (the user may switch while Rust is still reading).
  const asked = section;
  // The folder's name on screen. Pictures with no folder use Windows' own pictures folder (Rust picks it), so that is not an error.
  folderText.textContent = dir ? dir.split(/[\\/]/).filter(Boolean).pop() ?? dir : asked === "picture" ? "Pictures\\Wallpapers" : "No folder chosen";
  // Videos need a folder; without one show the hint.
  if (!dir && asked === "video") {
    listKey = "";
    grid.innerHTML = `<div class="wp-empty">Choose a folder with your wallpaper videos.</div>`;
    paintCurrent();
    return;
  }
  // Ask Rust. A folder that is gone gives a message instead.
  try {
    const files = await invoke<WallFile[]>("wallpaper_list", { folder: dir, kind: asked });
    // The user switched section while we waited: this answer is old, drop it (the new section reads its own list).
    if (asked !== section) return;
    paintList(files);
  } catch (reason) {
    listKey = "";
    grid.innerHTML = "";
    note(String(reason), true);
  }
}

// Play one video as the wallpaper.
async function apply(file: WallFile): Promise<void> {
  // Ask Rust to open the wallpaper window with this file.
  try {
    await invoke("wallpaper_start", { path: file.path });
    // It works: remember it (for the next start too) and light its picture.
    setLive(file.path);
    setLast("video", file.path);
    current = file.path;
    paintCurrent();
  } catch (reason) {
    // It failed: show why.
    note(String(reason), true);
  }
}

// Set one picture as the normal Windows wallpaper (Rust also closes the live video, so the picture is not hidden).
async function applyPicture(file: WallFile): Promise<void> {
  try {
    // Ask Rust to set it.
    await invoke("wallpaper_set_picture", { path: file.path });
    // No live video plays any more; this picture is the wallpaper now (remembered, so the next start does not bring a video back).
    setLive("");
    setLast("picture", file.path);
    current = "";
    currentPic = file.path;
    paintCurrent();
  } catch (reason) {
    // It failed: show why.
    note(String(reason), true);
  }
}

// Show the restore button only when we saved an original lock screen picture (so there is something to put back).
async function refreshRestore(): Promise<void> {
  // Ask Rust; a failed ask counts as "nothing saved".
  const has = await invoke<boolean>("lockscreen_has_original").catch(() => false);
  // Show or hide the button.
  restoreBtn.hidden = !has;
}

// Set one picture as the Windows lock screen picture.
async function setLockScreen(file: WallFile): Promise<void> {
  try {
    // Ask Rust (it saves the old lock screen picture first, once).
    await invoke("lockscreen_set", { path: file.path });
    note("Lock screen changed.");
    // Now an original exists: show the restore button.
    void refreshRestore();
  } catch (reason) {
    // It failed: show why.
    note(String(reason), true);
  }
}

// Put the old lock screen picture back.
async function restoreLockScreen(): Promise<void> {
  try {
    // Ask Rust to set the saved original again.
    await invoke("lockscreen_restore");
    note("Old lock screen is back.");
  } catch (reason) {
    // It failed: show why.
    note(String(reason), true);
  }
}

// Stop the live wallpaper (the normal picture of Windows shows again).
async function stop(): Promise<void> {
  // Ask Rust to close the wallpaper window.
  await invoke("wallpaper_stop").catch(() => {});
  // Nothing plays any more (remembered, so the next start stays with the normal wallpaper).
  setLive("");
  setLast("none", "");
  current = "";
  paintCurrent();
}

// Move to another wallpaper of the shown list: "prev" = the one before, "next" = the one after (both go round at the ends), "random" = a different one at random. It applies it like a click would.
function pick(move: "prev" | "next" | "random"): void {
  // The list on screen (after the star filter). Nothing to pick from: say so.
  const list = shownFiles;
  if (list.length === 0) {
    note("Nothing to pick from here.", true);
    return;
  }
  // The path that is lit now (the live video, or the last picture set) and its place in the list (-1 = none of them).
  const lit = section === "video" ? current : currentPic;
  const index = list.findIndex((file) => file.path === lit);
  // The place to go to.
  let target: number;
  if (move === "random") {
    // A random place; with more than one file, never the same one again.
    target = Math.floor(Math.random() * list.length);
    if (list.length > 1 && target === index) target = (target + 1) % list.length;
  } else if (index < 0) {
    // Nothing is lit yet: "next" starts at the first file, "prev" at the last.
    target = move === "next" ? 0 : list.length - 1;
  } else {
    // One step forward or back, going round at the ends.
    target = (index + (move === "next" ? 1 : -1) + list.length) % list.length;
  }
  // The file to apply.
  const file = list[target];
  // Apply it like a click on its tile.
  void (section === "video" ? apply(file) : applyPicture(file));
  // Scroll its tile into view, so you see which one it is.
  grid.querySelector<HTMLElement>(`[data-path="${CSS.escape(file.path)}"]`)?.scrollIntoView({ inline: "nearest", block: "nearest", behavior: "smooth" });
}

// Show the other section (Videos or Pictures): remember it, clear the old list and read the new folder.
function switchTo(next: Section): void {
  // Same section: nothing to do.
  if (next === section) return;
  // Remember the choice.
  section = next;
  // Forget the old list, so the new one is drawn even if it looks the same.
  listKey = "";
  allFiles = [];
  shownFiles = [];
  // Empty the grid at once, so the old tiles do not show while the new list loads.
  grid.textContent = "";
  // Light the right switch button.
  paintCurrent();
  // Read the new section's folder.
  void refresh();
}

// Let the user choose the folder with the Windows folder window.
function chooseFolder(): void {
  // "pick_path" with kind "folder" opens the standard folder window and answers with the path (or null when cancelled).
  invoke<string | null>("pick_path", { kind: "folder" })
    .then((path) => {
      // Cancelled: nothing changes.
      if (!path) return;
      // Save it in the shown section's folder setting. The setting-change listener below then reads the list again.
      setSetting(folderSetting(), path);
    })
    .catch((reason) => note(String(reason), true));
}

// The tab, as the tab system wants it.
export const wallpaperTab: Tab = {
  // The name for the code.
  id: "wallpaper",
  // The name people read (tooltip on the dock icon).
  label: "Wallpaper",
  // The icon: a small picture frame with a mountain and a sun (20 x 20 grid).
  icon: `<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="2.6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M4.5 14l3.6-4 2.6 2.7 2-2 3.3 3.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="13.2" cy="7.6" r="1.3" fill="currentColor"/></svg>`,
  // Build the page once.
  build: () => {
    // The page box.
    page = document.createElement("div");
    page.className = "wp";
    // Its parts: a switch row (Videos | Pictures), a top row (folder button + folder name + stop button), a message line, and the grid.
    page.innerHTML = `
      <div class="wp-switch">
        <button class="wp-sw-video" type="button">Videos</button>
        <button class="wp-sw-picture" type="button">Pictures</button>
        <span class="wp-spacer"></span>
        <button class="wp-ic wp-fav-filter" type="button" title="Only favourites"></button>
        <button class="wp-ic wp-prev" type="button" title="Previous"></button>
        <button class="wp-ic wp-next" type="button" title="Next"></button>
        <button class="wp-ic wp-shuffle" type="button" title="Random"></button>
      </div>
      <div class="wp-top">
        <button class="wp-folder" type="button" title="Choose the folder with your files"></button>
        <span class="wp-folder-name"></span>
        <button class="wp-restore" type="button" title="Put the old lock screen picture back" hidden></button>
        <button class="wp-stop" type="button" title="Stop the live wallpaper"></button>
      </div>
      <div class="wp-note"></div>
      <div class="wp-grid"></div>`;
    // Find the parts (a missing one is a mistake in the code above, so say it loudly).
    const get = <T extends HTMLElement>(selector: string): T => {
      const element = page.querySelector<T>(selector);
      if (!element) throw new Error(`wallpaper.ts: ${selector} is missing in the page`);
      return element;
    };
    folderBtn = get(".wp-folder");
    folderText = get(".wp-folder-name");
    stopBtn = get(".wp-stop");
    restoreBtn = get(".wp-restore");
    grid = get(".wp-grid");
    noteText = get(".wp-note");
    videosBtn = get(".wp-sw-video");
    picturesBtn = get(".wp-sw-picture");
    favFilterBtn = get(".wp-fav-filter");
    prevBtn = get(".wp-prev");
    nextBtn = get(".wp-next");
    shuffleBtn = get(".wp-shuffle");
    // The icons of the four small buttons.
    favFilterBtn.innerHTML = ICONS.star;
    prevBtn.innerHTML = ICONS.prev;
    nextBtn.innerHTML = ICONS.next;
    shuffleBtn.innerHTML = ICONS.shuffle;
    // Previous, next and random pick another wallpaper of the shown list.
    prevBtn.addEventListener("click", () => pick("prev"));
    nextBtn.addEventListener("click", () => pick("next"));
    shuffleBtn.addEventListener("click", () => pick("random"));
    // The star button switches the favourites filter on or off and draws the list again from what Rust gave.
    favFilterBtn.addEventListener("click", () => {
      onlyFavs = !onlyFavs;
      favFilterBtn.dataset.on = String(onlyFavs);
      paintList(allFiles);
    });
    // The icons and labels of the two buttons.
    folderBtn.innerHTML = `${ICONS.folder}<span>Folder</span>`;
    stopBtn.innerHTML = `${ICONS.stop}<span>Stop</span>`;
    restoreBtn.innerHTML = `${ICONS.lock}<span>Restore lock</span>`;
    restoreBtn.addEventListener("click", () => void restoreLockScreen());
    // Button presses.
    folderBtn.addEventListener("click", chooseFolder);
    stopBtn.addEventListener("click", () => void stop());
    // A normal mouse wheel turns up/down, but the strip slides left/right: move the strip sideways by the wheel's amount (a trackpad's sideways swipe already works by itself).
    grid.addEventListener(
      "wheel",
      (event) => {
        // A mostly sideways swipe is handled by the browser already.
        if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
        // Slide the strip.
        grid.scrollLeft += event.deltaY;
        // Do not also scroll anything behind it.
        event.preventDefault();
      },
      { passive: false },
    );
    // The two switch buttons: show that section's list.
    videosBtn.addEventListener("click", () => switchTo("video"));
    picturesBtn.addEventListener("click", () => switchTo("picture"));
    // A changed folder setting (from this tab or from the settings window) reads the list again, but only when it is the shown section's folder.
    onSettingChange((id) => {
      if (id === folderSetting()) void refresh();
    });
    // First look: no folder text and no playing video yet.
    paintCurrent();
    // Give the page to the tab system.
    return page;
  },
  // Called when the tab comes on screen or goes away.
  setActive: (on) => {
    // This tab shows more of each picture, so while it is on screen it asks for a wider and taller island. Leaving the tab gives the normal size back, but only if THIS tab had grown it (so it never undoes another tab's size).
    if (on) {
      setOpenExtraWidth(EXTRA_WIDTH);
      setOpenExtraHeight(EXTRA_HEIGHT);
      grown = true;
    } else if (grown) {
      setOpenExtraWidth(0);
      setOpenExtraHeight(0);
      grown = false;
    }
    // On screen: read the folder again (files may have been added since the last time).
    if (on) {
      void refresh();
      void refreshRestore();
    }
  },
};

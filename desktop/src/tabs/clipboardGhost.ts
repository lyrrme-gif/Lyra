// clipboardGhost.ts: the "ghost chip" that follows the mouse while files are dragged over the Clipboard tab. It hangs from the mouse like something you hold by one corner: it swings (tilts) when you move sideways, shows a small stack when there are several files, and shrinks into the tab when you let go.
// clipboard.ts only calls four small functions (setGhostFiles, ghostFollow, ghostSettle, ghostHide); all the looks and the swinging live here.

// How many files are being dragged, and the name of the first one.
let fileCount = 0;
let firstName = "";

// The chip's outer box (it sits on the mouse point) and the parts we change while it lives.
let ghost: HTMLDivElement | null = null;
// Where the mouse is now (the goal) and where the chip is drawn (it follows the goal a little late).
let goalX = 0;
let goalY = 0;
let drawX = 0;
let drawY = 0;
// The swing: the tilt angle in degrees and how fast it is turning.
let angle = 0;
let spin = 0;
// The number of the running animation frame (0 = none), and the timer that removes the chip after it faded.
let frame = 0;
let removeTimer = 0;
// True once the chip is flying into the tab after a drop (the swinging stops then).
let settling = false;

// Does the person want less motion? Then the chip does not swing.
function calm(): boolean {
  // The browser's "reduce motion" switch.
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// The file name from a full Windows path (the part after the last slash).
function baseName(path: string): string {
  // Cut at the last "\" or "/".
  const parts = path.split(/[\\/]/);
  // The last piece is the name (an empty path gives an empty name).
  return parts[parts.length - 1] || path;
}

// Remember what is being dragged. Called when the drag enters the window and when it is dropped (only those two events carry the file paths).
export function setGhostFiles(paths: string[]): void {
  // Nothing to remember for an empty list.
  if (paths.length === 0) return;
  // The count and the first name.
  fileCount = paths.length;
  firstName = baseName(paths[0]);
}

// A small file icon for the chip (a sheet with a folded corner). currentColor = the chip's text colour.
const FILE_ICON = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 2.8h6.2L15 6.6V16a1.4 1.4 0 0 1-1.4 1.4H5.4A1.4 1.4 0 0 1 4 16V4.2A1.4 1.4 0 0 1 5 2.8Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M11 2.9v3.2a.9.9 0 0 0 .9.9H15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// Build the chip once and put it on the page.
function make(): HTMLDivElement {
  // The outer box: its top-left corner is exactly the mouse point, and it turns around that point.
  const box = document.createElement("div");
  // The class gives it the look (clipboard.css).
  box.className = "cb-ghost";
  // How many layers of the stack to draw behind the front chip: one more for 2 files, two more for 3 or more.
  const behind = Math.min(2, fileCount - 1);
  // The words on the front chip: the first name, and "+N" when there are more files.
  const more = fileCount > 1 ? `<span class="cb-ghost-more">+${fileCount - 1}</span>` : "";
  // The name is put in with textContent below (a file name may hold odd characters), so the markup only holds empty spots.
  box.innerHTML = `
    <div class="cb-ghost-hang">
      ${behind >= 2 ? '<div class="cb-ghost-chip cb-ghost-back2"></div>' : ""}
      ${behind >= 1 ? '<div class="cb-ghost-chip cb-ghost-back1"></div>' : ""}
      <div class="cb-ghost-chip cb-ghost-front">${FILE_ICON}<span class="cb-ghost-name"></span>${more}</div>
    </div>`;
  // The name goes in as plain text.
  (box.querySelector(".cb-ghost-name") as HTMLElement).textContent = firstName || "File";
  // Start invisible, the next frame fades it in (so it does not pop).
  box.style.opacity = "0";
  // Put it on the page (the body, so no parent can cut it off or move it).
  document.body.appendChild(box);
  return box;
}

// Draw the chip at its place with its tilt.
function paint(): void {
  // No chip: nothing to draw.
  if (!ghost) return;
  // Move to the point, then turn around it (the box's top-left corner is the point).
  ghost.style.transform = `translate3d(${drawX.toFixed(2)}px, ${drawY.toFixed(2)}px, 0) rotate(${angle.toFixed(2)}deg)`;
}

// One animation frame: the chip follows the mouse and swings like a pendulum.
function step(): void {
  // Ask for the next frame first, so the loop keeps going until we stop it.
  frame = requestAnimationFrame(step);
  // The chip follows the goal, a bit late (0.45 of the gap each frame = quick but soft).
  const before = drawX;
  drawX += (goalX - drawX) * 0.45;
  drawY += (goalY - drawY) * 0.45;
  // How far it moved sideways in this frame = the speed that makes it swing.
  const speed = drawX - before;
  // Moving right makes the chip hang back to the left (a negative tilt for a positive speed), capped so it never flips.
  const target = calm() ? 0 : Math.max(-26, Math.min(26, -speed * 1.6));
  // A spring pulls the angle to the target; the damping lets it swing a little and settle.
  spin += (target - angle) * 0.18;
  spin *= 0.82;
  angle += spin;
  // However hard it swings, it never turns more than 30 degrees (so it never flips over).
  angle = Math.max(-30, Math.min(30, angle));
  // Show it.
  paint();
}

// Move the chip to the mouse point (x, y in CSS pixels). Creates it on the first call.
export function ghostFollow(x: number, y: number): void {
  // A chip that is flying into the tab (drop) is left alone.
  if (settling) return;
  // A pending removal is cancelled: the mouse is back over the tab.
  window.clearTimeout(removeTimer);
  removeTimer = 0;
  // The new goal.
  goalX = x;
  goalY = y;
  // First time: build it and start it exactly on the mouse (no flying in from the corner).
  if (!ghost) {
    ghost = make();
    drawX = x;
    drawY = y;
    angle = 0;
    spin = 0;
    paint();
  }
  // Make the browser apply the starting opacity (0) first, so the change to 1 below really fades in.
  void ghost.offsetWidth;
  // Fade in.
  ghost.style.opacity = "1";
  // Start the animation loop if it is not running.
  if (!frame) frame = requestAnimationFrame(step);
}

// Take the chip away for good (no animation needed after this).
function remove(): void {
  // Stop the loop.
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  window.clearTimeout(removeTimer);
  removeTimer = 0;
  // Take the box off the page.
  if (ghost) ghost.remove();
  ghost = null;
  // Reset for the next drag.
  settling = false;
  angle = 0;
  spin = 0;
}

// The mouse left the tab (or the drag was cancelled): fade the chip out quickly, then remove it.
export function ghostHide(): void {
  // Nothing to hide.
  if (!ghost) {
    fileCount = 0;
    return;
  }
  // A chip that already flies into the tab finishes on its own.
  if (settling) return;
  // Fade out.
  ghost.style.opacity = "0";
  // Remove it when the fade is over (cancelled if the mouse comes back).
  window.clearTimeout(removeTimer);
  removeTimer = window.setTimeout(() => {
    remove();
    fileCount = 0;
  }, 160);
}

// The files were dropped: the chip stops swinging, flies to (x, y) (where the new card shows up), shrinks and fades, then goes away.
export function ghostSettle(x: number, y: number): void {
  // No chip (for example no drag was seen): nothing to settle.
  if (!ghost) {
    fileCount = 0;
    return;
  }
  // From now on only this animation touches the chip.
  settling = true;
  // The loop is not needed any more.
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  // Use a CSS transition for the flight (quick, then soft: the same curve family as the island).
  ghost.style.transition = "transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 260ms ease-out 60ms";
  // Straight (no tilt), a bit smaller, at the card's place.
  ghost.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(0deg) scale(0.82)`;
  // Fade out while it lands.
  ghost.style.opacity = "0";
  // Remove it when the flight is over.
  window.clearTimeout(removeTimer);
  removeTimer = window.setTimeout(() => {
    remove();
    fileCount = 0;
  }, 380);
}

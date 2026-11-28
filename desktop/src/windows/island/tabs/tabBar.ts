/**
 * The "bottom bar" a tab can open: when the pointer rests at the bottom of the tab the island GROWS by TAB_BAR_ROOM and the tab
 * draws its own bar in that room (Timer: the Timer / Pomodoro / Stopwatch chooser). Constants + one flag only (no imports), so
 * islandGeometry.ts and a tab can both read it without a cycle.
 *
 *   tab config   `bottomBar: true` (tabs/tabSize.ts)                                  -> the tab may open a bar
 *   the tab      sets `tabBar.open`, then calls `actions.relayout(!open)`              -> the island animates to the new height
 *   geometry     islandGeometry.ts targetSize() adds TAB_BAR_ROOM (times the Size scale) while `tabBar.open` and the tab says `bottomBar`
 */
export const TAB_BAR_ROOM = 16;

/** Houman (user: tab icon bar "too close to the bottom, make it bigger like Nusa"): the island-wide tab bar (island/tabBottomBar.ts, `tabBar.generic`) is a 34 px capsule with a 9 px gap under it, so it asks for more room than the Timer's mode bar. */
export const TAB_TABS_ROOM = 34;

export const tabBar = { open: false, /** Lyrr: true while the island-wide tab bar (`island/tabBottomBar.ts`, every tab but Timer) is the one that is open: islandGeometry adds the room for it too. */ generic: false };

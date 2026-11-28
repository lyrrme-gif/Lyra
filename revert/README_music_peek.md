# revert: the small Music card (peek)

What was removed (user 2026-11-23, "remove this small tab but keep it in the revert folder"):
the small Music card (cover + title + equaliser + pause + next) that Music used to open as.
Music now opens straight into the FULL player.

Nothing was deleted. The card's code (`peekMusic()` in `views/peek.ts`) and its css (`views/peek.css`, `.pk-music`) are
still in the tree, just never shown. The ORIGINAL files from before the removal are in this folder:

| File here | Goes back to |
|---|---|
| `island.before_music_peek_removal.ts` | `desktop/src/windows/island/island.ts` |
| `views.before_music_peek_removal.ts`  | `desktop/src/windows/island/views/views.ts` |
| `peek.before_music_peek_removal.ts`   | `desktop/src/windows/island/views/peek.ts` |

## Easiest way back (keeps every other account's later edits)

In `desktop/src/windows/island/views/peek.ts` change

    export const MUSIC_PEEK_ON = false;

to

    export const MUSIC_PEEK_ON = true;

That is all. Three places read it:
- `island.ts` `expand()` and `setView()`: Music opens small again when true.
- `views/views.ts`: the music card only stays small for non-Spotify sources again (old rule).

## Hard way back

Copy the three files above back over the originals. This also throws away any edit other accounts made to those
files after 2026-11-23 09:23, so use the flag unless you really want the old files.

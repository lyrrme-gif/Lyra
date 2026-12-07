// Settings > Music: everything about the music player and its lyrics in one place (it used to be spread over the Now Playing and
// Song recognition cards of Live Activities). Same labels and same stored keys as before; only the page changed.
//   card "Player":           colours of the player, hide the island while music plays
//   card "Lyrics":           the small island, the big player, the guessed word-by-word timing
//   card "Song recognition": Off / Manual / Automatic
// Now Playing on / off and its Test button stay on Live Activities > "Show on the notch".

import { h } from "../../../shared/views/dom";
import { readExtras, writeExtras, type UiExtras } from "../../../shared/core/state";
import { prefPick } from "../panels/panelKit";
import { card, flashSaved, item, toggle } from "../pageKit";
import { type Prefs } from "../prefs";

/** Settings > Music: the cards, in the order they appear. `music` = the backend "music" pref group (song recognition mode). */
export function musicCards(music: Prefs): HTMLElement[] {
  return [playerCard(), lyricsCard(), recognitionCard(music)];
}

/** A dropdown that writes one UiExtras key. The island and the player listen for the change (storage event), so it applies at once. */
function extraSelect<K extends "musicTheme" | "lyricWords" | "lyricFill">(key: K, options: Array<[UiExtras[K], string]>): HTMLSelectElement {
  const sel = h("select", {}) as HTMLSelectElement;
  for (const [value, text] of options) sel.append(h("option", { value: String(value), text }));
  sel.value = String(readExtras()[key]);
  sel.addEventListener("change", () => { writeExtras({ [key]: sel.value } as Partial<UiExtras>); flashSaved(); });
  return sel;
}

function playerCard(): HTMLElement {
  return card(
    "Player",
    item("Music player colours", "Album cover: the player, the pill and the lyrics take their colours from the cover of the song that plays. Island theme: they keep the colours of the island whatever plays. Clicking the cover in the player switches the same setting. Applies at once.",
      extraSelect("musicTheme", [["music", "Album cover"], ["island", "Island theme"]])),
    item("Hide while music plays", "Keep the island out of the way even when music is playing.", toggle(readExtras().hideCompact, (v) => writeExtras({ hideCompact: v }))),
  );
}

function lyricsCard(): HTMLElement {
  return card(
    "Lyrics",
    item("Text on the small island", "On: the small music pill shows the lyric line, or the song name when there are no lyrics. Off: no text at all, only the cover on the left and the bars on the right. Applies at once.",
      toggle(readExtras().pillText, (v) => { writeExtras({ pillText: v }); flashSaved(); })),
    item("Lyrics on the small island", "For songs with word-by-word lyrics. Words appear: each word shows when it is sung and the island grows with the line. Whole line, words light up: the full line is there, dim, and each word turns bright when sung. Whole line at once: no word timing. Songs without word timing always show the whole line.",
      extraSelect("lyricWords", [["grow", "Words appear, island grows"], ["ghost", "Whole line, words light up"], ["off", "Whole line at once"]])),
    item("Lyrics in the player", "For songs with word-by-word lyrics, in the big music player. Word by word: each word turns bright all at once when it is sung. Sweep: a soft line moves through the word from left to right while it is sung (not letter by letter). Applies at once.",
      extraSelect("lyricFill", [["word", "Word by word (the whole word lights up)"], ["sweep", "Sweep (a line moves through each word)"]])),
    item("Word-by-word for every song", "Some songs have no word timing from the lyrics services. On: Lyra guesses it (longer words and pauses after a sentence take more time), so every song goes word by word in the big player and on the small island, but a guessed word can be a little early or late. Off: those songs show the whole line at once. Songs with real word timing always use it. Applies at once.",
      toggle(readExtras().lyricEstimate, (v) => { writeExtras({ lyricEstimate: v }); flashSaved(); })),
  );
}

function recognitionCard(music: Prefs): HTMLElement {
  return card(
    "Song recognition",
    item("Recognition mode", "Off: never listens. Manual: only when you ask or press the button. Automatic: while music is playing, it checks a short sample about every 90 seconds and shows the song. Applies at once.",
      prefPick(music, "music_recognition_mode", [["off", "Off"], ["manual", "Manual"], ["automatic", "Automatic"]], "manual")),
  );
}

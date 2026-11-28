// ONE switch for the Music player's header strip (title "Music" + battery + date + time). gamer 2026-11-27, user: "I don't like this header, remove it from the music player".
// false = no header in the player AND the card is 30 px shorter (islandGeometry.ts reads it too, so the two can never disagree); the round "Smaller" arrow stays.
// true = the old Timer-style header strip back (the card is 30 px taller again). Own tiny file so music.ts and islandGeometry.ts can both import it.
export const MUSIC_HEADER_ON = false;

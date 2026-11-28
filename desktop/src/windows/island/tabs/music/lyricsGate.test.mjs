// Run:  node --test desktop/src/windows/island/tabs/music/lyricsGate.test.mjs   (Node >= 22.18, no build step)
import test from "node:test";
import assert from "node:assert/strict";
import { cleanTrack, isYouTubeVideo, lyricsRequest, wantsLyrics } from "./lyricsGate.ts";

const st = (o) => ({ running: true, status: "playing", title: "", artist: "", album: "", durationMs: 200000, source: "", ...o });

test("cleanTrack: video / lyric noise in brackets and after a dash goes, real brackets stay", () => {
  assert.deepEqual(cleanTrack("Good Luck, Babe! (Official Music Video)", "Chappell Roan"), { title: "Good Luck, Babe!", artist: "Chappell Roan" });
  assert.equal(cleanTrack("Demon Time [Lyrics]", "Chase Atlantic").title, "Demon Time");
  assert.equal(cleanTrack("Song - Official Lyric Video", "X").title, "Song");
  assert.equal(cleanTrack("Song (Official Audio) [HD]", "X").title, "Song");
  assert.equal(cleanTrack("Song (feat. Other)", "X").title, "Song (feat. Other)");
  assert.equal(cleanTrack("Song - Remastered 2011", "X").title, "Song - Remastered 2011");
  assert.equal(cleanTrack("Song (Live)", "X").title, "Song (Live)");
  assert.equal(cleanTrack("(The Song)", "X").title, "(The Song)");
});

test("cleanTrack: '- Topic', VEVO and a site name as artist", () => {
  assert.equal(cleanTrack("Song", "Pomme - Topic").artist, "Pomme");
  assert.equal(cleanTrack("Song", "StromaeVEVO").artist, "Stromae");
  assert.equal(cleanTrack("Song", "Stromae VEVO").artist, "Stromae");
  assert.equal(cleanTrack("Song", "www.youtube.com").artist, "");
  assert.equal(cleanTrack("Song", "Mr.Kitty").artist, "Mr.Kitty");
});

test("cleanTrack: 'Artist - Title' is split when the artist is empty, and the ' - YouTube' tail goes", () => {
  assert.deepEqual(cleanTrack("Chappell Roan - Good Luck, Babe! (Official Music Video)", ""), { title: "Good Luck, Babe!", artist: "Chappell Roan" });
  assert.deepEqual(cleanTrack("Stromae - Ma Meilleure Ennemie - YouTube", ""), { title: "Ma Meilleure Ennemie", artist: "Stromae" });
  assert.deepEqual(cleanTrack("Just A Title", ""), { title: "Just A Title", artist: "" });
  assert.deepEqual(cleanTrack("Song", "https://example.com"), { title: "Song", artist: "" });
});

test("cleanTrack: the artist repeated in the title is dropped (channel = artist, even as VEVO)", () => {
  assert.deepEqual(cleanTrack("Chappell Roan - Good Luck, Babe!", "Chappell Roan"), { title: "Good Luck, Babe!", artist: "Chappell Roan" });
  assert.deepEqual(cleanTrack("Chappell Roan - Good Luck, Babe!", "ChappellRoanVEVO"), { title: "Good Luck, Babe!", artist: "ChappellRoan" });
  assert.deepEqual(cleanTrack("Stromae - Ma Meilleure Ennemie", "Pomme"), { title: "Stromae - Ma Meilleure Ennemie", artist: "Pomme" });
});

test("isYouTubeVideo: signs of a YouTube video, YouTube Music is a music player", () => {
  assert.equal(isYouTubeVideo({ source: "Chrome", title: "Some video - YouTube", artist: "" }), true);
  assert.equal(isYouTubeVideo({ source: "Brave", title: "Song", artist: "www.youtube.com" }), true);
  assert.equal(isYouTubeVideo({ source: "msedge.exe", title: "Song", artist: "youtube.com" }), true);
  assert.equal(isYouTubeVideo({ source: "YouTube", title: "Song", artist: "A" }), true);
  assert.equal(isYouTubeVideo({ source: "YouTube Music", title: "Song", artist: "A" }), false);
  assert.equal(isYouTubeVideo({ source: "Chrome", title: "Song - YouTube Music", artist: "" }), false);
  assert.equal(isYouTubeVideo({ source: "Chrome", title: "Song", artist: "Artist" }), false);
  assert.equal(isYouTubeVideo({ source: "VLC", title: "Song - YouTube", artist: "" }), false);   // not a browser
});

test("lyricsRequest: Spotify is sent exactly as reported", () => {
  const r = lyricsRequest(st({ source: "Spotify", title: "Song - Remastered 2011", artist: "Artist", album: "Album", durationMs: 215400 }));
  assert.deepEqual(r, { title: "Song - Remastered 2011", artist: "Artist", album: "Album", duration: "215" });
  assert.equal(lyricsRequest(st({ source: "Spotify", title: "Song", artist: "" })), null);
});

test("lyricsRequest: other players are cleaned, no album, duration may be empty", () => {
  const r = lyricsRequest(st({ source: "VLC", title: "Artist - Song (Official Video)", artist: "", album: "junk", durationMs: null }));
  assert.deepEqual(r, { title: "Song", artist: "Artist", album: "", duration: "" });
  assert.deepEqual(lyricsRequest(st({ source: "Brave", title: "Demon Time", artist: "Chase Atlantic", durationMs: 0 })),
    { title: "Demon Time", artist: "Chase Atlantic", album: "", duration: "" });
});

test("lyricsRequest: nothing to ask = null (idle, no title, no artist, YouTube video); YouTube Music is asked", () => {
  assert.equal(lyricsRequest(null), null);
  assert.equal(lyricsRequest(st({ status: "idle", source: "VLC", title: "A - B" })), null);
  assert.equal(lyricsRequest(st({ running: false, source: "VLC", title: "A - B" })), null);
  assert.equal(lyricsRequest(st({ source: "Chrome", title: "", artist: "A" })), null);
  assert.equal(lyricsRequest(st({ source: "Chrome", title: "Match highlights", artist: "" })), null);
  assert.equal(lyricsRequest(st({ source: "Chrome", title: "Some video - YouTube", artist: "" })), null);
  assert.equal(wantsLyrics(st({ source: "Brave", title: "Song", artist: "www.youtube.com" })), false);
  assert.equal(wantsLyrics(st({ source: "Chrome", title: "Song", artist: "Artist - Topic" })), true);
  assert.deepEqual(lyricsRequest(st({ source: "YouTube Music", title: "Song", artist: "Artist" })),
    { title: "Song", artist: "Artist", album: "", duration: "200" });
});

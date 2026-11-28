// Run:  node --test desktop/src/windows/island/tabs/music/waveColours.test.mjs   (Node >= 22.18, no build step)
import test from "node:test";
import assert from "node:assert/strict";
import { topColoursOf, GREY_WAVE } from "./waveColours.ts";

const px = (...cols) => {                       // cols: [r,g,b,count]
  const out = [];
  for (const [r, g, b, n] of cols) for (let i = 0; i < n; i++) out.push(r, g, b, 255);
  return out;
};
const hueOf = ([r, g, b]) => {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
  if (!d) return 0;
  let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60;
};
const dist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const lightOf = ([r, g, b]) => (Math.max(r, g, b) + Math.min(r, g, b)) / 510;

test("always exactly n colours, every channel 0..255", () => {
  for (const n of [1, 3, 4, 6]) {
    const cols = topColoursOf(px([200, 40, 40, 300], [40, 60, 200, 200]), n);
    assert.equal(cols.length, n);
    for (const c of cols) { assert.equal(c.length, 3); for (const v of c) assert.ok(Number.isInteger(v) && v >= 0 && v <= 255); }
  }
});

test("two clear hues: the louder one first, both present and well apart", () => {
  const cols = topColoursOf(px([210, 40, 40, 400], [40, 70, 210, 200]), 4);
  assert.ok(dist(hueOf(cols[0]), 0) < 20, "red leads");
  assert.ok(dist(hueOf(cols[1]), 225) < 25, "blue second");
  assert.ok(dist(hueOf(cols[0]), hueOf(cols[1])) >= 40);
});

test("lightness stays in 35-60% so the ribbon shows on black and the text stays readable", () => {
  const cols = topColoursOf(px([255, 30, 30, 200], [40, 255, 90, 200], [250, 230, 40, 200], [90, 90, 255, 200]), 4);
  for (const c of cols) { const l = lightOf(c); assert.ok(l >= 0.34 && l <= 0.61, `lightness ${l}`); }
});

test("one hue only: filled with shifted copies of that hue (never a random colour)", () => {
  const cols = topColoursOf(px([220, 30, 30, 500]), 4);
  assert.equal(cols.length, 4);
  for (const c of cols) assert.ok(dist(hueOf(c), 0) <= 50, `hue ${hueOf(c)}`);
});

test("grey / black-and-white / empty / garbage cover -> soft white-grey wave, never a crash", () => {
  assert.deepEqual(topColoursOf(px([128, 128, 128, 400], [255, 255, 255, 100], [0, 0, 0, 100]), 4), GREY_WAVE);
  assert.deepEqual(topColoursOf([], 4), GREY_WAVE);
  assert.deepEqual(topColoursOf(null, 4), GREY_WAVE);
  assert.equal(topColoursOf(undefined, 2).length, 2);
  assert.equal(topColoursOf([1, 2], 3).length, 3);
});

test("a transparent picture counts as no colour", () => {
  const d = []; for (let i = 0; i < 200; i++) d.push(220, 30, 30, 0);
  assert.deepEqual(topColoursOf(d, 4), GREY_WAVE);
});

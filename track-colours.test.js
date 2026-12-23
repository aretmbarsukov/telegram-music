import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { dress, lookOf, trackLook } from './public/js/track-colours.js';

const id = 'song0000001';
/** A small cover: [share in percent, [r, g, b]] for each part. */
const cover = (...parts) => parts.flatMap(([percent, colour]) => Array.from({ length: percent * 4 }, () => [...colour, 255]).flat());
const BLACK = [6, 6, 8], GREY = [128, 128, 128], SKIN = [205, 150, 120], RED = [220, 24, 36], ORANGE = [240, 130, 30], GREEN = [30, 170, 70], TEAL = [20, 150, 160], BLUE = [40, 80, 220];

/** The hue on the usual colour wheel: red 0, green 120, blue 240. */
function hue(hex) {
  const [r, g, b] = [1, 3, 5].map(at => Number.parseInt(hex.slice(at, at + 2), 16));
  const max = Math.max(r, g, b), range = max - Math.min(r, g, b);
  const sixth = max === r ? (g - b) / range : max === g ? 2 + (b - r) / range : 4 + (r - g) / range;
  return (sixth * 60 + 360) % 360;
}
const apart = (one, other) => Math.abs(((one - other + 540) % 360) - 180);
const strength = hex => { const parts = [1, 3, 5].map(at => Number.parseInt(hex.slice(at, at + 2), 16)); return Math.max(...parts) - Math.min(...parts); };
const mean = numbers => numbers.reduce((sum, number) => sum + number, 0) / numbers.length;
const warm = hex => apart(hue(hex), 15) < 75;

test('the colours of the cover become those of the light', () => {
  const two = lookOf({ id, title: 'Artist - Song', pixels: cover([50, ORANGE], [50, TEAL]) });
  assert.equal(two.colours.length, 3);
  for (const colour of two.colours) assert.match(colour, /^#[\da-f]{6}$/);
  for (const wanted of [28, 184]) assert.ok(two.colours.some(colour => apart(hue(colour), wanted) < 25), `no hue near ${wanted}: ${two.colours}`);
  const one = lookOf({ id, title: 'Artist - Song', pixels: cover([100, BLUE]) });
  assert.ok(apart(hue(one.colours[0]), 228) < 25);
  assert.ok(new Set(one.colours).size === 3, 'one colour of the cover still gives three');
});

test('black bars, grey and skin do not decide', () => {
  const { colours } = lookOf({ id, title: 'Artist - Song', pixels: cover([40, BLACK], [20, GREY], [28, SKIN], [12, GREEN]) });
  assert.ok(apart(hue(colours[0]), 137) < 30, colours[0]);
});

test('pale and dark covers still give their own hue', () => {
  const near = (pixels, wanted) => {
    const { colours } = lookOf({ id, title: 'Artist - Song', pixels });
    assert.ok(apart(hue(colours[0]), wanted) < 32, `${colours[0]} is not near ${wanted}`);
  };
  near(cover([60, [84, 96, 112]], [40, [40, 44, 50]]), 215); // Clouds over the sea.
  near(cover([55, [150, 108, 78]], [45, [96, 84, 76]]), 25); // Brick and ochre, although skin looks like that.
  near(cover([94, GREY], [6, [240, 140, 125]]), 8); // Salmon letters on a grey picture.
  near(cover([98, BLACK], [2, [30, 210, 220]]), 190); // A few lights in the dark.
  near(cover([70, [22, 34, 70]], [30, BLACK]), 225); // Night blue.
});

test('a hint of beige on a grey cover is no colour, a small dark blue beside red is', () => {
  const paper = lookOf({ id, title: 'Artist - Song', pixels: cover([88, GREY], [12, [176, 160, 138]]) }).colours;
  const none = lookOf({ id, title: 'Artist - Song', pixels: null }).colours;
  assert.ok(apart(hue(paper[0]), hue(none[0])) < 5, `${paper[0]} instead of ${none[0]}`);
  const night = lookOf({ id, title: 'Artist - Song', pixels: cover([60, [200, 40, 50]], [28, BLACK], [12, [30, 44, 92]]) }).colours;
  assert.ok(night.some(colour => apart(hue(colour), 225) < 25), `no blue: ${night}`);
});

test('the three colours of a track differ from each other', () => {
  const GOLD = [214, 170, 40], BRICK = [200, 60, 50];
  for (const [most, rest] of [[GOLD, BRICK], [GREEN, TEAL], [RED, ORANGE], [ORANGE, TEAL], [BLUE, [150, 60, 220]], [GOLD, GOLD]]) {
    const [one, two, three] = lookOf({ id, title: 'Artist - Song', pixels: cover([60, most], [40, rest]) }).colours.map(hue);
    assert.ok(Math.min(apart(one, two), apart(two, three), apart(one, three)) > 9, `${most} with ${rest} gave ${[one, two, three].map(Math.round)}`);
  }
});

test('hues that a cover lacks lie between its own or right beside them', () => {
  const sky = lookOf({ id, title: 'Artist - Song', pixels: cover([50, [40, 220, 150]], [50, [120, 90, 240]]) }).colours.map(hue);
  assert.ok(sky.every(value => value > 130 && value < 275), `green and violet gave ${sky}`);
  const fire = lookOf({ id, title: 'Artist - Fire', pixels: cover([50, RED], [50, ORANGE]) }).colours.map(hue);
  assert.ok(fire.every(value => apart(value, 15) < 48), `red and orange gave ${fire}`);
});

test('a cover without colours takes them from the vibe, and tracks differ from each other', () => {
  const grey = cover([50, BLACK], [50, GREY]);
  assert.ok(lookOf({ id, title: 'Artist - Fire', pixels: grey }).colours.every(warm));
  assert.ok(!lookOf({ id, title: 'Artist - Дождь', pixels: grey }).colours.some(warm));
  const looks = ['song0000001', 'song0000002', 'song0000003', 'song0000004'].map(track => lookOf({ id: track, title: 'Song', pixels: grey }).colours.join());
  assert.equal(new Set(looks).size, 4);
  assert.deepEqual(lookOf({ id, title: 'Song', pixels: null }), lookOf({ id, title: 'Song', pixels: null }), 'the same track always looks the same');
});

test('the vibe makes the same cover lively or quiet', () => {
  const pixels = cover([60, BLACK], [40, RED]);
  const lively = lookOf({ id, title: 'Artist - Song', mood: 'energetic', pixels });
  const quiet = lookOf({ id, title: 'Artist - Song', mood: 'sad', pixels });
  assert.ok(lively.pace > 2 * quiet.pace);
  assert.ok(mean(lively.colours.map(strength)) > 1.3 * mean(quiet.colours.map(strength)));
});

test('the words of a title tell the vibe, those of the artist and parts of other words do not', () => {
  const pace = title => lookOf({ id, title, pixels: null }).pace;
  const usual = pace('Artist - Song');
  for (const title of ['Miyagi - Грустный дэнс', 'Artist - Мелодия Дождя (ПРЕМЬЕРА ПЕСНИ 2017)', 'Artist – Осінь', 'Океан', 'Artist - Song (slowed + reverb)', 'SAD!']) assert.ok(pace(title) < usual, title);
  for (const title of ['Artist - Song (Remix)', 'Artist - Лето имени тебя', 'ВОГОНЬ', 'Artist - Party']) assert.ok(pace(title) > usual, title);
  for (const title of ['Sad Boys - Song', 'Artist - Больше, чем ближе', 'Artist - Seaside', 'Artist - Firefly', 'Artist - Небольшой']) assert.equal(pace(title), usual, title);
  assert.equal(lookOf({ id, title: 'Artist - Party', mood: 'calm', pixels: null }).pace, pace('Artist - Океан'), 'the chosen mood goes first');
});

/** A page where a cover loads (or not) and has these pixels. */
function createPage({ pixels }) {
  const images = [], drawn = [];
  globalThis.document = { createElement: tag => (tag === 'canvas'
    ? { getContext: () => ({ drawImage: (...area) => { drawn.push(area.slice(1)); }, getImageData: () => ({ data: pixels }) }) }
    : images[images.push({ naturalWidth: 120, naturalHeight: 90, decode: () => (pixels ? Promise.resolve() : Promise.reject(new Error('offline'))) }) - 1]) };
  return { images, drawn };
}
afterEach(() => { delete globalThis.document; });

test('the cover is loaded once, so that its pixels may be read, and without its black bars', async () => {
  const pixels = cover([50, ORANGE], [50, TEAL]);
  const page = createPage({ pixels });
  const track = { id: 'song0000009', title: 'Artist - Song', mood: null };
  assert.deepEqual(await trackLook(track), lookOf({ ...track, pixels }));
  await trackLook(track);
  assert.deepEqual(page.images.map(({ src, crossOrigin }) => [src, crossOrigin]), [['https://i.ytimg.com/vi/song0000009/default.jpg', 'anonymous']]);
  assert.deepEqual(page.drawn, [[0, 11.25, 120, 67.5, 0, 0, 40, 22]]);
  assert.notDeepEqual(await trackLook({ ...track, mood: 'calm' }), await trackLook(track), 'another mood is another look');
});

test('a cover that does not load leaves the colours of the vibe', async () => {
  createPage({ pixels: null });
  const track = { id: 'song0000010', title: 'Artist - Fire', mood: null };
  assert.deepEqual(await trackLook(track), lookOf({ ...track, pixels: null }));
});

test('an element puts the colours on and takes them off', () => {
  const values = new Map();
  const element = { style: { setProperty: (name, value) => values.set(name, value), removeProperty: name => values.delete(name) } };
  dress(element, { colours: ['#111111', '#222222', '#333333'], pace: 1.5 });
  assert.deepEqual([...values], [['--wave-a', '#111111'], ['--wave-b', '#222222'], ['--wave-c', '#333333'], ['--wave-pace', 1.5]]);
  dress(element, null);
  assert.equal(values.size, 0);
});

test('yellow covers give gold, not olive', () => {
  for (const yellow of [[244, 208, 40], [230, 220, 30], [200, 190, 60]]) {
    const { colours } = lookOf({ id, title: 'Artist - Song', pixels: cover([100, yellow]) });
    assert.ok(hue(colours[0]) < 48, `${colours[0]} for ${yellow}`);
  }
});

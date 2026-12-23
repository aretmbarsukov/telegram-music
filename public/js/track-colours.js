// The look of a track for the light behind "My Vibe" and for the player bar:
// the hues come from its cover, how strong and how fast from its vibe.

/** What a vibe does; `hues` (degrees of OKLCH) are for covers without colours. */
const VIBES = {
  energetic: { hues: [28, 5, 55], strength: 1.2, light: .02, pace: 1.5 },
  happy: { hues: [352, 62, 312], strength: 1.1, light: .05, pace: 1.25 },
  love: { hues: [12, 330, 38], strength: 1, light: .02, pace: .9 },
  calm: { hues: [210, 265, 168], strength: .8, light: .03, pace: .65 },
  sad: { hues: [268, 300, 232], strength: .65, light: -.07, pace: .55 },
};
const USUAL = { hues: [290, 348, 262], strength: 1, light: 0, pace: 1 };

/** Words of titles that tell the vibe; a star stands for any ending. */
const WORDS = {
  sad: 'sad cry* tears lonely alone broken goodbye hurt* груст* печал* тоск* одинок* плач* слез* слёз* боль больно прощай осень дожд* сум сумн* самотн* сльоз* біль боляче осінь дощ*',
  love: 'love* heart* kiss* baby любов* любл* люби любим* серд* серц* поцел* целу* нежн* кохан* кохаю поціл* ніжн*',
  calm: 'calm chill* sleep* dream* ocean sea sky star* moon* slowed lofi acoustic ноч* сон сны спокой* тих* море океан небо небеса звезд* звёзд* лун* облак* ніч* спок* зор* зір* місяц* хмар* мрі*',
  happy: 'happy party danc* summer sun sunny smile счаст* весел* лето летн* солн* танц* улыб* радост* праздник* щаст* літо сонц* усміш* радіст* свято вечірк*',
  energetic: 'remix phonk rave drill trap fire power fight turbo speed gang boss money war огонь пожар* сила бой кров* войн* скорост* улиц* ремикс вогонь пожеж* війн* вулиц* ремікс',
};
const PATTERNS = Object.entries(WORDS).map(([vibe, words]) => {
  const endings = words.split(' ').map(word => (word.endsWith('*') ? word.slice(0, -1) : `${word}(?!\\p{L})`));
  return [vibe, new RegExp(`(?:^|[^\\p{L}])(?:${endings.join('|')})`, 'iu')];
});

/** The vibe that the title tells, without the artist before the dash. */
function vibeOf(title) {
  const song = title.replace(/^.{2,80}?\s[-–—|]\s/u, '');
  return PATTERNS.find(([, pattern]) => pattern.test(song))?.[0];
}

const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const turn = hue => ((hue % 360) + 360) % 360;
/** The shorter way from one hue to another, -180 to 180. */
const between = (from, to) => turn(to - from + 180) - 180;

// OKLab by Björn Ottosson (public domain): equal steps look equal to the eye.
function toLch(red, green, blue) {
  const [r, g, b] = [red, green, blue].map(value => (value / 255) ** 2.2);
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
  const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
  const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s;
  const yellow = .0259040371 * l + .7827717662 * m - .808675766 * s;
  return [.2104542553 * l + .793617785 * m - .0040720468 * s, Math.hypot(a, yellow), turn(Math.atan2(yellow, a) * 180 / Math.PI)];
}

/** On a dark page yellow turns into olive, so it becomes gold, or green when it is nearer to that. */
const isOlive = hue => turn(hue) > 84 && turn(hue) < 132;
const withoutOlive = hue => (isOlive(hue) ? (hue < 108 ? 84 : 132) : hue);

/** The nearest colour a screen can show. */
function toHex(light, chroma, hue) {
  const a = chroma * Math.cos(hue * Math.PI / 180), b = chroma * Math.sin(hue * Math.PI / 180);
  const l = (light + .3963377774 * a + .2158037573 * b) ** 3;
  const m = (light - .1055613458 * a - .0638541728 * b) ** 3;
  const s = (light - .0894841775 * a - 1.291485548 * b) ** 3;
  const parts = [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.707614701 * s];
  if (chroma > .01 && parts.some(part => part < -.002 || part > 1.002)) return toHex(light, chroma - .006, hue);
  return `#${parts.map(part => Math.round(clamp(part) ** (1 / 2.2) * 255).toString(16).padStart(2, '0')).join('')}`;
}

const BIN = 10;

/** Up to three hues of a cover with their strength (`chroma`), the most visible first, and how light the cover is. */
function readCover(pixels) {
  const weights = new Array(360 / BIN).fill(0), chromas = new Array(360 / BIN).fill(0);
  const count = pixels.length / 4;
  let light = 0, total = 0;
  for (let at = 0; at < pixels.length; at += 4) {
    const [l, c, h] = toLch(pixels[at], pixels[at + 1], pixels[at + 2]);
    light += l / count;
    // Black, white and grey have no hue. By skin alone every portrait would be orange.
    const weight = clamp(c - .012, 0, .12) * clamp((l - .08) / .15) * (h > 25 && h < 80 && c < .13 ? .25 : 1) / count;
    const bin = Math.floor(h / BIN) % weights.length;
    weights[bin] += weight;
    chromas[bin] += weight * c;
    total += weight;
  }
  const near = (list, bin, share = [.3, .75, 1, .75, .3]) => share.reduce((sum, part, at) => sum + part * list.at((bin + at - 2) % list.length), 0);
  const peaks = weights.map((_, bin) => {
    const weight = near(weights, bin);
    return { weight, hue: turn((bin + .5 + (weight && near(weights, bin, [-.6, -.75, 0, .75, .6]) / weight)) * BIN), chroma: weight && near(chromas, bin) / weight };
  }).sort((one, other) => other.weight - one.weight);
  const [{ weight: strongest }] = peaks;
  // A few coloured lights in the dark count when they agree, the beige of old paper does not.
  if (strongest < (strongest > total / 2 ? .0009 : .0025)) return { hues: [], light };
  const found = [];
  for (const peak of peaks) {
    if (peak.weight < .12 * strongest || found.length === 3) break;
    if (found.every(({ hue }) => Math.abs(between(hue, peak.hue)) > 28)) found.push(peak);
  }
  return { hues: found, light };
}

/** A number from -1 to 1 that stays the same for a track. */
function numberOf(id) {
  let hash = 7;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) % 100_003;
  return hash % 201 / 100 - 1;
}

/**
 * The three colours of the light and its pace, 1 as usual. `mood`: the one
 * chosen for My Vibe. `pixels`: RGBA of the cover, or null when there is none.
 */
export function lookOf({ id, title = '', mood = null, pixels = null }) {
  const known = VIBES[mood] ?? VIBES[vibeOf(title)];
  const vibe = known ?? USUAL;
  const cover = pixels && readCover(pixels);
  const own = numberOf(id);
  let hues = vibe.hues.map(hue => ({ hue: hue + own * (known ? 14 : 75), chroma: .1 }));
  if (cover?.hues.length) {
    // Hues that the cover lacks lie beside its own, or between two that are far apart.
    const [first, second, third] = cover.hues.map(({ hue, chroma }) => ({ hue: withoutOlive(hue), chroma }));
    const way = second ? between(first.hue, second.hue) : 0;
    const side = Math.sign(way || (known ? between(first.hue, vibe.hues[0]) : own)) || 1;
    const beside = (one, step) => ({ ...one, hue: one.hue + (isOlive(one.hue + step) ? -2 * step : step) });
    const last = Math.abs(way) > 75 ? 32 * side : -28 * side;
    hues = [first, second ?? beside(first, 34 * side), third ?? (second && isOlive(first.hue + last) ? beside(second, 28 * side) : beside(first, last))];
  }
  const light = .68 + vibe.light + (cover ? clamp((cover.light - .5) * .12, -.04, .04) : 0);
  // Yellow and green are bright by nature, blue and violet deep.
  const colourOf = ({ hue, chroma }) => toHex(light + .08 * Math.cos((hue - 115) * Math.PI / 180), Math.max(.1, clamp(.1 + .6 * chroma, .12, .21) * vibe.strength), turn(hue));
  return { colours: hues.map(colourOf), pace: vibe.pace };
}

/** The pixels of a small cover, without the black bars above and below. */
async function loadPixels(id) {
  const image = document.createElement('img');
  image.crossOrigin = 'anonymous'; // Without it the pixels cannot be read.
  image.referrerPolicy = 'no-referrer';
  image.src = `https://i.ytimg.com/vi/${id}/default.jpg`;
  await image.decode();
  const { naturalWidth: width, naturalHeight: height } = image;
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, height / 8, width, height * .75, 0, 0, 40, 22);
  return context.getImageData(0, 0, 40, 22).data;
}

const looks = new Map();

/** The look of a track with its real cover. A cover that does not load counts as one without colours. */
export function trackLook({ id, title, mood }) {
  const key = `${id}|${mood ?? ''}`;
  if (!looks.has(key)) looks.set(key, loadPixels(id).catch(() => null).then(pixels => lookOf({ id, title, mood, pixels })));
  return looks.get(key);
}

/** Gives an element of the page the colours of a look, or takes them back. */
export function dress({ style }, look) {
  ['--wave-a', '--wave-b', '--wave-c', '--wave-pace'].forEach((name, at) => {
    if (look) style.setProperty(name, [...look.colours, look.pace][at]);
    else style.removeProperty(name);
  });
}

import { SONGS } from './song-moods.js';
import { artistKeys, memo, nameKey, songName, splitNames, wordsAlone } from './songs.js';

/**
 * The mood of a song on two scales from -1 to 1: `drive` from calm to energetic
 * and `joy` from sad to happy. YouTube does not tell it. A list written by hand
 * has the well-known songs; for the others the known songs of the same artist,
 * those in the same lists of similar tracks and some Spanish words speak. Pure.
 */

const SCALE_OF = { energetic: { drive: 1 }, calm: { drive: -1 }, happy: { joy: 1 }, sad: { joy: -1 } };

/** The mood an activity asks for, because few titles or tags name an activity. */
export const MOOD_OF = { wake: 'happy', road: 'energetic', work: 'calm', workout: 'energetic', sleep: 'calm' };

/** How well a song goes with an activity alone, when no mood is chosen next to it. */
const FIT_FOR = {
  wake: ({ drive, joy }) => joy - 0.2 * Math.abs(drive), // A gentle start.
  road: ({ drive, joy }) => (drive + joy) / 2, // Lively, and never sad.
  work: ({ drive, joy }) => 0.2 * joy - 0.8 * drive, // Sad songs come last.
  workout: ({ drive, joy }) => 0.9 * drive + 0.1 * joy,
  sleep: ({ drive }) => -drive,
};

/** A song with this fit (see moodFit) has the mood. */
export const FITS = 0.4;
/** A new song is in no list yet: its singer and its title have to do, and they never speak that loud. From this fit on two of three have the mood. */
export const LIKELY = 0.25;

/** So much speaks for no mood at all before anything is known: of an artist, of a list of similar tracks, of a song. */
const DOUBT = { artist: 2, list: 1, song: 0.5 };
/** What a neighbour says next to what the artist says. */
const HEARSAY = 0.5;

/**
 * Words of a Spanish title, for the new songs that are in no list yet. Of the
 * known Spanish songs one in eleven has a word of the first kind, and 88 % of
 * those are sad; of the few with one of the second kind 83 % are lively and
 * 85 % happy. In other languages titles tell much less.
 */
const word = (...stems) => new RegExp(`(?<!\\p{L})(?:${stems.join('|')})(?!\\p{L})`, 'iu');
const TITLE_SAYS = [
  [word('tristes?', 'tristeza', 'llor\\p{L}*', 'l[aá]grimas?', 'soledad', 'adi[oó]s', 'despedida', 'dol(?:or|er|i[oóed])\\p{L}*', 'duel[ea]\\p{L}*', 'olvid\\p{L}*', 'extra[nñ]\\p{L}*', 'perd\\p{L}+', 'pierd\\p{L}*',
    'rot[oa]s?', 'vac[ií][oa]s?', 'nunca', '[uú]ltim[oa]s?', 'recuerd\\p{L}*', 'falt(?:as?|[oó]|ar)', 'mentiras?', 'v(?:uel|ol)v[aeiíé]\\p{L}*', 'ausencia', 'mor(?:ir\\p{L}*|[ií])', 'muer(?:[eo]s?|t\\p{L}*)', 'herid[ao]s?', 'cicatri\\p{L}*',
    'sin (?:ti|m[ií])', '(?:te|se|me) (?:vas?|voy|fu[ei]\\p{L}*)', 'ojal[aá]'), { drive: -0.3, joy: -0.8 }],
  [word('bail(?!ey)\\p{L}+', 'fiestas?', 'perre\\p{L}*', 'rumb(?:a|ea|er|it)\\p{L}*', 'mambo', 'salsa', 'cumbi\\p{L}*', 'merengue', 'guaracha', 'dembow', 'rkt', 'turreo', 'conga', 'parranda', 'pachanga', 'sabros\\p{L}*', 'carnaval', 'loca',
    'locura', 'vacil\\p{L}*'), { drive: 0.8, joy: 0.8 }],
];
/** What a title says next to what the artist says. */
const TITLE_WEIGHT = 0.7;
const titleSays = memo(words => TITLE_SAYS.filter(([said]) => said.test(words)).map(([, mood]) => [TITLE_WEIGHT, mood]));

const SLOWED = /slowed|reverb|ac[ouú]+stic|акуст|(?<!\p{L})piano(?!\p{L})|lo-?fi/iu;
const DRIVEN = /sped[\s-]*up|speed[\s-]*up|nightcore|bass\s*boost|remix|ремикс|ремікс|mash-?up|мэшап|мешап/iu;
/** Genres that are never calm, not even slowed. */
const HARD = /phonk|фонк|hardstyle/iu;
const VERSION_SHIFT = 0.6;

/** The average of `[weight, { drive, joy }]`, drawn towards zero by `doubt`. */
function average(parts, doubt) {
  const all = parts.reduce((sum, [weight]) => sum + weight, doubt);
  const on = scale => parts.reduce((sum, [weight, mood]) => sum + weight * mood[scale], 0) / all;
  return { drive: on('drive'), joy: on('joy') };
}

const SIGNS = { '-': -1, 0: 0, '+': 1 };

/** The songs of a line of the list with their moods, and the mood they have on average. */
function readLine(line) {
  const songs = new Map(line.split(' / ').flatMap(group => {
    const mood = { drive: SIGNS[group[0]], joy: SIGNS[group[1]] };
    return group.slice(3).split('; ').map(title => [songName({ title: `Artist - ${title}` }), mood]);
  }));
  return { songs, mood: average([...songs.values()].map(mood => [1, mood]), DOUBT.artist) };
}

let lines;
const artists = new Map();

/** What the list has of an artist, or null. A line is read when the first track of its artist comes. */
function knownOf(artist) {
  lines ??= new Map(Object.entries(SONGS).flatMap(([names, line]) => splitNames(names).map(name => [nameKey(name), line])));
  if (!artists.has(artist)) artists.set(artist, lines.has(artist) ? readLine(lines.get(artist)) : null);
  return artists.get(artist);
}

/** How the known songs of an artist sound on average, or null. */
export const usualMood = name => knownOf(nameKey(name))?.mood ?? null;

function knownMood(track) {
  for (const artist of artistKeys(track)) {
    const mood = knownOf(artist)?.songs.get(songName(track));
    if (mood) return mood;
  }
  return null;
}

/** A slowed version is calmer than the song, also a slowed remix; other remixes are livelier. */
function ofVersion(mood, title) {
  const plain = title.normalize('NFKC');
  if (HARD.test(plain)) mood = { drive: Math.max(VERSION_SHIFT, mood?.drive ?? 0), joy: mood?.joy ?? 0 };
  const shift = SLOWED.test(plain) ? -VERSION_SHIFT : DRIVEN.test(plain) ? VERSION_SHIFT : 0;
  if (!shift) return mood;
  return { drive: Math.min(1, Math.max(-1, (mood?.drive ?? 0) + shift)), joy: mood?.joy ?? 0 };
}

/**
 * Returns a function that tells the mood of a track, or null when nothing is
 * known about it.
 * tracks: whatever may be in the lists of `near`; near: see describeTrack in lib/listening.js
 */
export function moodReader(tracks, near) {
  const heard = new Map();
  for (const track of new Map([...tracks].map(track => [track.videoId, track])).values()) {
    const mood = near.has(track.videoId) ? knownMood(track) : null;
    if (mood) for (const [list, weight] of near.get(track.videoId)) heard.set(list, [...heard.get(list) ?? [], [weight, mood]]);
  }
  const ofLists = new Map([...heard].map(([list, parts]) => [list, average(parts, DOUBT.list)]));
  const guess = track => {
    const artist = knownOf(artistKeys(track)[0]);
    const parts = [
      ...(artist ? [[1, artist.mood]] : []),
      ...titleSays(wordsAlone(track)),
      ...(near.get(track.videoId) ?? []).filter(([list]) => ofLists.has(list)).map(([list, weight]) => [HEARSAY * weight, ofLists.get(list)]),
    ];
    return parts.length ? average(parts, DOUBT.song) : null;
  };
  return track => ofVersion(knownMood(track) ?? guess(track), track.title ?? '');
}

/** How well a mood fits the wish, from -1 to 1, or null when it is not known. Mood and activity both have to fit, unless they contradict each other: then the mood counts. */
export function moodFit(song, { mood = null, activity = null }) {
  if (!song) return null;
  if (activity && !mood) return FIT_FOR[activity](song);
  const wished = { ...SCALE_OF[MOOD_OF[activity]], ...SCALE_OF[mood] };
  const fits = Object.entries(wished).map(([scale, way]) => way * song[scale]);
  // An angry song is not what "sad" means, and one to dance to even less.
  if (wished.joy === -1 && !wished.drive) fits.push(1 - 1.5 * song.drive);
  return Math.min(...fits);
}

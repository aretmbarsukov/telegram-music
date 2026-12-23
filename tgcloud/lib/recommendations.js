import { RECOMMENDATIONS_REGION } from './config.js';
import { artistNames, nameKey, scriptOf, versionOf } from './songs.js';

/**
 * The taste behind "My Vibe": what the listener's likes, playlists, plays,
 * skips and dislikes say about artists, languages and versions of songs, and
 * the searches to fall back on. A seed has a user-independent `sourceKey`, so
 * its results are shared across users.
 *
 * Pure (no database, no network): lib/my-vibe.js loads the data and
 * lib/wave.js picks what plays next.
 */

const LIKE_WEIGHT = 2;
const PLAYLIST_WEIGHT = 1;
const REPLAY_WEIGHT = 0.5;
const FINISH_WEIGHT = 0.5;
const SKIP_WEIGHT = -0.5;
const DISLIKE_WEIGHT = -3;
/** An old like still counts, but half of its weight fades with this half-life. */
const HALF_LIFE_DAYS = 180;
const FEATURED_SHARE = 0.6;

/** How much a track says about the taste: above 0 for loved ones, below 0 for skipped and disliked ones. */
export function trackWeight(track) {
  if (track.disliked) return DISLIKE_WEIGHT;
  const saved = (track.liked ? LIKE_WEIGHT : 0) + (track.inPlaylist ? PLAYLIST_WEIGHT : 0);
  const replays = Math.max(0, (track.plays ?? 0) - (track.skips ?? 0) - 1);
  return saved * (0.5 + 0.5 * 2 ** (-(track.ageDays ?? 0) / HALF_LIFE_DAYS))
    + REPLAY_WEIGHT * Math.min(6, Math.log2(1 + replays))
    + FINISH_WEIGHT * Math.min(4, track.finishes ?? 0) + SKIP_WEIGHT * Math.min(4, track.skips ?? 0);
}

export const isFamiliar = track => track.liked || track.inPlaylist || track.finishes >= 2 || (track.plays ?? 0) - (track.skips ?? 0) >= 4;

/**
 * Every artist on a scale from -1 (avoid) to 1 (the favourite). The scale is
 * logarithmic: one artist with fifty tracks must not hide the others.
 */
function affinity(artists) {
  const top = Math.max(1, ...artists.map(artist => artist.weight));
  return new Map(artists.map(({ key, weight }) => [key, weight > 0 ? Math.log1p(weight) / Math.log1p(top) : Math.max(-1, weight / 3)]));
}

/** Shares (0 to 1) of the values among the tracks. */
function shares(values) {
  const result = {};
  for (const value of values) result[value] = (result[value] ?? 0) + 1 / values.length;
  return result;
}

/** Share of every language. Titles in plain Cyrillic are split like the clear ones; "MACAN - Jet" counts as the language MACAN sings in. */
function languageShares(tracks) {
  const byArtist = new Map();
  const scripts = tracks.map(scriptOf);
  tracks.forEach((track, index) => {
    if (scripts[index] === 'latin') return;
    for (const artist of artistNames(track).map(nameKey)) byArtist.set(artist, byArtist.get(artist) === 'ru' ? 'ru' : scripts[index]);
  });
  const found = shares(tracks.map((track, index) => (scripts[index] === 'latin'
    ? artistNames(track).map(name => byArtist.get(nameKey(name))).find(Boolean) ?? 'latin'
    : scripts[index])));
  const { uk = 0, ru = 0, cyrillic = 0, latin = 0, other = 0 } = found;
  const clear = uk + ru;
  return { uk: uk + (clear ? cyrillic * uk / clear : cyrillic), ru: ru + (clear ? cyrillic * ru / clear : cyrillic), cyrillic: uk + ru + cyrillic, latin, other };
}

/** `tracks`: one entry per video, see loadTasteTracks in lib/my-vibe.js. */
export function buildPreferenceProfile(tracks) {
  const artists = new Map();
  const dislikes = new Map();
  const loved = tracks.filter(track => track.title && trackWeight(track) > 0);

  for (const track of tracks) {
    if (!track.title) continue;
    const weight = trackWeight(track);
    artistNames(track).forEach((name, index) => {
      const key = nameKey(name);
      const artist = artists.get(key) ?? { key, label: name, weight: 0 };
      artist.weight += weight * (index ? FEATURED_SHARE : 1);
      artists.set(key, artist);
      if (track.disliked && !index) dislikes.set(key, (dislikes.get(key) ?? 0) + 1);
    });
  }

  const all = [...artists.values()];
  return {
    /** The liked artists, the favourite first. */
    artists: all.filter(artist => artist.weight > 0).sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key)),
    artistAffinity: affinity(all),
    versions: shares(loved.map(track => versionOf(track.title) ?? 'original')),
    // A few tracks say nothing about the languages someone listens to.
    languages: loved.length >= 10 ? languageShares(loved) : null,
    // One dislike lowers an artist, two switch the artist off.
    blockedArtists: new Set([...dislikes].filter(([, count]) => count >= 2).map(([key]) => key)),
  };
}

export const isColdStart = profile => !profile.artists.length;

/** 'uk', 'ru' or 'en': the language to search in for this listener. */
export function searchLanguage({ languages }) {
  if (!languages || languages.latin >= Math.max(languages.uk, languages.ru)) return 'en';
  return languages.uk >= languages.ru ? 'uk' : 'ru';
}

export function trendingSeed(regionCode = RECOMMENDATIONS_REGION) {
  return { sourceKey: `trending:${regionCode}`, kind: 'trending', regionCode, weight: 0.5 };
}

export function artistSeed(name, weight = 1) {
  return { sourceKey: `artist:${nameKey(name)}`.slice(0, 200), kind: 'artist', query: name, weight };
}

/** Broad searches for when nothing personal is left, so My Vibe never runs dry. */
const CURATED_QUERIES = {
  uk: ['українські пісні', 'український реп', 'нова українська музика', 'український рок', 'українські хіти'],
  ru: ['русские песни', 'русский рэп', 'новинки русской музыки', 'русский рок', 'русские хиты'],
  en: ['pop hits', 'indie pop', 'hip hop hits', 'dance hits', 'alternative rock', 'chill hits', 'r&b hits', 'electronic music', 'soul music', 'synthwave'],
};

/** The searches after the similar tracks: other favourite artists, then broad ones, then the chart. */
export function fallbackTiers(profile) {
  const trending = [trendingSeed()];
  const pairs = seeds => Array.from({ length: Math.ceil(seeds.length / 2) }, (_, index) => seeds.slice(index * 2, index * 2 + 2));
  const curated = pairs(CURATED_QUERIES[searchLanguage(profile)].map(query => ({ sourceKey: `curated:${query}`, kind: 'curated', query, weight: 0.4 })));
  if (isColdStart(profile)) return [trending, ...curated];
  const artists = profile.artists.slice(0, 12).map(artist => artistSeed(artist.label, 0.3 + 0.5 * profile.artistAffinity.get(artist.key)));
  return [...pairs(artists), ...curated, trending];
}

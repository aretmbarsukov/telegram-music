import { channelByArtist } from './artists.js';
import { RECOMMENDATIONS_REGION } from './config.js';
import { artistNames, cleanChannelName, nameKey, scriptOf, splitNames, versionOf } from './songs.js';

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
/** An artist the listener named, in the scale of the track weights. */
const CHOSEN_WEIGHT = 3;
/** An old like still counts, but half of its weight fades with this half-life. */
const HALF_LIFE_DAYS = 180;
const FEATURED_SHARE = 0.6;

/** How much a track says about the taste: above 0 for loved ones, below 0 for skipped and disliked ones. */
export function trackWeight(track) {
  if (track.disliked) return DISLIKE_WEIGHT;
  const saved = (track.liked ? LIKE_WEIGHT : 0) + (track.inPlaylist ? PLAYLIST_WEIGHT : 0);
  // Skipping a song one has saved means "not now", not "not mine".
  const skips = saved ? 0 : track.skips ?? 0;
  const replays = Math.max(0, (track.plays ?? 0) - (track.skips ?? 0) - 1);
  return saved * (0.5 + 0.5 * 2 ** (-(track.ageDays ?? 0) / HALF_LIFE_DAYS))
    + REPLAY_WEIGHT * Math.min(6, Math.log2(1 + replays))
    + FINISH_WEIGHT * Math.min(4, track.finishes ?? 0) + SKIP_WEIGHT * Math.min(4, skips);
}

/** An artist counts as known from this affinity on: a liked song or two heard to the end (see buildPreferenceProfile). */
export const KNOWN = 0.1;
/** A song with fewer views than this is one hardly anyone knows. */
export const RARE_VIEWS = 1_000_000;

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

/** "- Topic" channels have no lists of popular and latest videos. */
const hasLists = channel => Boolean(channel) && !/- topic$/i.test(channel);
const isNamedAfter = (channel, key) => splitNames(cleanChannelName(channel)).some(part => nameKey(part) === key);

/** The channel with most of an artist's loved songs: the artist's own one, or a label's with two of them. */
function homeChannel(key, channels) {
  const own = ({ name }) => isNamedAfter(name, key);
  return [...channels.values()].filter(channel => own(channel) || channel.count >= 2)
    .sort((a, b) => own(b) - own(a) || b.count - a.count)[0]?.id ?? null;
}

/** The own channel of an artist among the channels of some candidates, or null. */
export const findChannel = (artist, candidates) =>
  candidates.find(({ artist: channel, channelId }) => channelId && hasLists(channel) && isNamedAfter(channel, artist.key))?.channelId ?? null;

/**
 * tracks: one entry per video, see loadTasteTracks in lib/listener.js
 * chosen: the artists the listener named, see describeArtists in lib/artists.js
 * locale: the language of the listener's Telegram, for when the tracks do not tell
 */
export function buildPreferenceProfile(tracks, { chosen = [], locale = null } = {}) {
  const artists = new Map();
  const channels = new Map();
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
      if (weight > 0 && track.channelId && hasLists(track.channel)) {
        const ofArtist = channels.get(key) ?? channels.set(key, new Map()).get(key);
        const channel = ofArtist.get(track.channelId) ?? ofArtist.set(track.channelId, { id: track.channelId, name: track.channel, count: 0 }).get(track.channelId);
        channel.count++;
      }
      if (track.disliked && !index) dislikes.set(key, (dislikes.get(key) ?? 0) + 1);
    });
  }

  for (const { name, channelId } of chosen) {
    for (const part of splitNames(name)) {
      const key = nameKey(part);
      const artist = artists.get(key) ?? { key, label: part, weight: 0 };
      artists.set(key, { ...artist, weight: Math.max(0, artist.weight) + CHOSEN_WEIGHT, channelId });
    }
  }

  const isNew = loved.length < 10;
  const viewed = loved.filter(track => track.views);
  const all = [...artists.values()].map(artist => ({ ...artist, channelId: artist.channelId ?? channelByArtist.get(artist.key) ?? homeChannel(artist.key, channels.get(artist.key) ?? new Map()) }));
  const languages = loved.length >= 3 ? languageShares(loved) : null;
  const spoken = mainLanguage(languages) ?? mostOf(chosen.map(artist => artist.language).filter(Boolean)) ?? spokenLanguage(locale);
  return {
    /** The liked artists, the favourite first. */
    artists: all.filter(artist => artist.weight > 0).sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key)),
    artistAffinity: affinity(all),
    versions: shares(loved.map(track => versionOf(track.title) ?? 'original')),
    /** The share of songs hardly anyone knows, or null when too little is known. */
    rare: viewed.length < 10 ? null : viewed.filter(track => track.views < RARE_VIEWS).length / viewed.length,
    // A few tracks tell the main language, but not how much of the others is welcome.
    languages: isNew ? ASSUMED_LANGUAGES[spoken] : languages,
    spoken,
    // The named artists lead the stream until the listener has some loved tracks.
    leading: new Set(isNew ? chosen.flatMap(({ name }) => splitNames(name).map(nameKey)) : []),
    // One dislike lowers an artist, two switch the artist off.
    blockedArtists: new Set([...dislikes].filter(([, count]) => count >= 2).map(([key]) => key)),
  };
}

export const isColdStart = profile => !profile.artists.length;

/** The language to search in for someone whose Telegram speaks `locale`. */
export const spokenLanguage = locale => ({ uk: 'uk', ru: 'ru', be: 'ru', kk: 'ru', es: 'es' })[locale?.slice(0, 2)] ?? 'en';

/** Shares of the languages for someone new, by the main one: a mild preference. */
const ASSUMED_LANGUAGES = {
  uk: { uk: 1, cyrillic: 1, ru: 0.2, latin: 0.2, other: 0 },
  ru: { ru: 1, cyrillic: 1, uk: 0.2, latin: 0.2, other: 0 },
  en: { latin: 1, uk: 0.1, ru: 0.1, cyrillic: 0.1, other: 0 },
  es: { latin: 1, uk: 0.1, ru: 0.1, cyrillic: 0.1, other: 0 },
};

function mainLanguage(languages) {
  if (!languages) return null;
  if (languages.latin >= Math.max(languages.uk, languages.ru)) return 'en';
  return languages.uk >= languages.ru ? 'uk' : 'ru';
}

function mostOf(values) {
  const counts = shares(values);
  return Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
}

/** 'uk', 'ru', 'es' or 'en': the language to search in for this listener, or for the one chosen in the settings. */
export function searchLanguage({ spoken }, chosen = null) {
  if (!chosen) return spoken ?? 'en';
  return ['uk', 'ru', 'es'].includes(chosen) ? chosen : 'en';
}

/** The countries whose music charts a language has. */
const CHARTS = { uk: [RECOMMENDATIONS_REGION], ru: [RECOMMENDATIONS_REGION], en: ['US'], es: ['ES', 'MX', 'AR', 'CO'] };

/** The music charts of the listener's part of the world, or of the chosen language. */
export function chartSeeds(profile, chosen = null) {
  const language = searchLanguage(profile, chosen);
  return CHARTS[language].map((regionCode, index) => ({
    sourceKey: `trending:${regionCode}`, kind: 'trending', regionCode, weight: index ? 0.35 : 0.5, ...(language === 'es' ? { language } : {}),
  }));
}

export function artistSeed(name, weight = 1) {
  return { sourceKey: `artist:${nameKey(name)}`.slice(0, 200), kind: 'artist', query: name, weight };
}

/** The most viewed songs of an artist's channel: 2 quota units against 101 for a search. */
export const popularSeed = ({ channelId }, weight = 1) => ({ sourceKey: `popular:${channelId}`, kind: 'popular', channelId, weight });
/** The latest ones, so the new songs of the favourite artists come by themselves. */
export const latestSeed = ({ channelId }) => ({ sourceKey: `latest:${channelId}`, kind: 'latest', channelId, weight: 1 });

/** Broad searches for when nothing personal is left, so My Vibe never runs dry. */
const CURATED_QUERIES = {
  uk: ['українські пісні', 'український реп', 'нова українська музика', 'український рок', 'українські хіти'],
  ru: ['русские песни', 'русский рэп', 'новинки русской музыки', 'русский рок', 'русские хиты'],
  es: ['canciones en español', 'reggaetón nuevo', 'pop en español', 'éxitos latinos', 'rap en español', 'rock en español'],
  en: ['pop hits', 'indie pop', 'hip hop hits', 'dance hits', 'alternative rock', 'chill hits', 'r&b hits', 'electronic music', 'soul music', 'synthwave'],
};

/**
 * What comes after the similar tracks: songs of the favourite artists, unless a
 * language was chosen that they hardly sing in, then broad searches in that
 * language, then the chart.
 */
export function fallbackTiers(profile, language = null) {
  const trending = chartSeeds(profile, language);
  const groups = (seeds, size = 2) => Array.from({ length: Math.ceil(seeds.length / size) }, (_, index) => seeds.slice(index * size, (index + 1) * size));
  const curated = groups(CURATED_QUERIES[searchLanguage(profile, language)].map(query => ({ sourceKey: `curated:${query}`, kind: 'curated', query, weight: 0.4 })));
  if (isColdStart(profile)) return [trending, ...curated];
  const weight = artist => 0.3 + 0.5 * profile.artistAffinity.get(artist.key);
  const artists = language && searchLanguage(profile, language) !== searchLanguage(profile) ? [] : profile.artists.slice(0, 12);
  const popular = artists.filter(artist => artist.channelId).map(artist => popularSeed(artist, weight(artist)));
  const searched = artists.filter(artist => !artist.channelId).map(artist => artistSeed(artist.label, weight(artist)));
  // Whoever named artists did not ask for the chart.
  return [...groups(popular, 6), ...groups(searched), ...curated, ...(profile.leading.size ? [] : [trending])];
}

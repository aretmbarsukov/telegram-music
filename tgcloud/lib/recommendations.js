import { RECOMMENDATIONS_REGION } from './config.js';

/**
 * The taste behind "My Vibe": a preference profile (artists, channels, title
 * keywords) built from likes, playlists, finished, skipped and disliked tracks,
 * and the ordered list of seeds to search YouTube for. A seed has a
 * user-independent `sourceKey`, so its results are shared across users.
 *
 * This file is pure (no database, no network); lib/my-vibe.js loads the data
 * and lib/wave.js picks what plays next.
 */

const LIKE_WEIGHT = 2;
const PLAYLIST_WEIGHT = 1;
const FINISH_WEIGHT = 0.5;
const SKIP_WEIGHT = -0.5;
const DISLIKE_WEIGHT = -3;
const MAX_SEEDS = 3;

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'official', 'video', 'music', 'feat', 'ft', 'featuring',
  'remix', 'lyrics', 'lyric', 'audio', 'from', 'your', 'you', 'mix', 'live', 'version', 'prod',
  'instrumental', 'edit', 'radio', 'song', 'full', 'album', 'new', 'best', 'topic', 'vevo',
  'clip', 'original', 'visualizer', 'remastered', 'remaster', 'slowed', 'reverb', 'sped',
  'пісня', 'музика', 'премьера', 'прем', 'єра', 'клип', 'кліп', 'для', 'как', 'это', 'что',
  'мой', 'моя', 'мої', 'моє', 'пісні', 'музики', 'текст', 'офіційний', 'официальный',
]);

export function normalizeText(value) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function titleKeywords(title, ignore = []) {
  const ignored = new Set(ignore.flatMap(value => normalizeText(value).split(' ')));
  return [...new Set(normalizeText(title)
    .split(' ')
    .filter(token => token.length >= 3 && !/^\d+$/.test(token) && !STOPWORDS.has(token) && !ignored.has(token)))];
}

function cleanChannelName(channel) {
  return channel
    .replace(/\s*-\s*topic$/i, '')
    .replace(/vevo$/i, '')
    .replace(/\s+(official|music|tv)$/i, '')
    .trim();
}

/**
 * The artist behind a track: the part before " - " in "Artist - Song" titles,
 * otherwise the channel name without "- Topic"/"VEVO" decorations.
 */
export function extractArtist(title, channel) {
  if (title) {
    const match = /^(.{2,80}?)\s+[-–—|]\s+.+$/u.exec(title.trim());
    if (match?.[1]) {
      const artist = match[1].replace(/\s+(feat\.?|ft\.?|featuring|x|&)\s.*$/iu, '').trim();
      if (normalizeText(artist).length >= 2) return artist;
    }
  }
  if (channel) {
    const cleaned = cleanChannelName(channel);
    if (normalizeText(cleaned).length >= 2) return cleaned;
  }
  return null;
}

export function trackWeight(track) {
  if (track.disliked) return DISLIKE_WEIGHT;
  return (track.liked ? LIKE_WEIGHT : 0) + (track.inPlaylist ? PLAYLIST_WEIGHT : 0)
    + FINISH_WEIGHT * Math.min(4, track.finishes ?? 0) + SKIP_WEIGHT * Math.min(4, track.skips ?? 0);
}

function addWeight(map, key, label, weight) {
  const current = map.get(key);
  if (current) current.weight += weight;
  else map.set(key, { key, label, weight });
}

/** Features the user likes, strongest first. */
function ranked(map) {
  return [...map.values()].filter(feature => feature.weight > 0).sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key));
}

/** Every feature on a scale from -1 (avoid) to 1 (the user's favourite). */
function affinity(map) {
  const top = Math.max(1, ...[...map.values()].map(feature => feature.weight));
  return new Map([...map.values()].map(feature => [feature.key, Math.max(-1, feature.weight / top)]));
}

export const artistKey = track => normalizeText(extractArtist(track.title, track.channel) ?? '');

/** `tracks`: one entry per video, see loadTasteTracks in lib/my-vibe.js. */
export function buildPreferenceProfile(tracks) {
  const artists = new Map();
  const channels = new Map();
  const keywords = new Map();
  const dislikes = new Map();

  for (const track of tracks) {
    const artist = extractArtist(track.title, track.channel);
    if (artist && track.disliked) dislikes.set(normalizeText(artist), (dislikes.get(normalizeText(artist)) ?? 0) + 1);
    const weight = trackWeight(track);
    if (!weight) continue;
    if (artist) addWeight(artists, normalizeText(artist), artist, weight);
    if (track.channelId) addWeight(channels, track.channelId, track.channel ? cleanChannelName(track.channel) : track.channelId, weight);
    if (track.title) {
      for (const token of titleKeywords(track.title, [artist ?? '', track.channel ?? ''])) addWeight(keywords, token, token, weight);
    }
  }

  return {
    artists: ranked(artists),
    channelIds: ranked(channels),
    keywords: ranked(keywords),
    artistAffinity: affinity(artists),
    channelAffinity: affinity(channels),
    keywordAffinity: affinity(keywords),
    // One dislike lowers an artist, two switch the artist off.
    blockedArtists: new Set([...dislikes].filter(([, count]) => count >= 2).map(([key]) => key)),
  };
}

export function trendingSeed(regionCode = RECOMMENDATIONS_REGION) {
  return { sourceKey: `trending:${regionCode}`, kind: 'trending', label: regionCode, query: '', regionCode, weight: 1 };
}

export function isColdStart(profile) {
  return !profile.artists.length && !profile.channelIds.length && !profile.keywords.length;
}

/**
 * Up to `maxSeeds` seeds: the strongest artists/channels first (a channel is
 * skipped when its name is an artist already chosen), then one keyword seed.
 */
export function deriveSeeds(profile, options = {}) {
  const maxSeeds = Math.max(1, options.maxSeeds ?? MAX_SEEDS);
  if (isColdStart(profile)) return [trendingSeed(options.regionCode)];

  const topArtistWeight = profile.artists[0]?.weight ?? 1;
  const topChannelWeight = profile.channelIds[0]?.weight ?? 1;
  const pool = [
    ...profile.artists.map(feature => ({ kind: 'artist', feature, weight: feature.weight / topArtistWeight, raw: feature.weight })),
    ...profile.channelIds.map(feature => ({ kind: 'channel', feature, weight: feature.weight / topChannelWeight, raw: feature.weight })),
  ].sort((a, b) => b.raw - a.raw || (a.kind === b.kind ? a.feature.key.localeCompare(b.feature.key) : a.kind === 'artist' ? -1 : 1));

  const seeds = [];
  const coveredNames = new Set();
  const primarySlots = profile.keywords.length >= 2 ? maxSeeds - 1 : maxSeeds;
  for (const entry of pool) {
    if (seeds.length >= primarySlots) break;
    const name = normalizeText(entry.feature.label);
    if (coveredNames.has(name)) continue;
    coveredNames.add(name);
    if (entry.kind === 'artist') {
      seeds.push({ sourceKey: `artist:${entry.feature.key}`.slice(0, 200), kind: 'artist', label: entry.feature.label, query: entry.feature.label, weight: entry.weight });
    } else {
      seeds.push({ sourceKey: `channel:${entry.feature.key}`.slice(0, 200), kind: 'channel', label: entry.feature.label, query: '', channelId: entry.feature.key, weight: entry.weight });
    }
  }

  const topKeywords = profile.keywords.slice(0, 2);
  if (seeds.length < maxSeeds && topKeywords.length >= 2) {
    const words = topKeywords.map(feature => feature.key).sort();
    const top = profile.keywords[0]?.weight ?? 1;
    seeds.push({
      sourceKey: `keywords:${words.join('+')}`.slice(0, 200),
      kind: 'keywords',
      label: words.join(' '),
      query: words.join(' '),
      weight: (topKeywords[1]?.weight ?? top) / top,
    });
  }
  return seeds.length ? seeds : [trendingSeed(options.regionCode)];
}

/**
 * Broad music queries used once every personal seed and the regional chart
 * are used up, so My Vibe never runs dry. Shared across users and cached.
 */
export const CURATED_QUERIES = [
  'українська музика', 'ukrainian pop', 'indie pop', 'chill hits', 'rock hits', 'hip hop hits',
  'electronic music', 'dance hits', 'lofi beats', 'acoustic covers', 'r&b hits', 'synthwave',
  'alternative rock', 'deep house', 'jazz', 'classical music', 'soul music', 'pop hits',
];

function curatedSeed(query) {
  return { sourceKey: `curated:${normalizeText(query)}`.slice(0, 200), kind: 'curated', label: query, query, weight: 0.5 };
}

/**
 * The whole, ordered list of seed tiers for endless paging. Tier 0 is
 * `deriveSeeds`; then the remaining artists/channels and keyword pairs in
 * groups of `tierSize`, then the regional chart, then curated genres.
 * Every tier is fetched only when paging reaches it.
 */
export function seedPlan(profile, options = {}) {
  const tierSize = Math.max(1, options.tierSize ?? MAX_SEEDS);
  const first = deriveSeeds(profile, options.regionCode ? { regionCode: options.regionCode } : {});
  const used = new Set(first.map(seed => seed.sourceKey));
  const coveredNames = new Set(first.filter(seed => seed.kind === 'artist' || seed.kind === 'channel').map(seed => normalizeText(seed.label)));
  const rest = [];

  const topArtist = profile.artists[0]?.weight ?? 1;
  const topChannel = profile.channelIds[0]?.weight ?? 1;
  const pool = [
    ...profile.artists.map(feature => ({ kind: 'artist', feature, weight: feature.weight / topArtist })),
    ...profile.channelIds.map(feature => ({ kind: 'channel', feature, weight: feature.weight / topChannel })),
  ].sort((a, b) => b.feature.weight - a.feature.weight || a.feature.key.localeCompare(b.feature.key)).slice(0, 40);
  for (const entry of pool) {
    const name = normalizeText(entry.feature.label);
    if (coveredNames.has(name)) continue;
    coveredNames.add(name);
    rest.push(entry.kind === 'artist'
      ? { sourceKey: `artist:${entry.feature.key}`.slice(0, 200), kind: 'artist', label: entry.feature.label, query: entry.feature.label, weight: entry.weight }
      : { sourceKey: `channel:${entry.feature.key}`.slice(0, 200), kind: 'channel', label: entry.feature.label, query: '', channelId: entry.feature.key, weight: entry.weight });
  }
  const topKeyword = profile.keywords[0]?.weight ?? 1;
  const keywords = profile.keywords.slice(0, 12);
  for (let index = 0; index < keywords.length; index += 2) {
    const pair = keywords.slice(index, index + 2);
    const words = pair.map(feature => feature.key).sort();
    rest.push({ sourceKey: `keywords:${words.join('+')}`.slice(0, 200), kind: 'keywords', label: words.join(' '), query: words.join(' '), weight: (pair[pair.length - 1]?.weight ?? topKeyword) / topKeyword });
  }
  // Mix artists and keywords so every tier has some variety.
  const unique = rest.filter(seed => !used.has(seed.sourceKey) && used.add(seed.sourceKey));
  const tiers = [first];
  for (let index = 0; index < unique.length; index += tierSize) tiers.push(unique.slice(index, index + tierSize));
  const trending = trendingSeed(options.regionCode);
  if (!used.has(trending.sourceKey)) tiers.push([trending]);
  const curated = CURATED_QUERIES.map(curatedSeed);
  for (let index = 0; index < curated.length; index += tierSize) tiers.push(curated.slice(index, index + tierSize));
  return tiers;
}

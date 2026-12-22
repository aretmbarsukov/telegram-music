import { RECOMMENDATIONS_REGION } from './config.js';

/**
 * "My Vibe" recommendation engine.
 *
 * 1. Build a preference profile from the user's liked tracks (weight 2.0) and
 *    the tracks in their playlists (weight 1.0).
 * 2. Derive a few seeds (top artist, top channel, top title keywords). Each
 *    seed has a user-independent `sourceKey`, so seeds are shared across users.
 * 3. Score, deduplicate and drop everything the user already has.
 *
 * This file is pure (no database, no network); lib/my-vibe.js loads the data.
 */

export const LIKE_WEIGHT = 2.0;
export const PLAYLIST_WEIGHT = 1.0;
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
  return (track.liked ? LIKE_WEIGHT : 0) + (track.inPlaylist ? PLAYLIST_WEIGHT : 0);
}

function addWeight(map, key, label, weight) {
  const current = map.get(key);
  if (current) current.weight += weight;
  else map.set(key, { key, label, weight });
}

function ranked(map) {
  return [...map.values()].sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key));
}

function affinity(features) {
  const top = features[0]?.weight ?? 0;
  return new Map(features.map(feature => [feature.key, top ? feature.weight / top : 0]));
}

/** Merges duplicates (the same video liked and in several playlists counts once per source). */
export function mergePreferenceTracks(tracks) {
  const byId = new Map();
  for (const track of tracks) {
    const current = byId.get(track.videoId);
    if (!current) {
      byId.set(track.videoId, { ...track });
      continue;
    }
    current.liked ||= track.liked;
    current.inPlaylist ||= track.inPlaylist;
    current.title ??= track.title;
    current.channel ??= track.channel;
    current.channelId ??= track.channelId;
  }
  return [...byId.values()];
}

export function buildPreferenceProfile(input) {
  const tracks = mergePreferenceTracks(input);
  const artists = new Map();
  const channels = new Map();
  const keywords = new Map();

  for (const track of tracks) {
    const weight = trackWeight(track);
    if (!weight) continue;
    const artist = extractArtist(track.title, track.channel);
    if (artist) addWeight(artists, normalizeText(artist), artist, weight);
    if (track.channelId) addWeight(channels, track.channelId, track.channel ? cleanChannelName(track.channel) : track.channelId, weight);
    if (track.title) {
      for (const token of titleKeywords(track.title, [artist ?? '', track.channel ?? ''])) addWeight(keywords, token, token, weight);
    }
  }

  const artistList = ranked(artists);
  const channelList = ranked(channels);
  const keywordList = ranked(keywords);
  return {
    artists: artistList,
    channelIds: channelList,
    keywords: keywordList,
    artistAffinity: affinity(artistList),
    channelAffinity: affinity(channelList),
    keywordAffinity: affinity(keywordList),
    excludedVideoIds: new Set(tracks.map(track => track.videoId)),
    likedCount: tracks.filter(track => track.liked).length,
    playlistTrackCount: tracks.filter(track => track.inPlaylist).length,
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

function reasonFor(seed, matchedArtist) {
  if (matchedArtist) return `Бо ти слухаєш ${matchedArtist}`;
  switch (seed?.kind) {
    case 'artist':
    case 'channel': return `Схоже на ${seed.label}`;
    case 'keywords': return 'Схоже на твій вайб';
    case 'trending': return 'Популярне зараз';
    case 'curated': return `Нове для тебе: ${seed.label}`;
    default: return 'Нова музика для тебе';
  }
}

/**
 * Scores the candidates of every seed: seed weight (decaying with the YouTube
 * position), plus artist, channel and keyword affinity. Candidates the user
 * already has are dropped and each video appears once.
 */
export function scoreRecommendations(candidates, seeds, profile) {
  const seedByKey = new Map(seeds.map(seed => [seed.sourceKey, seed]));
  const grouped = new Map();
  for (const candidate of candidates) {
    if (profile.excludedVideoIds.has(candidate.youtubeVideoId)) continue;
    if (!seedByKey.has(candidate.sourceKey)) continue;
    const list = grouped.get(candidate.youtubeVideoId) ?? [];
    if (!list.some(item => item.sourceKey === candidate.sourceKey)) list.push(candidate);
    grouped.set(candidate.youtubeVideoId, list);
  }

  const scored = [];
  for (const [videoId, sources] of grouped) {
    const best = sources[0];
    if (!best) continue;
    let score = 0;
    let strongest;
    let strongestScore = -1;
    for (const source of sources) {
      const seed = seedByKey.get(source.sourceKey);
      if (!seed) continue;
      const contribution = seed.weight * (1 - Math.min(source.position, 49) / 100);
      score += contribution;
      if (contribution > strongestScore) {
        strongestScore = contribution;
        strongest = seed;
      }
    }

    const artist = extractArtist(best.title, best.artist);
    const artistKey = artist ? normalizeText(artist) : '';
    const artistMatch = artistKey ? profile.artistAffinity.get(artistKey) ?? 0 : 0;
    const channelMatch = best.channelId ? profile.channelAffinity.get(best.channelId) ?? 0 : 0;
    let keywordMatch = 0;
    for (const token of titleKeywords(best.title, [artist ?? ''])) keywordMatch += profile.keywordAffinity.get(token) ?? 0;
    score += 1.5 * artistMatch + 1.0 * channelMatch + 0.5 * Math.min(3, keywordMatch);

    const matchedArtist = artistMatch > 0 ? profile.artists.find(feature => feature.key === artistKey)?.label ?? artist : null;
    scored.push({
      videoId,
      title: best.title,
      channel: best.artist,
      thumbnail: best.thumbnailUrl,
      duration: best.duration,
      availability: 'AVAILABLE',
      reason: reasonFor(strongest, matchedArtist),
      score: Math.round(score * 1000) / 1000,
      artistKey,
    });
  }

  scored.sort((a, b) => b.score - a.score || a.videoId.localeCompare(b.videoId));

  // Mild diversity: every further track by the same artist loses 15 %.
  const seen = new Map();
  const diversified = scored.map(item => {
    const count = item.artistKey ? seen.get(item.artistKey) ?? 0 : 0;
    if (item.artistKey) seen.set(item.artistKey, count + 1);
    return { ...item, adjusted: item.score * 0.85 ** count };
  });
  diversified.sort((a, b) => b.adjusted - a.adjusted || a.videoId.localeCompare(b.videoId));
  return diversified.map(({ artistKey: _artistKey, adjusted: _adjusted, ...item }) => item);
}

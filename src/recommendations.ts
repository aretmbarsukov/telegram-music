import type { PrismaClient } from './generated/prisma/client.js';
import { config } from './config.js';
import { isoDurationToSeconds } from './playlist-export.js';
import { getTrendingMusic, getVideos, searchVideos, YouTubeError } from './youtube.js';

/**
 * "My Vibe" recommendation engine.
 *
 * 1. Build a preference profile from the user's liked tracks (weight 2.0) and
 *    the tracks in their playlists (weight 1.0).
 * 2. Derive a few seeds (top artist, top channel, top title keywords). Each
 *    seed has a user-independent `sourceKey`, so seeds are shared across users.
 * 3. Serve each seed from `CachedRecommendation` while `expiresAt > now`; only
 *    seeds without a valid cache hit YouTube, in one batch.
 * 4. Score, deduplicate and drop everything the user already has.
 */

export const LIKE_WEIGHT = 2.0;
export const PLAYLIST_WEIGHT = 1.0;
export const MAX_PAGE_SIZE = 50;
const SEARCH_RESULTS_PER_SEED = 25;
const MAX_SEEDS = 3;
const MIN_TRACK_SECONDS = 60;
const MAX_TRACK_SECONDS = 15 * 60;

export interface PreferenceTrack {
  videoId: string;
  title: string | null;
  channel: string | null;
  channelId: string | null;
  liked: boolean;
  inPlaylist: boolean;
}

export interface WeightedFeature {
  key: string;
  label: string;
  weight: number;
}

export interface PreferenceProfile {
  artists: WeightedFeature[];
  channelIds: WeightedFeature[];
  keywords: WeightedFeature[];
  /** Normalized to 0..1 by the top weight of each feature kind. */
  artistAffinity: Map<string, number>;
  channelAffinity: Map<string, number>;
  keywordAffinity: Map<string, number>;
  excludedVideoIds: Set<string>;
  likedCount: number;
  playlistTrackCount: number;
}

export type SeedKind = 'artist' | 'channel' | 'keywords' | 'trending' | 'curated';

export interface RecommendationSeed {
  sourceKey: string;
  kind: SeedKind;
  label: string;
  query: string;
  channelId?: string;
  regionCode?: string;
  /** 0..1, the normalized weight of the feature behind the seed. */
  weight: number;
}

export interface RecommendationCandidate {
  sourceKey: string;
  youtubeVideoId: string;
  title: string;
  artist: string | null;
  channelId: string | null;
  thumbnailUrl: string | null;
  duration: string | null;
  position: number;
}

export interface RankedRecommendation {
  videoId: string;
  title: string;
  channel: string | null;
  thumbnail: string | null;
  duration: string | null;
  availability: 'AVAILABLE';
  reason: string;
  score: number;
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'official', 'video', 'music', 'feat', 'ft', 'featuring',
  'remix', 'lyrics', 'lyric', 'audio', 'from', 'your', 'you', 'mix', 'live', 'version', 'prod',
  'instrumental', 'edit', 'radio', 'song', 'full', 'album', 'new', 'best', 'topic', 'vevo',
  'clip', 'original', 'visualizer', 'remastered', 'remaster', 'slowed', 'reverb', 'sped',
  'пісня', 'музика', 'премьера', 'прем', 'єра', 'клип', 'кліп', 'для', 'как', 'это', 'что',
  'мой', 'моя', 'мої', 'моє', 'пісні', 'музики', 'текст', 'офіційний', 'официальный',
]);

export function normalizeText(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function titleKeywords(title: string, ignore: string[] = []): string[] {
  const ignored = new Set(ignore.flatMap(value => normalizeText(value).split(' ')));
  return [...new Set(normalizeText(title)
    .split(' ')
    .filter(token => token.length >= 3 && !/^\d+$/.test(token) && !STOPWORDS.has(token) && !ignored.has(token)))];
}

function cleanChannelName(channel: string): string {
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
export function extractArtist(title: string | null, channel: string | null): string | null {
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

export function trackWeight(track: Pick<PreferenceTrack, 'liked' | 'inPlaylist'>): number {
  return (track.liked ? LIKE_WEIGHT : 0) + (track.inPlaylist ? PLAYLIST_WEIGHT : 0);
}

function addWeight(map: Map<string, WeightedFeature>, key: string, label: string, weight: number): void {
  const current = map.get(key);
  if (current) current.weight += weight;
  else map.set(key, { key, label, weight });
}

function ranked(map: Map<string, WeightedFeature>): WeightedFeature[] {
  return [...map.values()].sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key));
}

function affinity(features: WeightedFeature[]): Map<string, number> {
  const top = features[0]?.weight ?? 0;
  return new Map(features.map(feature => [feature.key, top ? feature.weight / top : 0]));
}

/** Merges duplicates (the same video liked and in several playlists counts once per source). */
export function mergePreferenceTracks(tracks: PreferenceTrack[]): PreferenceTrack[] {
  const byId = new Map<string, PreferenceTrack>();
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

export function buildPreferenceProfile(input: PreferenceTrack[]): PreferenceProfile {
  const tracks = mergePreferenceTracks(input);
  const artists = new Map<string, WeightedFeature>();
  const channels = new Map<string, WeightedFeature>();
  const keywords = new Map<string, WeightedFeature>();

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

export function trendingSeed(regionCode = config.RECOMMENDATIONS_REGION): RecommendationSeed {
  return { sourceKey: `trending:${regionCode}`, kind: 'trending', label: regionCode, query: '', regionCode, weight: 1 };
}

export function isColdStart(profile: PreferenceProfile): boolean {
  return !profile.artists.length && !profile.channelIds.length && !profile.keywords.length;
}

/**
 * Up to `maxSeeds` seeds: the strongest artists/channels first (a channel is
 * skipped when its name is an artist already chosen), then one keyword seed.
 */
export function deriveSeeds(profile: PreferenceProfile, options: { maxSeeds?: number; regionCode?: string } = {}): RecommendationSeed[] {
  const maxSeeds = Math.max(1, options.maxSeeds ?? MAX_SEEDS);
  if (isColdStart(profile)) return [trendingSeed(options.regionCode)];

  const topArtistWeight = profile.artists[0]?.weight ?? 1;
  const topChannelWeight = profile.channelIds[0]?.weight ?? 1;
  const pool = [
    ...profile.artists.map(feature => ({ kind: 'artist' as const, feature, weight: feature.weight / topArtistWeight, raw: feature.weight })),
    ...profile.channelIds.map(feature => ({ kind: 'channel' as const, feature, weight: feature.weight / topChannelWeight, raw: feature.weight })),
  ].sort((a, b) => b.raw - a.raw || (a.kind === b.kind ? a.feature.key.localeCompare(b.feature.key) : a.kind === 'artist' ? -1 : 1));

  const seeds: RecommendationSeed[] = [];
  const coveredNames = new Set<string>();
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

function curatedSeed(query: string): RecommendationSeed {
  return { sourceKey: `curated:${normalizeText(query)}`.slice(0, 200), kind: 'curated', label: query, query, weight: 0.5 };
}

/**
 * The whole, ordered list of seed tiers for endless paging. Tier 0 is
 * `deriveSeeds`; then the remaining artists/channels and keyword pairs in
 * groups of `tierSize`, then the regional chart, then curated genres.
 * Every tier is fetched only when paging reaches it.
 */
export function seedPlan(profile: PreferenceProfile, options: { regionCode?: string; tierSize?: number } = {}): RecommendationSeed[][] {
  const tierSize = Math.max(1, options.tierSize ?? MAX_SEEDS);
  const first = deriveSeeds(profile, options.regionCode ? { regionCode: options.regionCode } : {});
  const used = new Set(first.map(seed => seed.sourceKey));
  const coveredNames = new Set(first.filter(seed => seed.kind === 'artist' || seed.kind === 'channel').map(seed => normalizeText(seed.label)));
  const rest: RecommendationSeed[] = [];

  const topArtist = profile.artists[0]?.weight ?? 1;
  const topChannel = profile.channelIds[0]?.weight ?? 1;
  const pool = [
    ...profile.artists.map(feature => ({ kind: 'artist' as const, feature, weight: feature.weight / topArtist })),
    ...profile.channelIds.map(feature => ({ kind: 'channel' as const, feature, weight: feature.weight / topChannel })),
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
  const tiers: RecommendationSeed[][] = [first];
  for (let index = 0; index < unique.length; index += tierSize) tiers.push(unique.slice(index, index + tierSize));
  const trending = trendingSeed(options.regionCode);
  if (!used.has(trending.sourceKey)) tiers.push([trending]);
  const curated = CURATED_QUERIES.map(curatedSeed);
  for (let index = 0; index < curated.length; index += tierSize) tiers.push(curated.slice(index, index + tierSize));
  return tiers;
}

function reasonFor(seed: RecommendationSeed | undefined, matchedArtist: string | null): string {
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
export function scoreRecommendations(candidates: RecommendationCandidate[], seeds: RecommendationSeed[], profile: PreferenceProfile): RankedRecommendation[] {
  const seedByKey = new Map(seeds.map(seed => [seed.sourceKey, seed]));
  const grouped = new Map<string, RecommendationCandidate[]>();
  for (const candidate of candidates) {
    if (profile.excludedVideoIds.has(candidate.youtubeVideoId)) continue;
    if (!seedByKey.has(candidate.sourceKey)) continue;
    const list = grouped.get(candidate.youtubeVideoId) ?? [];
    if (!list.some(item => item.sourceKey === candidate.sourceKey)) list.push(candidate);
    grouped.set(candidate.youtubeVideoId, list);
  }

  const scored: (RankedRecommendation & { artistKey: string })[] = [];
  for (const [videoId, sources] of grouped) {
    const best = sources[0];
    if (!best) continue;
    let score = 0;
    let strongest: RecommendationSeed | undefined;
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
  const seen = new Map<string, number>();
  const diversified = scored.map(item => {
    const count = item.artistKey ? seen.get(item.artistKey) ?? 0 : 0;
    if (item.artistKey) seen.set(item.artistKey, count + 1);
    return { ...item, adjusted: item.score * 0.85 ** count };
  });
  diversified.sort((a, b) => b.adjusted - a.adjusted || a.videoId.localeCompare(b.videoId));
  return diversified.map(({ artistKey: _artistKey, adjusted: _adjusted, ...item }) => item);
}

// ---------- YouTube fetching and the PostgreSQL cache ----------

interface VideoDetail {
  videoId: string;
  title: string;
  channel: string | null;
  channelId?: string | null;
  thumbnail: string | null;
  duration: string | null;
  embeddable?: boolean;
  privacyStatus?: string | null;
  liveBroadcastContent?: string | null;
}

export interface RecommendationYouTube {
  searchVideos: typeof searchVideos;
  getVideos: (ids: string[]) => Promise<VideoDetail[]>;
  getTrendingMusic: (regionCode: string, maxResults?: number) => Promise<VideoDetail[]>;
}

const defaultYouTube: RecommendationYouTube = { searchVideos, getVideos, getTrendingMusic };

export interface SeedLoadResult {
  candidates: RecommendationCandidate[];
  fetchedSeeds: string[];
  /** Seeds without valid cache that were not fetched (fetch budget used up). */
  skippedSeeds: string[];
  degraded: boolean;
  notice?: string;
}

function isPlayableDetail(detail: VideoDetail): boolean {
  if (detail.embeddable === false) return false;
  if (detail.privacyStatus && detail.privacyStatus !== 'public') return false;
  if (detail.liveBroadcastContent && detail.liveBroadcastContent !== 'none') return false;
  const seconds = isoDurationToSeconds(detail.duration);
  return seconds < 0 || (seconds >= MIN_TRACK_SECONDS && seconds <= MAX_TRACK_SECONDS);
}

function toCandidate(sourceKey: string, position: number, detail: VideoDetail): RecommendationCandidate {
  return {
    sourceKey,
    youtubeVideoId: detail.videoId,
    title: detail.title.slice(0, 300),
    artist: detail.channel?.slice(0, 200) ?? null,
    channelId: detail.channelId?.slice(0, 64) ?? null,
    thumbnailUrl: detail.thumbnail,
    duration: detail.duration?.slice(0, 32) ?? null,
    position,
  };
}

function quotaNotice(error: unknown): string {
  return error instanceof YouTubeError && (error.reason === 'daily_quota_budget_reached' || error.reason === 'quotaExceeded')
    ? 'Ліміт YouTube на сьогодні вичерпано, тож показуємо збережені рекомендації.'
    : 'YouTube зараз недоступний, тож показуємо збережені рекомендації.';
}

/** Missing-table errors (migration not applied yet) must not take the endpoint down. */
function isMissingTable(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'P2021');
}

/** One YouTube fetch per seed key at a time, even under concurrent requests. */
const inFlight = new Map<string, Promise<RecommendationCandidate[]>>();

async function fetchSeedsFromYouTube(seeds: RecommendationSeed[], youtube: RecommendationYouTube): Promise<Map<string, RecommendationCandidate[] | Error>> {
  const results = new Map<string, RecommendationCandidate[] | Error>();
  const trending = seeds.filter(seed => seed.kind === 'trending');
  const searches = seeds.filter(seed => seed.kind !== 'trending');

  // search.list cannot batch, so run the (few) searches in parallel and then
  // resolve every found video in as few videos.list calls as possible.
  const searchPages = await Promise.allSettled(searches.map(seed =>
    youtube.searchVideos(seed.query, SEARCH_RESULTS_PER_SEED, undefined, seed.channelId ? { channelId: seed.channelId } : {})));
  const idsBySeed = new Map<string, string[]>();
  searchPages.forEach((page, index) => {
    const seed = searches[index];
    if (!seed) return;
    if (page.status === 'rejected') {
      results.set(seed.sourceKey, page.reason instanceof Error ? page.reason : new Error(String(page.reason)));
      return;
    }
    idsBySeed.set(seed.sourceKey, [...new Set(page.value.items.flatMap(item => item.videoId ? [item.videoId] : []))]);
  });

  const allIds = [...new Set([...idsBySeed.values()].flat())];
  const details = new Map<string, VideoDetail>();
  let detailsError: Error | undefined;
  for (let offset = 0; offset < allIds.length; offset += 50) {
    try {
      for (const detail of await youtube.getVideos(allIds.slice(offset, offset + 50))) details.set(detail.videoId, detail);
    } catch (error) {
      detailsError = error instanceof Error ? error : new Error(String(error));
    }
  }
  for (const [sourceKey, ids] of idsBySeed) {
    if (detailsError && !ids.some(id => details.has(id))) {
      results.set(sourceKey, detailsError);
      continue;
    }
    const candidates: RecommendationCandidate[] = [];
    for (const id of ids) {
      const detail = details.get(id);
      if (detail && isPlayableDetail(detail)) candidates.push(toCandidate(sourceKey, candidates.length, detail));
    }
    results.set(sourceKey, candidates);
  }

  for (const seed of trending) {
    try {
      const chart = await youtube.getTrendingMusic(seed.regionCode ?? config.RECOMMENDATIONS_REGION, 50);
      const candidates: RecommendationCandidate[] = [];
      for (const detail of chart) if (isPlayableDetail(detail)) candidates.push(toCandidate(seed.sourceKey, candidates.length, detail));
      results.set(seed.sourceKey, candidates);
    } catch (error) {
      results.set(seed.sourceKey, error instanceof Error ? error : new Error(String(error)));
    }
  }
  return results;
}

/** Marks a seed that YouTube answered with nothing playable, so it is not searched again until the TTL ends. */
const EMPTY_MARKER_ID = '-';

async function storeSeedCandidates(db: PrismaClient, sourceKey: string, candidates: RecommendationCandidate[], expiresAt: Date): Promise<void> {
  const rows = candidates.length
    ? candidates
    : [{ sourceKey, youtubeVideoId: EMPTY_MARKER_ID, title: '', artist: null, channelId: null, thumbnailUrl: null, duration: null, position: -1 }];
  try {
    await db.$transaction([
      db.cachedRecommendation.deleteMany({ where: { sourceKey } }),
      db.cachedRecommendation.createMany({
        data: rows.map(candidate => ({ ...candidate, expiresAt })),
        skipDuplicates: true,
      }),
    ]);
  } catch (error) {
    if (!isMissingTable(error)) throw error;
  }
}

/**
 * Candidates for every seed. A seed with valid cached rows (`expiresAt > now`)
 * never reaches YouTube; the rest are fetched together and cached for the TTL.
 * If YouTube fails, expired rows for that seed are served instead.
 */
export async function loadSeedCandidates(
  db: PrismaClient,
  seeds: RecommendationSeed[],
  options: { now?: Date; ttlMs?: number; youtube?: RecommendationYouTube; allowFetch?: boolean } = {},
): Promise<SeedLoadResult> {
  const now = options.now ?? new Date();
  const ttlMs = options.ttlMs ?? config.RECOMMENDATIONS_CACHE_TTL_HOURS * 3_600_000;
  const youtube = options.youtube ?? defaultYouTube;
  const keys = seeds.map(seed => seed.sourceKey);

  let rows: (RecommendationCandidate & { expiresAt: Date })[] = [];
  try {
    rows = await db.cachedRecommendation.findMany({
      where: { sourceKey: { in: keys } },
      orderBy: [{ sourceKey: 'asc' }, { position: 'asc' }],
      select: { sourceKey: true, youtubeVideoId: true, title: true, artist: true, channelId: true, thumbnailUrl: true, duration: true, position: true, expiresAt: true },
    });
  } catch (error) {
    if (!isMissingTable(error)) throw error;
  }

  const fresh = new Map<string, RecommendationCandidate[]>();
  const expired = new Map<string, RecommendationCandidate[]>();
  for (const { expiresAt, ...row } of rows) {
    const target = expiresAt.getTime() > now.getTime() ? fresh : expired;
    const list = target.get(row.sourceKey) ?? [];
    if (row.youtubeVideoId !== EMPTY_MARKER_ID) list.push(row);
    target.set(row.sourceKey, list);
  }

  const candidates: RecommendationCandidate[] = [...fresh.values()].flat();
  const missing = seeds.filter(seed => !fresh.has(seed.sourceKey));
  const result: SeedLoadResult = { candidates, fetchedSeeds: [], degraded: false, skippedSeeds: [] };
  if (!missing.length) return result;
  if (options.allowFetch === false) {
    result.skippedSeeds = missing.map(seed => seed.sourceKey);
    for (const seed of missing) candidates.push(...(expired.get(seed.sourceKey) ?? []));
    return result;
  }

  // Join a fetch another request already started for the same seed.
  const joined: { seed: RecommendationSeed; promise: Promise<RecommendationCandidate[]> }[] = [];
  const toFetch: RecommendationSeed[] = [];
  for (const seed of missing) {
    const running = inFlight.get(seed.sourceKey);
    if (running) joined.push({ seed, promise: running });
    else toFetch.push(seed);
  }

  if (toFetch.length) {
    const batch = fetchSeedsFromYouTube(toFetch, youtube);
    const expiresAt = new Date(now.getTime() + ttlMs);
    for (const seed of toFetch) {
      const promise = batch.then(async map => {
        const value = map.get(seed.sourceKey);
        if (!value || value instanceof Error) throw value ?? new Error('Seed was not fetched');
        await storeSeedCandidates(db, seed.sourceKey, value, expiresAt);
        return value;
      });
      promise.catch(() => {}).finally(() => inFlight.delete(seed.sourceKey));
      inFlight.set(seed.sourceKey, promise);
      joined.push({ seed, promise });
    }
  }

  const settled = await Promise.allSettled(joined.map(entry => entry.promise));
  settled.forEach((outcome, index) => {
    const seed = joined[index]?.seed;
    if (!seed) return;
    if (outcome.status === 'fulfilled') {
      candidates.push(...outcome.value);
      result.fetchedSeeds.push(seed.sourceKey);
      return;
    }
    result.degraded = true;
    result.notice ??= quotaNotice(outcome.reason);
    candidates.push(...(expired.get(seed.sourceKey) ?? []));
  });
  return result;
}

// ---------- user preferences and the public entry point ----------

export async function loadPreferenceTracks(db: PrismaClient, userId: string): Promise<PreferenceTrack[]> {
  const [likes, items] = await Promise.all([
    db.favorite.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 1000, select: { track: { select: { youtubeVideoId: true } } } }),
    db.playlistItem.findMany({ where: { playlist: { userId } }, take: 5000, select: { customTitle: true, track: { select: { youtubeVideoId: true } } } }),
  ]);
  const ids = [...new Set([...likes.map(row => row.track.youtubeVideoId), ...items.map(row => row.track.youtubeVideoId)])];
  const metadata = ids.length
    ? await db.youTubeMetadata.findMany({ where: { videoId: { in: ids } }, select: { videoId: true, title: true, channelTitle: true, channelId: true, status: true } })
    : [];
  const byId = new Map(metadata.map(row => [row.videoId, row]));
  const describe = (videoId: string, fallbackTitle: string | null) => {
    const meta = byId.get(videoId);
    const usable = meta && meta.status !== 'UNAVAILABLE';
    return {
      videoId,
      title: (usable ? meta.title : null) ?? fallbackTitle,
      channel: usable ? meta.channelTitle : null,
      channelId: usable ? meta.channelId : null,
    };
  };
  return [
    ...likes.map(row => ({ ...describe(row.track.youtubeVideoId, null), liked: true, inPlaylist: false })),
    ...items.map(row => ({ ...describe(row.track.youtubeVideoId, row.customTitle), liked: false, inPlaylist: true })),
  ];
}

export interface MyVibePage {
  tracks: Omit<RankedRecommendation, 'score'>[];
  /** Always set while there is anything to play: My Vibe pages endlessly. */
  nextCursor: string | null;
  hasMore: boolean;
  /** Tracks ranked so far (grows as paging reaches new seed tiers). */
  total: number;
  /** True when every seed tier is used up and the page starts over from the top. */
  cycled: boolean;
  coldStart: boolean;
  degraded: boolean;
  notice?: string;
  seeds: { likes: number; playlistTracks: number; sources: string[] };
}

export function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset })).toString('base64url');
}

export function decodeCursor(cursor: string): number | null {
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { o?: unknown };
    return typeof value.o === 'number' && Number.isInteger(value.o) && value.o >= 0 && value.o <= 10_000_000 ? value.o : null;
  } catch {
    return null;
  }
}

/** At most this many seed tiers may hit YouTube in one request (quota guard). */
const FETCH_TIERS_PER_REQUEST = 2;

export async function getMyVibe(
  db: PrismaClient,
  userId: string | null,
  options: { limit?: number; offset?: number; now?: Date; youtube?: RecommendationYouTube; regionCode?: string } = {},
): Promise<MyVibePage> {
  const limit = Math.max(1, Math.min(MAX_PAGE_SIZE, options.limit ?? 20));
  const offset = Math.max(0, options.offset ?? 0);
  const loadOptions = { ...(options.now ? { now: options.now } : {}), ...(options.youtube ? { youtube: options.youtube } : {}) };
  const profile = buildPreferenceProfile(userId ? await loadPreferenceTracks(db, userId) : []);
  const tiers = seedPlan(profile, options.regionCode ? { regionCode: options.regionCode } : {});
  const coldStart = isColdStart(profile);
  const needed = offset + limit;

  // Rankings of consecutive tiers are concatenated, so earlier pages never
  // move when later tiers are added. A tier is only loaded once paging needs it.
  const ranking: Omit<RankedRecommendation, 'score'>[] = [];
  const seen = new Set<string>();
  const sources: string[] = [];
  let degraded = false;
  let notice: string | undefined;
  let fetchedTiers = 0;
  let incomplete = false;
  for (const tier of tiers) {
    if (ranking.length >= needed) {
      incomplete = true;
      break;
    }
    const loaded = await loadSeedCandidates(db, tier, { ...loadOptions, allowFetch: fetchedTiers < FETCH_TIERS_PER_REQUEST });
    if (loaded.fetchedSeeds.length) fetchedTiers++;
    if (loaded.skippedSeeds.length) incomplete = true;
    degraded ||= loaded.degraded;
    notice ??= loaded.notice;
    sources.push(...tier.map(seed => seed.sourceKey));
    for (const { score: _score, ...track } of scoreRecommendations(loaded.candidates, tier, profile)) {
      if (seen.has(track.videoId)) continue;
      seen.add(track.videoId);
      ranking.push(track);
    }
  }

  let tracks = ranking.slice(offset, offset + limit);
  let cycled = false;
  if (!tracks.length && !incomplete && ranking.length) {
    // Everything has been served: start again from the top.
    cycled = true;
    const start = offset % ranking.length;
    tracks = [...ranking.slice(start), ...ranking.slice(0, start)].slice(0, limit);
  }
  const hasMore = ranking.length > 0 || incomplete;
  const page: MyVibePage = {
    tracks,
    nextCursor: hasMore ? encodeCursor(offset + tracks.length) : null,
    hasMore,
    total: ranking.length,
    cycled,
    coldStart,
    degraded,
    seeds: { likes: profile.likedCount, playlistTracks: profile.playlistTrackCount, sources },
  };
  if (notice) page.notice = notice;
  else if (coldStart) page.notice = 'Постав ♥ кільком трекам або імпортуй плейлист, і вайб стане твоїм.';
  return page;
}

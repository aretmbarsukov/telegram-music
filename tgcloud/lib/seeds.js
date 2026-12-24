import { db, inArray } from 'sdk/db';
import { recommendationSeeds } from '../schema.js';
import { RECOMMENDATIONS_TTL_MS } from './config.js';
import { YouTubeError } from './errors.js';
import { artistNames, isLyricCopy } from './songs.js';
import { chunks, DAY } from './util.js';
import { getLatestIds, getPopularIds, getSimilarIds, getTrendingMusic, getVideos, hasSongTitle, isPlayable, looksLikeMusic, NON_MUSIC_TITLE, searchVideoIds } from './youtube.js';

/** The tracks behind the seeds of My Vibe: asked from YouTube, kept in `recommendation_seeds`. */

const TRACK_LENGTH = { minSeconds: 60, maxSeconds: 15 * 60 };
/**
 * The platform stops a run after 3 seconds. YouTube is asked in small waves,
 * each stored before the next, and no wave starts after this much time.
 */
export const LAST_WAVE_MS = 900;
const WAVE = 5;

function toCandidate(sourceKey, video, position) {
  return {
    sourceKey,
    youtubeVideoId: video.videoId,
    title: video.title.slice(0, 300),
    artist: video.channel?.slice(0, 200) ?? null,
    channelId: video.channelId ?? null,
    thumbnailUrl: video.thumbnail,
    duration: video.duration,
    views: video.views,
    genres: video.genres,
    language: video.language,
    published: video.published,
    position,
  };
}

/**
 * A search for a mood finds hits and spam full of tags, a channel has songs and
 * clips of concerts: the rest has few views. So has a new song at first: among
 * the latest videos it is told by its title.
 */
const MIN_VIEWS = { topic: 300_000, popular: 300_000, latest: 10_000 };
/** In a chart, what is longer is a whole concert or a show. */
const CHART_LENGTH = { minSeconds: 60, maxSeconds: 400 };

function fits(kind, video) {
  if (!isPlayable(video, kind === 'trending' ? CHART_LENGTH : TRACK_LENGTH) || NON_MUSIC_TITLE.test(video.title) || video.views < MIN_VIEWS[kind]) return false;
  // In a chart, too, a song should say who sings it.
  if (kind === 'trending' && (isLyricCopy(video) || !artistNames(video).length)) return false;
  if (kind === 'latest') return hasSongTitle(video);
  return kind === 'popular' ? looksLikeMusic(video) : !video.categoryId || video.categoryId === '10';
}

/** Candidates (or the error) per seed. Searches cannot be batched, video details can. */
async function fetchSeeds(seeds) {
  const found = new Map(await Promise.all(seeds.map(async seed => {
    try {
      if (seed.kind === 'trending') return [seed.sourceKey, { videos: await getTrendingMusic(seed.regionCode) }];
      if (seed.kind === 'similar') return [seed.sourceKey, { ids: await getSimilarIds(seed.videoId) }];
      if (seed.kind === 'popular') return [seed.sourceKey, { ids: await getPopularIds(seed.channelId) }];
      if (seed.kind === 'latest') return [seed.sourceKey, { ids: await getLatestIds(seed.channelId) }];
      return [seed.sourceKey, { ids: await searchVideoIds(seed.query, { maxResults: 50, short: seed.short, popular: seed.kind === 'topic', language: seed.language }) }];
    } catch (error) {
      return [seed.sourceKey, { error }];
    }
  })));
  const ids = [...new Set([...found.values()].flatMap(entry => entry.ids ?? []))];
  const details = await Promise.allSettled(chunks(ids, 50).map(getVideos));
  const videos = new Map(details.flatMap(result => result.value ?? []).map(video => [video.videoId, video]));
  const detailsError = details.find(result => result.reason)?.reason;
  const kinds = new Map(seeds.map(seed => [seed.sourceKey, seed.kind]));
  return new Map([...found].map(([sourceKey, entry]) => {
    if (entry.error) return [sourceKey, entry.error];
    if (detailsError && entry.ids?.length && !entry.ids.some(id => videos.has(id))) return [sourceKey, detailsError];
    const songs = (entry.videos ?? entry.ids.map(id => videos.get(id)).filter(Boolean)).filter(video => fits(kinds.get(sourceKey), video));
    return [sourceKey, songs.map((video, position) => toCandidate(sourceKey, video, position))];
  }));
}

const isLookup = seed => ['similar', 'popular', 'latest', 'trending'].includes(seed.kind);

/**
 * Candidates for every seed. A seed cached in `recommendation_seeds` never
 * reaches YouTube (an empty answer is cached too). When YouTube fails or
 * `budget` ({ searches, lookups, until }, spent here) runs out, expired rows
 * are served. `left`: how many seeds still wait for YouTube.
 */
export async function loadSeedCandidates(seeds, budget, now) {
  if (!seeds.length) return { candidates: [], left: 0 };
  const rows = await db.select().from(recommendationSeeds).where(inArray(recommendationSeeds.sourceKey, seeds.map(seed => seed.sourceKey))).all();
  const cached = new Map(rows.map(row => [row.sourceKey, row]));
  const missing = seeds.filter(seed => !(cached.get(seed.sourceKey)?.expiresAt > now));
  const allowed = missing.filter(seed => budget[isLookup(seed) ? 'lookups' : 'searches']-- > 0);
  const found = new Map(rows.map(row => [row.sourceKey, row.candidates]));
  let left = missing.length;
  let notice;
  for (const wave of chunks(allowed, WAVE)) {
    if (Date.now() > budget.until) break;
    for (const [sourceKey, value] of await fetchSeeds(wave)) {
      if (Array.isArray(value)) {
        // Nothing found today may well be found tomorrow, and a chart is new every day.
        const row = { candidates: value, expiresAt: now + (value.length && !sourceKey.startsWith('trending:') ? RECOMMENDATIONS_TTL_MS : DAY) };
        await db.insert(recommendationSeeds).values({ sourceKey, ...row })
          .onConflictDoUpdate({ target: recommendationSeeds.sourceKey, set: row }).run();
        found.set(sourceKey, value);
        left--;
        continue;
      }
      if (!(value instanceof YouTubeError)) throw value;
      notice = value.reason === 'daily_quota_budget_reached' || value.reason === 'quotaExceeded'
        ? 'Ліміт YouTube на сьогодні вичерпано, тож граємо зі збережених добірок.'
        : 'YouTube зараз недоступний, тож граємо зі збережених добірок.';
    }
  }
  return { candidates: seeds.flatMap(seed => found.get(seed.sourceKey) ?? []), left, notice };
}

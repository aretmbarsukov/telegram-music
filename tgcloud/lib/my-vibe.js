import { db, inArray, sql } from 'sdk/db';
import { recommendationSeeds } from '../schema.js';
import { RECOMMENDATIONS_REGION, RECOMMENDATIONS_TTL_MS } from './config.js';
import { YouTubeError } from './errors.js';
import { buildPreferenceProfile, isColdStart, scoreRecommendations, seedPlan } from './recommendations.js';
import { chunks } from './util.js';
import { getTrendingMusic, getVideos, isPlayable, searchVideoIds } from './youtube.js';

const TRACK_LENGTH = { minSeconds: 60, maxSeconds: 15 * 60 };
/** At most this many seed tiers may hit YouTube in one request (quota guard). */
const FETCH_TIERS_PER_REQUEST = 2;

function toCandidate(sourceKey, video, position) {
  return {
    sourceKey,
    youtubeVideoId: video.videoId,
    title: video.title.slice(0, 300),
    artist: video.channel?.slice(0, 200) ?? null,
    channelId: video.channelId ?? null,
    thumbnailUrl: video.thumbnail,
    duration: video.duration,
    position,
  };
}

/** Candidates (or the error) per seed. Searches cannot be batched, video details can. */
async function fetchSeeds(seeds) {
  const found = new Map(await Promise.all(seeds.map(async seed => {
    try {
      if (seed.kind === 'trending') return [seed.sourceKey, { videos: await getTrendingMusic(seed.regionCode ?? RECOMMENDATIONS_REGION) }];
      return [seed.sourceKey, { ids: await searchVideoIds(seed.query, seed.channelId ? { channelId: seed.channelId } : {}) }];
    } catch (error) {
      return [seed.sourceKey, { error }];
    }
  })));
  const videos = new Map();
  let detailsError;
  for (const ids of chunks([...new Set([...found.values()].flatMap(entry => entry.ids ?? []))], 50)) {
    try {
      for (const video of await getVideos(ids)) videos.set(video.videoId, video);
    } catch (error) {
      detailsError = error;
    }
  }
  return new Map([...found].map(([sourceKey, entry]) => {
    if (entry.error) return [sourceKey, entry.error];
    if (detailsError && entry.ids?.length && !entry.ids.some(id => videos.has(id))) return [sourceKey, detailsError];
    const playable = (entry.videos ?? entry.ids.map(id => videos.get(id)).filter(Boolean)).filter(video => isPlayable(video, TRACK_LENGTH));
    return [sourceKey, playable.map((video, position) => toCandidate(sourceKey, video, position))];
  }));
}

/**
 * Candidates for every seed. A seed cached in `recommendation_seeds` never
 * reaches YouTube (an empty answer is cached too); when YouTube fails, the
 * expired rows are served instead.
 */
export async function loadSeedCandidates(seeds, { allowFetch = true, now = Date.now() } = {}) {
  const rows = await db.select().from(recommendationSeeds).where(inArray(recommendationSeeds.sourceKey, seeds.map(seed => seed.sourceKey))).all();
  const cached = new Map(rows.map(row => [row.sourceKey, row]));
  const missing = seeds.filter(seed => !(cached.get(seed.sourceKey)?.expiresAt > now));
  const result = { candidates: [], fetched: false, skipped: false, degraded: false };
  for (const seed of seeds) {
    if (!missing.includes(seed)) result.candidates.push(...cached.get(seed.sourceKey).candidates);
  }
  if (!missing.length) return result;

  const fetched = allowFetch ? await fetchSeeds(missing) : new Map();
  result.skipped = !allowFetch;
  for (const seed of missing) {
    const value = fetched.get(seed.sourceKey);
    if (Array.isArray(value)) {
      const row = { candidates: value, expiresAt: now + RECOMMENDATIONS_TTL_MS };
      await db.insert(recommendationSeeds).values({ sourceKey: seed.sourceKey, ...row })
        .onConflictDoUpdate({ target: recommendationSeeds.sourceKey, set: row }).run();
      result.candidates.push(...value);
      result.fetched = true;
      continue;
    }
    result.candidates.push(...(cached.get(seed.sourceKey)?.candidates ?? []));
    if (!value) continue;
    if (!(value instanceof YouTubeError)) throw value;
    result.degraded = true;
    result.notice ??= value.reason === 'daily_quota_budget_reached' || value.reason === 'quotaExceeded'
      ? 'Ліміт YouTube на сьогодні вичерпано, тож показуємо збережені рекомендації.'
      : 'YouTube зараз недоступний, тож показуємо збережені рекомендації.';
  }
  return result;
}

/** Likes and playlist tracks of the user, the input of the preference profile. */
async function loadPreferenceTracks(userId) {
  const rows = await db.all(sql`SELECT t.video_id, t.custom_title, t.liked, m.title, m.channel_title, m.channel_id, m.status
    FROM (
      SELECT * FROM (SELECT video_id, NULL AS custom_title, 1 AS liked FROM favorites WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 1000)
      UNION ALL
      SELECT * FROM (SELECT i.video_id, i.custom_title, 0 AS liked FROM playlist_items i JOIN playlists p ON p.id = i.playlist_id WHERE p.user_id = ${userId} LIMIT 5000)
    ) t LEFT JOIN youtube_metadata m ON m.video_id = t.video_id`);
  return rows.map(row => {
    const usable = row.status && row.status !== 'UNAVAILABLE';
    return {
      videoId: row.video_id,
      title: (usable ? row.title : null) ?? row.custom_title,
      channel: usable ? row.channel_title : null,
      channelId: usable ? row.channel_id : null,
      liked: Boolean(row.liked),
      inPlaylist: !row.liked,
    };
  });
}

/** Paging cursor: "o<offset>". Null when malformed. */
export const encodeCursor = offset => `o${offset}`;
export function decodeCursor(cursor) {
  const match = /^o(\d{1,7})$/.exec(String(cursor));
  return match ? Number(match[1]) : null;
}

/** One page of My Vibe. Pages never run out: after the last seed it starts over. */
export async function getMyVibe(userId, { limit = 20, offset = 0 } = {}) {
  const profile = buildPreferenceProfile(await loadPreferenceTracks(userId));
  const coldStart = isColdStart(profile);

  // Rankings of consecutive tiers are concatenated, so earlier pages never
  // move when later tiers are added. A tier is only loaded once paging needs it.
  const ranking = [];
  const seen = new Set();
  let degraded = false;
  let notice;
  let fetchedTiers = 0;
  let incomplete = false;
  for (const tier of seedPlan(profile, { regionCode: RECOMMENDATIONS_REGION })) {
    if (ranking.length >= offset + limit) {
      incomplete = true;
      break;
    }
    const loaded = await loadSeedCandidates(tier, { allowFetch: fetchedTiers < FETCH_TIERS_PER_REQUEST });
    if (loaded.fetched) fetchedTiers++;
    incomplete ||= loaded.skipped;
    degraded ||= loaded.degraded;
    notice ??= loaded.notice;
    for (const { score: _score, ...track } of scoreRecommendations(loaded.candidates, tier, profile)) {
      if (seen.has(track.videoId)) continue;
      seen.add(track.videoId);
      ranking.push(track);
    }
  }

  let tracks = ranking.slice(offset, offset + limit);
  let cycled = false;
  if (!tracks.length && !incomplete && ranking.length) {
    cycled = true;
    const start = offset % ranking.length;
    tracks = [...ranking.slice(start), ...ranking.slice(0, start)].slice(0, limit);
  }
  const hasMore = ranking.length > 0 || incomplete;
  if (!notice && coldStart) notice = 'Постав ♥ кільком трекам або імпортуй плейлист, і вайб стане твоїм.';
  return { tracks, nextCursor: hasMore ? encodeCursor(offset + tracks.length) : null, hasMore, cycled, coldStart, degraded, ...(notice ? { notice } : {}) };
}

import { db, inArray, sql } from 'sdk/db';
import { recommendationSeeds } from '../schema.js';
import { RECOMMENDATIONS_REGION, RECOMMENDATIONS_TTL_MS } from './config.js';
import { YouTubeError } from './errors.js';
import { saveMetadata } from './metadata.js';
import { buildPreferenceProfile, extractArtist, isColdStart, seedPlan, trendingSeed } from './recommendations.js';
import { chunks, DAY } from './util.js';
import { buildPool, dailyAnchors, freshArtists, pickNext, similarSeed, topicSeed } from './wave.js';
import { getSimilarIds, getTrendingMusic, getVideos, hasSpareQuota, isPlayable, NON_MUSIC_TITLE, searchVideoIds } from './youtube.js';

const TRACK_LENGTH = { minSeconds: 60, maxSeconds: 15 * 60 };
/** What one request may ask YouTube for: a search costs 100 quota units, the rest 1 or 2. */
const SEARCHES_PER_REQUEST = 2;
const LOOKUPS_PER_REQUEST = 6;
/** Seeds are added until this many artists could play next, or this many tiers are loaded. */
const ENOUGH_ARTISTS = 12;
const MAX_TIERS = 10;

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
    position,
  };
}

/** Candidates (or the error) per seed. Searches cannot be batched, video details can. */
async function fetchSeeds(seeds) {
  const found = new Map(await Promise.all(seeds.map(async seed => {
    try {
      if (seed.kind === 'trending') return [seed.sourceKey, { videos: await getTrendingMusic(seed.regionCode ?? RECOMMENDATIONS_REGION) }];
      if (seed.kind === 'similar') return [seed.sourceKey, { ids: await getSimilarIds(seed.videoId) }];
      return [seed.sourceKey, { ids: await searchVideoIds(seed.query, { maxResults: 50, ...(seed.channelId ? { channelId: seed.channelId } : {}) }) }];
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
    const playable = (entry.videos ?? entry.ids.map(id => videos.get(id)).filter(Boolean))
      .filter(video => isPlayable(video, TRACK_LENGTH) && !NON_MUSIC_TITLE.test(video.title) && (!video.categoryId || video.categoryId === '10'));
    return [sourceKey, playable.map((video, position) => toCandidate(sourceKey, video, position))];
  }));
}

const isLookup = seed => seed.kind === 'similar' || seed.kind === 'trending';

/**
 * Candidates for every seed. A seed cached in `recommendation_seeds` never
 * reaches YouTube (an empty answer is cached too). When YouTube fails or
 * `budget` ({ searches, lookups }, spent here) runs out, expired rows are served.
 */
async function loadSeedCandidates(seeds, budget, now) {
  const rows = await db.select().from(recommendationSeeds).where(inArray(recommendationSeeds.sourceKey, seeds.map(seed => seed.sourceKey))).all();
  const cached = new Map(rows.map(row => [row.sourceKey, row]));
  const missing = seeds.filter(seed => !(cached.get(seed.sourceKey)?.expiresAt > now));
  const allowed = missing.filter(seed => budget[isLookup(seed) ? 'lookups' : 'searches']-- > 0);
  const fetched = allowed.length ? await fetchSeeds(allowed) : new Map();

  const result = { candidates: [] };
  for (const seed of seeds) {
    const value = fetched.get(seed.sourceKey);
    if (Array.isArray(value)) {
      const row = { candidates: value, expiresAt: now + RECOMMENDATIONS_TTL_MS };
      await db.insert(recommendationSeeds).values({ sourceKey: seed.sourceKey, ...row })
        .onConflictDoUpdate({ target: recommendationSeeds.sourceKey, set: row }).run();
      result.candidates.push(...value);
      continue;
    }
    result.candidates.push(...(cached.get(seed.sourceKey)?.candidates ?? []));
    if (!value) continue;
    if (!(value instanceof YouTubeError)) throw value;
    result.notice ??= value.reason === 'daily_quota_budget_reached' || value.reason === 'quotaExceeded'
      ? 'Ліміт YouTube на сьогодні вичерпано, тож граємо зі збережених добірок.'
      : 'YouTube зараз недоступний, тож граємо зі збережених добірок.';
  }
  return result;
}

/** Everything the listener liked, saved, finished, skipped or disliked: one entry per video. */
async function loadTasteTracks(userId) {
  const rows = await db.all(sql`SELECT t.video_id, max(t.custom_title) AS custom_title, max(t.liked) AS liked, max(t.saved) AS saved,
      max(t.finishes) AS finishes, max(t.skips) AS skips, max(t.disliked) AS disliked,
      m.title, m.channel_title, m.channel_id, m.thumbnail_url, m.duration, m.status
    FROM (
      SELECT video_id, NULL AS custom_title, 1 AS liked, 0 AS saved, 0 AS finishes, 0 AS skips, 0 AS disliked FROM favorites WHERE user_id = ${userId}
      UNION ALL
      SELECT i.video_id, i.custom_title, 0, 1, 0, 0, 0 FROM playlist_items i JOIN playlists p ON p.id = i.playlist_id WHERE p.user_id = ${userId}
      UNION ALL
      SELECT video_id, NULL, 0, 0, finishes, skips, disliked FROM track_signals WHERE user_id = ${userId}
    ) t LEFT JOIN youtube_metadata m ON m.video_id = t.video_id
    GROUP BY t.video_id LIMIT 5000`);
  return rows.map(row => ({
    videoId: row.video_id,
    title: row.title ?? row.custom_title,
    channel: row.channel_title,
    channelId: row.channel_id,
    thumbnail: row.thumbnail_url,
    duration: row.duration,
    available: row.status !== 'UNAVAILABLE',
    liked: Boolean(row.liked),
    inPlaylist: Boolean(row.saved),
    finishes: row.finishes,
    skips: row.skips,
    disliked: Boolean(row.disliked),
  }));
}

/** Played videos with their play counts, the last played first. */
async function loadHistory(userId) {
  const rows = await db.all(sql`SELECT h.video_id, h.plays, m.title, m.channel_title
    FROM (SELECT video_id, count(*) AS plays, max(played_at) AS last_played FROM playback_history
      WHERE user_id = ${userId} GROUP BY video_id ORDER BY last_played DESC LIMIT 1000) h
    LEFT JOIN youtube_metadata m ON m.video_id = h.video_id ORDER BY h.last_played DESC`);
  return rows.map(row => ({ videoId: row.video_id, plays: row.plays, title: row.title, channel: row.channel_title }));
}

/** The track a run of My Vibe starts from ("My Vibe by this track"). */
async function loadStartTrack(videoId, taste) {
  const known = taste.find(track => track.videoId === videoId && track.title);
  if (known) return known;
  const row = await db.get(sql`SELECT title, channel_title FROM youtube_metadata WHERE video_id = ${videoId}`);
  return { videoId, title: row?.title ?? '', channel: row?.channel_title ?? null };
}

/** Seeds in the order they are needed. `pool()` is what the previous tiers brought. */
function* seedTiers({ settings, strict, start, taste, session, profile, now, pool }) {
  // The last tracks of this run the listener liked or heard to the end lead the way.
  const byId = new Map(taste.map(track => [track.videoId, track]));
  const good = [...session].reverse().map(id => byId.get(id))
    .filter(track => track?.title && !track.disliked && (track.liked || track.finishes > track.skips)).slice(0, 3);
  const steer = weight => good.map(track => ({ ...similarSeed(track, weight), topic: strict }));

  if (start) {
    yield [{ ...similarSeed(start), topic: true }, ...steer(0.8)];
    const artist = extractArtist(start.title, start.channel);
    if (artist) yield [{ sourceKey: `artist:${artist.toLowerCase()}`.slice(0, 200), kind: 'artist', label: artist, query: artist, weight: 0.8 }];
    return;
  }
  const topic = topicSeed(settings);
  if (topic) {
    yield [topic, ...steer(1)];
    yield pool().slice(0, 4).map(entry => ({ ...similarSeed(entry.track, 0.9), topic: true }));
    if (strict) return;
  }
  const anchors = dailyAnchors(taste, Math.floor(now / DAY)).map(track => similarSeed(track, 0.8));
  yield [...(topic ? [] : steer(1)), ...anchors, ...(settings.character === 'popular' ? [trendingSeed(RECOMMENDATIONS_REGION)] : [])];
  yield* seedPlan(profile, { regionCode: RECOMMENDATIONS_REGION });
}

/**
 * The next tracks of My Vibe, chosen from what the listener did up to now.
 * The Mini App asks again after every track and replaces what is queued.
 */
export async function getMyVibe(userId, { limit = 5, settings = {}, session = [], trackId = null, now = Date.now() } = {}) {
  const [taste, history] = [await loadTasteTracks(userId), await loadHistory(userId)];
  const profile = buildPreferenceProfile(taste);
  const coldStart = isColdStart(profile);
  const start = trackId ? await loadStartTrack(trackId, taste) : null;
  if (start && !session.includes(trackId)) session = [trackId, ...session];
  const strict = Boolean(start || settings.mood || settings.activity || settings.language === 'instrumental');
  let notice = coldStart ? 'Постав ♥ кільком трекам або імпортуй плейлист, і вайб стане твоїм.' : undefined;

  const seeds = [];
  const candidates = [];
  let pool = [];
  const rebuild = current => { pool = buildPool({ candidates, seeds, tasteTracks: taste, profile, history, session, settings: current, strict }); };
  rebuild(settings);

  const loadTiers = async current => {
    const budget = { searches: await hasSpareQuota() ? SEARCHES_PER_REQUEST : 0, lookups: LOOKUPS_PER_REQUEST };
    const loadedKeys = new Set();
    let tiers = 0;
    for (const tier of seedTiers({ settings: current, strict, start, taste, session, profile, now, pool: () => pool })) {
      const fresh = tier.filter(seed => !loadedKeys.has(seed.sourceKey) && loadedKeys.add(seed.sourceKey));
      if (!fresh.length) continue;
      const loaded = await loadSeedCandidates(fresh, budget, now);
      seeds.push(...fresh);
      candidates.push(...loaded.candidates);
      if (loaded.notice) notice = loaded.notice;
      rebuild(current);
      if (++tiers >= MAX_TIERS || freshArtists(pool, history, session) >= ENOUGH_ARTISTS) break;
    }
  };

  let applied = settings;
  if (settings.character !== 'favorite' || strict) await loadTiers(settings);
  if (settings.character === 'favorite' && !pool.length) {
    applied = { ...settings, character: null };
    notice = 'Улюблених треків ще немає, тож граємо нові.';
    await loadTiers(applied);
  }

  const tracks = pickNext(pool, { history, session, settings: applied, limit });
  // The history, the likes and the profile need titles of the new tracks. They
  // may come from the seed cache, so they count as fetched a cache lifetime ago.
  await saveMetadata(tracks.filter(track => !taste.some(known => known.videoId === track.videoId && known.title)), now - RECOMMENDATIONS_TTL_MS);
  return { tracks, coldStart, ...(notice ? { notice } : {}) };
}

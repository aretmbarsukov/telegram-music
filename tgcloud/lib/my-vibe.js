import { cache, tasks } from 'sdk';
import { db, eq, inArray, sql } from 'sdk/db';
import { recommendationSeeds } from '../schema.js';
import { RECOMMENDATIONS_TTL_MS } from './config.js';
import { YouTubeError } from './errors.js';
import { saveMetadata } from './metadata.js';
import { describeArtists, loadArtists, saveArtists } from './artists.js';
import { artistSeed, buildPreferenceProfile, fallbackTiers, isColdStart, popularSeed, trackWeight, trendingSeed } from './recommendations.js';
import { artistKeys, artistNames, isSong, songKey } from './songs.js';
import { getUser } from './users.js';
import { chunks, DAY } from './util.js';
import { buildPool, dailyAnchors, freshArtists, pickNext, similarSeed, tasteAnchors, tasteMap, topicTiers, toTrack } from './wave.js';
import { getPopularIds, getSimilarIds, getTrendingMusic, getVideos, hasSpareQuota, isPlayable, looksLikeMusic, NON_MUSIC_TITLE, searchVideoIds } from './youtube.js';

const TRACK_LENGTH = { minSeconds: 60, maxSeconds: 15 * 60 };
/**
 * The platform stops a run after 3 seconds. YouTube is asked in small waves,
 * each stored before the next, and no wave starts after this much time.
 */
const LAST_WAVE_MS = 900;
const WAVE = 5;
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
    genres: video.genres,
    position,
  };
}

/** A search for a mood finds hits and spam full of tags, a channel has songs and clips of concerts: the rest has few views. */
const MIN_VIEWS = 300_000;

/** Candidates (or the error) per seed. Searches cannot be batched, video details can. */
async function fetchSeeds(seeds) {
  const found = new Map(await Promise.all(seeds.map(async seed => {
    try {
      if (seed.kind === 'trending') return [seed.sourceKey, { videos: await getTrendingMusic(seed.regionCode) }];
      if (seed.kind === 'similar') return [seed.sourceKey, { ids: await getSimilarIds(seed.videoId) }];
      if (seed.kind === 'popular') return [seed.sourceKey, { ids: await getPopularIds(seed.channelId) }];
      return [seed.sourceKey, { ids: await searchVideoIds(seed.query, { maxResults: 50, short: seed.short, popular: seed.kind === 'topic', language: seed.language }) }];
    } catch (error) {
      return [seed.sourceKey, { error }];
    }
  })));
  const ids = [...new Set([...found.values()].flatMap(entry => entry.ids ?? []))];
  const details = await Promise.allSettled(chunks(ids, 50).map(getVideos));
  const videos = new Map(details.flatMap(result => result.value ?? []).map(video => [video.videoId, video]));
  const detailsError = details.find(result => result.reason)?.reason;
  const viewed = new Set(seeds.filter(seed => seed.kind === 'topic' || seed.kind === 'popular').map(seed => seed.sourceKey));
  const isMusic = (sourceKey, video) => (sourceKey.startsWith('popular:') ? looksLikeMusic(video) : !video.categoryId || video.categoryId === '10');
  return new Map([...found].map(([sourceKey, entry]) => {
    if (entry.error) return [sourceKey, entry.error];
    if (detailsError && entry.ids?.length && !entry.ids.some(id => videos.has(id))) return [sourceKey, detailsError];
    const playable = (entry.videos ?? entry.ids.map(id => videos.get(id)).filter(Boolean))
      .filter(video => isPlayable(video, TRACK_LENGTH) && !NON_MUSIC_TITLE.test(video.title) && isMusic(sourceKey, video)
        && (!viewed.has(sourceKey) || video.views >= MIN_VIEWS));
    return [sourceKey, playable.map((video, position) => toCandidate(sourceKey, video, position))];
  }));
}

const isLookup = seed => ['similar', 'popular', 'trending'].includes(seed.kind);

/**
 * Candidates for every seed. A seed cached in `recommendation_seeds` never
 * reaches YouTube (an empty answer is cached too). When YouTube fails or
 * `budget` ({ searches, lookups, until }, spent here) runs out, expired rows
 * are served. `left`: how many seeds still wait for YouTube.
 */
async function loadSeedCandidates(seeds, budget, now) {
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
        // Nothing found today may well be found tomorrow.
        const row = { candidates: value, expiresAt: now + (value.length ? RECOMMENDATIONS_TTL_MS : DAY) };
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

/** Everything the listener liked, saved, played often, finished, skipped or disliked: one entry per video. */
async function loadTasteTracks(userId, history, now) {
  const plays = new Map(history.map(track => [track.videoId, track.plays]));
  const rows = await db.all(sql`SELECT t.video_id, max(t.created_at) AS created_at, max(t.custom_title) AS custom_title, max(t.liked) AS liked, max(t.saved) AS saved,
      max(t.finishes) AS finishes, max(t.skips) AS skips, max(t.disliked) AS disliked,
      m.title, m.channel_title, m.channel_id, m.thumbnail_url, m.duration, m.status
    FROM (
      SELECT video_id, NULL AS custom_title, 1 AS liked, 0 AS saved, 0 AS finishes, 0 AS skips, 0 AS disliked, created_at FROM favorites WHERE user_id = ${userId}
      UNION ALL
      SELECT i.video_id, i.custom_title, 0, 1, 0, 0, 0, i.created_at FROM playlist_items i JOIN playlists p ON p.id = i.playlist_id
        LEFT JOIN youtube_sources s ON s.playlist_id = i.playlist_id
        -- An automatic YouTube mix is YouTube's choice, not the listener's.
        WHERE p.user_id = ${userId} AND NOT (i.origin = 'YOUTUBE_SYNC' AND coalesce(s.youtube_id, '') LIKE 'RD%')
      UNION ALL
      SELECT video_id, NULL, 0, 0, finishes, skips, disliked, NULL FROM track_signals WHERE user_id = ${userId}
      UNION ALL
      SELECT video_id, NULL, 0, 0, 0, 0, 0, NULL FROM playback_history WHERE user_id = ${userId} GROUP BY video_id HAVING count(*) >= 3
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
    plays: plays.get(row.video_id) ?? 0,
    ageDays: row.created_at ? Math.max(0, now - row.created_at) / DAY : 0,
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

// ---------- the taste map: built in the background once a day, kept among the seeds ----------

const tasteKey = userId => `taste:${userId}`;
const BUILD_BUDGET = { lookups: 6, searches: 1 };
const MAP_ARTISTS = 12;
/** An artist with fewer songs found than this is searched for, but only the first few artists: a search is expensive. */
const ENOUGH_SONGS = 5;
const SEARCHED_ARTISTS = 4;

const NO_TASTE = { map: [], genres: null, notMusic: [], common: [] };

/** `{ map, genres, notMusic, common }`; empty until the first build is done. */
async function loadTasteMap(userId, now) {
  const row = await db.select().from(recommendationSeeds).where(eq(recommendationSeeds.sourceKey, tasteKey(userId))).get();
  // Ten minutes are plenty for a build, and a lost task is asked for again.
  if (!(row?.expiresAt > now) && await cache.incr(`taste-build:${userId}`, 1, { ttl: 600 }) === 1) await queueBuild(userId);
  return row?.candidates ?? NO_TASTE;
}

async function queueBuild(userId) {
  try {
    await tasks.enqueue('buildTaste', { userId });
  } catch (error) {
    console.warn('Taste map was not queued', String(error?.description ?? error));
  }
}

/** Saves the artists the listener named and builds the taste map anew. */
export async function chooseArtists(userId, names) {
  await saveArtists(userId, names);
  await db.delete(recommendationSeeds).where(eq(recommendationSeeds.sourceKey, tasteKey(userId))).run();
  await cache.set(`taste-build:${userId}`, 1, { ttl: 600 });
  await queueBuild(userId);
}

/** What is known about the listener besides tracks: see buildPreferenceProfile. */
async function loadPerson(userId) {
  const [user, names] = await Promise.all([getUser(userId), loadArtists(userId)]);
  return { chosen: describeArtists(names), locale: user?.languageCode ?? null };
}

/**
 * Fresh titles of the most loved tracks, straight from YouTube (1 quota unit
 * for 50 tracks), their genres and the ids of what is no music at all.
 */
async function describeLoved(taste, now) {
  const loved = taste.filter(track => trackWeight(track) > 0).sort((a, b) => trackWeight(b) - trackWeight(a)).slice(0, 100);
  const videos = (await Promise.all(chunks(loved.map(track => track.videoId), 50).map(getVideos))).flat();
  await saveMetadata(videos, now);
  const described = videos.filter(video => video.genres.length);
  const genres = {};
  for (const genre of described.flatMap(video => video.genres)) genres[genre] = (genres[genre] ?? 0) + 1 / described.length;
  return {
    genres: described.length >= 10 ? genres : null,
    notMusic: videos.filter(video => !looksLikeMusic(video)).map(video => video.videoId),
  };
}

/** What YouTube shows everyone: `[video id, share]` of the videos in at least half of the stored lists of similar tracks. */
async function loadCommon() {
  const rows = await db.all(sql`WITH lists AS (SELECT candidates FROM recommendation_seeds WHERE source_key LIKE 'similar:%' ORDER BY expires_at DESC LIMIT 200)
    SELECT json_extract(c.value, '$.youtubeVideoId') AS video_id, count(*) * 1.0 / (SELECT count(*) FROM lists) AS share
    FROM lists, json_each(lists.candidates) c WHERE (SELECT count(*) FROM lists) >= 20 GROUP BY video_id HAVING share >= 0.5`);
  return rows.map(row => [row.video_id, row.share]);
}

/** Popular songs of every named artist to look for similar ones, without the two biggest: YouTube puts anything next to a hit. */
function chosenAnchors(chosen, found) {
  const picked = new Map();
  for (const { name } of chosen) {
    const [key] = artistKeys({ title: '', channel: name });
    found.filter(candidate => isSong(candidate.title) && artistKeys({ title: candidate.title, channel: candidate.artist }).includes(key))
      .sort((a, b) => (b.views ?? 0) - (a.views ?? 0)).slice(2, 5)
      .forEach(candidate => picked.set(candidate.youtubeVideoId, { videoId: candidate.youtubeVideoId, title: candidate.title, channel: candidate.artist, finishes: 2 }));
  }
  return [...picked.values()];
}

/**
 * Builds the taste map from what is similar to the loved tracks (2 quota units
 * each) and the popular songs of the favourite artists (2 units, or 100 for a
 * search), cached for a week and shared. A run has time for a few of them, so
 * the map grows from run to run. Returns true while something is still to be
 * looked up.
 */
export async function buildTaste(userId, { first = true, now = Date.now(), budget = BUILD_BUDGET } = {}) {
  const until = Date.now() + LAST_WAVE_MS;
  const [history, person] = await Promise.all([loadHistory(userId), loadPerson(userId)]);
  let taste = await loadTasteTracks(userId, history, now);
  if (!person.chosen.length && !taste.some(track => trackWeight(track) > 0)) return false;
  const row = await db.select().from(recommendationSeeds).where(eq(recommendationSeeds.sourceKey, tasteKey(userId))).get();
  let { genres, notMusic } = row?.candidates ?? NO_TASTE;
  const spare = await hasSpareQuota();
  if (first) {
    try {
      ({ genres, notMusic } = await describeLoved(taste, now));
      taste = await loadTasteTracks(userId, history, now);
    } catch (error) {
      if (!(error instanceof YouTubeError)) throw error;
    }
  }
  const music = taste.filter(track => !notMusic.includes(track.videoId));
  const profile = buildPreferenceProfile(music, person);
  const artists = profile.artists.slice(0, MAP_ARTISTS);
  const anchors = tasteAnchors(music);

  // Each step needs what the one before found; a step that is not done yet goes on in the next run.
  // Late in the day only the searches stop: a lookup costs next to nothing.
  const left = { lookups: budget.lookups, searches: spare ? budget.searches : 0, until };
  const loaded = [];
  let notice;
  const load = async seeds => {
    const known = new Set(loaded.map(candidate => candidate.sourceKey));
    const result = await loadSeedCandidates(seeds.filter(seed => !known.has(seed.sourceKey)), left, now);
    loaded.push(...result.candidates);
    notice ??= result.notice;
    return result.left === 0;
  };
  const popular = new Map(artists.filter(artist => artist.channelId).map(artist => [artist.channelId, popularSeed(artist)]));
  let done = await load([...popular.values(), ...anchors.map(track => similarSeed(track))]);
  const isFound = candidate => !candidate.sourceKey.startsWith('similar:');
  if (done) {
    const songs = artist => loaded.filter(candidate => isFound(candidate) && artistKeys({ title: candidate.title, channel: candidate.artist }).includes(artist.key)).length;
    done = await load(artists.slice(0, SEARCHED_ARTISTS).filter(artist => songs(artist) < ENOUGH_SONGS).map(artist => artistSeed(artist.label))) || !spare;
  }
  const all = new Map([...anchors, ...chosenAnchors(person.chosen, loaded.filter(isFound))].map(track => [track.videoId, track]));
  if (done) done = await load([...all.values()].map(track => similarSeed(track)));

  const lists = new Map([...all.keys()].map(id => [id, []]));
  for (const candidate of loaded) if (!isFound(candidate)) lists.get(candidate.sourceKey.slice('similar:'.length)).push(candidate);
  const owned = new Set(music.filter(track => track.title).map(songKey));
  const common = await loadCommon();
  const map = tasteMap({ anchors: [...all.values()], lists, found: loaded.filter(isFound), owned, profile, common: new Map(common) });
  // Without searches the map may miss an artist, so it is built again sooner.
  const next = { candidates: { map, genres, notMusic, common }, expiresAt: now + (spare && !notice ? DAY : DAY / 4) };
  await db.insert(recommendationSeeds).values({ sourceKey: tasteKey(userId), ...next })
    .onConflictDoUpdate({ target: recommendationSeeds.sourceKey, set: next }).run();
  return !notice && !done;
}

/** The track a run of My Vibe starts from ("My Vibe by this track"). */
async function loadStartTrack(videoId, taste) {
  const known = taste.find(track => track.videoId === videoId && track.title);
  if (known) return known;
  const row = await db.get(sql`SELECT title, channel_title FROM youtube_metadata WHERE video_id = ${videoId}`);
  return { videoId, title: row?.title ?? '', channel: row?.channel_title ?? null };
}

/** Seeds in the order they are needed. `pool()` is what the previous tiers brought. */
function* seedTiers({ settings, strict, start, taste, genres, session, profile, now, pool }) {
  // The last tracks of this run the listener liked or heard to the end lead the way.
  const byId = new Map(taste.map(track => [track.videoId, track]));
  const good = [...session].reverse().map(id => byId.get(id))
    .filter(track => track?.title && !track.disliked && (track.liked || track.finishes > track.skips)).slice(0, 3);
  const steer = weight => good.map(track => ({ ...similarSeed(track, weight), topic: strict }));

  if (start) {
    yield [{ ...similarSeed(start), topic: true }, ...steer(0.8)];
    const [artist] = artistNames(start);
    if (artist) yield [artistSeed(artist, 0.8)];
    return;
  }
  const topics = topicTiers(settings, profile, genres);
  if (topics.length) {
    yield [...topics[0], ...steer(1)];
    yield* topics.slice(1);
    // A song just skipped is no example of what the listener wants.
    yield pool().filter(entry => !entry.skipped).slice(0, 4).map(entry => ({ ...similarSeed(entry.track, 0.5), topic: true }));
    if (strict) return;
  }
  const anchors = dailyAnchors(taste, Math.floor(now / DAY)).map(track => similarSeed(track, 0.8));
  yield [...(topics.length ? [] : steer(1)), ...anchors, ...(settings.character === 'popular' ? [trendingSeed(profile)] : [])];
  yield* fallbackTiers(profile);
}

/**
 * The settings, then what to fall back to when nothing new fits them. The
 * language stays: another one is never what the listener meant. `notice` is
 * shown when the stream goes on to the next wish.
 */
function widerWishes(settings, start) {
  const wishes = [{ settings, start }];
  if (settings.character === 'favorite') {
    wishes[0].notice = 'Улюблене під ці налаштування вже прозвучало, тож додаємо нове, схоже на нього.';
    wishes.push({ settings: { ...settings, character: null }, start });
  }
  if (start || settings.mood || settings.activity) {
    const last = wishes.at(-1);
    last.notice ??= 'Нових треків саме під ці налаштування більше немає, тож додаємо схожі на твою музику.';
    wishes.push({ settings: { ...last.settings, mood: null, activity: null }, start: null });
  }
  return wishes;
}

/**
 * The next tracks of My Vibe, chosen from what the listener did up to now.
 * The Mini App asks again after every track and replaces what is queued.
 */
export async function getMyVibe(userId, { limit = 5, settings = {}, session = [], trackId = null, now = Date.now() } = {}) {
  const until = Date.now() + LAST_WAVE_MS;
  const [history, person] = await Promise.all([loadHistory(userId), loadPerson(userId)]);
  const taste = await loadTasteTracks(userId, history, now);
  const profile = buildPreferenceProfile(taste, person);
  const coldStart = isColdStart(profile);
  const start = trackId ? await loadStartTrack(trackId, taste) : null;
  if (start && !session.includes(trackId)) session = [trackId, ...session];
  const { map, genres, common = [] } = coldStart ? NO_TASTE : await loadTasteMap(userId, now);
  let notice = coldStart ? 'Вибери улюблених виконавців або постав ♥ кільком трекам, і вайб стане твоїм.' : undefined;

  const budget = { searches: await hasSpareQuota() ? SEARCHES_PER_REQUEST : 0, lookups: LOOKUPS_PER_REQUEST, until };
  const seeds = [];
  const candidates = [];
  const loadedKeys = new Set();
  let tiers = 0;
  let pool = [];
  let picked = [];
  // When everything that fits the settings was played, the stream goes on with
  // less strict settings instead of playing the same few songs in a circle.
  for (const [index, wish] of widerWishes(settings, start).entries()) {
    const strict = Boolean(wish.start || wish.settings.mood || wish.settings.activity || wish.settings.language === 'instrumental');
    const rebuild = () => { pool = buildPool({ candidates, seeds, tasteTracks: taste, map, genres, common: new Map(common), profile, history, session, settings: wish.settings, strict }); };
    const isRich = () => freshArtists(pool, history, session) >= ENOUGH_ARTISTS;
    rebuild();
    const ownOnly = wish.settings.character === 'favorite' && !strict;
    if (!ownOnly && !(index > 0 && isRich())) {
      for (const tier of seedTiers({ settings: wish.settings, strict, start: wish.start, taste, genres, session, profile, now, pool: () => pool })) {
        const fresh = tier.filter(seed => !loadedKeys.has(seed.sourceKey) && loadedKeys.add(seed.sourceKey));
        if (!fresh.length) continue;
        const loaded = await loadSeedCandidates(fresh, budget, now);
        seeds.push(...fresh);
        candidates.push(...loaded.candidates);
        if (loaded.notice) notice = loaded.notice;
        rebuild();
        if (++tiers >= MAX_TIERS || isRich()) break;
      }
    }
    picked = pickNext(pool, { picked, history, session, settings: wish.settings, limit });
    if (picked.length >= limit) break;
    if (wish.notice) notice ??= wish.notice;
  }
  const tracks = pickNext(pool, { picked, history, session, settings: {}, limit, repeat: true }).map(toTrack);
  // The history, the likes and the profile need titles of the new tracks. They
  // may come from the seed cache, so they count as fetched a cache lifetime ago.
  await saveMetadata(tracks.filter(track => !taste.some(known => known.videoId === track.videoId && known.title)), now - RECOMMENDATIONS_TTL_MS);
  return { tracks, coldStart, ...(notice ? { notice } : {}) };
}

import { db, sql } from 'sdk/db';
import { RECOMMENDATIONS_TTL_MS } from './config.js';
import { loadHistory, loadPerson, loadTasteTracks } from './listener.js';
import { saveMetadata } from './metadata.js';
import { artistSeed, buildPreferenceProfile, fallbackTiers, isColdStart, trendingSeed } from './recommendations.js';
import { LAST_WAVE_MS, loadSeedCandidates } from './seeds.js';
import { artistNames } from './songs.js';
import { loadTasteMap, NO_TASTE } from './taste.js';
import { DAY } from './util.js';
import { buildPool, dailyAnchors, freshArtists, pickNext, similarSeed, topicTiers, toTrack } from './wave.js';
import { hasSpareQuota } from './youtube.js';

/** What one request may ask YouTube for: a search costs 100 quota units, the rest 1 or 2. */
const SEARCHES_PER_REQUEST = 2;
const LOOKUPS_PER_REQUEST = 6;
/** Seeds are added until this many artists could play next, or this many tiers are loaded. */
const ENOUGH_ARTISTS = 12;
const MAX_TIERS = 10;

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

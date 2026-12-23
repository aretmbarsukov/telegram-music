import { cache, tasks } from 'sdk';
import { db, eq, sql } from 'sdk/db';
import { recommendationSeeds } from '../schema.js';
import { saveArtists } from './artists.js';
import { YouTubeError } from './errors.js';
import { loadHistory, loadPerson, loadTasteTracks } from './listener.js';
import { saveMetadata } from './metadata.js';
import { artistSeed, buildPreferenceProfile, findChannel, latestSeed, popularSeed, trackWeight } from './recommendations.js';
import { LAST_WAVE_MS, loadSeedCandidates } from './seeds.js';
import { artistKeys, isSong, songKey } from './songs.js';
import { chunks, DAY } from './util.js';
import { HUB_SHARE, similarSeed, tasteAnchors, tasteMap, TRACK_GAP } from './wave.js';
import { getVideos, hasSpareQuota, looksLikeMusic } from './youtube.js';

/** The taste map of a listener: built in the background once a day, kept among the seeds. */

const tasteKey = userId => `taste:${userId}`;
const BUILD_BUDGET = { lookups: 6, searches: 1 };
const MAP_ARTISTS = 40;
/** An artist with fewer songs found than this is searched for, but only the first few artists: a search is expensive. */
const ENOUGH_SONGS = 5;
const SEARCHED_ARTISTS = 4;
/** Played songs to place among the lists, the last played first. */
const NEAR_PLAYS = 500;

/** A map made by older rules serves until the new one is built, which starts at once. */
const RULES = 2;

export const NO_TASTE = { map: [], near: {}, genres: null, notMusic: [], common: [] };

/**
 * Empty until the first build is done.
 * map: see tasteMap in lib/wave.js
 * near: `[id of a loved track, closeness]` for every list of similar tracks a song of the map or of the history is in
 * genres, notMusic: see describeLoved; common: see loadCommon
 */
export async function loadTasteMap(userId, now) {
  const row = await db.select().from(recommendationSeeds).where(eq(recommendationSeeds.sourceKey, tasteKey(userId))).get();
  // Ten minutes are plenty for a build, and a lost task is asked for again.
  if (!(row?.expiresAt > now && row.candidates.rules === RULES) && await cache.incr(`taste-build:${userId}`, 1, { ttl: 600 }) === 1) await queueBuild(userId);
  return { ...NO_TASTE, ...row?.candidates };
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

/** Played tracks from before genres were kept get theirs, the last played first, a part in every run. */
async function describePlayed(userId, now) {
  const rows = await db.all(sql`SELECT h.video_id FROM playback_history h JOIN youtube_metadata m ON m.video_id = h.video_id
    WHERE h.user_id = ${userId} AND m.genres IS NULL AND m.status != 'UNAVAILABLE' GROUP BY h.video_id ORDER BY max(h.played_at) DESC LIMIT 100`);
  const ids = rows.map(row => row.video_id);
  const videos = new Map((await Promise.all(chunks(ids, 50).map(getVideos))).flat().map(video => [video.videoId, video]));
  await saveMetadata(ids.map(videoId => videos.get(videoId) ?? { videoId, availability: 'UNAVAILABLE' }), now);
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

/** What YouTube shows everyone: `[video id, share]` of the videos in many of the stored lists of similar tracks. */
async function loadCommon() {
  const rows = await db.all(sql`WITH lists AS (SELECT candidates FROM recommendation_seeds WHERE source_key LIKE 'similar:%' ORDER BY expires_at DESC LIMIT 200)
    SELECT json_extract(c.value, '$.youtubeVideoId') AS video_id, count(*) * 1.0 / (SELECT count(*) FROM lists) AS share
    FROM lists, json_each(lists.candidates) c WHERE (SELECT count(*) FROM lists) >= 20 GROUP BY video_id HAVING share >= ${HUB_SHARE}`);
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
 * each) and the popular and latest songs of the favourite artists (4 units, or
 * 100 for a search), cached for a week and shared. A run has time for a few of them, so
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
  try {
    if (first) {
      ({ genres, notMusic } = await describeLoved(taste, now));
      taste = await loadTasteTracks(userId, history, now);
    } else {
      await describePlayed(userId, now);
    }
  } catch (error) {
    if (!(error instanceof YouTubeError)) throw error;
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
  const known = new Set();
  const load = async seeds => {
    const result = await loadSeedCandidates(seeds.filter(({ sourceKey }) => !known.has(sourceKey) && known.add(sourceKey)), left, now);
    loaded.push(...result.candidates);
    notice ??= result.notice;
    return result.left === 0;
  };
  const ofChannels = (seed, list = artists) => list.filter(artist => artist.channelId).map(artist => seed(artist));
  let done = await load([...ofChannels(popularSeed), ...anchors.map(track => similarSeed(track)), ...ofChannels(latestSeed)]);
  const isFound = candidate => !candidate.sourceKey.startsWith('similar:');
  if (done) {
    const others = artists.filter(artist => !artist.channelId).map(artist => ({ ...artist, channelId: findChannel(artist, loaded) }));
    done = await load([...ofChannels(popularSeed, others), ...ofChannels(latestSeed, others)]);
  }
  if (done) {
    const songs = artist => new Set(loaded.filter(candidate => isFound(candidate) && artistKeys({ title: candidate.title, channel: candidate.artist }).includes(artist.key)).map(candidate => candidate.youtubeVideoId)).size;
    done = await load(artists.slice(0, SEARCHED_ARTISTS).filter(artist => songs(artist) < ENOUGH_SONGS).map(artist => artistSeed(artist.label))) || !spare;
  }
  const all = new Map([...anchors, ...chosenAnchors(person.chosen, loaded.filter(isFound))].map(track => [track.videoId, track]));
  if (done) done = await load([...all.values()].map(track => similarSeed(track)));

  const lists = new Map([...all.keys()].map(id => [id, []]));
  for (const candidate of loaded) if (!isFound(candidate)) lists.get(candidate.sourceKey.slice('similar:'.length)).push(candidate);
  const owned = new Set(music.filter(track => track.title).map(songKey));
  const heard = new Set(history.slice(0, TRACK_GAP.discovery).filter(track => track.title).map(songKey));
  const common = done || !row ? await loadCommon() : row.candidates.common ?? [];
  const map = tasteMap({ anchors: [...all.values()], lists, found: loaded.filter(isFound), owned, heard, profile, common: new Map(common) });
  const near = {};
  const wanted = new Set([...map.map(candidate => candidate.youtubeVideoId), ...history.slice(0, NEAR_PLAYS).map(track => track.videoId)]);
  for (const [id, list] of lists) {
    for (const [videoId, position] of [[id, 0], ...list.map(candidate => [candidate.youtubeVideoId, candidate.position])]) {
      if (wanted.has(videoId)) (near[videoId] ??= []).push([id, 1 - position / 100]);
    }
  }
  // Without searches the map may miss an artist, so it is built again sooner.
  const next = { candidates: { rules: RULES, map, near, genres, notMusic, common }, expiresAt: now + (spare && !notice ? DAY : DAY / 4) };
  await db.insert(recommendationSeeds).values({ sourceKey: tasteKey(userId), ...next })
    .onConflictDoUpdate({ target: recommendationSeeds.sourceKey, set: next }).run();
  return !notice && !done;
}

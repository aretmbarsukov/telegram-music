import { db, sql } from 'sdk/db';
import { describeArtists, loadArtists } from './artists.js';
import { outcomeOf, SEASON, YEAR } from './listening.js';
import { artistKeys, nameParts } from './songs.js';
import { getUser } from './users.js';
import { DAY, isoDurationToSeconds, MINUTE } from './util.js';

/** What the database knows about a listener of My Vibe. */

const genresOf = ({ genres }) => (genres ? JSON.parse(genres) : null);

/** Everything the listener liked, saved, played often, finished, skipped or disliked: one entry per video. */
export async function loadTasteTracks(userId, history, now) {
  const plays = new Map(history.map(track => [track.videoId, track.plays]));
  const rows = await db.all(sql`SELECT t.video_id, max(t.liked_at) AS liked_at, max(t.saved_at) AS saved_at, max(t.custom_title) AS custom_title,
      sum(t.finishes) AS finishes, sum(t.skips) AS skips, max(t.disliked) AS disliked,
      m.title, m.channel_title, m.channel_id, m.thumbnail_url, m.duration, m.genres, m.views, m.status
    FROM (
      SELECT video_id, created_at AS liked_at, NULL AS saved_at, NULL AS custom_title, 0 AS finishes, 0 AS skips, 0 AS disliked FROM favorites WHERE user_id = ${userId}
      UNION ALL
      SELECT i.video_id, NULL, i.created_at, i.custom_title, 0, 0, 0 FROM playlist_items i JOIN playlists p ON p.id = i.playlist_id
        LEFT JOIN youtube_sources s ON s.playlist_id = i.playlist_id
        -- An automatic YouTube mix is YouTube's choice, not the listener's.
        WHERE p.user_id = ${userId} AND NOT (i.origin = 'YOUTUBE_SYNC' AND coalesce(s.youtube_id, '') LIKE 'RD%')
      UNION ALL
      SELECT video_id, NULL, NULL, NULL, finishes, skips, disliked FROM track_signals WHERE user_id = ${userId}
      UNION ALL
      -- Skipping only says something about what My Vibe chose, and only in the first half: later it is "heard enough".
      SELECT video_id, NULL, NULL, NULL, coalesce(sum(heard >= 0.8 * duration), 0), coalesce(sum(source = 'vibe' AND heard < 0.5 * duration), 0), 0
        FROM playback_history WHERE user_id = ${userId} GROUP BY video_id HAVING count(heard) > 0 OR count(*) >= 3
    ) t LEFT JOIN youtube_metadata m ON m.video_id = t.video_id
    GROUP BY t.video_id LIMIT 5000`);
  return rows.map(row => ({
    videoId: row.video_id,
    title: row.title ?? row.custom_title,
    channel: row.channel_title,
    channelId: row.channel_id,
    thumbnail: row.thumbnail_url,
    duration: row.duration,
    genres: genresOf(row),
    views: row.views,
    available: row.status !== 'UNAVAILABLE',
    liked: row.liked_at !== null,
    likedAt: row.liked_at,
    inPlaylist: row.saved_at !== null,
    savedAt: row.saved_at,
    finishes: row.finishes,
    skips: row.skips,
    disliked: Boolean(row.disliked),
    plays: plays.get(row.video_id) ?? 0,
    ageDays: Math.max(0, now - (Math.max(row.liked_at, row.saved_at) || now)) / DAY,
  }));
}

/** One of these tracks, or what else is known about a video; without a title when that is nothing. */
export async function loadTrack(videoId, taste) {
  const known = taste.find(track => track.videoId === videoId && track.title);
  if (known) return known;
  const row = await db.get(sql`SELECT title, channel_title, channel_id, genres, views FROM youtube_metadata WHERE video_id = ${videoId}`);
  return { videoId, title: row?.title ?? '', channel: row?.channel_title ?? null, channelId: row?.channel_id ?? null, genres: row ? genresOf(row) : null, views: row?.views ?? null };
}

/** Played videos with their play counts, the last played first. */
export async function loadHistory(userId) {
  const rows = await db.all(sql`SELECT h.video_id, h.plays, m.title, m.channel_title
    FROM (SELECT video_id, count(*) AS plays, max(played_at) AS last_played FROM playback_history
      WHERE user_id = ${userId} GROUP BY video_id ORDER BY last_played DESC LIMIT 1000) h
    LEFT JOIN youtube_metadata m ON m.video_id = h.video_id ORDER BY h.last_played DESC`);
  return rows.map(row => ({ videoId: row.video_id, plays: row.plays, title: row.title, channel: row.channel_title }));
}

/** The plays to learn from: so many of the last ones, and from the same weeks a year ago. */
const LAST_PLAYS = 1000;
/** A longer pause ends a run of listening. */
const RUN_PAUSE = 45 * MINUTE;
/** Whoever goes on before so many seconds did not want the track. */
const QUICK_SKIP = 30;

/** Since when the listener has a liked or saved song of an artist. */
function lovedSince(taste) {
  const since = new Map();
  for (const track of taste) {
    const at = Math.min(track.likedAt ?? Infinity, track.savedAt ?? Infinity);
    if (!track.title || at === Infinity) continue;
    for (const artist of artistKeys(track)) since.set(artist, Math.min(at, since.get(artist) ?? Infinity));
  }
  return since;
}

/**
 * How the plays went, the oldest first: see learn in lib/listening.js.
 * `taste`: see loadTasteTracks. `playing` is the track going on: the next ones
 * are needed if it gets skipped, so it counts as skipped until half was heard.
 */
export async function loadPlays(userId, taste, { playing = null, now }) {
  const rows = await db.all(sql`SELECT h.video_id, h.played_at, h.heard, h.duration AS seconds, h.source, m.title, m.channel_title, m.duration, m.genres, m.views
    FROM (SELECT * FROM (SELECT * FROM playback_history WHERE user_id = ${userId} ORDER BY played_at DESC LIMIT ${LAST_PLAYS})
      UNION SELECT * FROM (SELECT * FROM playback_history WHERE user_id = ${userId} AND played_at BETWEEN ${now - YEAR - SEASON} AND ${now - YEAR + SEASON} ORDER BY played_at DESC LIMIT ${LAST_PLAYS})) h
    LEFT JOIN youtube_metadata m ON m.video_id = h.video_id ORDER BY h.played_at`);
  // The Mini App asks for the next tracks and stores the play at the same time.
  if (playing && rows.at(-1)?.video_id !== playing) {
    const row = await db.get(sql`SELECT title, channel_title, duration, genres, views FROM youtube_metadata WHERE video_id = ${playing}`);
    rows.push({ ...row, video_id: playing, played_at: now, heard: null, seconds: null, source: 'vibe' });
  }
  const tasteOf = new Map(taste.map(track => [track.videoId, track]));
  const since = lovedSince(taste);
  const plays = rows.map((row, index) => {
    const { likedAt = null, savedAt = null, disliked = false } = tasteOf.get(row.video_id) ?? {};
    const isLast = index === rows.length - 1;
    const end = isLast ? now : rows[index + 1].played_at;
    const seconds = row.seconds ?? isoDurationToSeconds(row.duration);
    let share = row.heard === null ? null : row.heard / seconds;
    // Older plays only tell when the next one started.
    if (share === null && !isLast && seconds > 0 && end - row.played_at < seconds * 1000 + 10 * MINUTE) share = Math.min(1, (end - row.played_at) / 1000 / seconds);
    if (isLast && row.video_id === playing) share = share >= 0.5 ? 1 : 0;
    // What the listener plays from the library says nothing about how welcome it
    // is in the stream, and a skip there is a search for another song. Older
    // plays do not tell where they come from: a saved song came from the library.
    const saved = (likedAt !== null && likedAt < row.played_at) || (savedAt !== null && savedAt < row.played_at);
    const fromLibrary = row.source !== 'vibe' && (row.heard !== null || saved);
    if (fromLibrary && share < 0.5) share = null;
    const likedNow = likedAt !== null && likedAt >= row.played_at && likedAt < end + 10 * MINUTE;
    return {
      videoId: row.video_id,
      title: row.title,
      channel: row.channel_title,
      genres: genresOf(row),
      views: row.views,
      at: row.played_at,
      pause: end - row.played_at,
      own: row.source === 'vibe' ? saved : null,
      known: saved || fromLibrary ? null : artistKeys({ title: row.title, channel: row.channel_title }).flatMap(nameParts).some(artist => since.get(artist) < row.played_at),
      quick: share !== null && !likedNow && (row.heard ?? share * seconds) < QUICK_SKIP,
      outcome: outcomeOf({ liked: likedNow, disliked, share }),
      current: false,
    };
  });
  for (let index = plays.length - 1; index >= 0 && plays[index].pause < RUN_PAUSE; index--) plays[index].current = true;
  return plays.filter(play => play.title);
}

/** What is known about the listener besides tracks: see buildPreferenceProfile. */
export async function loadPerson(userId) {
  const [user, names] = await Promise.all([getUser(userId), loadArtists(userId)]);
  return { chosen: describeArtists(names), locale: user?.languageCode ?? null };
}

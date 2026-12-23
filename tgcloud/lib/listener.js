import { db, sql } from 'sdk/db';
import { describeArtists, loadArtists } from './artists.js';
import { getUser } from './users.js';
import { DAY } from './util.js';

/** What the database knows about a listener of My Vibe. */

/** Everything the listener liked, saved, played often, finished, skipped or disliked: one entry per video. */
export async function loadTasteTracks(userId, history, now) {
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
export async function loadHistory(userId) {
  const rows = await db.all(sql`SELECT h.video_id, h.plays, m.title, m.channel_title
    FROM (SELECT video_id, count(*) AS plays, max(played_at) AS last_played FROM playback_history
      WHERE user_id = ${userId} GROUP BY video_id ORDER BY last_played DESC LIMIT 1000) h
    LEFT JOIN youtube_metadata m ON m.video_id = h.video_id ORDER BY h.last_played DESC`);
  return rows.map(row => ({ videoId: row.video_id, plays: row.plays, title: row.title, channel: row.channel_title }));
}

/** What is known about the listener besides tracks: see buildPreferenceProfile. */
export async function loadPerson(userId) {
  const [user, names] = await Promise.all([getUser(userId), loadArtists(userId)]);
  return { chosen: describeArtists(names), locale: user?.languageCode ?? null };
}

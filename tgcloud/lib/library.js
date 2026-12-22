import { db, and, eq, sql } from 'sdk/db';
import { favorites, playbackHistory } from '../schema.js';
import { getMetadata, markMetadataFailed, METADATA_COLUMNS, saveMetadata, trackView } from './metadata.js';
import { AppError, YouTubeError } from './errors.js';
import { iso, newId } from './util.js';
import { getPlaylist, getVideo, parseYouTubeUrl, searchMusicTracks } from './youtube.js';

export async function listFavorites(userId) {
  const rows = await db.all(sql`SELECT f.video_id, ${METADATA_COLUMNS}
    FROM favorites f LEFT JOIN youtube_metadata m ON m.video_id = f.video_id
    WHERE f.user_id = ${userId} ORDER BY f.created_at DESC`);
  return rows.map(row => ({ videoId: row.video_id, ...trackView(row) }));
}

export async function addFavorite(userId, videoId) {
  await db.insert(favorites).values({ userId, videoId, createdAt: Date.now() }).onConflictDoNothing().run();
}

export async function removeFavorite(userId, videoId) {
  await db.delete(favorites).where(and(eq(favorites.userId, userId), eq(favorites.videoId, videoId))).run();
}

export async function listHistory(userId) {
  const rows = await db.all(sql`SELECT h.id, h.video_id, h.played_at, ${METADATA_COLUMNS}
    FROM playback_history h LEFT JOIN youtube_metadata m ON m.video_id = h.video_id
    WHERE h.user_id = ${userId} ORDER BY h.played_at DESC LIMIT 30`);
  return rows.map(row => ({ id: row.id, videoId: row.video_id, playedAt: iso(row.played_at), ...trackView(row) }));
}

export async function addHistory(userId, videoId) {
  await db.insert(playbackHistory).values({ id: newId(), userId, videoId, playedAt: Date.now() }).run();
}

/** What a pasted YouTube link points to. */
export async function previewLink(url) {
  const link = parseYouTubeUrl(url);
  if (!link) throw new AppError('Unsupported YouTube link');
  if (link.kind === 'playlist') return { kind: 'playlist', ...await getPlaylist(link.id) };
  try {
    const video = await getVideo(link.id);
    await saveMetadata([video]);
    return { kind: 'video', ...video };
  } catch (error) {
    if (error instanceof YouTubeError && await getMetadata(link.id)) await markMetadataFailed([link.id], error.reason);
    throw error;
  }
}

/** Search results, each with the user's playlists that already contain it. */
export async function searchTracks(userId, query) {
  const tracks = await searchMusicTracks(query);
  await saveMetadata(tracks);
  if (!tracks.length) return { tracks: [] };
  const rows = await db.all(sql`SELECT i.playlist_id, i.video_id FROM playlist_items i JOIN playlists p ON p.id = i.playlist_id
    WHERE p.user_id = ${userId} AND i.video_id IN (SELECT value FROM json_each(${JSON.stringify(tracks.map(track => track.videoId))}))`);
  return {
    tracks: tracks.map(track => ({ ...track, playlistIds: rows.filter(row => row.video_id === track.videoId).map(row => row.playlist_id) })),
  };
}

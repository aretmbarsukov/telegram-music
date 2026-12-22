import { db, and, eq, lt, ne, or } from 'sdk/db';
import { playlistItems, youtubeSources } from '../schema.js';
import { AppError, YouTubeError } from './errors.js';
import { failureStatus, markMetadataFailed, saveMetadata } from './metadata.js';
import { notifyAddedTracks } from './notifications.js';
import { getSource, ownPlaylist, touchPlaylist, uniqueTracks, writeSyncedItems } from './playlists.js';
import { DAY, HOUR, iso, MINUTE } from './util.js';
import { getPlaylist, getPlaylistItems, isMix } from './youtube.js';

/** A sync that has been RUNNING longer than this died without cleaning up. */
export const STUCK_AFTER = 30 * MINUTE;

/** Claims the source, so two runs never sync the same playlist at once. */
async function claim(source, now) {
  const claimed = await db.update(youtubeSources)
    .set({ status: 'RUNNING', lastAttemptAt: now, lastError: null })
    .where(and(eq(youtubeSources.id, source.id), or(ne(youtubeSources.status, 'RUNNING'), lt(youtubeSources.lastAttemptAt, now - STUCK_AFTER))))
    .returning({ id: youtubeSources.id });
  if (!claimed.length) throw new AppError('Synchronization is already running', 'BUSY');
}

/** One-way sync of a YouTube playlist into the library; notifies about new tracks. */
export async function syncSource(source) {
  const now = Date.now();
  await claim(source, now);
  try {
    const [remote, items] = await Promise.all([getPlaylist(source.youtubeId), getPlaylistItems(source.youtubeId)]);
    const tracks = uniqueTracks(items);
    // A mix is different every time, so it is refreshed once a day at most.
    const interval = Math.max(source.intervalMins * MINUTE, isMix(source.youtubeId) ? DAY : 0);
    await saveMetadata(tracks, now);
    const result = await writeSyncedItems(source.playlistId, tracks, now);
    await db.update(youtubeSources).set({
      status: 'SUCCESS', cachedTitle: remote.title, cachedThumbnailUrl: remote.thumbnail, metadataStatus: 'FRESH', metadataAt: now,
      lastSuccessAt: now, nextSyncAt: now + interval, lastError: null,
    }).where(eq(youtubeSources.id, source.id)).run();
    await touchPlaylist(source.playlistId);
    await notifyAddedTracks({ ...source, cachedTitle: remote.title }, result.added);
    return {
      added: result.added.length,
      removed: result.removed,
      total: result.total,
      unavailable: items.filter(item => !item.videoId || item.availability !== 'AVAILABLE').length,
      syncedAt: iso(now),
    };
  } catch (error) {
    await recordFailure(source, error);
    throw error;
  }
}

async function recordFailure(source, error) {
  const now = Date.now();
  const reason = error instanceof YouTubeError ? error.reason : 'sync_error';
  const unavailable = reason === 'playlist_unavailable' || reason === 'playlistNotFound';
  const metadataStatus = failureStatus(source.metadataAt, now);
  await db.update(youtubeSources).set({
    status: unavailable ? 'UNAVAILABLE' : 'FAILED',
    metadataStatus,
    ...(metadataStatus === 'EXPIRED' ? { cachedTitle: null, cachedThumbnailUrl: null } : {}),
    nextSyncAt: now + (unavailable ? HOUR : 5 * MINUTE),
    lastError: String(error?.message ?? error).slice(0, 250),
  }).where(eq(youtubeSources.id, source.id)).run();
  const items = await db.select({ videoId: playlistItems.videoId }).from(playlistItems)
    .where(and(eq(playlistItems.playlistId, source.playlistId), eq(playlistItems.origin, 'YOUTUBE_SYNC'))).all();
  await markMetadataFailed(items.map(item => item.videoId), reason.slice(0, 64), now);
}

/** Manual sync from the Mini App or the bot. */
export async function syncPlaylist(userId, playlistId) {
  await ownPlaylist(userId, playlistId);
  const source = await getSource(playlistId);
  if (!source) throw new AppError('Synchronized playlist not found', 'NOT_FOUND');
  return syncSource(source);
}

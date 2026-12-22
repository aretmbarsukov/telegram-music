import { db, and, eq, desc, gt, inArray, max, sql } from 'sdk/db';
import { playlists, playlistItems, youtubeSources } from '../schema.js';
import { AppError } from './errors.js';
import { METADATA_COLUMNS, saveMetadata, trackView } from './metadata.js';
import { getUser } from './users.js';
import { chunks, iso, MINUTE, newId } from './util.js';
import { getPlaylist as fetchPlaylist, getPlaylistItems, parseYouTubeUrl } from './youtube.js';

export const DEFAULT_TITLE = 'YouTube playlist';

/** The playlist row if it belongs to the user, else an AppError. */
export async function ownPlaylist(userId, playlistId) {
  const playlist = await db.select().from(playlists).where(and(eq(playlists.id, playlistId), eq(playlists.userId, userId))).get();
  if (!playlist) throw new AppError('Playlist not found', 'NOT_FOUND');
  return playlist;
}

export const getSource = playlistId => db.select().from(youtubeSources).where(eq(youtubeSources.playlistId, playlistId)).get();

function sourceView(source) {
  return source && {
    youtubeId: source.youtubeId,
    cachedTitle: source.cachedTitle,
    cachedThumbnailUrl: source.cachedThumbnailUrl,
    metadataStatus: source.metadataStatus,
    status: source.status,
    lastSuccessAt: iso(source.lastSuccessAt),
  };
}

/** All playlists of a user, most recently changed first. */
export async function listPlaylists(userId) {
  const [rows, sources, counts] = await Promise.all([
    db.select().from(playlists).where(eq(playlists.userId, userId)).orderBy(desc(playlists.updatedAt)).all(),
    db.select().from(youtubeSources).where(eq(youtubeSources.ownerId, userId)).all(),
    db.all(sql`SELECT i.playlist_id, count(*) AS total FROM playlist_items i JOIN playlists p ON p.id = i.playlist_id WHERE p.user_id = ${userId} GROUP BY i.playlist_id`),
  ]);
  const sourceByPlaylist = new Map(sources.map(source => [source.playlistId, source]));
  const countByPlaylist = new Map(counts.map(row => [row.playlist_id, row.total]));
  return rows.map(row => {
    const source = sourceByPlaylist.get(row.id);
    return {
      id: row.id,
      name: row.title ?? source?.cachedTitle ?? DEFAULT_TITLE,
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
      trackCount: countByPlaylist.get(row.id) ?? 0,
      artworkUrl: row.artworkUrl ?? source?.cachedThumbnailUrl ?? null,
      youtube: sourceView(source) ?? null,
    };
  });
}

/** One playlist with its tracks in playback order. */
export async function getPlaylist(userId, playlistId) {
  const playlist = await ownPlaylist(userId, playlistId);
  const [source, rows] = await Promise.all([
    getSource(playlistId),
    db.all(sql`SELECT i.id, i.video_id, i.origin, i.position, i.custom_title, ${METADATA_COLUMNS}
      FROM playlist_items i LEFT JOIN youtube_metadata m ON m.video_id = i.video_id
      WHERE i.playlist_id = ${playlistId} ORDER BY i.position`),
  ]);
  return {
    id: playlist.id,
    name: playlist.title ?? source?.cachedTitle ?? DEFAULT_TITLE,
    items: rows.map(row => ({ id: row.id, origin: row.origin, position: row.position, track: { id: row.video_id, ...trackView(row) } })),
    youtube: sourceView(source) ?? null,
  };
}

export async function createPlaylist(userId, name) {
  const now = Date.now();
  const id = newId();
  await db.insert(playlists).values({ id, userId, title: name, createdAt: now, updatedAt: now }).run();
  return { id, name, createdAt: iso(now), trackCount: 0 };
}

export async function touchPlaylist(playlistId, changes = {}) {
  const updatedAt = Date.now();
  await db.update(playlists).set({ ...changes, updatedAt }).where(eq(playlists.id, playlistId)).run();
  return updatedAt;
}

export async function renamePlaylist(userId, playlistId, name) {
  await ownPlaylist(userId, playlistId);
  const updatedAt = await touchPlaylist(playlistId, { title: name });
  return { id: playlistId, name, updatedAt: iso(updatedAt) };
}

/** No foreign keys on the platform: children go first, the playlist last. */
async function dropPlaylist(playlistId) {
  await db.delete(playlistItems).where(eq(playlistItems.playlistId, playlistId)).run();
  await db.delete(youtubeSources).where(eq(youtubeSources.playlistId, playlistId)).run();
  await db.delete(playlists).where(eq(playlists.id, playlistId)).run();
}

export async function deletePlaylist(userId, playlistId) {
  await ownPlaylist(userId, playlistId);
  await dropPlaylist(playlistId);
}

export async function addTrack(userId, playlistId, { videoId, title }) {
  await ownPlaylist(userId, playlistId);
  const last = await db.select({ position: max(playlistItems.position) }).from(playlistItems).where(eq(playlistItems.playlistId, playlistId)).get();
  const known = await db.get(sql`SELECT 1 AS known FROM youtube_metadata WHERE video_id = ${videoId} AND status = 'FRESH'`);
  const added = await db.insert(playlistItems).values({
    id: newId(),
    playlistId,
    videoId,
    origin: 'LOCAL',
    customTitle: known ? null : title || null,
    position: (last?.position ?? -1) + 1,
    createdAt: Date.now(),
  }).onConflictDoNothing().returning({ id: playlistItems.id });
  if (!added.length) throw new AppError('Track already exists in this playlist', 'DUPLICATE');
  await touchPlaylist(playlistId);
  return { id: added[0].id, videoId, origin: 'LOCAL' };
}

export async function removeTrack(userId, playlistId, itemId) {
  await ownPlaylist(userId, playlistId);
  const [removed] = await db.delete(playlistItems)
    .where(and(eq(playlistItems.id, itemId), eq(playlistItems.playlistId, playlistId)))
    .returning({ position: playlistItems.position });
  if (!removed) throw new AppError('Track not found', 'NOT_FOUND');
  await db.update(playlistItems).set({ position: sql`position - 1` })
    .where(and(eq(playlistItems.playlistId, playlistId), gt(playlistItems.position, removed.position))).run();
  await touchPlaylist(playlistId);
}

/**
 * Makes the synced part of a playlist equal to `tracks` (unique, with videoId).
 * Tracks the user added by hand keep their place after the synced ones. There
 * are no transactions here, so rows are written before stale ones are removed:
 * a run that stops halfway leaves extra tracks, never a half-empty playlist,
 * and the next sync finishes the job.
 */
export async function writeSyncedItems(playlistId, tracks, now = Date.now()) {
  const items = await db.select().from(playlistItems).where(eq(playlistItems.playlistId, playlistId)).orderBy(playlistItems.position).all();
  const locals = items.filter(item => item.origin === 'LOCAL');
  const localIds = new Set(locals.map(item => item.videoId));
  const before = items.filter(item => item.origin === 'YOUTUBE_SYNC').map(item => item.videoId);
  const synced = tracks.filter(track => !localIds.has(track.videoId));
  const after = new Set(synced.map(track => track.videoId));
  const beforeSet = new Set(before);

  const rows = synced.map((track, position) => ({
    id: newId(), playlistId, videoId: track.videoId, origin: 'YOUTUBE_SYNC', sourceItemId: track.sourceItemId, position, createdAt: now,
  }));
  for (const batch of chunks(rows, 100)) {
    await db.insert(playlistItems).values(batch).onConflictDoUpdate({
      target: [playlistItems.playlistId, playlistItems.videoId],
      set: { position: sql.raw('excluded.position'), sourceItemId: sql.raw('excluded.source_item_id') },
    }).run();
  }
  const removed = before.filter(videoId => !after.has(videoId));
  for (const batch of chunks(removed, 200)) {
    await db.delete(playlistItems).where(and(
      eq(playlistItems.playlistId, playlistId), eq(playlistItems.origin, 'YOUTUBE_SYNC'), inArray(playlistItems.videoId, batch),
    )).run();
  }
  for (const [index, item] of locals.entries()) {
    const position = synced.length + index;
    if (item.position !== position) await db.update(playlistItems).set({ position }).where(eq(playlistItems.id, item.id)).run();
  }
  return { added: synced.filter(track => !beforeSet.has(track.videoId)), removed: removed.length, total: tracks.length };
}

/** Remote playlist items → unique playable tracks. */
export const uniqueTracks = items => [...new Map(items.filter(item => item.videoId).map(item => [item.videoId, item])).values()];

export async function importPlaylist(userId, url) {
  const link = parseYouTubeUrl(url);
  if (link?.kind !== 'playlist') throw new AppError('A YouTube playlist link is required');
  const existing = await db.select().from(youtubeSources)
    .where(and(eq(youtubeSources.ownerId, userId), eq(youtubeSources.youtubeId, link.id))).get();
  if (existing) throw new AppError('This YouTube playlist is already in your library', 'DUPLICATE');

  const [remote, items, user] = await Promise.all([fetchPlaylist(link.id), getPlaylistItems(link.id), getUser(userId)]);
  const tracks = uniqueTracks(items);
  const now = Date.now();
  const intervalMins = user?.syncIntervalMins ?? 30;
  const playlistId = newId();
  await db.insert(playlists).values({ id: playlistId, userId, title: null, createdAt: now, updatedAt: now }).run();
  try {
    const source = await db.insert(youtubeSources).values({
      id: newId(), playlistId, ownerId: userId, youtubeId: remote.id, cachedTitle: remote.title, cachedThumbnailUrl: remote.thumbnail,
      metadataStatus: 'FRESH', metadataAt: now, status: 'SUCCESS', intervalMins, lastSuccessAt: now, nextSyncAt: now + intervalMins * MINUTE,
    }).onConflictDoNothing().returning({ id: youtubeSources.id });
    if (!source.length) throw new AppError('This YouTube playlist is already in your library', 'DUPLICATE');
    await saveMetadata(tracks, now);
    await writeSyncedItems(playlistId, tracks, now);
  } catch (error) {
    await dropPlaylist(playlistId);
    throw error;
  }
  return {
    id: playlistId,
    name: remote.title,
    sourcePlaylistId: remote.id,
    trackCount: tracks.length,
    unavailableCount: items.filter(item => !item.videoId || item.availability !== 'AVAILABLE').length,
  };
}

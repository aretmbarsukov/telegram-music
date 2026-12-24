import { db, eq, inArray, sql } from 'sdk/db';
import { youtubeMetadata } from '../schema.js';
import { chunks, DAY, HOUR } from './util.js';

const EXPIRY = 30 * DAY;

/** Saves metadata of tracks that came from the YouTube Data API. */
export async function saveMetadata(tracks, now = Date.now()) {
  const rows = [...new Map(tracks.filter(track => track.videoId).map(track => [track.videoId, track])).values()].map(track => {
    const available = track.availability !== 'UNAVAILABLE';
    return {
      videoId: track.videoId,
      title: available ? track.title : null,
      channelTitle: available ? track.channel ?? null : null,
      channelId: available ? track.channelId ?? null : null,
      thumbnailUrl: available ? track.thumbnail ?? null : null,
      duration: available ? track.duration ?? null : null,
      genres: available ? track.genres ?? null : null,
      views: available ? track.views ?? null : null,
      status: available ? 'FRESH' : 'UNAVAILABLE',
      refreshedAt: now,
      retryAt: null,
      lastErrorCode: null,
    };
  });
  // Playlist pages carry no duration, genres or views nor, sometimes, the channel
  // id: keep the values an earlier videos.list call stored.
  const keep = column => sql.raw(`CASE WHEN excluded.status = 'UNAVAILABLE' THEN NULL ELSE coalesce(excluded.${column}, youtube_metadata.${column}) END`);
  for (const batch of chunks(rows, 50)) {
    await db.insert(youtubeMetadata).values(batch).onConflictDoUpdate({
      target: youtubeMetadata.videoId,
      set: {
        title: sql.raw('excluded.title'),
        channelTitle: sql.raw('excluded.channel_title'),
        thumbnailUrl: sql.raw('excluded.thumbnail_url'),
        channelId: keep('channel_id'),
        duration: keep('duration'),
        genres: keep('genres'),
        views: keep('views'),
        status: sql.raw('excluded.status'),
        refreshedAt: now,
        retryAt: null,
        lastErrorCode: null,
      },
    }).run();
  }
}

export function failureStatus(refreshedAt, now) {
  return refreshedAt && now - refreshedAt >= EXPIRY ? 'EXPIRED' : 'STALE';
}

/** Marks metadata whose refresh failed; expired rows lose their cached fields. */
export async function markMetadataFailed(videoIds, errorCode, now = Date.now()) {
  for (const ids of chunks([...new Set(videoIds)], 200)) {
    const rows = await db.select({ videoId: youtubeMetadata.videoId, refreshedAt: youtubeMetadata.refreshedAt })
      .from(youtubeMetadata).where(inArray(youtubeMetadata.videoId, ids)).all();
    const expired = rows.filter(row => failureStatus(row.refreshedAt, now) === 'EXPIRED').map(row => row.videoId);
    const stale = rows.filter(row => !expired.includes(row.videoId)).map(row => row.videoId);
    if (expired.length) {
      await db.update(youtubeMetadata)
        .set({ title: null, channelTitle: null, thumbnailUrl: null, duration: null, genres: null, views: null, status: 'EXPIRED', retryAt: null, lastErrorCode: errorCode })
        .where(inArray(youtubeMetadata.videoId, expired)).run();
    }
    if (stale.length) {
      await db.update(youtubeMetadata).set({ status: 'STALE', retryAt: now + 6 * HOUR, lastErrorCode: errorCode })
        .where(inArray(youtubeMetadata.videoId, stale)).run();
    }
  }
}

export const getMetadata = videoId => db.select().from(youtubeMetadata).where(eq(youtubeMetadata.videoId, videoId)).get();

/**
 * The track shape the Mini App renders, from a raw SQL row that selected
 * METADATA_COLUMNS (and maybe `custom_title`) next to `video_id`.
 */
export const METADATA_COLUMNS = sql.raw('m.title, m.channel_title, m.thumbnail_url, m.duration, m.status AS metadata_status');

export function trackView(row) {
  return {
    title: row.custom_title ?? row.title ?? (row.metadata_status === 'EXPIRED' ? 'YouTube metadata expired' : 'YouTube video'),
    channel: row.channel_title ?? null,
    thumbnail: row.thumbnail_url ?? null,
    duration: row.duration ?? null,
    availability: row.metadata_status === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'AVAILABLE',
    metadataStatus: row.metadata_status ?? 'EXPIRED',
  };
}

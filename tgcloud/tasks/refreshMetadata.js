import { db, and, asc, isNull, like, lt, lte, ne, or } from 'sdk/db';
import { recommendationSeeds, youtubeMetadata } from '../schema.js';
import { YouTubeError } from '../lib/errors.js';
import { markMetadataFailed, saveMetadata } from '../lib/metadata.js';
import { DAY } from '../lib/util.js';
import { getVideos } from '../lib/youtube.js';

const BATCHES = 4;

/**
 * Scheduled hourly. YouTube's policy allows 30 days of cached metadata: rows
 * are refreshed from day 25, 50 per API request.
 */
export default async function refreshMetadata() {
  const now = Date.now();
  // Seeds live 7 days and serve as a fallback for a while; none may pass day 30.
  await db.delete(recommendationSeeds).where(lt(recommendationSeeds.expiresAt, now - 22 * DAY)).run();
  // A taste map is built from seeds, so what it holds is older than the map itself.
  await db.delete(recommendationSeeds).where(and(like(recommendationSeeds.sourceKey, 'taste:%'), lt(recommendationSeeds.expiresAt, now - DAY))).run();

  let checked = 0;
  for (let batch = 0; batch < BATCHES; batch++) {
    const rows = await db.select({ videoId: youtubeMetadata.videoId }).from(youtubeMetadata)
      .where(and(
        ne(youtubeMetadata.status, 'EXPIRED'),
        lt(youtubeMetadata.refreshedAt, now - 25 * DAY),
        or(isNull(youtubeMetadata.retryAt), lte(youtubeMetadata.retryAt, now)),
      ))
      .orderBy(asc(youtubeMetadata.refreshedAt)).limit(50).all();
    if (!rows.length) break;
    const ids = rows.map(row => row.videoId);
    try {
      const videos = new Map((await getVideos(ids)).map(video => [video.videoId, video]));
      await saveMetadata(ids.map(videoId => videos.get(videoId) ?? { videoId, availability: 'UNAVAILABLE' }), now);
    } catch (error) {
      if (!(error instanceof YouTubeError)) throw error;
      await markMetadataFailed(ids, error.reason, now);
    }
    checked += ids.length;
  }
  return { checked };
}

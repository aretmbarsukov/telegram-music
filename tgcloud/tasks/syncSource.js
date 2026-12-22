import { db, eq } from 'sdk/db';
import { youtubeSources } from '../schema.js';
import { AppError } from '../lib/errors.js';
import { syncSource } from '../lib/sync.js';

/** Background sync of one playlist, queued by syncDue. */
export default async function run({ sourceId }) {
  const source = await db.select().from(youtubeSources).where(eq(youtubeSources.id, sourceId)).get();
  // Deleted, or already synced since it was queued.
  if (!source || source.nextSyncAt > Date.now()) return;
  try {
    await syncSource(source);
  } catch (error) {
    // The failure and the retry time are stored on the source.
    if (!(error instanceof AppError)) throw error;
    console.warn('YouTube sync failed', sourceId, error.message);
  }
}

import { tasks } from 'sdk';
import { db, and, asc, lt, lte, ne, or } from 'sdk/db';
import { youtubeSources } from '../schema.js';
import { STUCK_AFTER } from '../lib/sync.js';

/** Scheduled every 5 minutes: queues one syncSource task per playlist that is due. */
export default async function syncDue() {
  const now = Date.now();
  const due = await db.select({ id: youtubeSources.id }).from(youtubeSources)
    .where(and(lte(youtubeSources.nextSyncAt, now), or(ne(youtubeSources.status, 'RUNNING'), lt(youtubeSources.lastAttemptAt, now - STUCK_AFTER))))
    .orderBy(asc(youtubeSources.nextSyncAt))
    .limit(10) // the platform allows 10 enqueues per run; the rest go with the next tick
    .all();
  for (const { id } of due) await tasks.enqueue('syncSource', { sourceId: id });
  return { queued: due.length };
}

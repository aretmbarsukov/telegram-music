import { db } from 'sdk/db';
import * as schema from '../schema.js';
import { chunks } from '../lib/util.js';

const TABLES = ['users', 'playlists', 'playlistItems', 'youtubeSources', 'favorites', 'playbackHistory', 'youtubeMetadata'];

/**
 * One batch of the one-time import from the old PostgreSQL database, sent by
 * scripts/migrate-to-tgcloud.mjs. Existing rows are left alone, so the script
 * can be run again. Delete this file and the script once the move is done.
 */
export default async function importData({ table, rows }) {
  if (!TABLES.includes(table)) throw new Error(`Unknown table ${table}`);
  let inserted = 0;
  for (const batch of chunks(rows, 50)) {
    inserted += (await db.insert(schema[table]).values(batch).onConflictDoNothing().run()).rowsAffected;
  }
  return { table, received: rows.length, inserted };
}

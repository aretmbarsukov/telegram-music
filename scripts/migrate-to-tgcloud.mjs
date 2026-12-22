// One-time copy of the library from the old PostgreSQL (Neon) database to
// Telegram Serverless: `npm run tg:import`. Reads DATABASE_URL from .env, never
// writes to PostgreSQL, and skips rows that are already there, so it can be
// run again.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ms = column => `(extract(epoch from ${column}) * 1000)::bigint::float8`;

// Column aliases are the property names of tgcloud/schema.js.
const QUERIES = {
  users: `SELECT u."telegramId"::float8 AS id, u.username, u."firstName", u."lastName", u."languageCode",
      coalesce(s.language, 'uk') AS language, coalesce(s."syncIntervalMins", 30) AS "syncIntervalMins",
      coalesce(s."notificationsEnabled", true) AS "notificationsEnabled", ${ms('u."createdAt"')} AS "createdAt"
    FROM "User" u LEFT JOIN "UserSettings" s ON s."userId" = u.id`,
  playlists: `SELECT p.id, u."telegramId"::float8 AS "userId", p.title, p."artworkUrl",
      ${ms('p."createdAt"')} AS "createdAt", ${ms('p."updatedAt"')} AS "updatedAt"
    FROM "Playlist" p JOIN "User" u ON u.id = p."userId"`,
  playlistItems: `SELECT i.id, i."playlistId", t."youtubeVideoId" AS "videoId", i.origin::text AS origin, i."sourceItemId",
      i."customTitle", i.position, ${ms('i."createdAt"')} AS "createdAt"
    FROM "PlaylistItem" i JOIN "Track" t ON t.id = i."trackId" ORDER BY i."playlistId", i.position`,
  youtubeSources: `SELECT s.id, s."playlistId", u."telegramId"::float8 AS "ownerId", s."youtubeId", s."cachedTitle", s."cachedThumbnailUrl",
      s."metadataStatus"::text AS "metadataStatus", ${ms('s."metadataAt"')} AS "metadataAt",
      CASE WHEN s.status = 'RUNNING' THEN 'FAILED' ELSE s.status::text END AS status, s."intervalMins",
      ${ms('s."lastAttemptAt"')} AS "lastAttemptAt", ${ms('s."lastSuccessAt"')} AS "lastSuccessAt", ${ms('s."nextSyncAt"')} AS "nextSyncAt", s."lastError"
    FROM "YouTubeSource" s JOIN "User" u ON u.id = s."ownerUserId"`,
  favorites: `SELECT u."telegramId"::float8 AS "userId", t."youtubeVideoId" AS "videoId", ${ms('f."createdAt"')} AS "createdAt"
    FROM "Favorite" f JOIN "User" u ON u.id = f."userId" JOIN "Track" t ON t.id = f."trackId"`,
  playbackHistory: `SELECT h.id, u."telegramId"::float8 AS "userId", t."youtubeVideoId" AS "videoId", ${ms('h."playedAt"')} AS "playedAt"
    FROM "PlaybackHistory" h JOIN "User" u ON u.id = h."userId" JOIN "Track" t ON t.id = h."trackId"`,
  youtubeMetadata: `SELECT "videoId", title, "channelTitle", "channelId", "thumbnailUrl", duration, status::text AS status,
      ${ms('"refreshedAt"')} AS "refreshedAt", ${ms('"retryAt"')} AS "retryAt", "lastErrorCode"
    FROM "YouTubeMetadata"`,
};

// The rows travel as a command-line argument, and Windows caps a command at 32 KB.
const MAX_ARGUMENT = 20_000;

/** Splits rows into batches whose JSON, escaped for a command line, fits the limit. */
export function toBatches(rows, limit = MAX_ARGUMENT) {
  const batches = [];
  let size = Infinity;
  for (const row of rows) {
    const json = JSON.stringify(row);
    const length = json.length + (json.match(/["\\]/g)?.length ?? 0) + 1;
    if (size + length > limit) {
      batches.push([]);
      size = 0;
    }
    batches.at(-1).push(row);
    size += length;
  }
  return batches;
}

/** `query(sql)` returns rows, `send(table, rows)` delivers one batch. */
export async function copyLibrary(query, send, log = console.log) {
  for (const [table, sql] of Object.entries(QUERIES)) {
    const rows = await query(sql);
    const batches = toBatches(rows);
    log(`${table}: ${rows.length}`);
    for (const batch of batches) await send(table, batch);
  }
}

function runTgcloud(table, rows) {
  const manifest = createRequire(import.meta.url).resolve('@tgcloud/cli/package.json');
  const cli = join(dirname(manifest), 'bin/tgcloud.js');
  const result = spawnSync(process.execPath, [cli, 'run', 'tasks/importData', JSON.stringify({ table, rows })], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Import of ${table} failed:\n${result.stdout}\n${result.stderr}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await import('dotenv/config');
  if (!process.env.DATABASE_URL) throw new Error('Put DATABASE_URL (the Neon address) into .env first');
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await copyLibrary(async sql => (await client.query(sql)).rows, runTgcloud);
    console.log('Done. The PostgreSQL database was not changed.');
  } finally {
    await client.end();
  }
}

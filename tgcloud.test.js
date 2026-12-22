import './scripts/local-tgcloud/register.js';
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createFakeYouTube } from './scripts/local-tgcloud/fake-youtube.js';
import { copyLibrary, toBatches } from './scripts/migrate-to-tgcloud.mjs';
import { resolveEndpoint } from './public/js/serverless-api.js';

const { local, kv } = await import('./scripts/local-tgcloud/sdk.js');
const { createTables, db, eq } = await import('./scripts/local-tgcloud/sdk-db.js');
const schema = await import('./tgcloud/schema.js');
const { default: onMessage } = await import('./tgcloud/handlers/message.js');
const { default: onCallbackQuery } = await import('./tgcloud/handlers/callback_query.js');

const mira = { id: 7654321, first_name: 'Mira', language_code: 'uk' };
const other = { id: 1111111, first_name: 'Oleh' };
const PLAYLIST_URL = 'https://www.youtube.com/playlist?list=PLdemo123';
let youtube;

async function call(name, input = {}, user = mira) {
  const { default: endpoint } = await import(`./tgcloud/endpoints/${name}.js`);
  return JSON.parse(JSON.stringify(await endpoint(input, { initData: { user } })));
}
const task = async (name, input = {}) => (await import(`./tgcloud/tasks/${name}.js`)).default(input, {});
const say = (text, from = mira) => onMessage({ from, chat: { id: from.id }, text });
const press = (data, from = mira) => onCallbackQuery({ id: 'q', from, data, message: { message_id: 3, chat: { id: from.id } } });
const sent = method => local.apiCalls.filter(entry => entry.method === method).map(entry => entry.params);
const buttons = params => params.reply_markup.inline_keyboard.flat();

beforeEach(async () => {
  createTables(schema);
  local.reset();
  youtube = createFakeYouTube();
  local.fetch = youtube.fetch;
  await kv.set('config:youtubeApiKey', 'key');
  await kv.set('config:appOrigin', 'https://app1.tgcloud.ai');
  await call('getMe');
});

test('imports a playlist and shows it with metadata, only to its owner', async () => {
  const created = await call('importPlaylist', { url: PLAYLIST_URL });
  assert.equal(created.trackCount, 3);
  const [summary] = await call('listPlaylists');
  assert.equal(summary.name, 'Luna demo playlist');
  assert.equal(summary.trackCount, 3);
  assert.equal(summary.youtube.youtubeId, 'PLdemo123');
  const detail = await call('getPlaylist', { playlistId: created.id });
  assert.deepEqual(detail.items.map(item => item.track.id), youtube.playlist);
  assert.equal(detail.items[0].track.channel, 'Alan Walker', 'the video owner, not the playlist owner');

  await assert.rejects(call('importPlaylist', { url: PLAYLIST_URL }), /already in your library/);
  await assert.rejects(call('getPlaylist', { playlistId: created.id }, other), error => error.parameters.code === 'NOT_FOUND');
  await assert.rejects(call('deletePlaylist', { playlistId: created.id }, other), /not found/);
  assert.deepEqual(await call('listPlaylists', {}, other), []);
});

test('creates, renames, fills, reorders and deletes a local playlist', async () => {
  const { id: playlistId } = await call('createPlaylist', { name: ' Дорога ' });
  await call('renamePlaylist', { playlistId, name: 'Road' });
  for (const videoId of ['AAAA0000001', 'BBBB0000002', 'CCCC0000003']) await call('addTrack', { playlistId, videoId, title: `Song ${videoId}` });
  await assert.rejects(call('addTrack', { playlistId, videoId: 'AAAA0000001' }), /already exists/);
  let detail = await call('getPlaylist', { playlistId });
  assert.equal(detail.name, 'Road');
  assert.equal(detail.items[0].track.title, 'Song AAAA0000001');
  await call('removeTrack', { playlistId, itemId: detail.items[0].id });
  detail = await call('getPlaylist', { playlistId });
  assert.deepEqual(detail.items.map(item => [item.track.id, item.position]), [['BBBB0000002', 0], ['CCCC0000003', 1]]);
  await call('deletePlaylist', { playlistId });
  assert.deepEqual(await call('listPlaylists'), []);
  assert.equal((await db.select().from(schema.playlistItems).all()).length, 0, 'no orphan items');
  await assert.rejects(call('createPlaylist', { name: '  ' }), /Invalid playlist name/);
});

test('sync mirrors YouTube, keeps local tracks at the end and notifies once', async () => {
  const { id: playlistId } = await call('importPlaylist', { url: PLAYLIST_URL });
  await call('addTrack', { playlistId, videoId: 'LOCAL000001', title: 'Mine' });
  youtube.playlist = ['kJQP7kiw5Fk', 'aqz-KE-bpKQ', '60ItHLz5WEA'];
  const result = await call('syncPlaylist', { playlistId });
  assert.deepEqual([result.added, result.removed], [1, 1]);
  const detail = await call('getPlaylist', { playlistId });
  assert.deepEqual(detail.items.map(item => item.track.id), [...youtube.playlist, 'LOCAL000001']);
  assert.deepEqual(detail.items.map(item => item.position), [0, 1, 2, 3]);
  assert.equal(sent('sendMessage').length, 1);
  assert.match(sent('sendMessage')[0].text, /Big Buck Bunny/);
});

test('handles a playlist longer than one page and one SQL statement', async () => {
  youtube.playlist = Array.from({ length: 1230 }, (_, index) => `T${String(index).padStart(10, '0')}`);
  const { id: playlistId, trackCount } = await call('importPlaylist', { url: PLAYLIST_URL });
  assert.equal(trackCount, 1230);
  youtube.playlist = youtube.playlist.slice(0, 5);
  assert.equal((await call('syncPlaylist', { playlistId })).removed, 1225);
  assert.equal((await call('getPlaylist', { playlistId })).items.length, 5);
});

test('an endless YouTube mix takes one page and syncs once a day', async () => {
  youtube.playlist = Array.from({ length: 800 }, (_, index) => `M${String(index).padStart(10, '0')}`);
  const { id: playlistId, trackCount } = await call('importPlaylist', { url: 'https://www.youtube.com/watch?v=60ItHLz5WEA&list=RD60ItHLz5WEA' });
  assert.equal(trackCount, 50);
  youtube.calls.length = 0;
  await call('syncPlaylist', { playlistId });
  assert.deepEqual(youtube.calls.sort(), ['playlistItems', 'playlists']);
  assert.ok((await db.select().from(schema.youtubeSources).get()).nextSyncAt > Date.now() + 23 * 3_600_000);
});

test('the schedule queues due playlists, and a failed sync keeps the tracks', async () => {
  const { id: playlistId } = await call('importPlaylist', { url: PLAYLIST_URL });
  await task('syncDue');
  assert.equal(local.queue.length, 0, 'nothing is due right after the import');
  await db.update(schema.youtubeSources).set({ nextSyncAt: 0 }).run();
  await task('syncDue');
  assert.equal(local.queue[0].name, 'syncSource');

  youtube.fail = { status: 403, reason: 'quotaExceeded' };
  await task('syncSource', local.queue[0].input);
  const source = await db.select().from(schema.youtubeSources).get();
  assert.equal(source.status, 'FAILED');
  assert.ok(source.nextSyncAt > Date.now());
  assert.equal((await call('getPlaylist', { playlistId })).items.length, 3);

  youtube.fail = null;
  await db.update(schema.youtubeSources).set({ nextSyncAt: 0, status: 'RUNNING', lastAttemptAt: Date.now() }).run();
  await assert.rejects(call('syncPlaylist', { playlistId }), /already running/);
  await db.update(schema.youtubeSources).set({ lastAttemptAt: Date.now() - 31 * 60_000 }).run();
  await task('syncSource', { sourceId: source.id });
  assert.equal((await db.select().from(schema.youtubeSources).get()).status, 'SUCCESS', 'a stuck sync is taken over');
});

test('favourites and history carry metadata, newest first', async () => {
  await call('previewLink', { url: 'https://youtu.be/60ItHLz5WEA' });
  await call('setFavorite', { videoId: '60ItHLz5WEA', liked: true });
  await call('setFavorite', { videoId: '60ItHLz5WEA', liked: true });
  assert.deepEqual((await call('listFavorites')).map(row => row.title), ['Alan Walker - Faded']);
  await call('addHistory', { videoId: '60ItHLz5WEA' });
  assert.equal((await call('listHistory'))[0].duration, 'PT3M32S');
  await call('setFavorite', { videoId: '60ItHLz5WEA', liked: false });
  assert.deepEqual(await call('listFavorites'), []);
  await assert.rejects(call('addHistory', { videoId: 'nope' }), /Invalid video ID/);
});

test('search filters non-music and marks playlists that have the track', async () => {
  const { id: playlistId } = await call('createPlaylist', { name: 'Mix' });
  await call('addTrack', { playlistId, videoId: '60ItHLz5WEA' });
  const { tracks } = await call('searchTracks', { query: 'music' });
  assert.ok(!tracks.some(track => ['podc0000001', 'long0000001'].includes(track.videoId)));
  assert.deepEqual(tracks.find(track => track.videoId === '60ItHLz5WEA').playlistIds, [playlistId]);
});

test('rate limits and the daily quota stop requests to YouTube', async () => {
  for (let index = 0; index < 10; index++) await call('searchTracks', { query: 'music' });
  await assert.rejects(call('searchTracks', { query: 'music' }), error => error.parameters.code === 'RATE_LIMITED');
  const day = new Date().toISOString().slice(0, 10);
  await kv.set(`youtube-quota:${day}`, 9_000);
  const before = youtube.calls.length;
  await assert.rejects(call('previewLink', { url: PLAYLIST_URL }), error => error.parameters.reason === 'daily_quota_budget_reached');
  assert.equal(youtube.calls.length, before);
  assert.equal(await kv.get(`youtube-quota:${day}`), 9_000, 'a refused request reserves nothing');
});

test('My Vibe leaves out known tracks, pages on and serves seeds from the cache', async () => {
  await call('previewLink', { url: 'https://youtu.be/60ItHLz5WEA' });
  await call('setFavorite', { videoId: '60ItHLz5WEA', liked: true });
  const page = await call('getMyVibe', { limit: '2' });
  assert.equal(page.tracks.length, 2);
  assert.ok(!page.tracks.some(track => track.videoId === '60ItHLz5WEA'));
  const searches = youtube.calls.filter(path => path === 'search').length;
  await call('getMyVibe', { limit: '2' });
  assert.equal(youtube.calls.filter(path => path === 'search').length, searches, 'the second request is cached');
  assert.ok((await call('getMyVibe', { limit: '2', cursor: page.nextCursor })).tracks.length);

  await db.update(schema.recommendationSeeds).set({ expiresAt: 1 }).run();
  youtube.fail = { status: 403, reason: 'quotaExceeded' };
  const degraded = await call('getMyVibe', { limit: '2' });
  assert.ok(degraded.degraded && degraded.tracks.length && degraded.notice, 'expired seeds are the fallback');
});

test('metadata is refreshed from day 25 and dropped at day 30', async () => {
  await call('previewLink', { url: 'https://youtu.be/60ItHLz5WEA' });
  const age = days => db.update(schema.youtubeMetadata).set({ refreshedAt: Date.now() - days * 86_400_000, retryAt: null }).run();
  const row = () => db.select().from(schema.youtubeMetadata).get();
  await age(26);
  await task('refreshMetadata');
  assert.ok((await row()).refreshedAt > Date.now() - 60_000);
  youtube.fail = { status: 403, reason: 'quotaExceeded' };
  await age(26);
  await task('refreshMetadata');
  assert.deepEqual([(await row()).status, (await row()).title], ['STALE', 'Alan Walker - Faded']);
  await age(31);
  await task('refreshMetadata');
  assert.deepEqual([(await row()).status, (await row()).title], ['EXPIRED', null]);
});

test('bot commands answer with a Mini App button', async () => {
  for (const text of ['/start', '/help', '/app', '/add', '/playlists', '/sync', '/vibe', '/settings@luna_bot']) await say(text);
  assert.equal(sent('sendMessage').length, 8);
  assert.match(sent('sendMessage')[0].text, /Привіт, Mira/);
  assert.equal(buttons(sent('sendMessage')[0])[0].web_app.url, 'https://app1.tgcloud.ai/');
  await say('hello');
  await say('/constructor');
  assert.equal(sent('sendMessage').length, 8, 'other messages are ignored');
});

test('bot playlist card: listen, background link, M3U, sync; foreign playlists are hidden', async () => {
  const { id } = await call('importPlaylist', { url: PLAYLIST_URL });
  await press(`playlist:${id}`);
  const card = buttons(sent('sendMessage')[0]);
  assert.equal(card[0].web_app.url, `https://app1.tgcloud.ai/?play=${id}`);
  assert.equal(card[1].url, 'https://music.youtube.com/playlist?list=PLdemo123');
  await press(`playlist:m3u:${id}`);
  const [{ document }] = sent('sendDocument');
  assert.equal(document.filename, 'Luna demo playlist.m3u');
  assert.match(new TextDecoder().decode(document.bytes), /^#EXTM3U\n#PLAYLIST:Luna demo playlist\n#EXTINF:-1,Alan Walker - Alan Walker - Faded\nhttps:\/\/www\.youtube\.com\/watch\?v=60ItHLz5WEA\n/);
  await press(`playlist:sync:${id}`);
  assert.match(sent('sendMessage').at(-1).text, /Синхронізацію завершено/);
  await press(`playlist:${id}`, other);
  assert.match(sent('sendMessage').at(-1).text, /не знайдено/);
  assert.equal(sent('answerCallbackQuery').length, 4);
});

test('bot settings change the interval of every source and the notifications', async () => {
  await call('importPlaylist', { url: PLAYLIST_URL });
  await press('setting:interval:60');
  await press('setting:notifications:toggle');
  await press('setting:interval:7');
  assert.equal((await db.select().from(schema.youtubeSources).get()).intervalMins, 60);
  const user = await db.select().from(schema.users).where(eq(schema.users.id, mira.id)).get();
  assert.deepEqual([user.syncIntervalMins, user.notificationsEnabled], [60, false]);
  assert.match(sent('editMessageText').at(-1).text, /вимкнені/);
  assert.equal(sent('editMessageText').length, 2);
});

test('setup stores the configuration and the menu button', async () => {
  await task('setup', { appOrigin: 'https://app2.tgcloud.ai/', youtubeApiKey: 'new' });
  assert.equal(await kv.get('config:appOrigin'), 'https://app2.tgcloud.ai');
  assert.equal(sent('setChatMenuButton')[0].menu_button.web_app.url, 'https://app2.tgcloud.ai');
  await assert.rejects(task('setup', { appOrigin: 'http://localhost' }), /appOrigin/);
});

test('every REST request of the Mini App has a deployed endpoint', async () => {
  const endpoints = new Set((await readdir('tgcloud/endpoints')).map(file => file.replace('.js', '')));
  const requests = [
    ['/api/me'], ['/api/playlists'], ['/api/playlists', 'POST'], ['/api/playlists/p1'], ['/api/playlists/p1', 'PATCH'], ['/api/playlists/p1', 'DELETE'],
    ['/api/playlists/p1/sync', 'POST'], ['/api/playlists/p1/tracks', 'POST'], ['/api/playlists/p1/tracks/i1', 'DELETE'], ['/api/history'], ['/api/history', 'POST'],
    ['/api/favorites'], ['/api/favorites/v1', 'POST'], ['/api/favorites/v1', 'DELETE'], ['/api/recommendations/my-vibe?limit=20'],
    ['/api/youtube/search?q=%D1%96'], ['/api/youtube/preview', 'POST'], ['/api/youtube/import', 'POST'],
  ];
  const used = new Set(requests.map(([path, method = 'GET']) => resolveEndpoint(path, { method }).name));
  assert.deepEqual([...used].sort(), [...endpoints].sort());
  assert.deepEqual(resolveEndpoint('/api/youtube/search?q=%D1%96').input, { query: 'і' });
  assert.deepEqual(resolveEndpoint('/api/playlists/p1/tracks/i1', { method: 'DELETE' }).input, { playlistId: 'p1', itemId: 'i1' });
});

test('copies the PostgreSQL library with ids, order and settings intact', async () => {
  const pg = await PGlite.create();
  for (const name of ['0001_init', '0002_separate_youtube_cache', '0003_bot_notifications', '0004_my_vibe_recommendations']) {
    await pg.exec(await readFile(`prisma/migrations/${name}/migration.sql`, 'utf8'));
  }
  await pg.exec(`
    INSERT INTO "User" (id, "telegramId", "firstName", "updatedAt") VALUES ('u1', 7000000001, 'Їжак', now());
    INSERT INTO "UserSettings" (id, "userId", "syncIntervalMins", "notificationsEnabled") VALUES ('s1', 'u1', 120, false);
    INSERT INTO "Playlist" (id, "userId", title, "updatedAt") VALUES ('p1', 'u1', 'Моя "музика"', '2026-01-02T03:04:05.678Z');
    INSERT INTO "Track" (id, "youtubeVideoId") VALUES ('t1', 'AAAA0000001'), ('t2', 'BBBB0000002');
    INSERT INTO "PlaylistItem" (id, "playlistId", "trackId", origin, position, "customTitle") VALUES ('i2', 'p1', 't2', 'LOCAL', 1, NULL), ('i1', 'p1', 't1', 'LOCAL', 0, 'Перша');
    INSERT INTO "YouTubeSource" (id, "playlistId", "ownerUserId", "youtubeId", status) VALUES ('y1', 'p1', 'u1', 'PLx', 'RUNNING');
    INSERT INTO "Favorite" ("userId", "trackId") VALUES ('u1', 't2');
    INSERT INTO "PlaybackHistory" (id, "userId", "trackId") VALUES ('h1', 'u1', 't1');
    INSERT INTO "YouTubeMetadata" ("videoId", title, "refreshedAt") VALUES ('BBBB0000002', 'Друга', now());
  `);
  const run = () => copyLibrary(async sql => (await pg.query(sql)).rows, (table, rows) => task('importData', JSON.parse(JSON.stringify({ table, rows }))), () => {});
  await run();
  await run(); // a second run changes nothing
  await pg.close();

  const owner = { id: 7000000001, first_name: 'Їжак' };
  const detail = await call('getPlaylist', { playlistId: 'p1' }, owner);
  assert.equal(detail.name, 'Моя "музика"');
  assert.deepEqual(detail.items.map(item => [item.id, item.track.title]), [['i1', 'Перша'], ['i2', 'Друга']]);
  assert.equal((await call('listPlaylists', {}, owner))[0].updatedAt, '2026-01-02T03:04:05.678Z');
  assert.equal((await call('listFavorites', {}, owner)).length, 1);
  assert.equal((await call('listHistory', {}, owner)).length, 1);
  const user = await db.select().from(schema.users).where(eq(schema.users.id, owner.id)).get();
  assert.deepEqual([user.syncIntervalMins, user.notificationsEnabled], [120, false]);
  assert.equal((await db.select().from(schema.youtubeSources).get()).status, 'FAILED', 'a running sync is not copied as running');
  assert.ok(toBatches(Array.from({ length: 500 }, () => ({ title: '"'.repeat(100) }))).every(batch => JSON.stringify(batch).length < 20_000));
});

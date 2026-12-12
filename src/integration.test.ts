import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const botToken = 'integration-test-token';
const apiKey = 'integration-test-api-key';
const playlistId = `PLint${Date.now().toString(36)}`;
const videoA = 'AAAA0000001';
const videoB = 'BBBB0000002';
const videoC = 'CCCC0000003';
const videoD = 'DDDD0000004';
const localVideo = 'LOCL0000005';
const previewVideo = 'THUMB000001';
const previewThumbnail = `https://i.ytimg.com/vi/${previewVideo}/hqdefault.jpg`;
const remotePlaylistItems = [videoA, videoB, videoC];
let pg: PGlite | undefined;
let pgServer: PGLiteSocketServer | undefined;
let app: Awaited<ReturnType<typeof import('./server.js').createApp>>;
let originalFetch: typeof fetch;
let remoteIds = remotePlaylistItems;
const recommendationCalls = { search: 0, videos: 0, trending: 0 };
const recommendationVideo = (id: string, title: string, channel: string) => ({ id, snippet: { title, channelTitle: channel, channelId: `UC${channel.replace(/\W/g, '')}`, thumbnails: { high: { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } }, liveBroadcastContent: 'none' }, contentDetails: { duration: 'PT3M30S' }, status: { embeddable: true, privacyStatus: 'public' } });
const recommendationCatalog = new Map([
  ['RECA0000001', recommendationVideo('RECA0000001', 'Rec Artist - Brand New One', 'Rec Artist')],
  ['RECA0000002', recommendationVideo('RECA0000002', 'Rec Artist - Brand New Two', 'Rec Artist')],
  ['RECA0000003', recommendationVideo('RECA0000003', 'Rec Artist - Already Liked', 'Rec Artist')],
  ['RECK0000001', recommendationVideo('RECK0000001', 'Other Band - Moonlight Ocean', 'Other Band')],
  ['TRND0000001', recommendationVideo('TRND0000001', 'Chart Star - Number One', 'Chart Star')],
  ['TRND0000002', recommendationVideo('TRND0000002', 'Chart Star - Number Two', 'Chart Star')],
]);

function telegramInitData(userId: number) {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: userId, first_name: `Test ${userId}` }) });
  const check = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  params.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
  return params.toString();
}

function telegramAuth(userId: number) {
  return `tma ${telegramInitData(userId)}`;
}

before(async () => {
  process.env.NODE_ENV = 'test';
  const neonTestUrl = process.env.NEON_TEST_DATABASE_URL;
  if (neonTestUrl) process.env.DATABASE_URL = neonTestUrl;
  else process.env.DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/telegram_music_test';
  process.env.TELEGRAM_BOT_TOKEN = botToken;
  process.env.BOT_TOKEN = botToken;
  process.env.YOUTUBE_API_KEY = apiKey;
  process.env.DEV_AUTH_ENABLED = 'true';
  process.env.YOUTUBE_MOCK_MODE = 'false';
  process.env.DEV_AUTH_USER_ID = '100000001';

  if (!neonTestUrl) {
    pg = await PGlite.create();
    await pg.exec(await readFile('prisma/migrations/0001_init/migration.sql', 'utf8'));
    await pg.exec(await readFile('prisma/migrations/0002_separate_youtube_cache/migration.sql', 'utf8'));
    await pg.exec(await readFile('prisma/migrations/0003_bot_notifications/migration.sql', 'utf8'));
    await pg.exec(await readFile('prisma/migrations/0004_my_vibe_recommendations/migration.sql', 'utf8'));
    pgServer = new PGLiteSocketServer({ db: pg, host: '127.0.0.1', port: 0, maxConnections: 10 });
    await pgServer.start();
    process.env.DATABASE_URL = `postgresql://postgres:postgres@${pgServer.getServerConn()}/postgres`;
  }

  const serverModule = await import('./server.js');
  app = await serverModule.createApp();
  await app.ready();
  const health = await app.inject({ method: 'GET', url: '/api/health' });
  assert.equal(health.json().devAuthEnabled, true);
  assert.equal(health.json().devAuthUserId, '100000001');
  assert.equal(health.json().youtubeMockEnabled, false);
  assert.equal(health.json().audioStreamEnabled, false);
  const publicHealth = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(publicHealth.statusCode, 200);
  assert.equal(publicHealth.json().ok, true);
  assert.equal(publicHealth.json().audioStreamEnabled, false);
  const home = await app.inject({ method: 'GET', url: '/' });
  assert.equal(home.headers['cache-control'], 'no-store, no-cache, must-revalidate');
  const mainScript = await app.inject({ method: 'GET', url: '/js/main.js' });
  assert.equal(mainScript.headers['cache-control'], 'no-store, no-cache, must-revalidate');
  const csp = home.headers['content-security-policy'];
  assert.ok(csp);
  assert.match(csp, /media-src 'self' blob:/);
  assert.match(csp, /script-src[^;]*https:\/\/www\.youtube\.com/);
  assert.match(csp, /script-src[^;]*https:\/\/telegram\.org/);
  assert.match(csp, /frame-src[^;]*https:\/\/www\.youtube\.com/);
  assert.match(csp, /img-src[^;]*https:\/\/i\.ytimg\.com[^;]*data:/);
  assert.match(csp, /connect-src[^;]*'self'[^;]*https:\/\/telegram\.org/);
  assert.match(csp, /frame-ancestors[^;]*web\.telegram\.org/);
  assert.match(String(home.headers['permissions-policy']), /autoplay=\(self "https:\/\/www\.youtube\.com"/);
  assert.equal(home.headers['referrer-policy'], 'strict-origin-when-cross-origin');
  assert.equal(home.headers['x-frame-options'], undefined);

  originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    assert.equal(url.origin, 'https://www.googleapis.com', 'integration tests must not make external requests');
    assert.equal(url.searchParams.get('key'), apiKey);
    if (url.pathname.endsWith('/playlists')) {
      return Response.json({ items: [{ id: playlistId, snippet: { title: 'Fixture Playlist', thumbnails: { medium: { url: 'https://example.test/playlist.jpg' } } }, contentDetails: { itemCount: remoteIds.length }, status: { privacyStatus: 'public' } }] });
    }
    if (url.pathname.endsWith('/playlistItems')) {
      return Response.json({ items: remoteIds.map((id, index) => ({ id: `source-${index}-${id}`, snippet: { title: `Title ${id}`, channelTitle: 'Fixture Channel', resourceId: { videoId: id } }, contentDetails: { videoId: id } })) });
    }
    if (url.pathname.endsWith('/videos') && url.searchParams.get('chart') === 'mostPopular') {
      recommendationCalls.trending++;
      assert.equal(url.searchParams.get('videoCategoryId'), '10');
      return Response.json({ items: ['TRND0000001', 'TRND0000002'].map(id => recommendationCatalog.get(id)) });
    }
    if (url.pathname.endsWith('/videos') && (url.searchParams.get('id') ?? '').split(',').every(id => recommendationCatalog.has(id))) {
      recommendationCalls.videos++;
      return Response.json({ items: (url.searchParams.get('id') ?? '').split(',').map(id => recommendationCatalog.get(id)) });
    }
    if (url.pathname.endsWith('/search') && /^(Rec Artist|moonlight ocean)$/.test(url.searchParams.get('q') ?? '')) {
      recommendationCalls.search++;
      assert.equal(url.searchParams.get('type'), 'video');
      assert.equal(url.searchParams.get('videoCategoryId'), '10');
      const ids = url.searchParams.get('q') === 'Rec Artist' ? ['RECA0000001', 'RECA0000002', 'RECA0000003', 'RECA0000001'] : ['RECK0000001', 'RECA0000002'];
      return Response.json({ items: ids.map(id => ({ id: { videoId: id }, snippet: recommendationCatalog.get(id)?.snippet })) });
    }
    if (url.pathname.endsWith('/videos')) {
      const ids = (url.searchParams.get('id') ?? '').split(',');
      if (ids.includes(previewVideo)) return Response.json({ items: [{ id: previewVideo, snippet: { title: 'Verified thumbnail fixture', channelTitle: 'YouTube Developers', thumbnails: { high: { url: previewThumbnail } } }, contentDetails: { duration: 'PT2M30S' } }] });
      throw new Error('Mocked YouTube Data API transport failure');
    }
    if (url.pathname.endsWith('/search')) return Response.json({ items: [] });
    throw new Error(`Unexpected YouTube API endpoint: ${url.pathname}`);
  }) as typeof fetch;
});

after(async () => {
  if (app) await app.close();
  if (originalFetch) globalThis.fetch = originalFetch;
  if (pgServer) await pgServer.stop();
  if (pg) await pg.close();
});

test('the removed web magic-link credentials are rejected', async () => {
  const bearer = await app.inject({ method: 'GET', url: '/api/me', headers: { authorization: 'Bearer anything' } });
  assert.equal(bearer.statusCode, 401);
  const queryToken = await app.inject({ method: 'GET', url: `/api/tracks/${videoA}/audio-stream?webToken=anything` });
  assert.equal(queryToken.statusCode, 401);
});

test('audio stream accepts signed initData in query and preserves Range forwarding', async () => {
  const invalid = await app.inject({ method: 'GET', url: `/api/tracks/${videoA}/audio-stream?initData=invalid` });
  assert.equal(invalid.statusCode, 401);
  const unauthenticated = await app.inject({ method: 'GET', url: `/api/tracks/${videoA}/audio-stream` });
  assert.equal(unauthenticated.statusCode, 401);

  const { config } = await import('./config.js');
  const originalProvider = config.AUDIO_STREAM_PROVIDER_URL;
  const fetchBeforeTest = globalThis.fetch;
  const forwardedRanges: string[] = [];
  let upstreamContentType = 'application/octet-stream';
  config.AUDIO_STREAM_PROVIDER_URL = 'https://provider.example/resolve?id={id}';
  assert.equal((await app.inject({ method: 'GET', url: '/health' })).json().audioStreamEnabled, true);
  assert.equal((await app.inject({ method: 'GET', url: '/api/health' })).json().audioStreamEnabled, true);
  globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.hostname === 'provider.example') {
      return Response.json({ url: 'https://audio.example/stream.m4a', mimeType: 'audio/mp4' });
    }
    if (url.hostname === 'audio.example') {
      forwardedRanges.push(new Headers(init?.headers).get('Range') ?? '');
      return new Response(new Uint8Array([1, 2, 3, 4, 5]), {
        status: 206,
        headers: {
          'Content-Range': 'bytes 5-9/10',
          'Content-Length': '5',
          'Content-Type': upstreamContentType,
        },
      });
    }
    throw new Error(`Unexpected fetch URL: ${url.origin}`);
  }) as typeof fetch;

  try {
    const initData = telegramInitData(300000003);
    const response = await app.inject({
      method: 'GET',
      url: `/api/tracks/${videoA}/audio-stream?initData=${encodeURIComponent(initData)}`,
      headers: { range: 'bytes=5-9' },
    });
    assert.equal(response.statusCode, 206, response.body);
    assert.equal(response.headers['content-range'], 'bytes 5-9/10');
    assert.equal(response.headers['content-length'], '5');
    assert.equal(response.headers['accept-ranges'], 'bytes');
    assert.equal(response.headers['content-type'], 'audio/mp4');
    assert.equal(response.headers['cache-control'], 'private, no-store');
    assert.equal(response.body.length, 5);
    assert.deepEqual(forwardedRanges, ['bytes=5-9']);

    upstreamContentType = 'audio/mpeg';
    const mpegResponse = await app.inject({
      method: 'GET',
      url: `/api/tracks/${videoA}/audio-stream?initData=${encodeURIComponent(initData)}`,
    });
    assert.equal(mpegResponse.statusCode, 206);
    assert.equal(mpegResponse.headers['content-type'], 'audio/mpeg');
    assert.equal(mpegResponse.headers['accept-ranges'], 'bytes');
  } finally {
    globalThis.fetch = fetchBeforeTest;
    config.AUDIO_STREAM_PROVIDER_URL = originalProvider;
  }
});

test('audio stream re-resolves expired signed URLs and honours fresh=1 from the player', async () => {
  const { config } = await import('./config.js');
  const { clearAudioProviderCache } = await import('./audio-provider.js');
  const originalProvider = config.AUDIO_STREAM_PROVIDER_URL;
  const fetchBeforeTest = globalThis.fetch;
  config.AUDIO_STREAM_PROVIDER_URL = 'https://provider.example/resolve?id={id}';
  clearAudioProviderCache();
  let resolutions = 0;
  const expired = new Set<string>();
  globalThis.fetch = (async (input: URL | RequestInfo) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.hostname === 'provider.example') {
      resolutions += 1;
      return Response.json({ url: `https://audio.example/stream-${resolutions}.m4a`, mimeType: 'audio/mp4' });
    }
    if (url.hostname === 'audio.example') {
      if (expired.has(url.pathname)) return new Response('expired', { status: 403 });
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'Content-Type': 'audio/mp4', 'Content-Length': '3' } });
    }
    throw new Error(`Unexpected fetch URL: ${url.origin}`);
  }) as typeof fetch;
  try {
    const initData = encodeURIComponent(telegramInitData(300000004));
    const first = await app.inject({ method: 'GET', url: `/api/tracks/${videoB}/audio-stream?initData=${initData}` });
    assert.equal(first.statusCode, 200);
    assert.equal(resolutions, 1);

    // Cached URL is reused until it expires...
    const cached = await app.inject({ method: 'GET', url: `/api/tracks/${videoB}/audio-stream?initData=${initData}` });
    assert.equal(cached.statusCode, 200);
    assert.equal(resolutions, 1);

    // ...then the upstream 403 triggers one fresh resolution inside the same request.
    expired.add('/stream-1.m4a');
    const renewed = await app.inject({ method: 'GET', url: `/api/tracks/${videoB}/audio-stream?initData=${initData}` });
    assert.equal(renewed.statusCode, 200, renewed.body);
    assert.equal(resolutions, 2);

    // The player's retry (`fresh=1`) bypasses the cache even when it still looks valid.
    const forced = await app.inject({ method: 'GET', url: `/api/tracks/${videoB}/audio-stream?initData=${initData}&fresh=1&attempt=1` });
    assert.equal(forced.statusCode, 200);
    assert.equal(resolutions, 3);

    // If the fresh URL is rejected too, the client gets an error and will skip after its retries.
    expired.add('/stream-3.m4a');
    expired.add('/stream-4.m4a');
    const failing = await app.inject({ method: 'GET', url: `/api/tracks/${videoB}/audio-stream?initData=${initData}` });
    assert.equal(failing.statusCode, 502);
    assert.equal(resolutions, 4);
  } finally {
    globalThis.fetch = fetchBeforeTest;
    config.AUDIO_STREAM_PROVIDER_URL = originalProvider;
    clearAudioProviderCache();
  }
});

test('local dev identity can authorize the <audio> stream via query only when dev auth is on', async () => {
  const response = await app.inject({ method: 'GET', url: `/api/tracks/${videoA}/audio-stream?devUserId=100000001` });
  assert.notEqual(response.statusCode, 401);
  const wrong = await app.inject({ method: 'GET', url: `/api/tracks/${videoA}/audio-stream?devUserId=42` });
  assert.equal(wrong.statusCode, 401);
  const notQueryRoute = await app.inject({ method: 'GET', url: '/api/me?devUserId=100000001' });
  assert.equal(notQueryRoute.statusCode, 401);
});

test('serves downloaded audio locally with Range support and flags it in the playlist detail', async () => {
  const { config } = await import('./config.js');
  const originalStorage = config.AUDIO_STORAGE_DIR;
  const storage = await mkdtemp(join(tmpdir(), 'telegram-music-audio-'));
  config.AUDIO_STORAGE_DIR = storage;
  const headers = { 'x-dev-user-id': '100000001' };
  try {
    const bytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    await writeFile(join(storage, `${localVideo}.m4a`), bytes);

    const created = await app.inject({ method: 'POST', url: '/api/playlists', headers, payload: { name: 'Downloaded audio fixture' } });
    assert.equal(created.statusCode, 201);
    const id = created.json().id as string;
    const added = await app.inject({ method: 'POST', url: `/api/playlists/${id}/tracks`, headers, payload: { videoId: localVideo, title: 'Local audio' } });
    assert.equal(added.statusCode, 201, added.body);

    const detail = await app.inject({ method: 'GET', url: `/api/playlists/${id}`, headers });
    assert.equal(detail.json().items[0].track.downloaded, true);

    const initData = telegramInitData(300000004);
    const full = await app.inject({ method: 'GET', url: `/api/tracks/${localVideo}/audio-stream?initData=${encodeURIComponent(initData)}` });
    assert.equal(full.statusCode, 200, full.body);
    assert.equal(full.headers['content-type'], 'audio/mp4');
    assert.equal(full.headers['x-luna-local-audio'], '1');
    assert.equal(full.headers['content-length'], '10');
    assert.equal(full.headers['accept-ranges'], 'bytes');
    assert.deepEqual([...full.rawPayload], [...bytes]);

    const ranged = await app.inject({
      method: 'GET',
      url: `/api/tracks/${localVideo}/audio-stream?initData=${encodeURIComponent(initData)}`,
      headers: { range: 'bytes=2-5' },
    });
    assert.equal(ranged.statusCode, 206, ranged.body);
    assert.equal(ranged.headers['content-range'], 'bytes 2-5/10');
    assert.equal(ranged.headers['content-length'], '4');
    assert.deepEqual([...ranged.rawPayload], [2, 3, 4, 5]);

    const unsatisfiable = await app.inject({
      method: 'GET',
      url: `/api/tracks/${localVideo}/audio-stream?initData=${encodeURIComponent(initData)}`,
      headers: { range: 'bytes=20-30' },
    });
    assert.equal(unsatisfiable.statusCode, 416);
    assert.equal(unsatisfiable.headers['content-range'], 'bytes */10');
  } finally {
    config.AUDIO_STORAGE_DIR = originalStorage;
    await rm(storage, { recursive: true, force: true });
  }
});

test('imports a mocked public playlist, deduplicates videos, reconciles sync, preserves local items and isolates owners', async () => {
  const user1Headers = { 'x-dev-user-id': '100000001' };
  const imported = await app.inject({ method: 'POST', url: '/api/youtube/import', headers: user1Headers, payload: { url: `https://www.youtube.com/playlist?list=${playlistId}` } });
  assert.equal(imported.statusCode, 201, imported.body);
  assert.equal(imported.json().trackCount, 3);
  const playlistIdInDb = imported.json().id as string;
  const playlistDb = (await import('./database.js')).getDatabase();
  const importedItems = await playlistDb.playlistItem.findMany({ where: { playlistId: playlistIdInDb }, orderBy: { position: 'asc' }, include: { track: true } });
  assert.deepEqual(importedItems.map(item => item.track.youtubeVideoId), remotePlaylistItems);

  const local = await app.inject({ method: 'POST', url: `/api/playlists/${playlistIdInDb}/tracks`, headers: user1Headers, payload: { videoId: localVideo, title: 'My local title' } });
  assert.equal(local.statusCode, 201, local.body);

  // Two duplicate entries in the remote source collapse to one membership per video ID.
  remoteIds = [videoC, videoA, videoD, videoD];
  const sync = await app.inject({ method: 'POST', url: `/api/playlists/${playlistIdInDb}/sync`, headers: user1Headers });
  assert.equal(sync.statusCode, 200, sync.body);
  assert.deepEqual({ added: sync.json().added, removed: sync.json().removed, reordered: sync.json().reordered }, { added: 1, removed: 1, reordered: true });

  const finalItems = await playlistDb.playlistItem.findMany({ where: { playlistId: playlistIdInDb }, orderBy: { position: 'asc' }, include: { track: true } });
  assert.deepEqual(finalItems.map(item => item.track.youtubeVideoId), [videoC, videoA, videoD, localVideo]);
  assert.equal(finalItems.filter(item => item.track.youtubeVideoId === videoD).length, 1);
  assert.equal(finalItems.find(item => item.track.youtubeVideoId === localVideo)?.origin, 'LOCAL');
  assert.equal(finalItems.find(item => item.track.youtubeVideoId === localVideo)?.customTitle, 'My local title');

  const ownerFailure = await app.inject({ method: 'GET', url: `/api/playlists/${playlistIdInDb}`, headers: { authorization: telegramAuth(200000002) } });
  assert.equal(ownerFailure.statusCode, 404);
  const otherUserList = await app.inject({ method: 'GET', url: '/api/playlists', headers: { authorization: telegramAuth(200000002) } });
  assert.deepEqual(otherUserList.json(), []);
});

test('persists and returns the YouTube video ID and thumbnail for a locally added video', async () => {
  const headers = { 'x-dev-user-id': '100000001' };
  const database = (await import('./database.js')).getDatabase();
  const created = await app.inject({ method: 'POST', url: '/api/playlists', headers, payload: { name: 'Thumbnail fixture playlist' } });
  assert.equal(created.statusCode, 201);
  const playlistIdInDb = created.json().id as string;
  const preview = await app.inject({ method: 'POST', url: '/api/youtube/preview', headers, payload: { url: `https://www.youtube.com/watch?v=${previewVideo}` } });
  assert.equal(preview.statusCode, 200, preview.body);
  assert.deepEqual({ kind: preview.json().kind, videoId: preview.json().videoId, thumbnail: preview.json().thumbnail }, { kind: 'video', videoId: previewVideo, thumbnail: previewThumbnail });
  const added = await app.inject({ method: 'POST', url: `/api/playlists/${playlistIdInDb}/tracks`, headers, payload: { videoId: previewVideo, title: 'Verified thumbnail fixture' } });
  assert.equal(added.statusCode, 201, added.body);
  const detail = await app.inject({ method: 'GET', url: `/api/playlists/${playlistIdInDb}`, headers });
  assert.equal(detail.statusCode, 200);
  assert.deepEqual({ videoId: detail.json().items[0].track.id, thumbnail: detail.json().items[0].track.thumbnail }, { videoId: previewVideo, thumbnail: previewThumbnail });
  const cached = await database.youTubeMetadata.findUnique({ where: { videoId: previewVideo } });
  assert.equal(cached?.thumbnailUrl, previewThumbnail);
});

test('persists favorites per owner and returns cached display metadata', async () => {
  const ownerHeaders = { 'x-dev-user-id': '100000001' };
  const saved = await app.inject({ method: 'POST', url: '/api/favorites/' + previewVideo, headers: ownerHeaders });
  assert.equal(saved.statusCode, 204);
  const ownerFavorites = await app.inject({ method: 'GET', url: '/api/favorites', headers: ownerHeaders });
  assert.ok(ownerFavorites.json().some((favorite: { videoId: string; thumbnail: string }) => favorite.videoId === previewVideo && favorite.thumbnail === previewThumbnail));
  const otherFavorites = await app.inject({ method: 'GET', url: '/api/favorites', headers: { authorization: telegramAuth(200000002) } });
  assert.deepEqual(otherFavorites.json(), []);
  const removed = await app.inject({ method: 'DELETE', url: '/api/favorites/' + previewVideo, headers: ownerHeaders });
  assert.equal(removed.statusCode, 204);
  const empty = await app.inject({ method: 'GET', url: '/api/favorites', headers: ownerHeaders });
  assert.equal(empty.json().some((favorite: { videoId: string }) => favorite.videoId === previewVideo), false);
});

test('searches music videos and reports playlist membership only to the owner', async () => {
  const { config } = await import('./config.js');
  const originalMockMode = config.YOUTUBE_MOCK_MODE;
  config.YOUTUBE_MOCK_MODE = true;
  try {
    const headers = { 'x-dev-user-id': '100000001' };
    const unauthenticated = await app.inject({ method: 'GET', url: '/api/youtube/search?q=music' });
    assert.equal(unauthenticated.statusCode, 401);
    const invalidQuery = await app.inject({ method: 'GET', url: '/api/youtube/search?q=a', headers });
    assert.equal(invalidQuery.statusCode, 400);
    const playlist = await app.inject({ method: 'POST', url: '/api/playlists', headers, payload: { name: 'Search results playlist' } });
    assert.equal(playlist.statusCode, 201);
    const playlistIdInDb = playlist.json().id as string;
    const firstSearch = await app.inject({ method: 'GET', url: '/api/youtube/search?q=music', headers });
    assert.equal(firstSearch.statusCode, 200, firstSearch.body);
    const tracks = firstSearch.json().tracks as { videoId: string; title: string; duration: string; playlistIds: string[] }[];
    assert.deepEqual(tracks.map(track => track.title), ['Faded']);
    assert.ok(tracks.every(track => track.duration && track.playlistIds.length === 0));
    assert.ok(tracks.every(track => !/radio|movie|demo/i.test(track.title)));
    const videoId = tracks[0]!.videoId;
    const added = await app.inject({ method: 'POST', url: `/api/playlists/${playlistIdInDb}/tracks`, headers, payload: { videoId, title: tracks[0]!.title } });
    assert.equal(added.statusCode, 201, added.body);
    const duplicate = await app.inject({ method: 'POST', url: `/api/playlists/${playlistIdInDb}/tracks`, headers, payload: { videoId } });
    assert.equal(duplicate.statusCode, 409);
    const afterSave = await app.inject({ method: 'GET', url: '/api/youtube/search?q=music', headers });
    const savedTrack = afterSave.json().tracks.find((track: { videoId: string }) => track.videoId === videoId);
    assert.deepEqual(savedTrack.playlistIds, [playlistIdInDb]);
    const otherOwner = await app.inject({ method: 'GET', url: '/api/youtube/search?q=music', headers: { authorization: telegramAuth(200000002) } });
    assert.ok(otherOwner.json().tracks.every((track: { playlistIds: string[] }) => track.playlistIds.length === 0));

    const previousFetch = globalThis.fetch;
    const requestedUrls: URL[] = [];
    const candidates = [
      { id: 'SRCH0000001', title: 'Artist - Song', duration: 'PT3M30S', privacy: 'public', embeddable: true, live: 'none' },
      { id: 'SRCH0000002', title: 'Too short', duration: 'PT30S', privacy: 'public', embeddable: true, live: 'none' },
      { id: 'SRCH0000003', title: 'Live stream', duration: 'PT3M30S', privacy: 'public', embeddable: true, live: 'live' },
      { id: 'SRCH0000004', title: 'Embed blocked', duration: 'PT3M30S', privacy: 'public', embeddable: false, live: 'none' },
      { id: 'SRCH0000005', title: 'Private video', duration: 'PT3M30S', privacy: 'private', embeddable: true, live: 'none' },
      { id: 'SRCH0000006', title: 'One Minute Song', duration: 'PT1M', privacy: 'public', embeddable: true, live: 'none' },
      { id: 'SRCH0000007', title: 'Ten Minute Song', duration: 'PT10M', privacy: 'public', embeddable: true, live: 'none' },
      { id: 'SRCH0000008', title: 'Overlong Song', duration: 'PT10M1S', privacy: 'public', embeddable: true, live: 'none' },
      { id: 'SRCH0000009', title: 'Song review', duration: 'PT4M', privacy: 'public', embeddable: true, live: 'none' },
    ];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      requestedUrls.push(url);
      if (url.pathname.endsWith('/search')) {
        return Response.json({ items: candidates.map(candidate => ({ id: { videoId: candidate.id }, snippet: { title: candidate.title, channelTitle: 'Fixture Artist' } })) });
      }
      if (url.pathname.endsWith('/videos')) {
        return Response.json({ items: candidates.map(candidate => ({
          id: candidate.id,
          snippet: { title: candidate.title, channelTitle: 'Fixture Artist', liveBroadcastContent: candidate.live },
          contentDetails: { duration: candidate.duration },
          status: { privacyStatus: candidate.privacy, embeddable: candidate.embeddable },
        })) });
      }
      throw new Error(`Unexpected mocked endpoint: ${url.pathname}`);
    }) as typeof fetch;
    config.YOUTUBE_MOCK_MODE = false;
    try {
      const officialSearch = await app.inject({ method: 'GET', url: '/api/youtube/search?q=artist', headers });
      assert.equal(officialSearch.statusCode, 200, officialSearch.body);
      assert.deepEqual(officialSearch.json().tracks.map((track: { videoId: string }) => track.videoId), ['SRCH0000001', 'SRCH0000006', 'SRCH0000007']);
      const searchUrl = requestedUrls.find(url => url.pathname.endsWith('/search'));
      assert.equal(searchUrl?.searchParams.get('videoCategoryId'), '10');
      assert.equal(searchUrl?.searchParams.get('videoEmbeddable'), 'true');
      assert.equal(searchUrl?.searchParams.get('type'), 'video');
      const metadata = await (await import('./database.js')).getDatabase().youTubeMetadata.findUnique({ where: { videoId: 'SRCH0000001' } });
      assert.deepEqual({ title: metadata?.title, channel: metadata?.channelTitle, duration: metadata?.duration, status: metadata?.status }, { title: 'Artist - Song', channel: 'Fixture Artist', duration: 'PT3M30S', status: 'FRESH' });
    } finally {
      globalThis.fetch = previousFetch;
      config.YOUTUBE_MOCK_MODE = true;
    }
  } finally {
    config.YOUTUBE_MOCK_MODE = originalMockMode;
  }
});

test('returns a personalized vibe from liked tracks and isolates owners', async () => {
  const headers = { 'x-dev-user-id': '100000001' };
  const database = (await import('./database.js')).getDatabase();
  const user = await database.user.findUnique({ where: { telegramId: 100000001n }, select: { id: true } });
  assert.ok(user);
  const vibeVideoIds = ['VIBE0000001', 'VIBE0000002'];
  for (const [index, videoId] of vibeVideoIds.entries()) {
    const track = await database.track.upsert({ where: { youtubeVideoId: videoId }, create: { youtubeVideoId: videoId }, update: {}, select: { id: true } });
    await database.favorite.create({ data: { userId: user.id, trackId: track.id } });
    await database.youTubeMetadata.upsert({
      where: { videoId },
      create: { videoId, title: `Vibe fixture ${index + 1}`, channelTitle: 'Vibe Channel', duration: 'PT3M20S', status: 'FRESH', refreshedAt: new Date(), lastAttemptAt: new Date() },
      update: { title: `Vibe fixture ${index + 1}`, channelTitle: 'Vibe Channel', duration: 'PT3M20S', status: 'FRESH' },
    });
  }
  const result = await app.inject({ method: 'GET', url: '/api/vibe', headers });
  assert.equal(result.statusCode, 200, result.body);
  assert.ok(result.json().tracks.length >= 1);
  assert.ok(result.json().seeds.favorites >= 1);
  assert.ok(result.json().tracks.every((track: { videoId: string; reason: string }) => /^[\w-]{11}$/.test(track.videoId) && track.reason));
  const refreshed = await app.inject({ method: 'GET', url: '/api/vibe?refresh=1', headers });
  assert.equal(refreshed.statusCode, 200, refreshed.body);
  const excludedIds = result.json().tracks.map((track: { videoId: string }) => track.videoId);
  const nextBatch = await app.inject({
    method: 'GET',
    url: `/api/vibe?exclude=${excludedIds.join(',')}`,
    headers,
  });
  assert.equal(nextBatch.statusCode, 200, nextBatch.body);
  assert.ok(nextBatch.json().tracks.every((track: { videoId: string }) => !excludedIds.includes(track.videoId)));
  const invalidExclusion = await app.inject({ method: 'GET', url: '/api/vibe?exclude=invalid', headers });
  assert.equal(invalidExclusion.statusCode, 400);
  const otherUser = await app.inject({ method: 'GET', url: '/api/vibe', headers: { authorization: telegramAuth(200000002) } });
  assert.deepEqual(otherUser.json().tracks, []);
});

test('expires old YouTube cache without deleting playlists, local tracks, favorites, or playback history', async () => {
  const database = (await import('./database.js')).getDatabase();
  const user = await database.user.create({ data: { telegramId: BigInt(Date.now()) * 100_000n + 300000003n, firstName: 'Cache cleanup owner' } });
  const playlist = await database.playlist.create({ data: { userId: user.id, title: 'Keep this playlist' } });
  const cleanupVideoId = `K${Date.now().toString(36).slice(-10).padStart(10, '0')}`;
  const track = await database.track.create({ data: { youtubeVideoId: cleanupVideoId } });
  await database.playlistItem.create({ data: { playlistId: playlist.id, trackId: track.id, origin: 'LOCAL', customTitle: 'Keep my title', position: 0 } });
  await database.favorite.create({ data: { userId: user.id, trackId: track.id } });
  await database.playbackHistory.create({ data: { userId: user.id, trackId: track.id, playedAt: new Date() } });
  await database.youTubeMetadata.create({ data: { videoId: track.youtubeVideoId, title: 'Old API title', channelTitle: 'Old API channel', thumbnailUrl: 'https://example.test/old.jpg', duration: 'PT3M', refreshedAt: new Date(Date.now() - 31 * 86_400_000), lastAttemptAt: new Date(Date.now() - 31 * 86_400_000) } });

  const before = {
    playlists: await database.playlist.count({ where: { userId: user.id } }),
    items: await database.playlistItem.count({ where: { playlistId: playlist.id } }),
    tracks: await database.track.count({ where: { id: track.id } }),
    favorites: await database.favorite.count({ where: { userId: user.id } }),
    history: await database.playbackHistory.count({ where: { userId: user.id } }),
  };
  const { maintainYouTubeMetadata } = await import('./worker.js');
  const oldError = console.error;
  const oldInfo = console.info;
  console.error = () => {};
  console.info = () => {};
  try { await maintainYouTubeMetadata(database); }
  finally { console.error = oldError; console.info = oldInfo; }

  const after = {
    playlists: await database.playlist.count({ where: { userId: user.id } }),
    items: await database.playlistItem.count({ where: { playlistId: playlist.id } }),
    tracks: await database.track.count({ where: { id: track.id } }),
    favorites: await database.favorite.count({ where: { userId: user.id } }),
    history: await database.playbackHistory.count({ where: { userId: user.id } }),
  };
  assert.deepEqual(after, before);
  const retained = await database.playlistItem.findFirst({ where: { playlistId: playlist.id }, include: { track: true } });
  assert.equal(retained?.origin, 'LOCAL');
  assert.equal(retained?.customTitle, 'Keep my title');
  assert.equal(retained?.track.youtubeVideoId, track.youtubeVideoId);
  assert.equal(await database.favorite.count({ where: { userId: user.id, trackId: track.id } }), 1);
  assert.equal(await database.playbackHistory.count({ where: { userId: user.id, trackId: track.id } }), 1);
  const expired = await database.youTubeMetadata.findUnique({ where: { videoId: track.youtubeVideoId } });
  assert.equal(expired?.status, 'EXPIRED');
  assert.equal(expired?.title, null);
  assert.equal(expired?.channelTitle, null);
  assert.equal(expired?.thumbnailUrl, null);
  assert.equal(expired?.duration, null);
});

test('playlist API supports create, rename, listing and delete', async () => {
  const headers = { 'x-dev-user-id': '100000001' };
  const created = await app.inject({ method: 'POST', url: '/api/playlists', headers, payload: { name: 'CRUD test playlist' } });
  assert.equal(created.statusCode, 201);
  const id = created.json().id as string;
  const renamed = await app.inject({ method: 'PATCH', url: `/api/playlists/${id}`, headers, payload: { name: 'Renamed CRUD playlist' } });
  assert.equal(renamed.statusCode, 200);
  assert.equal(renamed.json().name, 'Renamed CRUD playlist');
  const list = await app.inject({ method: 'GET', url: '/api/playlists', headers });
  assert.equal(list.json().some((playlist: { id: string }) => playlist.id === id), true);
  const deleted = await app.inject({ method: 'DELETE', url: `/api/playlists/${id}`, headers });
  assert.equal(deleted.statusCode, 204);
  const missing = await app.inject({ method: 'GET', url: `/api/playlists/${id}`, headers });
  assert.equal(missing.statusCode, 404);
});

test('deleting a playlist item closes the position gap and keeps item identifiers', async () => {
  const headers = { 'x-dev-user-id': '100000001' };
  const created = await app.inject({ method: 'POST', url: '/api/playlists', headers, payload: { name: 'Ordering test playlist' } });
  assert.equal(created.statusCode, 201);
  const id = created.json().id as string;
  for (const videoId of ['DEL00000001', 'DEL00000002', 'DEL00000003']) {
    const added = await app.inject({ method: 'POST', url: `/api/playlists/${id}/tracks`, headers, payload: { videoId } });
    assert.equal(added.statusCode, 201, added.body);
  }
  const before = await app.inject({ method: 'GET', url: `/api/playlists/${id}`, headers });
  assert.deepEqual(before.json().items.map((item: { track: { id: string } }) => item.track.id), ['DEL00000001', 'DEL00000002', 'DEL00000003']);
  assert.ok(before.json().items.every((item: { id: string; itemId: string }) => item.itemId === item.id));
  const middle = before.json().items[1] as { itemId: string };
  const removed = await app.inject({ method: 'DELETE', url: `/api/playlists/${id}/tracks/${middle.itemId}`, headers });
  assert.equal(removed.statusCode, 204);
  const after = await app.inject({ method: 'GET', url: `/api/playlists/${id}`, headers });
  assert.deepEqual(after.json().items.map((item: { track: { id: string } }) => item.track.id), ['DEL00000001', 'DEL00000003']);
  assert.deepEqual(after.json().items.map((item: { position: number }) => item.position), [0, 1]);
  const database = (await import('./database.js')).getDatabase();
  const playlistRow = await database.playlist.findUnique({ where: { id }, select: { updatedAt: true } });
  assert.ok(playlistRow?.updatedAt);
});

test('playback history is written and read only for the authenticated user', async () => {
  const owner = { 'x-dev-user-id': '100000001' };
  const recorded = await app.inject({ method: 'POST', url: '/api/history', headers: owner, payload: { videoId: 'HIST0000001' } });
  assert.equal(recorded.statusCode, 201);
  assert.equal(recorded.json().videoId, 'HIST0000001');
  const ownerHistory = await app.inject({ method: 'GET', url: '/api/history', headers: owner });
  assert.equal(ownerHistory.json().some((row: { videoId: string }) => row.videoId === 'HIST0000001'), true);
  const otherHistory = await app.inject({ method: 'GET', url: '/api/history', headers: { authorization: telegramAuth(400000004) } });
  assert.deepEqual(otherHistory.json(), []);
});

test('notification setting defaults on and is persisted in the shared user settings row', async () => {
  const database = (await import('./database.js')).getDatabase();
  const user = await database.user.create({ data: { telegramId: BigInt(Date.now()) * 100_000n + 500000005n, firstName: 'Notification preference owner' } });
  const settings = await database.userSettings.create({ data: { userId: user.id } });
  assert.equal(settings.notificationsEnabled, true);
  const updated = await database.userSettings.update({ where: { userId: user.id }, data: { notificationsEnabled: false } });
  assert.equal(updated.notificationsEnabled, false);
});

test('My Vibe recommends new tracks from likes and playlists, caches them in PostgreSQL and paginates', async () => {
  const telegramId = 400000004;
  const headers = { authorization: telegramAuth(telegramId) };
  const database = (await import('./database.js')).getDatabase();
  await database.cachedRecommendation.deleteMany({});

  // Cold start: no likes and no playlists still answers, from the regional chart.
  const cold = await app.inject({ method: 'GET', url: '/api/recommendations/my-vibe?limit=5', headers });
  assert.equal(cold.statusCode, 200, cold.body);
  assert.equal(cold.json().coldStart, true);
  assert.deepEqual(cold.json().tracks.map((item: { videoId: string }) => item.videoId), ['TRND0000001', 'TRND0000002']);
  assert.equal(recommendationCalls.trending, 1);

  // Like one Rec Artist track and keep another one plus a keyword-heavy track in a playlist.
  const liked = await app.inject({ method: 'POST', url: '/api/tracks/RECA0000003/like', headers });
  assert.equal(liked.statusCode, 200, liked.body);
  assert.equal(liked.json().liked, true);
  const likedAgain = await app.inject({ method: 'POST', url: '/api/tracks/RECA0000003/like', headers });
  assert.equal(likedAgain.statusCode, 200, 'liking twice is idempotent');
  const user = await database.user.findUniqueOrThrow({ where: { telegramId: BigInt(telegramId) } });
  assert.equal(await database.favorite.count({ where: { userId: user.id } }), 1);
  const playlist = await database.playlist.create({ data: { userId: user.id, title: 'Rec playlist' } });
  const fixtures: [string, string, string][] = [
    ['RECA0000003', 'Rec Artist - Ocean Moonlight', 'Rec Artist'],
    ['RECP0000001', 'Rec Artist - Moonlight Ocean', 'Rec Artist'],
    ['RECP0000002', 'Another Act - Moonlight Ocean Waves', 'Another Act'],
  ];
  for (const [index, [videoId, title, channel]] of fixtures.entries()) {
    const trackRow = await database.track.upsert({ where: { youtubeVideoId: videoId }, create: { youtubeVideoId: videoId }, update: {} });
    await database.playlistItem.create({ data: { playlistId: playlist.id, trackId: trackRow.id, origin: 'LOCAL', position: index } });
    await database.youTubeMetadata.upsert({ where: { videoId }, create: { videoId, title, channelTitle: channel, duration: 'PT3M', status: 'FRESH', refreshedAt: new Date() }, update: { title, channelTitle: channel } });
  }

  const before = { ...recommendationCalls };
  const first = await app.inject({ method: 'GET', url: '/api/recommendations/my-vibe?limit=2', headers });
  assert.equal(first.statusCode, 200, first.body);
  const firstPage = first.json();
  assert.equal(firstPage.coldStart, false);
  assert.equal(firstPage.seeds.likes, 1);
  assert.equal(firstPage.seeds.playlistTracks, 3);
  assert.deepEqual(firstPage.seeds.sources, ['artist:rec artist', 'artist:another act', 'keywords:moonlight+ocean']);
  assert.equal(firstPage.tracks.length, 2);
  assert.equal(firstPage.hasMore, true);
  assert.ok(firstPage.nextCursor);
  assert.equal(recommendationCalls.videos - before.videos, 1, 'all seed results are resolved in one videos.list batch');
  assert.ok(recommendationCalls.search - before.search >= 2);

  const second = await app.inject({ method: 'GET', url: `/api/recommendations/my-vibe?limit=2&cursor=${firstPage.nextCursor}`, headers });
  assert.equal(second.statusCode, 200, second.body);
  const secondIds = second.json().tracks.map((item: { videoId: string }) => item.videoId);
  const personal = [...firstPage.tracks.map((item: { videoId: string }) => item.videoId), secondIds[0]];
  assert.deepEqual([...personal].sort(), ['RECA0000001', 'RECA0000002', 'RECK0000001'], 'known tracks are excluded and duplicates removed');
  assert.equal(secondIds[1], 'TRND0000001', 'when personal seeds run out, the next tier (regional chart) continues the list');
  assert.equal(second.json().hasMore, true, 'My Vibe never ends');
  assert.ok(second.json().nextCursor);
  assert.ok(firstPage.tracks.every((item: { reason: string; thumbnail: string }) => item.reason && item.thumbnail));

  // Far beyond everything: the server gathers the remaining tiers (two per
  // request at most) and then starts over from the top instead of stopping.
  const deepCursor = Buffer.from(JSON.stringify({ o: 1000 })).toString('base64url');
  let deep = await app.inject({ method: 'GET', url: `/api/recommendations/my-vibe?limit=3&cursor=${deepCursor}`, headers });
  for (let attempt = 0; attempt < 10 && !deep.json().tracks.length; attempt++) {
    assert.equal(deep.json().hasMore, true);
    deep = await app.inject({ method: 'GET', url: `/api/recommendations/my-vibe?limit=3&cursor=${deep.json().nextCursor}`, headers });
  }
  assert.equal(deep.statusCode, 200, deep.body);
  assert.equal(deep.json().cycled, true);
  assert.equal(deep.json().tracks.length, 3);
  assert.ok(deep.json().nextCursor);
  const afterCycle = { ...recommendationCalls };
  await app.inject({ method: 'GET', url: `/api/recommendations/my-vibe?limit=3&cursor=${deep.json().nextCursor}`, headers });
  assert.deepEqual(recommendationCalls, afterCycle, 'seeds with no results are cached too, so the cycle costs no quota');

  const cachedRows = await database.cachedRecommendation.findMany({ where: { sourceKey: { in: firstPage.seeds.sources } } });
  assert.ok(cachedRows.length >= 4);
  assert.ok(cachedRows.every(row => row.expiresAt.getTime() > Date.now() + 6 * 86_400_000), 'cached for the configured TTL (7 days)');

  // Cache hit: no external request at all, and fast.
  const cached = { ...recommendationCalls };
  const started = performance.now();
  const hit = await app.inject({ method: 'GET', url: '/api/recommendations/my-vibe?limit=2', headers });
  const elapsed = performance.now() - started;
  assert.equal(hit.statusCode, 200);
  assert.deepEqual(recommendationCalls, cached, 'valid cache means no YouTube API request');
  assert.deepEqual(hit.json().tracks, firstPage.tracks, 'ranking is stable between requests');
  assert.ok(elapsed < 300, `cache hit took ${elapsed.toFixed(1)} ms`);

  const byPage = await app.inject({ method: 'GET', url: '/api/recommendations/my-vibe?limit=2&page=2', headers });
  assert.deepEqual(byPage.json().tracks, second.json().tracks);

  // Unliking is reflected right away, and the route validates its input.
  const unliked = await app.inject({ method: 'DELETE', url: '/api/tracks/RECA0000003/like', headers });
  assert.equal(unliked.statusCode, 200);
  assert.equal(unliked.json().liked, false);
  assert.equal(await database.favorite.count({ where: { userId: user.id } }), 0);
  assert.equal((await app.inject({ method: 'POST', url: '/api/tracks/bad/like', headers })).statusCode, 400);
  assert.equal((await app.inject({ method: 'GET', url: '/api/recommendations/my-vibe?limit=0', headers })).statusCode, 400);
  assert.equal((await app.inject({ method: 'GET', url: '/api/recommendations/my-vibe?limit=51', headers })).statusCode, 400);
  assert.equal((await app.inject({ method: 'GET', url: '/api/recommendations/my-vibe?cursor=garbage', headers })).statusCode, 400);
  assert.equal((await app.inject({ method: 'GET', url: '/api/recommendations/my-vibe?unknown=1', headers })).statusCode, 400);
  assert.equal((await app.inject({ method: 'GET', url: '/api/recommendations/my-vibe' })).statusCode, 401);
});

import './scripts/local-tgcloud/register.js';
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createFakeYouTube } from './scripts/local-tgcloud/fake-youtube.js';
import { copyLibrary, toBatches } from './scripts/migrate-to-tgcloud.mjs';
import { createApiClient, errorText } from './public/js/api.js';
import { resolveEndpoint } from './public/js/serverless-api.js';

const { cache, local, kv } = await import('./scripts/local-tgcloud/sdk.js');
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

test('the history keeps how long each track was heard', async () => {
  const { id } = await call('addHistory', { videoId: '60ItHLz5WEA', source: 'vibe' });
  await call('addHistory', { videoId: '9bZkp7q19f0', source: 'elsewhere' });
  const rows = async () => (await db.select().from(schema.playbackHistory).all()).map(({ videoId, heard, duration, source }) => [videoId, heard, duration, source]);
  assert.deepEqual(await rows(), [['60ItHLz5WEA', null, null, 'vibe'], ['9bZkp7q19f0', null, null, null]]);
  await call('setPlayTime', { id, heard: 106.4, duration: 212.3 });
  await call('setPlayTime', { id, heard: 3, duration: 212 }, other);
  assert.deepEqual((await rows())[0], ['60ItHLz5WEA', 106, 212, 'vibe'], 'only the listener changes it');
  for (const input of [{ heard: -1, duration: 212 }, { heard: 'x', duration: 212 }, { heard: 5, duration: 0 }]) {
    await assert.rejects(call('setPlayTime', { id, ...input }), /Invalid play time/);
  }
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

const love = async videoId => {
  cache.clear(); // The rate limit is per minute.
  await call('previewLink', { url: `https://youtu.be/${videoId}` });
  await call('setFavorite', { videoId, liked: true });
};
const ids = page => page.tracks.map(track => track.videoId);
/** Plays a track like the Mini App does: a row in the history, then how much of it was heard. */
async function play(videoId, share, source = 'vibe') {
  const { id } = await call('addHistory', { videoId, source });
  await call('setPlayTime', { id, heard: 200 * share, duration: 200 });
}
/** Listens to My Vibe: one track, how it went, the next page. */
async function listen(count, { react = () => 'finish', ...input } = {}) {
  const session = [];
  const tracks = [];
  for (let index = 0; index < count; index++) {
    // The rate limit is per minute, a listener needs longer than that.
    cache.clear();
    const [track] = (await call('getMyVibe', { ...input, session: session.slice(-50) })).tracks;
    assert.ok(track, `the stream stopped after ${index} tracks`);
    await play(track.videoId, { finish: 1, skip: 0.02 }[react(track)]);
    session.push(track.videoId);
    tracks.push(track);
  }
  return tracks;
}
/** Runs the queued parts of the taste map until it is done. */
const buildTaste = async () => { while (local.queue.length) await task('buildTaste', local.queue.shift().input); };
const isLatin = track => !/[а-яіїєґ]/i.test(track.title);
/** Chance without surprises. */
const steady = t => {
  let value = 1;
  t.mock.method(Math, 'random', () => (value = value * 16_807 % 2_147_483_647) / 2_147_483_647);
};

test('My Vibe streams without repeats, spaces artists and mixes in loved tracks', async () => {
  for (const id of ['60ItHLz5WEA', '9bZkp7q19f0', 'kJQP7kiw5Fk', 'song0100000', 'song0200000']) await love(id);
  const tracks = await listen(24);
  assert.equal(new Set(tracks.map(track => track.videoId)).size, 24);
  for (let index = 1; index < tracks.length; index++) {
    assert.ok(!tracks.slice(Math.max(0, index - 5), index).some(track => track.channel === tracks[index].channel), 'the same artist is at least five tracks away');
  }
  const loved = tracks.filter(track => track.familiar).length;
  assert.ok(loved >= 3 && loved <= 10, `${loved} loved tracks of 24`);
  assert.ok(tracks.some(track => track.why.code === 'similar' && track.why.title));
  assert.equal((await call('listHistory'))[0].title, tracks.at(-1).title, 'the history knows the titles');
});

test('My Vibe finds similar tracks with cheap requests and caches them', async () => {
  await love('song0100000');
  youtube.calls.length = 0;
  await call('getMyVibe');
  assert.ok(!youtube.calls.includes('search'), 'no 100-unit search is needed');
  youtube.calls.length = 0;
  await call('getMyVibe');
  assert.deepEqual(youtube.calls, []);

  await db.update(schema.recommendationSeeds).set({ expiresAt: 1 }).run();
  youtube.fail = { status: 403, reason: 'quotaExceeded' };
  const page = await call('getMyVibe');
  assert.ok(page.tracks.length === 5 && page.note === 'quota', 'expired seeds are the fallback');
});

test('My Vibe searches by artist when YouTube has no mixes, but leaves quota for the rest of the app', async () => {
  youtube.similar = null;
  await love('song0100000');
  assert.equal((await call('getMyVibe')).tracks.length, 5);
  assert.ok(youtube.calls.filter(path => path === 'search').length <= 2);
  await db.delete(schema.recommendationSeeds).run();
  await kv.set(`youtube-quota:${new Date().toISOString().slice(0, 10)}`, 6_000);
  youtube.calls.length = 0;
  await call('getMyVibe');
  assert.ok(!youtube.calls.includes('search'));
});

test('a dislike removes the track, two switch the artist off, a like takes it back', async () => {
  await love('song0100000');
  await call('addSignal', { videoId: 'song0100000', signal: 'dislike' });
  assert.deepEqual(await call('listFavorites'), [], 'a disliked track is not a favourite');
  await love('song0100000');
  assert.equal((await db.select().from(schema.trackSignals).get()).disliked, false);

  await love('song0200000');
  const [first] = (await call('getMyVibe')).tracks;
  for (const index of [0, 1]) {
    const videoId = `${first.videoId.slice(0, 10)}${index}`;
    await call('previewLink', { url: `https://youtu.be/${videoId}` });
    await call('addSignal', { videoId, signal: 'dislike' });
  }
  const { tracks } = await call('getMyVibe', { limit: 20 });
  assert.ok(!tracks.some(track => track.channel === first.channel));
  await assert.rejects(call('addSignal', { videoId: first.videoId, signal: 'like' }), /Invalid signal/);
});

test('My Vibe follows the settings: language, character, mood and a start track', async () => {
  for (const id of ['song0000000', 'song0100000', 'song0200000']) await love(id);
  const page = async input => {
    cache.clear();
    return call('getMyVibe', { limit: 10, ...input });
  };
  const uk = await page({ settings: { language: 'uk' } });
  assert.ok(uk.tracks.length && uk.tracks.every(track => /[а-яіїєґ]/i.test(track.title) && !/[ыэъё]/i.test(track.title)), JSON.stringify(uk));
  const foreign = await page({ settings: { language: 'foreign' } });
  assert.ok(foreign.tracks.length === 10 && foreign.tracks.every(track => !/[а-я]/i.test(track.title)));
  const favorite = await page({ settings: { character: 'favorite' } });
  assert.deepEqual(ids(favorite).slice(0, 3).sort(), ['song0000000', 'song0100000', 'song0200000']);
  assert.ok(new Set(ids(favorite)).size === 10 && favorite.note === 'favorites_over', 'new songs follow when the favourites are over');
  await love('song0310000');
  const popular = await page({ settings: { character: 'popular' } });
  assert.ok(popular.tracks.slice(0, 5).filter(track => track.familiar).length <= 1, 'the hits of the world, not only of the library');
  const unfamiliar = await page({ settings: { character: 'unfamiliar' } });
  assert.ok(unfamiliar.tracks.length === 10 && !unfamiliar.tracks.some(track => track.familiar));
  assert.deepEqual(ids(unfamiliar).filter(id => ['000', '010', '020', '031'].includes(id.slice(4, 7))), [], 'nor by an artist the listener loves');

  youtube.calls.length = 0;
  const calm = await page({ settings: { mood: 'calm', activity: 'sleep' } });
  assert.equal(calm.tracks.length, 10);
  assert.equal(youtube.calls.filter(path => path === 'search').length, 1);
  const seedRow = async key => (await db.select().from(schema.recommendationSeeds).all()).find(row => row.sourceKey === key);
  assert.ok((await seedRow('mood:short:calm songs')).candidates.length);
  await page({ settings: { mood: 'calm', language: 'ru' } });
  const found = (await seedRow('mood:short:спокойные русские песни')).candidates;
  assert.ok(found.length && found.every(song => song.views >= 300_000), 'videos hardly anyone watched are left out');

  const similar = await page({ trackId: 'song0150000' });
  assert.ok(similar.tracks.length === 10 && !ids(similar).includes('song0150000'));
  assert.equal((await page({ settings: { mood: 'nope', character: 7 } })).tracks.length, 10, 'unknown settings mean anything');
});

test('a stream by a track goes where the track leads, whatever was heard before it', async t => {
  steady(t);
  // Of the made-up artists in English, 10, 13, 16... play rock and 9, 12, 15... pop.
  const [pop, rock] = [['song0090000', 'song0120000', 'song0150000'], 'song0100000'];
  for (const videoId of [...pop, rock]) await call('previewLink', { url: `https://youtu.be/${videoId}` });
  for (const videoId of pop) await play(videoId, 1);
  const seeds = async () => (await db.select().from(schema.recommendationSeeds).all()).map(row => row.sourceKey);
  const page = await call('getMyVibe', { trackId: rock, limit: 6 });
  const kinds = page.tracks.map(track => Number(track.videoId.slice(4, 7)) % 3);
  assert.ok(kinds.filter(kind => kind === 1).length >= 4 && !kinds.includes(0), ids(page).join());
  assert.deepEqual(await seeds(), [`similar:${rock}`], 'only the track leads');
  await play(page.tracks[0].videoId, 1);
  await call('getMyVibe', { trackId: rock, session: [page.tracks[0].videoId] });
  assert.deepEqual((await seeds()).sort(), [`similar:${rock}`, `similar:${page.tracks[0].videoId}`].sort(), 'and what was heard since');
});

test('a track YouTube knows nothing similar to leads to what is like the other songs of its artist', async () => {
  await love('song0200000');
  const { similar } = youtube;
  youtube.similar = videoId => (videoId === 'song0140000' ? [] : similar(videoId));
  await call('previewLink', { url: 'https://youtu.be/song0140000' });
  const page = await call('getMyVibe', { trackId: 'song0140000', limit: 10 });
  assert.ok(!youtube.calls.includes('search'), 'no 100-unit search is needed');
  assert.ok(page.tracks.filter(track => !track.familiar).every(({ why }) => why.code === 'similar' && why.title.startsWith('Echo Garden - ')));
  assert.ok(page.tracks.length === 10 && !page.note, page.note);
});

test('a mood brings songs, not videos about something else with music in them', async () => {
  const { buildPool } = await import('./tgcloud/lib/wave.js');
  const { buildPreferenceProfile } = await import('./tgcloud/lib/recommendations.js');
  const candidates = [
    ['Кот - Бег', ['Hip_hop_music', 'Pop_music']], ['Тренировка бойца под музыку', ['Hip_hop_music', 'Mixed_martial_arts', 'Physical_fitness']],
    ['Хор - Молитва', ['Religion']], ['Лис - Прыжок', []], ['Ёж - Шаг', ['Rhythm_and_blues', 'Jazz']],
  ].map(([title, genres], position) => ({ sourceKey: 'a', youtubeVideoId: title, title, artist: null, genres, position }));
  const titles = kind => buildPool({
    candidates, seeds: [{ sourceKey: 'a', kind, weight: 1 }], tasteTracks: [], profile: buildPreferenceProfile([]), history: [], session: [], settings: {}, strict: true, random: () => 0,
  }).map(entry => entry.track.title);
  assert.deepEqual(titles('topic'), ['Кот - Бег', 'Лис - Прыжок', 'Ёж - Шаг']);
  assert.equal(titles('similar').length, 5);
});

test('narrow settings never play the same few songs in a circle', async () => {
  for (const id of ['song0050000', 'song0060000', 'song0100000', 'song0200000']) await love(id);
  for (const settings of [
    { character: 'favorite' },
    { character: 'favorite', language: 'foreign', mood: 'happy', activity: 'work' },
    { mood: 'happy', activity: 'work' },
    { language: 'foreign' },
  ]) {
    await db.delete(schema.playbackHistory).run();
    // Skipping quickly is how a circle shows at once.
    const tracks = await listen(30, { settings, react: () => 'skip' });
    assert.equal(new Set(tracks.map(track => track.videoId)).size, 30, JSON.stringify(settings));
  }
  // YouTube finds nothing for the wish and there is no quota left to search on.
  youtube.fail = { status: 403, reason: 'quotaExceeded' };
  await db.delete(schema.playbackHistory).run();
  const tracks = await listen(20, { settings: { mood: 'sad' }, react: () => 'skip' });
  assert.equal(new Set(tracks.map(track => track.videoId)).size, 20);
});

test('the named artists lead the stream of a new listener, and what is in every list stays behind', async () => {
  const { buildPool, pickNext, tasteMap } = await import('./tgcloud/lib/wave.js');
  const { buildPreferenceProfile } = await import('./tgcloud/lib/recommendations.js');
  const profile = buildPreferenceProfile([], { chosen: ['Раз', 'Два', 'Три'].map(name => ({ name, language: 'ru', channelId: null })) });
  const row = (title, position) => ({ youtubeVideoId: title, title, artist: null, position });
  const anchors = [1, 2, 3, 4].map(index => ({ videoId: `a${index}`, title: `Раз - Якорь ${index}`, finishes: 2 }));
  const lists = new Map(anchors.map((anchor, index) => [anchor.videoId, [
    row('Всюду - Мелькает ы', 0), ...Array.from({ length: 12 }, (_, number) => row(`Сосед${index}${number} - Песня ы`, number + 1)),
  ]]));
  const found = ['Раз', 'Два', 'Три'].flatMap(name => Array.from({ length: 10 }, (_, index) => row(`${name} - Былое${index}`, index)));
  const map = tasteMap({ anchors, lists, found, owned: [], profile, common: new Map([['Всюду - Мелькает ы', 1]]) });
  const session = [];
  for (let index = 0; index < 20; index++) {
    const pool = buildPool({ candidates: [], seeds: [], tasteTracks: [], map, profile, history: [], session, settings: {}, strict: false, random: () => 0.5 });
    session.push(pickNext(pool, { history: [], session, settings: {}, limit: 1 })[0].track.title);
  }
  const named = session.filter(title => /^(?:Раз|Два|Три) /.test(title)).length;
  assert.ok(named >= 5 && named <= 10, `${named} of 20`);
  assert.ok(!session.slice(0, 10).includes('Всюду - Мелькает ы'));
});

test('a song in most lists of all listeners is held back in the stream too', async () => {
  const { buildPool } = await import('./tgcloud/lib/wave.js');
  const { buildPreferenceProfile } = await import('./tgcloud/lib/recommendations.js');
  const seeds = [{ sourceKey: 'similar:a', kind: 'similar', label: 'a', weight: 0.8 }];
  const candidates = ['Всюду - Мелькает', 'Близкий - Сосед'].map((title, position) => ({ sourceKey: 'similar:a', youtubeVideoId: title, title, artist: null, position }));
  const pool = common => buildPool({
    candidates, seeds, common: new Map(common), tasteTracks: [], profile: buildPreferenceProfile([]), history: [], session: [], settings: {}, strict: false, random: () => 0.5,
  })[0].track.title;
  assert.deepEqual([pool([]), pool([['Всюду - Мелькает', 1]])], ['Всюду - Мелькает', 'Близкий - Сосед']);
});

test('a new listener names artists and My Vibe plays them and what is like them', async () => {
  assert.deepEqual((await call('getMyVibe')).coldStart, true);
  const { groups, chosen, max } = await call('getVibeArtists');
  assert.ok(groups.length === 4 && groups.every(group => group.names.length > 10 && group.names.length <= 16) && !chosen.length);
  assert.deepEqual(await call('setVibeArtists', { artists: ['Neon Harbor', ' neon harbor ', 'Echo Garden'] }), { chosen: ['Neon Harbor', 'Echo Garden'] });
  await assert.rejects(call('setVibeArtists', { artists: [''] }), error => error.parameters.code === 'ARTIST_NAME');
  assert.deepEqual((await call('getVibeArtists')).chosen, ['Neon Harbor', 'Echo Garden']);
  assert.equal((await call('setVibeArtists', { artists: Array.from({ length: 30 }, (_, index) => `Artist ${index}`) })).chosen.length, max);

  local.queue.length = 0;
  await call('setVibeArtists', { artists: ['Neon Harbor', 'Echo Garden'] });
  for (let round = 0; round < local.queue.length; round++) await task('buildTaste', local.queue[round].input);
  assert.ok(local.queue.length > 0 && local.queue.length < 12, `${local.queue.length} runs`);
  const page = await call('getMyVibe', { limit: 10 });
  assert.equal(page.coldStart, false);
  const artists = page.tracks.map(track => track.channel);
  assert.ok(['Neon Harbor', 'Echo Garden'].every(name => artists.slice(0, 5).includes(name)), artists.join());
  assert.ok(new Set(artists).size > 5, 'and others');
});

test('the popular songs of an artist come from the channel, a search is only the fallback', async () => {
  for (const id of ['song0100000', 'song0110000', 'song0120000']) await love(id);
  await call('getMyVibe');
  youtube.calls.length = 0;
  for (let round = 0; round < local.queue.length; round++) await task('buildTaste', local.queue[round].input);
  const rows = await db.select().from(schema.recommendationSeeds).all();
  assert.equal(rows.filter(row => row.sourceKey.startsWith('popular:') && row.candidates.length).length, 3);
  assert.ok(youtube.calls.filter(path => path === 'search').length <= 4);
});

test('the own channel of an artist is found among similar tracks, and it brings the latest songs too', async () => {
  const elsewhere = youtube.addSong('song0200009', 'Night Ferry - Lights', 'Some Label');
  const fresh = youtube.addSong('song0200008', 'Night Ferry - Fresh', 'Night Ferry', 20_000);
  youtube.addSong('song0200007', 'Tickets: https://example.com', 'Night Ferry', 20_000);
  youtube.similar = () => ['song0200000', 'song0210000'];
  await love(elsewhere);
  await call('getMyVibe');
  for (let round = 0; round < local.queue.length; round++) await task('buildTaste', local.queue[round].input);
  const rows = await db.select().from(schema.recommendationSeeds).all();
  const songsOf = key => rows.find(row => row.sourceKey === key)?.candidates.map(song => song.youtubeVideoId);
  assert.deepEqual(songsOf('popular:UCNightFerry'), ['song0200000', 'song0200001', 'song0200002']);
  assert.deepEqual(songsOf('latest:UCNightFerry'), [fresh, 'song0200002', 'song0200001', 'song0200000'], 'a new song has few views yet');
});

test('the taste map is built from cheap lookups when the searches of the day are used up', async () => {
  await kv.set(`youtube-quota:${new Date().toISOString().slice(0, 10)}`, 6_000);
  await call('setVibeArtists', { artists: ['Neon Harbor', 'Nobody Knows'] });
  for (let round = 0; round < local.queue.length; round++) await task('buildTaste', local.queue[round].input);
  assert.ok(local.queue.length < 10 && !youtube.calls.includes('search'));
  await db.insert(schema.favorites).values({ userId: mira.id, videoId: 'song0080000', createdAt: Date.now() }).run();
  local.queue.length = 0;
  await call('setVibeArtists', { artists: ['Neon Harbor'] });
  for (let round = 0; round < local.queue.length; round++) await task('buildTaste', local.queue[round].input);
  const rows = await db.select().from(schema.recommendationSeeds).all();
  const taste = rows.find(row => row.sourceKey === `taste:${mira.id}`);
  assert.ok(taste.candidates.map.length > 10 && taste.expiresAt < Date.now() + 7 * 3_600_000);
  assert.ok(rows.some(row => row.sourceKey.startsWith('popular:')));
});

test('skipping a saved song does not count against it, and Telegram tells a new listener\'s language', async () => {
  const { buildPreferenceProfile, fallbackTiers, popularSeed, searchLanguage, trackWeight } = await import('./tgcloud/lib/recommendations.js');
  const loved = { videoId: 'x', title: 'Баста - Урбан', channel: 'GAZ LIVE', channelId: 'UCgaz', liked: true };
  assert.equal(trackWeight({ ...loved, skips: 4 }), trackWeight(loved));
  assert.ok(trackWeight({ skips: 1 }) < 0);
  assert.deepEqual([null, 'uk', 'ru-RU', 'de'].map(locale => searchLanguage(buildPreferenceProfile([], { locale }))), ['en', 'uk', 'ru', 'en']);
  // A label's channel counts as the artist's with two loved songs there, an own one at once.
  const channelOf = (tracks, key) => buildPreferenceProfile(tracks).artists.find(artist => artist.key === key).channelId;
  const other = { ...loved, title: 'Matrang - Медуза' };
  assert.equal(channelOf([other], 'matrang'), null);
  assert.equal(channelOf([other, { ...other, videoId: 'y' }], 'matrang'), 'UCgaz');
  assert.equal(channelOf([{ ...loved, title: 'B - Есенин', channel: 'Aa & Bb', channelId: 'UCab' }, { ...loved, title: 'Bb - Да', channel: 'Aa & Bb', channelId: 'UCab' }], 'bb'), 'UCab');
  assert.equal(channelOf([{ ...other, channel: 'Matrang - Topic', channelId: 'UCtopic' }], 'matrang'), null);
  const chosen = buildPreferenceProfile([], { chosen: [{ name: 'MACAN', language: 'ru', channelId: 'UCmacan' }], locale: 'uk' });
  assert.deepEqual([searchLanguage(chosen), fallbackTiers(chosen)[0]], ['ru', [popularSeed({ channelId: 'UCmacan' }, 0.8)]]);
  const searches = language => fallbackTiers(chosen, language).flat().filter(seed => seed.kind === 'curated').map(seed => seed.query);
  assert.deepEqual([searches()[0], searches('uk')[0], searches('foreign')[0]], ['русские песни', 'українські пісні', 'pop hits'], 'broad searches in the language that was asked for');
  const artistsAsked = language => fallbackTiers(chosen, language).flat().filter(seed => /^(popular|artist):/.test(seed.sourceKey)).length;
  assert.deepEqual([artistsAsked(), artistsAsked('ru'), artistsAsked('uk')], [1, 1, 0], 'artists who sing in another language are not looked up for it');
  // The channel of an offered artist is known without a loved song on it.
  assert.equal(channelOf([{ ...loved, title: 'MORGENSHTERN - Дуло', channel: 'MORGENSHTERN - Topic' }], 'morgenshtern'), 'UCWnqnojAgMdN0fQpr_xByJw');
});

test('when every song was played, the one played longest ago returns', async () => {
  const { pickNext } = await import('./tgcloud/lib/wave.js');
  const pool = ['a', 'b', 'c'].map(key => ({ key, artists: [key], track: { videoId: key }, score: key === 'c' ? 9 : 1, familiar: false }));
  const history = ['c', 'b', 'a'].map(videoId => ({ videoId, title: videoId }));
  const next = input => pickNext(pool, { history, session: ['a', 'b', 'c'], settings: {}, limit: 1, ...input }).map(entry => entry.key);
  assert.deepEqual(next(), []);
  assert.deepEqual(next({ repeat: true }), ['a']);
});

test('My Vibe without a library plays the chart', async () => {
  const page = await call('getMyVibe');
  assert.ok(page.coldStart && page.tracks.length && page.note === 'choose');
  assert.ok((await listen(12, { react: () => 'skip' })).length === 12, 'skipping everything never stops the stream');
});

test('titles tell the artists, the song and the language', async () => {
  const { artistKeys, isSong, scriptOf, songKey, versionOf } = await import('./tgcloud/lib/songs.js');
  assert.deepEqual(artistKeys({ title: 'MACAN, ALBLAK 52 - FLAGMAN', channel: 'GOLDEN SOUND' }), ['macan', 'alblak 52']);
  assert.deepEqual(artistKeys({ title: 'Guf feat. Баста - Только Сегодня (slowed + reverb)' }), ['guf', 'basta']);
  assert.deepEqual(artistKeys({ title: 'Гуф - Письмо домой' }), ['guf'], 'both spellings are one artist');
  assert.deepEqual(artistKeys({ title: 'Max Korzh - Горы' }), artistKeys({ title: 'Макс Корж - Малиновый закат' }));
  assert.deepEqual(artistKeys({ title: '8. Jah Khalib - Колыбельная' }), ['jah khalib']);
  assert.deepEqual(artistKeys({ title: 'Топит', channel: 'ANNA ASTI - Topic' }), ['anna asti']);
  assert.deepEqual(...['Наталья Могилевская - Луна', 'Наталія Могилевська - Мадонна'].map(title => artistKeys({ title })));
  const same = ['Баста ft. Гуф - Как есть (slowed by kirman)', 'Баста - Как есть [Official Video]', 'БАСТА — Как есть (feat. Гуф) | Премьера 2026'];
  assert.equal(new Set(same.map(title => songKey({ title }))).size, 1);
  assert.equal(songKey({ title: 'ARTIK & ASTI - Лампочки (из альбома)' }), songKey({ title: 'Lampochki', channel: 'ARTIK & ASTI - Topic' }));
  assert.equal(songKey({ title: 'Ноггано ft Гуф & АК 47 - Тем Кто с Нами' }), songKey({ title: 'АК-47 - Тем кто с нами (feat. Гуф & Ноггано)' }));
  assert.notEqual(songKey({ title: 'Баста - Урбан' }), songKey({ title: same[0] }));
  assert.equal(songKey({ title: "4'K - Если Че" }), songKey({ title: '4К - Если чё' }));
  // On an artist's "- Topic" channel the title is only the song, and "Release" is nobody's name.
  assert.deepEqual(artistKeys({ title: 'Доедешь - пиши (feat. Rigos)', channel: 'Брутто - Topic' }), ['brutto', 'rigos']);
  assert.equal(songKey({ title: 'Доедешь - пиши', channel: 'Брутто - Topic' }), songKey({ title: 'Брутто - Доедешь - пиши' }));
  assert.equal(songKey({ title: 'MACAN - Падаю', channel: 'MACAN - Topic' }), songKey({ title: 'MACAN - Падаю' }));
  assert.deepEqual(artistKeys({ title: 'Птичка', channel: 'HammAli & Navai - Topic' }), ['hammali', 'navai']);
  assert.deepEqual(artistKeys({ title: 'Падаю', channel: 'Release - Topic' }), []);
  assert.deepEqual(artistKeys({ title: 'Кино - Пачка сигарет', channel: 'Various Artists - Topic' }), ['kino']);
  assert.deepEqual(artistKeys({ title: 'Матранг, Элвин Грей- Пошёл налево' }), artistKeys({ title: 'Матранг, Элвин Грей - Пошёл налево' }), 'a dash without its space');
  assert.deepEqual(artistKeys({ title: 'Hip-hop session', channel: 'Jam FM' }), ['jam fm']);
  assert.equal(songKey({ title: 'ROSALÍA - DESPECHÁ (Video Oficial)' }), songKey({ title: 'Rosalia - Despecha Letra' }), 'with and without the accents');
  assert.deepEqual(artistKeys({ title: 'Bad Bunny (ft. Chencho Corleone) - Me Porto Bonito (Official Video) | Un Verano Sin Ti' }), ['bad bunny', 'chencho corleone']);
  assert.deepEqual(['Mix Reggaeton 2026', 'Enganchado de cumbia', 'Grandes éxitos', 'Cumbia mix'].map(isSong), [false, false, false, false]);
  assert.equal(versionOf('Artista - Canción (En Vivo)'), 'live');
  assert.deepEqual(['Осень (Remix)', 'Song (slowed + reverb)', 'Alive'].map(versionOf), ['remix', 'edit', null]);
  assert.deepEqual(['Song (Karaoke)', '3 часа музыки', 'Echo Sax End [Looped]', 'Playlist', 'Самые популярные русские песни 2016 года', 'Андеграунд бит, Минус для рэпа', '[FREE] Лирический рэп минус'].map(isSong), [false, false, false, false, false, false, false]);
  assert.ok(isSong('плейлист твоего старшего брата') && isSong('Часы'));
  assert.deepEqual(['Детские песни - Колобок', 'Казкова колискова | Дитячі пісні', 'Колыбельные для малышей', 'Nursery Rhymes', 'Белый шум для сна'].map(isSong), [false, false, false, false, false]);
  assert.ok(isSong('Rauf & Faik - Колыбельная') && isSong('Детство') && isSong('Белый шум'));
  assert.deepEqual(['Їхній голос', 'Ты и дождь', 'Осень', 'Ұнайды', 'Տարիներ', 'Dernière Danse'].map(title => scriptOf({ title })), ['uk', 'ru', 'cyrillic', 'other', 'other', 'latin']);
});

test('a mood is searched among all songs and in the genre of the listener', async () => {
  const { topicTiers } = await import('./tgcloud/lib/wave.js');
  const queries = settings => topicTiers(settings, { languages: { ru: 1 } }, { Hip_hop_music: 0.8, Pop_music: 0.4 })[0].map(seed => seed.query);
  assert.deepEqual(queries({ mood: 'calm', language: 'ru' }), ['спокойные русские песни', 'спокойный русский рэп']);
  assert.deepEqual(queries({ activity: 'workout', language: 'uk' }), ['українські пісні для тренування', 'український реп для тренування']);
  assert.deepEqual(queries({ mood: 'sad', activity: 'work', language: 'uk' }), ['сумні українські пісні', 'сумний український реп']);
});

test('what the search for a mood found goes before the usual favourites of the stream', async () => {
  const { buildPool } = await import('./tgcloud/lib/wave.js');
  const { buildPreferenceProfile } = await import('./tgcloud/lib/recommendations.js');
  const seeds = [{ sourceKey: 'mood:x', kind: 'topic', weight: 1 }, ...['a', 'b', 'c', 'd'].map(id => ({ sourceKey: `similar:${id}`, kind: 'similar', label: id, topic: true, weight: 0.5 }))];
  const row = (sourceKey, title, position) => ({ sourceKey, youtubeVideoId: title, title, artist: null, position });
  const candidates = [row('mood:x', 'Спортсмен - Бег', 2), ...seeds.slice(1).map(seed => row(seed.sourceKey, 'Всеми Любимый - Хит', 0))];
  const pool = buildPool({
    candidates, seeds, tasteTracks: [], map: [{ ...row('', 'Всеми Любимый - Хит', 0), score: 1 }], profile: buildPreferenceProfile([]),
    history: [], session: [], settings: {}, strict: true, random: () => 0.5,
  });
  assert.deepEqual(pool.map(entry => entry.track.title), ['Спортсмен - Бег', 'Всеми Любимый - Хит']);
});

test('a Cyrillic title without telling letters counts as the language the listener has', async () => {
  const { buildPool } = await import('./tgcloud/lib/wave.js');
  const { buildPreferenceProfile } = await import('./tgcloud/lib/recommendations.js');
  const tasteTracks = ['Баста - Урбан', 'Гуф - Письмо домой', 'Мот - Капкан, или ты', 'Adele - Hello'].map(title => ({ videoId: title, title, liked: true, available: true }));
  const titles = language => buildPool({
    candidates: [], seeds: [], tasteTracks, profile: { ...buildPreferenceProfile(tasteTracks), languages: { ru: 0.8, uk: 0, latin: 0.2 } },
    history: [], session: [], settings: { language }, strict: false,
  }).map(entry => entry.track.title).sort();
  assert.deepEqual(titles('ru'), ['Баста - Урбан', 'Гуф - Письмо домой', 'Мот - Капкан, или ты']);
  assert.deepEqual(titles('uk'), []);
});

test('the taste map ranks what fits many loved tracks over what YouTube shows everyone', async () => {
  const { tasteMap } = await import('./tgcloud/lib/wave.js');
  const { buildPreferenceProfile } = await import('./tgcloud/lib/recommendations.js');
  const anchors = Array.from({ length: 10 }, (_, index) => ({ videoId: `a${index}`, title: `Мой ${index} - Песня`, liked: true }));
  const row = (title, position) => ({ youtubeVideoId: title, title, artist: null, position });
  const lists = new Map(anchors.map((anchor, index) => [anchor.videoId, [
    row('Sting - Evergreen', 0),
    ...(index < 4 ? [row('Близкий - Первая', 5), row('Близкий - Вторая', 6)] : []),
    row(`Случайный ${index} - Раз`, 10),
    row('Мой 1 - Песня (Lyrics)', 11),
  ]]));
  const map = tasteMap({ anchors, lists, found: [row('Мой 2 - Другая', 0)], owned: anchors, profile: buildPreferenceProfile(anchors) });
  const place = title => map.findIndex(song => song.title === title);
  assert.ok(place('Близкий - Первая') < place('Sting - Evergreen'));
  assert.ok(place('Мой 2 - Другая') >= 0 && place('Мой 1 - Песня (Lyrics)') === -1, 'songs of loved artists, but not the ones already there');
});

test('My Vibe learns a taste map in the background, and a YouTube mix is not the taste', async () => {
  for (const id of ['song0000000', 'song0010000', 'song0020000']) await love(id);
  youtube.playlist = ['song0300000', 'song0310000'];
  await call('importPlaylist', { url: 'https://www.youtube.com/watch?v=song0300000&list=RDsong0300000' });
  await call('getMyVibe');
  assert.deepEqual(local.queue.map(entry => entry.name), ['buildTaste']);
  await call('getMyVibe');
  assert.equal(local.queue.length, 1, 'one build at a time');
  // Every run does a small part and queues the next one.
  const loadRows = () => db.select().from(schema.recommendationSeeds).all();
  for (let round = 0; round < local.queue.length; round++) {
    youtube.calls.length = 0;
    await task('buildTaste', local.queue[round].input);
    assert.ok(youtube.calls.filter(path => path === 'search').length <= 1);
  }
  assert.ok(local.queue.length > 1 && local.queue.length <= 5, `${local.queue.length} runs`);
  const rows = await loadRows();
  const { map } = rows.find(row => row.sourceKey === `taste:${mira.id}`).candidates;
  assert.ok(map.length > 10);
  assert.ok(!rows.some(row => ['similar:song0300000', 'similar:song0310000'].includes(row.sourceKey)), 'nothing is looked up for the mix');
  const page = await call('getMyVibe', { limit: 10 });
  assert.ok(!page.tracks.some(track => track.familiar && track.videoId.startsWith('song03')));
});

test('the genre and the views of what was played are known, also of what was played before they were kept', async () => {
  const known = async () => {
    const rows = await db.select().from(schema.youtubeMetadata).all();
    return rows.filter(row => row.videoId.startsWith('song')).every(row => row.genres?.length === 1 && row.views > 0);
  };
  await love('song0200000');
  for (const { videoId } of (await call('getMyVibe', { limit: 10 })).tracks) await play(videoId, 1);
  assert.equal(await known(), true);
  await play('gone0000000', 1);
  await db.insert(schema.youtubeMetadata).values({ videoId: 'gone0000000', title: 'Gone' }).run();
  await db.update(schema.youtubeMetadata).set({ genres: null, views: null }).run();
  for (let round = 0; round < local.queue.length; round++) await task('buildTaste', local.queue[round].input);
  assert.equal(await known(), true);
  const gone = await db.select().from(schema.youtubeMetadata).where(eq(schema.youtubeMetadata.videoId, 'gone0000000')).get();
  assert.equal(gone.status, 'UNAVAILABLE', 'a deleted video is not asked for again');
});

test('My Vibe turns to what gets heard and away from what gets skipped, within one run', async t => {
  steady(t);
  for (const id of ['song0000000', 'song0010000', 'song0200000', 'song0210000']) await love(id);
  const latinShare = async welcome => {
    await db.delete(schema.playbackHistory).run();
    const tracks = await listen(20, { react: track => (isLatin(track) === welcome ? 'finish' : 'skip') });
    return tracks.slice(5).filter(isLatin).length;
  };
  const [welcome, unwelcome] = [await latinShare(true), await latinShare(false)];
  assert.ok(welcome >= unwelcome + 5, `${welcome} against ${unwelcome} of 15`);
});

test('My Vibe knows what the listener wants to hear at which hour', async t => {
  steady(t);
  const at = (day, hour) => t.mock.timers.setTime(Date.UTC(2026, 11, day, hour));
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 1) });
  const latin = ['song0200000', 'song0220000', 'song0240000'];
  const cyrillic = ['song0000000', 'song0020000', 'song0040000'];
  for (const id of [latin[0], cyrillic[0]]) await love(id);
  for (const day of [7, 8, 9, 10]) {
    for (const [hour, welcome, other] of [[8, latin, cyrillic], [20, cyrillic, latin]]) {
      at(day, hour);
      for (const id of welcome) await play(id, 1);
      for (const id of other) await play(id, 0.02);
    }
  }
  const tracksAt = async hour => {
    at(11, hour);
    return (await call('getMyVibe', { limit: 10 })).tracks;
  };
  const [morning, evening] = [await tracksAt(8), await tracksAt(20)];
  const [latinThen, latinLater] = [morning, evening].map(tracks => tracks.filter(isLatin).length);
  assert.ok(latinThen >= latinLater + 3, `${latinThen} in the morning, ${latinLater} in the evening`);
  // 8 and 20 o'clock UTC are 10 and 22 in Kyiv.
  const reasons = tracks => new Set(tracks.map(track => track.why.code));
  assert.ok(reasons(morning).has('morning') && reasons(evening).has('evening'), [...reasons(morning), ...reasons(evening)].join());
});

test('the plays tell how each track went', async t => {
  const { loadPlays } = await import('./tgcloud/lib/listener.js');
  const [MINUTE, DAY] = [60_000, 86_400_000];
  const now = Date.UTC(2026, 11, 23, 20);
  t.mock.timers.enable({ apis: ['Date'], now: now - 400 * DAY });
  await call('previewLink', { url: 'https://youtu.be/song0200000' });
  await call('previewLink', { url: 'https://youtu.be/song0210000' });
  const [first, second] = ['song0200000', 'song0210000'];
  const plays = async (rows, { likedAt = null, savedAt = null, disliked = false, playing, title } = {}) => {
    await db.delete(schema.playbackHistory).run();
    const values = rows.map(([minutesAgo, videoId, extra], index) => ({ id: `h${index}`, userId: mira.id, videoId, playedAt: Math.round(now - minutesAgo * MINUTE), ...extra }));
    for (let index = 0; index < values.length; index += 100) await db.insert(schema.playbackHistory).values(values.slice(index, index + 100)).run();
    return loadPlays(mira.id, [{ videoId: first, title, likedAt: likedAt && now - likedAt * MINUTE, savedAt: savedAt && now - savedAt * MINUTE, disliked }], { playing, now });
  };
  const outcomes = async (...args) => (await plays(...args)).map(play => play.outcome);
  const heard = seconds => ({ heard: seconds, duration: 200, source: 'vibe' });

  assert.deepEqual(await outcomes([[30, first, heard(200)], [20, second, heard(50)], [10, first, heard(0)]]), [1, -0.5, -1]);
  // The songs last 190 seconds. Older plays only tell when the next one started.
  assert.deepEqual(await outcomes([[90, first], [90 - 47.5 / 60, second], [80, first], [10, second]]), [-0.5, 1, null, null]);
  assert.deepEqual(await outcomes([[30, first, heard(20)], [20, second, heard(200)]], { likedAt: 29 }), [2, 1], 'liked and gone on is liked');
  assert.deepEqual(await outcomes([[30, first, heard(200)]], { disliked: true }), [-2]);
  assert.deepEqual(await outcomes([[30, first, { heard: 20, duration: 200 }], [20, second, { heard: 200, duration: 200 }]]), [null, 1], 'a skip in the library is a search for another song');

  // What comes next is needed if the track going on gets skipped, until half of it was heard.
  assert.deepEqual(await outcomes([[1, first, { source: 'vibe' }]], { playing: first }), [-1]);
  assert.deepEqual(await outcomes([[1, first, heard(100)]], { playing: first }), [1]);
  assert.deepEqual(await outcomes([[5, first, heard(200)]], { playing: second }), [1, -1], 'its row may come a moment later');

  const own = async (...args) => (await plays(...args)).map(play => play.own);
  // Older plays do not tell where they come from: a saved song was most likely looked for in the library.
  const old = await plays([[90, first], [90 - 47.5 / 60, second], [80, first]], { savedAt: 900 });
  assert.deepEqual(old.map(({ outcome, own }) => [outcome, own]), [[null, null], [1, null], [null, null]]);
  assert.deepEqual(await own([[30, first, heard(9)], [10, first, heard(9)], [5, second, heard(9)]], { likedAt: 20 }), [false, true, false]);
  assert.deepEqual(await own([[30, first, { heard: 9, duration: 200 }]], { savedAt: 90 }), [null], 'played from the library');
  // "Night Ferry" and "Golden Hour" are the artists of the two songs.
  const known = async (...args) => (await plays(...args)).map(play => play.known);
  assert.deepEqual(await known([[30, first, heard(9)], [20, second, heard(9)], [10, first, heard(9)]], { likedAt: 15, title: 'Night Ferry - Afterglow' }), [false, false, null], 'a new song tells whether its artist was loved then');
  assert.deepEqual(await known([[30, first, heard(9)], [20, second, heard(9)], [10, second]], { likedAt: 25, title: 'Golden Hour - Other' }), [false, true, true]);
  const quick = async (...args) => (await plays(...args)).map(play => play.quick);
  assert.deepEqual(await quick([[30, first, heard(29)], [20, second, heard(31)], [10, second, { heard: 3, duration: 200 }], [5, first, { source: 'vibe' }]], { playing: first }), [true, false, false, true]);
  assert.deepEqual(await quick([[30, first, heard(9)]], { likedAt: 29 }), [false], 'liked and gone on is no skip');

  const current = (await plays([[200, first, heard(9)], [70, first, heard(9)], [30, second, heard(9)]])).map(play => play.current);
  assert.deepEqual(current, [false, true, true], 'a long pause ends a run');
  const year = 365 * 24 * 60;
  assert.equal((await plays([[year + 9 * 24 * 60, first], ...Array.from({ length: 1000 }, () => [5, second])])).length, 1001, 'the same weeks of last year');
  assert.equal((await plays([[year / 2, first], ...Array.from({ length: 1000 }, () => [5, second])])).length, 1000);
});

test('loved tracks whose similar songs get skipped lead the stream less, those with heard ones more', async t => {
  steady(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 7, 9) });
  // Two directions in one language: YouTube plays the artists 8 to 19 after each other, and 20 to 31.
  const groupOf = videoId => (Number(videoId.slice(4, 7)) < 20 ? 8 : 20);
  youtube.similar = videoId => Array.from({ length: 36 }, (_, index) => `song${String(groupOf(videoId) + index % 12).padStart(3, '0')}000${Math.floor(index / 12)}`);
  for (const id of ['song0080000', 'song0200000']) await love(id);
  await call('getMyVibe');
  await buildTaste();
  /** How many of the next songs on the day after are from the second direction, when only `welcome` was heard. */
  const nextDay = async welcome => {
    await db.delete(schema.playbackHistory).run();
    await listen(8, { react: track => (groupOf(track.videoId) === welcome ? 'finish' : 'skip') });
    t.mock.timers.tick(30 * 3_600_000);
    cache.clear();
    await call('getMyVibe');
    await buildTaste();
    return ids(await call('getMyVibe', { limit: 6, settings: { character: 'unfamiliar' } })).filter(videoId => groupOf(videoId) === 20).length;
  };
  const [welcome, unwelcome] = [await nextDay(20), await nextDay(8)];
  assert.ok(welcome >= unwelcome + 2, `${welcome} against ${unwelcome} of 6`);
});

test('saved songs come as often as the listener wants them', async t => {
  steady(t);
  for (let artist = 8; artist < 32; artist++) await love(`song${String(artist).padStart(3, '0')}0000`);
  const ownSongs = async react => {
    await db.delete(schema.playbackHistory).run();
    return (await listen(30, { react })).slice(10).filter(track => track.familiar).length;
  };
  const skipped = await ownSongs(track => (track.familiar ? 'skip' : 'finish'));
  const heard = await ownSongs(track => (track.familiar ? 'finish' : 'skip'));
  assert.ok(heard >= 7 && skipped <= 3 && skipped >= 1, `${heard} against ${skipped} of 20`);
});

test('among the saved songs, those of the genre that goes well now come first', async t => {
  steady(t);
  // Of the made-up artists in English, 10, 13, 16... play rock and 9, 12, 15... pop.
  for (const artist of ['09', 10, 12, 13, 15, 16, 18, 19]) await love(`song0${artist}0000`);
  for (const [rock, pop] of [[22, 21], [25, 24], [28, 27]]) {
    for (const [artist, share] of [[rock, 1], [pop, 0]]) {
      await call('previewLink', { url: `https://youtu.be/song0${artist}0000` });
      await play(`song0${artist}0000`, share);
    }
  }
  const page = await call('getMyVibe', { limit: 4, settings: { character: 'favorite' } });
  assert.deepEqual(page.tracks.map(track => Number(track.videoId.slice(4, 7)) % 3), [1, 1, 1, 1], ids(page).join());
});

const makeTrack = (title, extra) => ({ videoId: title, title, available: true, ...extra });
const makeCandidate = (title, position = 0, extra) => ({ youtubeVideoId: title, title, artist: null, position, views: 3e7, ...extra });
/** A stream from a ready pool, without a database: `count` tracks, one after the other. */
async function stream({ map, tasteTracks, count, ...options }) {
  const { buildPool, pickNext } = await import('./tgcloud/lib/wave.js');
  const { buildPreferenceProfile } = await import('./tgcloud/lib/recommendations.js');
  const profile = buildPreferenceProfile(tasteTracks);
  const session = [];
  const tracks = [];
  for (let index = 0; index < count; index++) {
    const pool = buildPool({ candidates: [], seeds: [], tasteTracks, map, profile, history: [], session, settings: {}, strict: false, random: () => 0.5 });
    const since = kind => { const last = [...tracks].reverse().findIndex(entry => entry.kind === kind); return last < 0 ? index : last; };
    const [entry] = pickNext(pool, { history: [], session, settings: {}, limit: 1, own: { every: 6, since: since('own') }, strangers: { every: 4, since: since('stranger') }, ...options });
    session.push(entry.track.videoId);
    tracks.push(entry);
  }
  return tracks;
}

test('new songs of loved artists lead the stream, strangers come in between', async () => {
  const loved = Array.from({ length: 12 }, (_, index) => makeTrack(`Любий ${index} - Перша`, { liked: true, ageDays: index }));
  const map = [
    ...Array.from({ length: 40 }, (_, index) => ({ ...makeCandidate(`Чужий ${index} - Пісня`), score: 1 - index / 100 })),
    ...loved.flatMap((_, artist) => Array.from({ length: 5 }, (_, index) => ({ ...makeCandidate(`Любий ${artist} - Нова ${index}`), score: 0.3, label: 'Інша' }))),
  ];
  const entries = (await stream({ map, tasteTracks: loved, count: 24 })).filter(entry => !entry.familiar);
  const tracks = entries.map(entry => entry.track.title);
  assert.deepEqual(entries.find(entry => entry.track.title === 'Любий 3 - Нова 0').why, { code: 'artists', names: 'Любий 3' });
  const strangers = tracks.filter(title => title.startsWith('Чужий')).length;
  assert.ok(tracks.length === 20 && strangers >= 4 && strangers <= 6, `${strangers} of ${tracks.length}`);
});

test('a stranger that does not fit leaves its place to a loved artist', async () => {
  const loved = Array.from({ length: 12 }, (_, index) => makeTrack(`Любий ${index} - Перша`, { liked: true }));
  const known = loved.flatMap((_, artist) => Array.from({ length: 5 }, (_, index) => ({ ...makeCandidate(`Любий ${artist} - Нова ${index}`), score: 0.3 })));
  // YouTube has such hits in every list, in a language the listener has nothing in.
  const hits = Array.from({ length: 40 }, (_, index) => ({ ...makeCandidate(`Star ${index} - World Hit`, 0, { views: 9e8 }), score: 1 }));
  const tracks = await stream({ map: [...known, ...hits], tasteTracks: loved, count: 24 });
  assert.deepEqual(tracks.filter(entry => entry.kind === 'stranger').map(entry => entry.track.title), []);
  assert.equal((await stream({ map: hits, tasteTracks: loved.slice(0, 1), count: 5 })).length, 5, 'better than silence');
});

test('while the loved artists wait for their turn, only a stranger that fits may fill in', async () => {
  const loved = Array.from({ length: 16 }, (_, index) => makeTrack(`Любий ${index % 8} - Пісня ${index}`, { liked: true }));
  const known = Array.from({ length: 40 }, (_, index) => ({ ...makeCandidate(`Любий ${index % 8} - Нова ${index}`), score: 0.3 }));
  const hits = Array.from({ length: 40 }, (_, index) => ({ ...makeCandidate(`Star ${index} - World Hit`, 0, { views: 9e8 }), score: 1 }));
  const matches = Array.from({ length: 40 }, (_, index) => ({ ...makeCandidate(`Чужий ${index} - Пісня`), score: 0.8 }));
  // Eight artists that would all rather return after twelve tracks: four gaps in every round.
  const options = { tasteTracks: loved, count: 24, own: { every: 99, since: 0 }, random: () => 0.99 };
  const strangers = async others => (await stream({ map: [...known, ...others], ...options })).filter(entry => entry.kind === 'stranger').map(entry => entry.track.title.split(' ')[0]);
  assert.deepEqual(await strangers(hits), []);
  const chosen = await strangers([...hits, ...matches]);
  assert.ok(chosen.length >= 6 && chosen.every(name => name === 'Чужий'), chosen.join());
});

test('a song with a loved artist as the guest is one of a loved artist, and the reason names every loved one', async () => {
  const loved = ['Любий 1', 'Любий 2', 'Дует & Пара', 'Король і Шут'].map(name => makeTrack(`${name} - Перша`, { liked: true }));
  const titles = ['Чужий, Любий 1 - Разом', 'Чужий 2 - Пісня (feat. Любий 2)', 'Дует & Пара - Друга', 'Чужий 3 - Сам', 'Чужий 4 і Любий 1 - Удвох', 'Король і Шут - Друга'];
  const tracks = await stream({ map: titles.map(title => ({ ...makeCandidate(title), score: 0.5 })), tasteTracks: loved, count: 6, own: { every: 99, since: 0 } });
  assert.deepEqual(new Map(tracks.map(({ track, kind, why }) => [track.title, `${kind}: ${why.names ?? why.code}`])), new Map([
    [titles[0], 'known: Любий 1'], [titles[1], 'known: Любий 2'], [titles[2], 'known: Дует & Пара'], [titles[3], 'stranger: new'],
    [titles[4], 'known: Любий 1'], [titles[5], 'known: Король і Шут'],
  ]));
});

test('a stranger that is no match at all waits even when the loved artists have only weaker songs left', async () => {
  const loved = Array.from({ length: 12 }, (_, index) => makeTrack(`Любий ${index} - Перша`, { liked: true, views: 5e7 }));
  // The loved artists have only remixes, which this listener does not collect.
  const known = loved.map((_, artist) => ({ ...makeCandidate(`Любий ${artist} - Нова (Remix)`), score: 0.05 }));
  const strangers = (score, views) => Array.from({ length: 20 }, (_, index) => ({ ...makeCandidate(`Чужий ${index} - Пісня`, 0, { views }), score }));
  const count = async (...song) => (await stream({ map: [...known, ...strangers(...song)], tasteTracks: loved, count: 10, own: { every: 99, since: 0 } })).filter(entry => entry.kind === 'stranger').length;
  assert.deepEqual([await count(0.05, 2e5), await count(0.6, 2e6)], [0, 2]);
});

test('the mood of a well-known song is known for every upload of it', async () => {
  const { moodReader } = await import('./tgcloud/lib/moods.js');
  const moodOf = moodReader([], new Map());
  const uploads = [['Океан Ельзи - Обійми (official video)', 'Okean Elzy'], ['Обійми', 'Океан Ельзи - Topic'], ['Хтось, Океан Ельзи – Обійми [lyrics]', 'Хтось']];
  for (const [title, channel] of uploads) assert.deepEqual(moodOf({ title, channel }), { drive: -1, joy: -1 }, title);
  assert.equal(moodOf({ title: 'Невідомий - Обійми', channel: 'Невідомий' }), null, 'another song of the same name');
  const drives = version => moodOf({ title: `Кино - Группа крови${version}` }).drive;
  assert.ok(drives(' (slowed remix)') < -0.4, 'a slowed remix is slow');
  const phonk = version => moodOf({ title: `Невідомий - Siren / wicked phonk${version}` }).drive;
  assert.ok(phonk('') > 0.4 && Math.abs(phonk(' (super slowed)')) < 0.2, 'slowed phonk is not calm');
  assert.ok(drives(' (slowed + reverb)') < -0.4 && drives(' (ｓｌｏｗｅｄ)') < -0.4 && Math.abs(drives('')) < 0.1 && drives(' (sped up)') > 0.4);
});

test('the moods of well-known Spanish songs are known, too', async () => {
  const { moodReader } = await import('./tgcloud/lib/moods.js');
  const moodOf = moodReader([], new Map());
  const uploads = [
    ['Bad Bunny (ft. Chencho Corleone) - Me Porto Bonito (Official Video) | Un Verano Sin Ti', 'Bad Bunny', 0, 1],
    ['DtMF', 'Bad Bunny - Topic', 0, -1],
    ['QUEVEDO || BZRP Music Sessions #52', 'Bizarrap', 1, 1],
    ['Mau y Ricky, Wisin & Yandel - Rakata', 'x', 1, 1],
    ['Rosalia - Despecha (Letra)', 'x', 1, 1],
    ['Aitana - Vas a Quedarte', 'AitanaVEVO', -1, -1],
  ];
  for (const [title, channel, drive, joy] of uploads) assert.deepEqual(moodOf({ title, channel }), { drive, joy }, title);
});

test('every line of the known moods can be read, and no song has two moods', async () => {
  const { SONGS } = await import('./tgcloud/lib/song-moods.js');
  const { nameKey, songName, splitNames } = await import('./tgcloud/lib/songs.js');
  const moods = new Map();
  for (const [names, line] of Object.entries(SONGS)) {
    for (const group of line.split(' / ')) {
      const [, signs, titles] = /^([-0+]{2}) (.+)$/.exec(group) ?? assert.fail(`${names}: ${group}`);
      for (const title of titles.split('; ')) {
        assert.ok(title === title.trim() && !title.includes(';'), `${names}: ${title}`);
        const name = songName({ title: `${names} - ${title}` });
        assert.ok(name, `${names}: ${title} has no name left`);
        for (const artist of splitNames(names).map(nameKey)) {
          assert.equal(moods.get(`${artist}|${name}`) ?? signs, signs, `${names}: ${title}`);
          moods.set(`${artist}|${name}`, signs);
        }
      }
    }
  }
  assert.ok(moods.size > 1000, String(moods.size));
});

test('a song nobody labelled takes the mood of its artist and of its neighbours, when they have one', async () => {
  const { FITS, moodFit, moodReader } = await import('./tgcloud/lib/moods.js');
  // `near`: the loved tracks whose lists of similar tracks a song is in.
  const known = {
    лагідні: ['Океан Ельзи - Обійми', 'Скрябін - Мам', 'Один в каное - Човен', 'Adele - Hello'],
    гучні: ['MORGENSHTERN - Cadillac', 'Грибы - Тает лёд', 'Metallica - Fuel', 'Zivert - Life'],
  };
  const tracks = Object.values(known).flat().map(title => ({ videoId: title, title }));
  const near = new Map(Object.entries(known).flatMap(([kind, titles]) => titles.map(title => [title, [1, 2, 3].map(number => [`${kind}${number}`, 0.9])])));
  const places = kind => [1, 2, 3].map(number => [`${kind}${number}`, 0.8]);
  near.set('тиха', places('лагідні')).set('гучна', places('гучні')).set('різна', [...places('лагідні'), ...places('гучні')]).set('окрема', [['ніхто', 0.9]]);
  const moodOf = moodReader(tracks, near);
  const fit = (track, mood) => moodFit(moodOf(track), { mood });
  const song = videoId => ({ videoId, title: `Невідомий - ${videoId}` });
  assert.ok(fit(song('тиха'), 'calm') >= FITS && fit(song('гучна'), 'energetic') >= FITS, [fit(song('тиха'), 'calm'), fit(song('гучна'), 'energetic')].join());
  assert.ok(Math.abs(fit(song('різна'), 'calm')) < 0.2);
  assert.equal(fit(song('окрема'), 'calm'), null, 'nothing is known about it');
  assert.ok(fit({ videoId: 'x', title: 'MORGENSHTERN - Ще одна' }, 'energetic') >= FITS && fit({ videoId: 'y', title: 'HammAli & Navai - Ще одна' }, 'sad') >= FITS);
  assert.ok(Math.abs(fit({ videoId: 'z', title: 'MACAN - Ще одна' }, 'calm')) < 0.2, 'an artist of many moods');
});

test('the title of a new Spanish song tells its mood, and the name of the artist does not', async () => {
  const { FITS, moodFit, moodReader } = await import('./tgcloud/lib/moods.js');
  const moodOf = moodReader([], new Map());
  const fit = (title, mood) => moodFit(moodOf({ title }), { mood });
  for (const title of ['Zeta - Te Olvidé', 'Zeta - Mi Soledad (Official Video)', 'Zeta - AUNQUE A VECES DUELA', 'Zeta - Sin Ti']) assert.ok(fit(title, 'sad') >= FITS && fit(title, 'happy') < 0, title);
  for (const title of ['Zeta - A Bailar', 'Zeta - Perreo en la Playa', 'Zeta - FELICES FIESTAS']) assert.ok(fit(title, 'energetic') >= FITS && fit(title, 'happy') >= FITS, title);
  for (const title of ['Zeta - Canción nueva', 'La Triste - Coche', 'Zeta - Party', 'Гурт - Соло']) assert.equal(fit(title, 'sad'), null, title);
  assert.ok(fit('Zeta - Canción (Acústica)', 'calm') >= FITS && fit('Zeta - Canción (Versión Acustica)', 'calm') >= FITS, 'an acoustic version is calm');
  assert.ok(fit('Daddy Yankee - Otra', 'energetic') > fit('Daddy Yankee - Adiós', 'energetic'), 'the artist and the title both count');
  assert.ok(fit('Zeta - Adiós', 'sad') < fit('Reik - Adiós', 'sad'));
});

test('an activity asks for a mood, and both together have to fit', async () => {
  const { moodFit } = await import('./tgcloud/lib/moods.js');
  const songs = { party: { drive: 0.8, joy: 0.7 }, lullaby: { drive: -0.9, joy: 0 }, ballad: { drive: -0.6, joy: -0.8 }, anger: { drive: 0.9, joy: -0.8 } };
  const fitting = wish => Object.keys(songs).filter(name => moodFit(songs[name], wish) > 0.5);
  assert.deepEqual(fitting({ activity: 'workout' }), ['party', 'anger']);
  assert.deepEqual(fitting({ activity: 'sleep' }), ['lullaby', 'ballad']);
  assert.deepEqual(fitting({ activity: 'work', mood: 'sad' }), ['ballad']);
  assert.deepEqual(fitting({ mood: 'sad' }), ['ballad'], 'an angry song is not a sad one');
  assert.ok(moodFit({ drive: 1, joy: 0 }, { mood: 'sad' }) < -0.2, 'nor is a song to dance to, which is the opposite');
  assert.deepEqual(fitting({ activity: 'workout', mood: 'sad' }), ['anger'], 'unless it has to drive');
  assert.deepEqual(fitting({ activity: 'sleep', mood: 'energetic' }), ['party', 'anger'], 'the mood wins');
  const signs = { '-': -1, 0: 0, '+': 1 };
  const order = activity => Object.entries({ party: '++', drive: '+0', anger: '+-', smile: '0+', neutral: '00', tears: '0-', tender: '-+', quiet: '-0', ballad: '--' })
    .map(([name, [drive, joy]]) => [name, moodFit({ drive: signs[drive], joy: signs[joy] }, { activity })])
    .filter(([, fit]) => fit >= 0.4).sort((a, b) => b[1] - a[1]).map(([name]) => name);
  assert.deepEqual(order('wake'), ['smile', 'party', 'tender'], 'a gentle start');
  assert.deepEqual(order('road').sort(), ['drive', 'party', 'smile'], 'lively and never sad');
  assert.deepEqual(order('workout'), ['party', 'drive', 'anger']);
  assert.deepEqual(order('work'), ['tender', 'quiet', 'ballad'], 'calm, and sad songs last');
  assert.deepEqual(order('sleep').sort(), ['ballad', 'quiet', 'tender']);
  assert.equal(moodFit(null, { mood: 'calm' }), null);
});

test('a mood plays the songs of the listener and of loved artists that have it, and nothing known to be the opposite', async () => {
  const { buildPool } = await import('./tgcloud/lib/wave.js');
  const { buildPreferenceProfile } = await import('./tgcloud/lib/recommendations.js');
  const fitOf = ({ title }) => ({ Тиха: 1, Гучна: -1, Рівна: 0 })[title.split(' - ')[1].split(' ')[0]] ?? null;
  const tasteTracks = ['Любий - Тиха моя', 'Любий - Гучна моя', 'Любий - Якась моя'].map(title => makeTrack(title, { liked: true }));
  const map = ['Любий - Тиха', 'Любий - Гучна', 'Любий - Якась', 'Чужий - Тиха сама'].map(title => ({ ...makeCandidate(title), score: 0.5 }));
  const seeds = [{ sourceKey: 'mood:x', kind: 'topic', weight: 1 }, { sourceKey: 'popular:x', kind: 'popular', weight: 0.8 }];
  const candidates = [['mood:x', 'Гурт - Знайдена'], ['mood:x', 'Гурт - Рівна'], ['mood:x', 'Гурт - Гучна'], ['popular:x', 'Зірка - Тиха'], ['popular:x', 'Зірка - Якась'], ['popular:x', 'Зірка - Гучна']]
    .map(([sourceKey, title]) => ({ ...makeCandidate(title), sourceKey }));
  const titles = (settings, strict = true) => buildPool({ candidates, seeds, tasteTracks, map, fitOf, profile: buildPreferenceProfile(tasteTracks), history: [], session: [], settings, strict, random: () => 0.5 }).map(entry => entry.track.title);
  const calm = titles({ mood: 'calm' });
  assert.deepEqual(calm.slice(0, 4).sort(), ['Любий - Тиха', 'Любий - Тиха моя', 'Чужий - Тиха сама', 'Зірка - Тиха'].sort());
  assert.deepEqual(calm.slice(4), ['Гурт - Знайдена', 'Гурт - Рівна'], 'what the search found may still fill in');
  assert.deepEqual(titles({ mood: 'calm', character: 'favorite' }), ['Любий - Тиха моя', 'Любий - Якась моя']);
  const wider = titles({}, false);
  assert.ok(wider.includes('Любий - Якась') && !wider.some(title => title.includes('Гучна')), 'when nothing fits any more, everything but the opposite may come');
});

test('a mood starts with well-known songs that have it, in the language of the listener, for the price of lookups', async () => {
  const { channelByArtist } = await import('./tgcloud/lib/artists.js');
  const { nameKey } = await import('./tgcloud/lib/songs.js');
  // The made-up YouTube finds a channel by its title.
  const add = (artist, titles) => titles.map((title, index) => youtube.addSong(`${nameKey(artist).slice(0, 8).padEnd(10, '_').replace(/ /g, '-')}${index}`, `${artist} - ${title}`, channelByArtist.get(nameKey(artist)).slice(2), 5e7));
  add('Океан Ельзи', ['Веселі, брате, часи настали', 'Обійми', 'Невідома']);
  add('Скрябін', ['Маршрутка', 'Мам']);
  add('Артем Пивоваров', ['Дежавю', 'Моя ніч']);
  add('KALUSH', ['Калуські вечорниці', 'Додому']);
  const page = await call('getMyVibe', { limit: 8, settings: { mood: 'sad' } });
  const titles = page.tracks.map(track => track.title);
  assert.deepEqual(titles.slice(0, 4).sort(), ['KALUSH - Додому', 'Артем Пивоваров - Моя ніч', 'Океан Ельзи - Обійми', 'Скрябін - Мам'], titles.join('; '));
  assert.ok(!titles.some(title => /часи настали|Маршрутка|Дежавю|вечорниці/.test(title)), titles.join('; '));
  assert.deepEqual([...new Set(page.tracks.slice(0, 4).map(track => track.why.code))], ['settings']);
});

test('a mood needs no search once the taste map has enough songs with it', async () => {
  const known = ['Обійми', 'Мам', 'Журавлі'];
  const artists = ['Океан Ельзи', 'Скрябін', 'THE HARDKISS'];
  const songs = ['Coldplay - Fix You', 'Adele - Hello', 'Radiohead - Creep', 'Passenger - Let Her Go', 'Hurts - Stay', 'Akon - Lonely', 'Баста - Осень', 'Сплин - Романс', 'Кино - Кукушка', 'Мот - Парусник', 'Kamazz - Принцесса',
    ...known.map((title, index) => `${artists[index]} - ${title}`)];
  const ids = songs.map((title, index) => youtube.addSong(`sadsong00${String(index).padStart(2, '0')}`, title, title.split(' - ')[0], 5e7));
  await love('song0100000');
  youtube.similar = () => ids;
  await call('getMyVibe');
  for (let round = 0; round < local.queue.length; round++) await task('buildTaste', local.queue[round].input);
  youtube.calls.length = 0;
  const page = await call('getMyVibe', { limit: 8, settings: { mood: 'sad' } });
  assert.ok(page.tracks.every(track => ids.includes(track.videoId)), page.tracks.map(track => track.title).join('; '));
  assert.ok(!youtube.calls.includes('search'), youtube.calls.join());
});

test('a Spanish song is known by its singer, its words or what YouTube says', async () => {
  const { fitsLanguage } = await import('./tgcloud/lib/wave.js');
  const verdict = track => [null, 'topic'].map(origin => fitsLanguage(track, 'es', origin));
  for (const track of [
    { title: 'Bad Bunny - DtMF' }, { title: 'WELTiTA', channel: 'Bad Bunny - Topic', language: 'en' }, { title: 'Drake, Bad Bunny - MIA' }, { title: 'Maria Becerra - TU BOTÍN' },
    { title: 'Zeta - Contigo siempre' }, { title: 'Zeta - La Vida' }, { title: 'Zeta - Pequeño' }, { title: 'La Roux - Party (Video Oficial)' }, { title: 'Zeta - Party', language: 'es-419' }, { title: 'PREGÚNTALE', channel: 'Zeta - Topic', language: 'en' },
  ]) assert.deepEqual(verdict(track), [true, true], track.title);
  // Nothing speaks for it but the place where it was found.
  for (const track of [
    { title: 'Zeta - Party' }, { title: 'GENOCIDA', channel: 'Zeta - Topic', language: 'en' },
    { title: 'Lana Del Rey - Summertime Sadness (Official Video)', channel: 'LanaDelReyVEVO' }, { title: 'La Roux - Bulletproof' },
  ]) assert.deepEqual(verdict(track), [false, true], track.title);
  for (const track of [
    { title: 'Travis Scott - FE!N', language: 'en' }, { title: 'Shakira - Hips Don\'t Lie', language: 'en' }, { title: 'Coldplay - Viva La Vida', language: 'en' }, { title: 'Alguém - Você partiu meu coração' },
    { title: 'Zeta - Luna', language: 'pt-BR' }, { title: 'Nessuno - Zitti e buoni', language: 'it' }, { title: 'MACAN - Останься образом' }, { title: 'Nobody - This Is What You Came For' }, { title: 'De La Soul - Me Myself and I' },
  ]) assert.deepEqual(verdict(track), [false, false], track.title);
});

/** Made-up Spanish songs: `count` artists with a song each in the chart of a country, the first one on top. */
const addChart = (country, count, { ageDays = 10, views = 8e6 } = {}) => {
  youtube.charts[country] = Array.from({ length: count }, (_, index) =>
    youtube.addSong(`${country}chart${String(index).padStart(4, '0')}`, `Cantante ${country}${index} - Canción nueva`, `Cantante ${country}${index}`, views, { language: 'es', ageDays }));
  return youtube.charts[country];
};
const COUNTRIES = ['ES', 'MX', 'AR', 'CO'];

test('My Vibe in Spanish starts with the new hits of four countries', async () => {
  for (const country of COUNTRIES) addChart(country, 4);
  const everywhere = youtube.addSong('everywhere1', 'Estrella - Suena en todas partes', 'Estrella', 8e6, { language: 'es', ageDays: 10 });
  const english = youtube.addSong('english0001', 'Travis Scott - FE!N', 'Travis Scott', 9e8, { language: 'en', ageDays: 10 });
  const copy = youtube.addSong('copy0000001', 'Imitadora - Romeo Santos (Letra/Lyrics)', 'HyperTunes', 9e6, { language: 'es', ageDays: 5 });
  const own = youtube.addSong('lyrics00001', 'Estrella Dos - Otra (Letra Oficial)', 'Estrella Dos', 8e6, { language: 'es', ageDays: 10 });
  for (const country of COUNTRIES) youtube.charts[country].splice(3, 0, everywhere, english, copy);
  youtube.charts.ES.splice(1, 0, own);
  await love('song0000000');
  youtube.calls.length = 0;
  const page = await call('getMyVibe', { limit: 18, settings: { language: 'es' } });
  assert.deepEqual(ids(page).sort(), [everywhere, own, ...COUNTRIES.flatMap(country => youtube.charts[country].filter(id => id.startsWith(country)))].sort(), `not ${english} and ${copy}`);
  assert.equal(page.tracks[0].why.code, 'chart');
  assert.ok(!youtube.calls.includes('search') && youtube.calls.length <= 6, youtube.calls.join());
  const until = (await db.select().from(schema.recommendationSeeds).all()).filter(row => row.sourceKey.startsWith('trending:')).map(row => row.expiresAt - Date.now());
  assert.ok(until.length === 4 && until.every(left => left <= 86_400_000), 'tomorrow there are new ones');
});

test('every start of My Vibe in Spanish asks for the songs of other artists', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 24, 12) });
  for (const country of COUNTRIES) addChart(country, 10);
  const lists = async () => {
    for (let round = 0; round < 4; round++) { // A request may only ask YouTube for a few things.
      cache.clear();
      await call('getMyVibe', { limit: 1, settings: { language: 'es' } });
    }
    return (await db.select().from(schema.recommendationSeeds).all()).filter(row => row.sourceKey.startsWith('latest:')).length;
  };
  const first = await lists();
  assert.equal(await lists(), first, 'a moment later they are the same');
  t.mock.timers.tick(3_600_000);
  assert.ok(await lists() > first);
});

test('after the charts My Vibe in Spanish goes on with the latest songs of the same artists, then with their old hits', async () => {
  const [hit] = addChart('ES', 1);
  const add = (id, title, ageDays, views) => youtube.addSong(id, `Cantante ES0 - ${title}`, 'Cantante ES0', views, { language: 'es', ageDays });
  const [old, fresh] = [add('oldhit00000', 'Vieja', 3000, 1e6), add('freshsong00', 'Fresca', 20, 2e6)];
  for (const country of COUNTRIES.slice(1)) youtube.charts[country] = [hit];
  await kv.set(`youtube-quota:${new Date().toISOString().slice(0, 10)}`, 6_000); // No searches, which would find others.
  const session = [];
  const next = async () => {
    cache.clear();
    return ids(await call('getMyVibe', { limit: 1, settings: { language: 'es' }, session }))[0];
  };
  for (let round = 0; round < 5; round++) await next(); // A request may only ask YouTube for a few things.
  while (session.length < 3) session.push(await next());
  assert.ok(session.slice(0, 2).sort().join() === [hit, fresh].sort().join() && session[2] === old, session.join());
});

test('My Vibe in Spanish learns which of the charts the listener skips', async t => {
  steady(t);
  for (const country of COUNTRIES) addChart(country, 30);
  const mexican = async react => {
    await db.delete(schema.playbackHistory).run();
    return (await listen(40, { settings: { language: 'es' }, react })).slice(10).filter(track => track.videoId.startsWith('MX')).length;
  };
  const [heard, skipped] = [await mexican(() => 'finish'), await mexican(track => (track.videoId.startsWith('MX') ? 'skip' : 'finish'))];
  assert.ok(heard >= 5 && skipped <= heard / 2, `${heard} for someone who hears them, ${skipped} for someone who skips them`);
});

test('a mood in Spanish plays new songs that seem to have it next to old ones known to', async t => {
  steady(t);
  const { channelByArtist } = await import('./tgcloud/lib/artists.js');
  const add = (id, artist, title, ageDays, views, channel = channelByArtist.get(artist.toLowerCase())?.slice(2) ?? artist) => youtube.addSong(id, `${artist} - ${title}`, channel, views, { language: 'es', ageDays });
  const hits = { sad: add('hitsad00000', 'Cantante Uno', 'Te olvidé', 6, 9e6), dance: add('hitdance000', 'Cantante Dos', 'A bailar', 6, 9e6), unknown: add('hitunknown0', 'Cantante Tres', 'Canción', 6, 9e6) };
  for (const country of COUNTRIES) youtube.charts[country] = Object.values(hits);
  const reik = { old: add('reikold0000', 'Reik', 'Noviembre Sin Ti', 5000, 6e8), fresh: add('reiknew0000', 'Reik', 'Otra', 20, 3e6) };
  const lively = { old: add('yankeeold00', 'Daddy Yankee', 'Gasolina', 5000, 9e8), fresh: add('yankeenew00', 'Daddy Yankee', 'Otra más', 20, 3e6) };
  const start = async settings => {
    for (let round = 0; round < 12; round++) { // A request may only ask YouTube for a few things.
      cache.clear();
      await call('getMyVibe', { limit: 1, settings, session: [`warmup${String(round).padStart(5, '0')}`] });
    }
    cache.clear();
    return ids(await call('getMyVibe', { limit: 4, settings }));
  };
  assert.equal(ids(await call('getMyVibe', { limit: 1, settings: { language: 'es', mood: 'sad' } }))[0], hits.sad, 'from the first request on');
  const sad = await start({ language: 'es', mood: 'sad' });
  const energetic = await start({ language: 'es', mood: 'energetic' });
  assert.deepEqual([sad.includes(hits.sad), sad.includes(reik.old) || sad.includes(reik.fresh)], [true, true], sad.join());
  assert.ok(![hits.dance, hits.unknown, ...Object.values(lively)].some(id => sad.includes(id)), sad.join());
  assert.ok(energetic.includes(hits.dance) && !energetic.includes(hits.sad) && !energetic.includes(hits.unknown), energetic.join());
});

test('with a mood in Spanish at least every second song is new, as long as new ones seem to fit', async () => {
  const { buildPool, pickNext } = await import('./tgcloud/lib/wave.js');
  const { buildPreferenceProfile } = await import('./tgcloud/lib/recommendations.js');
  const now = Date.UTC(2026, 11, 24);
  const seeds = [{ sourceKey: 'latest:x', kind: 'latest', weight: 0.5, language: 'es' }, { sourceKey: 'popular:x', kind: 'popular', weight: 0.5, language: 'es' }];
  const song = (sourceKey, title, days, views) => ({ ...makeCandidate(title), sourceKey, language: 'es', views, published: now - days * 86_400_000 });
  const each = (count, make) => Array.from({ length: count }, (_, index) => make(index));
  const candidates = [
    ...each(20, index => song('popular:x', `Vieja ${index} - Conocida`, 2500, 3e9)), ...each(3, index => song('popular:x', `Vieja ${index} - Probable`, 2500, 3e9)),
    ...each(5, index => song('latest:x', `Nueva ${index} - Probable`, 40, 4e5)), ...each(3, index => song('latest:x', `Nueva ${index} - Dudosa`, 40, 4e7)),
  ];
  const fitOf = ({ title }) => ({ Conocida: 1, Probable: 0.3, Dudosa: 0.1 })[title.split(' - ')[1]];
  const settings = { language: 'es', mood: 'happy' };
  const session = [];
  for (let round = 0; round < 12; round++) {
    const pool = buildPool({ candidates, seeds, tasteTracks: [], fitOf, profile: buildPreferenceProfile([]), history: [], session, settings, strict: true, now });
    assert.deepEqual([...new Set(pool.map(entry => entry.track.title.replace(/\d+ /, '')))].sort(), ['Nueva - Probable', 'Vieja - Conocida'], 'of an old song more is known, so more is asked of it');
    // One after the other and several at once: both happen in the app.
    session.push(...pickNext(pool, { history: [], session, settings, limit: round ? 1 : 3 }).map(entry => entry.track.videoId));
  }
  const isNew = session.map(title => title.startsWith('Nueva'));
  assert.ok(isNew[0] && isNew.filter(Boolean).length === 5 && !isNew.slice(0, 9).some((fresh, index) => !fresh && isNew[index + 1] === false && index < 8), session.join('; '));
});

test('to work in Spanish calm songs that are not sad go first', async () => {
  const { buildPool } = await import('./tgcloud/lib/wave.js');
  const { moodFit, moodReader } = await import('./tgcloud/lib/moods.js');
  const { buildPreferenceProfile } = await import('./tgcloud/lib/recommendations.js');
  const settings = { language: 'es', activity: 'work' };
  const moodOf = moodReader([], new Map());
  const candidates = ['Camila - Mientes', 'Camila - Bésame', 'Reik - Fui', 'Reik - Creo en Ti'].map(title => ({ ...makeCandidate(title), sourceKey: 'popular:x', language: 'es' }));
  const pool = buildPool({ candidates, seeds: [{ sourceKey: 'popular:x', kind: 'popular', weight: 0.5, language: 'es' }], tasteTracks: [], fitOf: track => moodFit(moodOf(track), settings), profile: buildPreferenceProfile([]), history: [], session: [], settings, strict: true, random: () => 0.5 });
  assert.deepEqual(pool.slice(0, 2).map(entry => entry.track.title).sort(), ['Camila - Bésame', 'Reik - Creo en Ti']);
  assert.ok(pool[1].score > pool[2].score + 0.4, pool.map(entry => entry.score.toFixed(2)).join());
});

test('My Vibe in Spanish starts with another of the biggest hits every time', async () => {
  const { buildPool, pickNext } = await import('./tgcloud/lib/wave.js');
  const { buildPreferenceProfile, chartSeeds } = await import('./tgcloud/lib/recommendations.js');
  const now = Date.UTC(2026, 11, 24);
  const profile = buildPreferenceProfile([]);
  const settings = { language: 'es' };
  // Views in millions, days since the release and the places in the charts, as they were on that day.
  const hits = [[14.3, 6, 'ES4 MX30 AR6 CO6'], [11.5, 6, 'MX1 CO29'], [7.3, 7, 'ES5 MX22 AR11 CO18'], [15, 22, 'CO7'], [3.9, 6, 'AR22 CO22'], [11.4, 7, 'ES19 MX2 CO9'], [26.2, 21, 'ES6 CO12'], [0.1, 5, 'ES19'], [0.4, 7, 'AR17']];
  const song = (index, sourceKey, position) => ({ ...makeCandidate(`Cantante ${index} - Canción`, position), sourceKey, language: 'es', views: hits[index][0] * 1e6, published: now - hits[index][1] * 86_400_000 });
  const latest = { sourceKey: 'latest:x', kind: 'latest', weight: 0.3, language: 'es' };
  const candidates = [...hits.flatMap(([, , places], index) => places.split(' ').map(place => song(index, `trending:${place.slice(0, 2)}`, Number(place.slice(2)) - 1))), song(0, 'latest:x', 0)];
  let seed = 7;
  const random = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };
  const firsts = Array.from({ length: 60 }, () => {
    const pool = buildPool({ candidates, seeds: [...chartSeeds(profile, 'es'), latest], tasteTracks: [], profile, history: [], session: [], settings, strict: false, now, random });
    return Number(/\d+/.exec(pickNext(pool, { history: [], session: [], settings, limit: 1, strangers: { every: 7, since: 0 }, random })[0].track.title)[0]);
  });
  const often = index => firsts.filter(first => first === index).length;
  assert.ok(often(0) > 0 && often(0) <= 25 && [1, 2, 3, 4, 5, 6].filter(index => often(index) > 0).length >= 5, firsts.join());
  assert.equal(often(7) + often(8), 0, 'the small ones wait');
});

test('a mood in Spanish asks in Spanish, and a Telegram in Spanish has the charts from the start', async () => {
  const { topicTiers } = await import('./tgcloud/lib/wave.js');
  const { buildPreferenceProfile, searchLanguage } = await import('./tgcloud/lib/recommendations.js');
  const { offeredArtists } = await import('./tgcloud/lib/artists.js');
  const queries = settings => topicTiers({ ...settings, language: 'es' }, { languages: { ru: 1 } }, { Hip_hop_music: 0.8 })[0].map(seed => seed.query);
  assert.deepEqual(queries({ mood: 'sad' }), ['canciones tristes en español', 'rap triste en español']);
  assert.deepEqual(queries({ activity: 'workout' }), ['canciones para entrenar en español', 'rap para entrenar en español']);
  assert.equal(searchLanguage(buildPreferenceProfile([], { locale: 'es-MX' })), 'es');
  assert.equal(offeredArtists('es')[0].language, 'es');
  for (const country of COUNTRIES) addChart(country, 6);
  const lucia = { id: 2222222, first_name: 'Lucía', language_code: 'es' };
  await call('getMe', {}, lucia);
  const page = await call('getMyVibe', { limit: 10 }, lucia);
  assert.ok(page.tracks.length === 10 && page.tracks.every(track => /Canción nueva/.test(track.title)), page.tracks.map(track => track.title).join('; '));
});

test('the check of My Vibe tells what would play and records nothing', async () => {
  await love('song0100000');
  await play('song0100000', 1);
  const plays = async () => (await db.select().from(schema.playbackHistory).all()).length;
  const before = await plays();
  const lines = (await task('tryVibe', { settings: { mood: 'calm' }, count: 10 })).split('\n').filter(line => !line.startsWith('!'));
  assert.ok(lines.length === 10 && new Set(lines).size === 10 && lines.every(line => line.split(' | ').length >= 3), lines.join('; '));
  assert.equal(await plays(), before);
});

test('a copy of a saved song under another name is not new', async () => {
  const { buildPool, tasteMap } = await import('./tgcloud/lib/wave.js');
  const { buildPreferenceProfile } = await import('./tgcloud/lib/recommendations.js');
  const tasteTracks = [makeTrack('Любий, Друг - Падаю', { liked: true, duration: 'PT2M32S' }), makeTrack('Любий - Інша', { liked: true, duration: 'PT3M' })];
  const copy = makeCandidate('Падаю', 0, { artist: 'Release - Topic', duration: 'PT2M33S' });
  // Another song of the name: by someone else, or of another length.
  const others = [['Чужий - Topic', 'PT2M33S'], ['Release - Topic', 'PT3M20S']].map(([artist, duration], index) => ({ ...makeCandidate('Падаю', index, { artist, duration }), youtubeVideoId: `other ${index}` }));
  const profile = buildPreferenceProfile(tasteTracks);
  const map = [copy, ...others].map(candidate => ({ ...candidate, score: 0.9 }));
  const pool = buildPool({ candidates: [], seeds: [], tasteTracks, map, profile, history: [], session: [], settings: {}, strict: false, random: () => 0.5 });
  assert.deepEqual(pool.filter(entry => !entry.familiar).map(entry => entry.track.videoId).sort(), ['other 0', 'other 1']);
  const built = tasteMap({ anchors: tasteTracks, lists: new Map([[tasteTracks[1].videoId, [copy, ...others]]]), found: [], owned: tasteTracks, profile });
  assert.deepEqual(built.map(song => song.youtubeVideoId), ['other 0', 'other 1']);
});

test('songs of strangers in a language the listener does not have leave room on the taste map for the others', async () => {
  const { tasteMap } = await import('./tgcloud/lib/wave.js');
  const { buildPreferenceProfile } = await import('./tgcloud/lib/recommendations.js');
  const anchors = Array.from({ length: 12 }, (_, index) => makeTrack(`Любий ${index} - Перша`, { liked: true }));
  const lists = new Map(anchors.map((anchor, index) => [anchor.videoId, [makeCandidate(`Star ${index} - Hit`, 0), makeCandidate(`Сусід ${index} - Пісня`, 30)]]));
  const map = tasteMap({ anchors, lists, found: [], owned: [], profile: buildPreferenceProfile(anchors), size: 12 });
  assert.deepEqual(map.filter(song => song.title.startsWith('Star')).map(song => song.title), []);
});

test('how many strangers come is a matter of the usual taste, not of the last few tracks or this hour', async () => {
  const { learn } = await import('./tgcloud/lib/listening.js');
  const { ownEvery, strangerEvery } = await import('./tgcloud/lib/wave.js');
  const now = Date.UTC(2026, 5, 10, 22);
  const plays = (count, hoursAgo, kind, outcome, current = false) => Array.from({ length: count }, (_, index) => ({ at: now - hoursAgo * 3_600_000 - index * 200_000, outcome, current, features: [[kind, 1]] }));
  const usual = [...plays(30, 60, 'known:false', -0.8), ...plays(30, 58, 'known:true', 0.6), ...plays(20, 84, 'own:true', -0.6), ...plays(20, 82, 'own:false', 0.4)].sort((a, b) => a.at - b.at);
  const lately = [...plays(3, 1, 'known:false', 2, true), ...plays(3, 0, 'known:true', -1, true), ...plays(2, 2, 'own:true', 2, true)].sort((a, b) => a.at - b.at);
  const [before, after] = [learn(usual, now), learn([...usual, ...lately], now)];
  assert.ok(strangerEvery(before) >= 8 && strangerEvery(after) >= 8, `${strangerEvery(before)} ${strangerEvery(after)}`);
  assert.ok(ownEvery(before) >= 8 && ownEvery(after) >= 8, `${ownEvery(before)} ${ownEvery(after)}`);
});

test('after skips in a row only the artists the listener loves are left', async () => {
  const loved = Array.from({ length: 12 }, (_, index) => makeTrack(`Любий ${index} - Перша`, { liked: true }));
  const map = [
    ...Array.from({ length: 20 }, (_, index) => ({ ...makeCandidate(`Чужий ${index} - Пісня`), score: 1 })),
    ...loved.map((_, artist) => ({ ...makeCandidate(`Любий ${artist} - Нова`), score: 0.1 })),
  ];
  const tracks = await stream({ map, tasteTracks: loved, count: 10, careful: true });
  assert.ok(tracks.every(entry => entry.track.title.startsWith('Любий')), tracks.map(entry => entry.track.title).join());
  const others = await stream({ map: map.slice(0, 20), tasteTracks: loved.slice(0, 1), count: 6, careful: true });
  assert.equal(others.length, 6, 'strangers are better than silence');
});

test('the most loved artists lead, but leave room for the other loved ones', async () => {
  // Nine stars are enough to fill the stream alone: an artist may return after eight tracks.
  const stars = Array.from({ length: 9 }, (_, index) => `Зірка ${index}`);
  const others = Array.from({ length: 20 }, (_, index) => `Любий ${index}`);
  const loved = [...stars.flatMap(name => [1, 2, 3, 4].map(number => makeTrack(`${name} - Хіт ${number}`, { liked: true }))), ...others.map(name => makeTrack(`${name} - Перша`, { liked: true }))];
  const map = [...stars, ...others].flatMap(name => Array.from({ length: 10 }, (_, index) => ({ ...makeCandidate(`${name} - Нова ${index}`), score: 0.5 })));
  const tracks = (await stream({ map, tasteTracks: loved, count: 60, own: { every: 99, since: 0 } })).slice(20);
  const ofStars = tracks.filter(entry => entry.track.title.startsWith('Зірка')).length;
  assert.ok(ofStars >= 20 && ofStars <= 32, `${ofStars} of 40`);
});

test('a very loved artist does not come back like clockwork', async () => {
  const others = Array.from({ length: 30 }, (_, index) => `Любий ${index}`);
  const loved = [...Array.from({ length: 12 }, (_, index) => makeTrack(`Зірка - Хіт ${index}`, { liked: true })), ...others.map(name => makeTrack(`${name} - Перша`, { liked: true }))];
  const map = ['Зірка', ...others].flatMap(name => Array.from({ length: 20 }, (_, index) => ({ ...makeCandidate(`${name} - Нова ${index}`), score: name === 'Зірка' ? 1 : 0.2 })));
  let seed = 7;
  const random = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };
  const tracks = await stream({ map, tasteTracks: loved, count: 80, own: { every: 99, since: 0 }, random });
  const places = tracks.flatMap((entry, index) => (entry.track.title.startsWith('Зірка') ? [index] : []));
  const gaps = places.slice(1).map((place, index) => place - places[index]);
  assert.ok(Math.min(...gaps) >= 6 && Math.max(...gaps) <= 16 && new Set(gaps).size >= 3, gaps.join());
});

test('a song of a stranger hardly anyone knows waits, unless such songs are the taste', async () => {
  const { buildPool } = await import('./tgcloud/lib/wave.js');
  const { buildPreferenceProfile } = await import('./tgcloud/lib/recommendations.js');
  const map = [{ ...makeCandidate('Невідомий - Пісня', 0, { views: 200_000 }), score: 0.7 }, { ...makeCandidate('Відомий - Пісня', 0, { views: 90_000_000 }), score: 0.6 }];
  const first = views => {
    const tasteTracks = Array.from({ length: 12 }, (_, index) => makeTrack(`Любий ${index} - Перша`, { liked: true, views }));
    const pool = buildPool({ candidates: [], seeds: [], tasteTracks, map, profile: buildPreferenceProfile(tasteTracks), history: [], session: [], settings: {}, strict: false, random: () => 0.5 });
    return pool.filter(entry => !entry.familiar)[0].track.title;
  };
  assert.deepEqual([first(50_000_000), first(90_000)], ['Відомий - Пісня', 'Невідомий - Пісня']);
});

test('the taste map has many songs of every loved artist, none that was just played, and few of a stranger', async () => {
  const { tasteMap } = await import('./tgcloud/lib/wave.js');
  const { songKey } = await import('./tgcloud/lib/songs.js');
  const { buildPreferenceProfile } = await import('./tgcloud/lib/recommendations.js');
  const anchors = Array.from({ length: 10 }, (_, index) => makeTrack(`Любий ${index} - Перша`, { liked: true }));
  const lists = new Map(anchors.map((anchor, index) => [anchor.videoId, [
    ...Array.from({ length: 10 }, (_, number) => makeCandidate(`Чужий - Пісня ${number}`, number)), makeCandidate(`Сусід ${index} - Раз`, 12),
  ]]));
  const found = Array.from({ length: 30 }, (_, number) => makeCandidate(`Любий 3 - Нова ${number}`, number));
  const map = tasteMap({ anchors, lists, found, owned: [], heard: new Set([songKey({ title: 'Любий 3 - Нова 7' })]), profile: buildPreferenceProfile(anchors) });
  const count = name => map.filter(song => song.title.startsWith(name)).length;
  assert.equal(count('Любий 3'), 29);
  assert.ok(count('Чужий') <= 5 && count('Сусід') === 10, `${count('Чужий')} ${count('Сусід')}`);
  assert.ok(!map.some(song => song.title === 'Любий 3 - Нова 7'));
});

test('what is in a third of all lists is a match for loved artists, but an evergreen for strangers', async () => {
  const { tasteMap } = await import('./tgcloud/lib/wave.js');
  const { buildPreferenceProfile } = await import('./tgcloud/lib/recommendations.js');
  const anchors = Array.from({ length: 20 }, (_, index) => makeTrack(`Любий ${index} - Перша`, { liked: true }));
  const lists = new Map(anchors.map((anchor, index) => [anchor.videoId, [
    ...(index < 9 ? [makeCandidate('Сусід - Усюди', 1), makeCandidate('Любий 3 - Нова', 2)] : []),
    ...(index < 4 ? [makeCandidate('Близький - Пісня', 3)] : []),
  ]]));
  const map = tasteMap({ anchors, lists, found: [], owned: [], profile: buildPreferenceProfile(anchors) });
  assert.deepEqual(map.map(song => song.title), ['Любий 3 - Нова', 'Близький - Пісня', 'Сусід - Усюди']);
});

test('the stream learns how many strangers are welcome, and leaves them out after skips in a row', async t => {
  steady(t);
  // One song each of twelve artists. The other songs of these artists are new songs of loved artists.
  const loved = Array.from({ length: 12 }, (_, index) => String(index + 8).padStart(3, '0'));
  for (const artist of loved) await love(`song${artist}0000`);
  await call('getMyVibe');
  await buildTaste();
  const isStranger = track => !loved.includes(track.videoId.slice(4, 7));
  const strangers = async react => {
    await db.delete(schema.playbackHistory).run();
    return (await listen(26, { react })).slice(6).filter(isStranger).length;
  };
  const [welcome, unwelcome] = [await strangers(track => (isStranger(track) || track.familiar ? 'finish' : 'skip')), await strangers(track => (isStranger(track) ? 'skip' : 'finish'))];
  assert.ok(welcome >= unwelcome + 3 && unwelcome >= 1, `${welcome} against ${unwelcome} of 20`);

  await db.delete(schema.playbackHistory).run();
  const session = (await listen(4, { react: () => 'skip' })).map(track => track.videoId);
  cache.clear();
  const { tracks } = await call('getMyVibe', { limit: 8, session });
  assert.deepEqual(tracks.filter(isStranger).map(track => track.title), []);
  await play(session[3], 1);
  cache.clear();
  assert.ok((await call('getMyVibe', { limit: 8, session })).tracks.some(isStranger), 'a track heard brings them back');
});

test('what YouTube plays after the song just liked does not bury the taste', async t => {
  steady(t);
  youtube.similar = () => [];
  // One artist with many loved songs, so every other one counts for little.
  const star = Array.from({ length: 20 }, (_, index) => youtube.addSong(`star00000${String(index).padStart(2, '0')}`, `Star - Song ${index}`, 'Star', 50_000_000));
  for (const id of star.slice(0, 15)) await love(id);
  for (let artist = 8; artist < 20; artist++) await love(`song${String(artist).padStart(3, '0')}0000`);
  await call('getMyVibe');
  await buildTaste();
  // Three strangers liked just now, and YouTube plays a crowd of others after each of them.
  const liked = ['song0290000', 'song0300000', 'song0310000'];
  const crowdOf = id => Array.from({ length: 20 }, (_, index) => `crowd${id.slice(4, 7)}0${String(index).padStart(2, '0')}`);
  for (const id of liked) for (const other of crowdOf(id)) youtube.addSong(other, `Crowd ${other} - Song`, `Crowd ${other}`, 50_000_000);
  youtube.similar = id => (liked.includes(id) ? crowdOf(id) : []);
  for (const id of liked) {
    await play(id, 1);
    await love(id);
  }
  const next = ids(await call('getMyVibe', { limit: 12, session: liked }));
  assert.ok(next.filter(id => id.startsWith('crowd')).length <= 3, next.join());
});

test('a taste map made by older rules serves until the new one is there', async () => {
  for (const id of ['song0100000', 'song0200000']) await love(id);
  await call('getMyVibe');
  await buildTaste();
  const taste = eq(schema.recommendationSeeds.sourceKey, `taste:${mira.id}`);
  const row = await db.select().from(schema.recommendationSeeds).where(taste).get();
  const { rules, ...older } = row.candidates;
  cache.clear();
  await call('getMyVibe');
  assert.equal(local.queue.length, 0, 'the map is up to date');
  await db.update(schema.recommendationSeeds).set({ candidates: older }).where(taste).run();
  cache.clear();
  assert.equal((await call('getMyVibe')).tracks.length, 5);
  assert.equal(local.queue.length, 1);
  await buildTaste();
  assert.equal((await db.select().from(schema.recommendationSeeds).where(taste).get()).candidates.rules, rules);
});

test('New Year songs play around the New Year only', async t => {
  const { isHolidaySong } = await import('./tgcloud/lib/songs.js');
  const holiday = ['Дискотека Авария - Новогодняя', 'Mariah Carey - All I Want for Christmas Is You', 'Щедрик', 'Wham! - Last Christmas', 'Винник - З Новим роком', 'Ёлочка гори', 'Jingle Bells'];
  assert.deepEqual(holiday.filter(title => !isHolidaySong(title)), []);
  const usual = ['Santa Lucia', 'Скриптонит - Положение', 'Баста - Урбан', 'Новый день', 'Белый снег', 'Океан Ельзи - Холодно', 'Santana - Maria Maria'];
  assert.deepEqual(usual.filter(isHolidaySong), []);

  steady(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 6, 15, 18) });
  for (const id of ['song0200000', 'song0210000']) await love(id);
  const carol = youtube.addSong('song0220009', 'Carolers - Last Christmas', 'Carolers');
  youtube.similar = () => [carol, 'song0230000', 'song0240000', 'song0250000', 'song0260000', 'song0270000'];
  const hasCarol = async input => ids(await call('getMyVibe', { limit: 20, ...input })).includes(carol);
  assert.equal(await hasCarol(), false);
  assert.equal(await hasCarol({ settings: { mood: 'happy' } }), false);
  assert.equal(await hasCarol({ trackId: 'song0200000' }), true, 'whoever starts from a track wants what is like it');
  t.mock.timers.setTime(Date.UTC(2026, 11, 28, 18));
  cache.clear();
  assert.equal(await hasCarol(), true);
});

test('a song about a season comes sooner in that season and later in the opposite one', async () => {
  const { buildPool } = await import('./tgcloud/lib/wave.js');
  const { buildPreferenceProfile } = await import('./tgcloud/lib/recommendations.js');
  const { seasonOf } = await import('./tgcloud/lib/songs.js');
  const titles = [
    ['Снег идёт', 'Білий сніг', 'Кот - Зимний сон', 'Winter'], ['Весна', 'Кот - Весняний дощ'], ['Ай лето, лето', 'Літо', 'Summertime Sadness'], ['Осень', 'Осінь прийшла', 'Autumn Leaves'],
  ];
  assert.deepEqual(titles.map(list => list.map(seasonOf)), [[0, 0, 0, 0], [1, 1], [2, 2, 2], [3, 3, 3]]);
  const others = ['Сколько лет', 'Полетаем', 'Пролетело', 'Літак', 'Donna Summer - Hot Stuff', 'Весенний снегопад', undefined];
  assert.deepEqual(others.filter(title => seasonOf(title) !== null), []);

  const order = month => buildPool({
    candidates: ['Кот - Осень', 'Пёс - Лето', 'Лис - Дорога', 'Ёж - Зима'].map((title, index) => ({ sourceKey: 'similar:a', youtubeVideoId: title, title, artist: null, position: index })),
    seeds: [{ sourceKey: 'similar:a', kind: 'similar', weight: 1 }], tasteTracks: [], profile: buildPreferenceProfile([]),
    history: [], session: [], settings: {}, strict: false, random: () => 0, now: Date.UTC(2026, month, 20),
  }).map(entry => entry.track.title.split(' - ')[1]);
  assert.deepEqual([order(1), order(6)], [['Зима', 'Осень', 'Дорога', 'Лето'], ['Лето', 'Осень', 'Дорога', 'Зима']]);
});

test('a play tells how well a track went: by the heart and by how long it was heard', async () => {
  const { outcomeOf } = await import('./tgcloud/lib/listening.js');
  const plays = [{ liked: true, share: 0.1 }, { share: 1 }, { share: 0.8 }, { share: 0.5 }, { share: 0 }, { disliked: true, share: 1 }, { share: null }];
  assert.deepEqual(plays.map(outcomeOf), [2, 1, 1, 0, -1, -2, null]);
});

test('what went well lately, at this hour, on such days and in this run decides what fits now', async () => {
  const { describeTrack, learn } = await import('./tgcloud/lib/listening.js');
  const HOUR = 3_600_000;
  const wednesday = Date.UTC(2026, 11, 23, 21);
  const song = (artist, genre) => describeTrack({ title: `${artist} - Song`, genres: [genre] });
  const rap = song('Rapper', 'Hip_hop_music');
  const rock = song('Rocker', 'Rock_music');
  /** Which of two songs nobody heard yet fits better, by the plays: [hours before `now`, features, outcome, in this run]. */
  const best = (plays, now = wednesday) => {
    const model = learn(plays.map(([ago, features, outcome, current = false]) => ({ at: wednesday - ago * HOUR, features, outcome, current })), now);
    const value = features => Object.values(model.effect(features)).reduce((sum, effect) => sum + effect, 0);
    return value(song('New', 'Hip_hop_music')) > value(song('New', 'Rock_music')) ? 'rap' : 'rock';
  };
  const days = [1, 2, 3, 6];
  assert.equal(best(days.flatMap(day => [[24 * day, rap, 1], [24 * day, rock, -1]])), 'rap');
  assert.equal(best([...days.flatMap(day => [[24 * day, rap, -1], [24 * day, rock, 1]]), ...days.flatMap(day => [[24 * day + 5_000, rap, 1], [24 * day + 5_000, rock, -1]])]), 'rock', 'the last weeks count more than last spring');

  const byHour = days.flatMap(day => [[24 * day, rap, 1], [24 * day, rock, -1], [24 * day + 12, rap, -1], [24 * day + 12, rock, 1]]);
  assert.deepEqual([best(byHour), best(byHour, wednesday + 12 * HOUR)], ['rap', 'rock'], 'rap in the evening, rock in the morning');
  const weekend = [3, 4, 10, 11].flatMap(day => [[24 * day, rap, -1], [24 * day, rock, 1]]);
  const workdays = [1, 2, 5, 6].flatMap(day => [[24 * day, rap, 1], [24 * day, rock, -1]]);
  assert.deepEqual([best([...weekend, ...workdays]), best([...weekend, ...workdays], wednesday + 3 * 24 * HOUR)], ['rap', 'rock'], 'rap on workdays, rock at the weekend');
  assert.equal(best([...days.flatMap(day => [[24 * day, rap, 1], [24 * day, rock, -1]]), [0.2, rap, -1, true], [0.15, rap, -1, true], [0.1, rock, 1, true], [0.05, rap, -1, true]]), 'rock', 'not today');

  const lastWinter = [357, 363, 366, 371].flatMap(day => [[24 * day, rap, 1], [24 * day, rock, -1]]);
  const summer = [150, 160, 170, 180].flatMap(day => [[24 * day, rap, -1], [24 * day, rock, 1]]);
  assert.deepEqual([best(summer), best([...summer, ...lastWinter])], ['rock', 'rap'], 'the same weeks of last year tell what the season asks for');
  // What goes well all year round is known already and must not count twice.
  const momentOf = plays => learn(plays.map(([ago, features, outcome]) => ({ at: wednesday - ago * HOUR, features, outcome, current: false })), wednesday).effect(rap).moment;
  const lately = days.flatMap(day => [[24 * day, rap, 1], [24 * day, rock, -1]]);
  assert.ok(momentOf([...lately, ...lastWinter]) < momentOf(lately) + 0.1);

  // The type of a song also is its language, how known it is and whether it is a remix, a slowed or a live version.
  const liked = (track, plays) => {
    const model = learn(plays.map(([played, outcome], index) => ({ at: wednesday - (index + 1) * 24 * HOUR, features: describeTrack(played), outcome, current: false })), wednesday);
    return Object.values(model.effect(describeTrack(track))).reduce((sum, effect) => sum + effect, 0) > 0;
  };
  const titled = (title, views) => ({ title, views });
  const byLanguage = ['Їжак - Перша', 'Рысь - Ночь', 'Fox - First', 'Єнот - Друга', 'Рыба - День', 'Wolf - Second'].map(title => [titled(title), /[a-z]/i.test(title) ? 1 : -1]);
  assert.deepEqual([liked(titled('Кот - Дорога'), byLanguage), liked(titled('Bear - Third'), byLanguage)], [false, true], 'a title in plain Cyrillic letters');
  const byVersion = ['Fox - First', 'Wolf - Second (slowed)', 'Bear - Third', 'Lynx - Fourth (slowed + reverb)'].map(title => [titled(title), title.includes('slowed') ? 1 : -1]);
  assert.deepEqual([liked(titled('Owl - Fifth (Slowed)'), byVersion), liked(titled('Owl - Fifth'), byVersion)], [true, false]);
  const byFame = [['Fox - First', 2e8], ['Wolf - Second', 4e5], ['Bear - Third', 9e8], ['Lynx - Fourth', 1e5]].map(([title, views]) => [titled(title, views), views < 1e6 ? 1 : -1]);
  assert.deepEqual([liked(titled('Owl - Fifth', 7e5), byFame), liked(titled('Owl - Fifth', 5e8), byFame)], [true, false]);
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
  await press('vibe:more');
  const [first, second] = [sent('sendMessage')[6], sent('sendMessage')[8]].map(({ text }) => text.match(/watch\?v=[\w-]+/g));
  assert.ok(first.length && !second.some(link => first.includes(link)), '"More" brings other tracks');
  await say('hello');
  await say('/constructor');
  assert.equal(sent('sendMessage').length, 9, 'other messages are ignored');
});

test('/start from Luna for Windows offers to connect the PC', async () => {
  const key = 'ab'.repeat(16);
  await say(`/start pc_50123_${key}`);
  assert.equal(buttons(sent('sendMessage')[0])[0].web_app.url, `https://app1.tgcloud.ai/?pc=50123.${key}`);
  await say('/start pc_50123_evil');
  assert.equal(buttons(sent('sendMessage')[1])[0].web_app.url, 'https://app1.tgcloud.ai/', 'a broken link is an ordinary start');
});

test('the bot and the Mini App offer Luna for Windows', async () => {
  const releases = 'https://github.com/aretmbarsukov/telegram-music/releases/latest';
  const asked = [];
  let answer = { ok: true, status: 200, text: async () => 'version: 1.0.1\nfiles:\n  - url: Luna-Setup-1.0.1.exe\n    size: 1\npath: Luna-Setup-1.0.1.exe\nsha512: x==\n' };
  local.fetch = async url => { asked.push(url); return answer; };
  answer = { ...answer, ok: false, status: 404 };
  await say('/pc');
  assert.equal(buttons(sent('sendMessage')[0])[0].url, releases, 'the releases page while there is no answer');
  answer = { ...answer, ok: true, status: 200 };
  await say('/start');
  await press(buttons(sent('sendMessage')[1])[1].callback_data);
  await say('/start pc');
  for (const index of [2, 3]) assert.equal(buttons(sent('sendMessage')[index])[0].url, `${releases}/download/Luna-Setup-1.0.1.exe`);
  assert.deepEqual(await call('getPcApp'), { url: `${releases}/download/Luna-Setup-1.0.1.exe` });
  assert.deepEqual(asked, Array(2).fill(`${releases}/download/latest.yml`), 'the link is remembered');
});

test('the bot writes in the language of the app, before that in the one of Telegram', async () => {
  const greeting = async from => {
    await say('/start', from);
    return sent('sendMessage').at(-1).text;
  };
  assert.match(await greeting(mira), /^Привіт, Mira/);
  assert.match(await greeting({ id: 3333333, first_name: 'Lucas', language_code: 'fr' }), /^Salut, Lucas/);
  assert.match(await greeting({ id: 4444444, first_name: 'Emma', language_code: 'en' }), /^Привет, Emma/, 'like the app, which is in Russian at first');
  assert.equal((await call('getMe', { language: 'ru' })).language, 'ru');
  await call('getMe', { language: 'xx' });
  assert.match(await greeting(mira), /^Привет, Mira/, 'the choice in the app goes first');

  local.apiCalls.length = 0;
  const { id } = await call('importPlaylist', { url: PLAYLIST_URL });
  for (const text of ['/help', '/app', '/add', '/playlists', '/sync', '/vibe', '/settings', '/pc', `/start pc_50123_${'ab'.repeat(16)}`]) await say(text);
  for (const data of [`playlist:${id}`, `playlist:m3u:${id}`, `playlist:sync:${id}`, 'playlist:none', 'setting:notifications:toggle']) await press(data);
  youtube.playlist = ['kJQP7kiw5Fk'];
  await call('syncPlaylist', { playlistId: id });
  const texts = local.apiCalls.flatMap(({ params }) => [params.text, params.caption, ...(params.reply_markup?.inline_keyboard.flat() ?? []).map(button => button.text)]).filter(Boolean);
  assert.ok(texts.length > 30, String(texts.length));
  assert.deepEqual(texts.filter(text => /[іїєґ]/i.test(text)), [], 'nothing is left in Ukrainian');
});

test('the chat with the bot has its commands and its button in the language of the app', async () => {
  const menus = () => [...sent('setMyCommands'), ...sent('setChatMenuButton')].length;
  await call('getMe');
  assert.equal(menus(), 0, 'an old page does not tell its language');
  await call('getMe', { language: 'fr' });
  const [{ commands, scope }] = sent('setMyCommands');
  assert.deepEqual(scope, { type: 'chat', chat_id: mira.id });
  assert.equal(commands.find(({ command }) => command === 'playlists').description, 'Mes playlists');
  assert.deepEqual(sent('setChatMenuButton'), [{ chat_id: mira.id, menu_button: { type: 'web_app', text: 'Musique', web_app: { url: 'https://app1.tgcloud.ai' } } }]);
  await call('getMe', { language: 'fr' });
  assert.equal(menus(), 2, 'Telegram keeps them');
  // Whoever came through a link may have no chat with the bot.
  local.onApiCall = () => { throw Object.assign(new Error('Bad Request'), { description: 'chat not found' }); };
  try {
    assert.equal((await call('getMe', { language: 'uk' })).language, 'uk');
  } finally {
    local.onApiCall = () => ({ message_id: 1 });
  }
});

test('the bot has the same texts in every language', async () => {
  const { LANGUAGES, TEXTS } = await import('./tgcloud/lib/texts.js');
  assert.deepEqual([...LANGUAGES].sort(), ['fr', 'ru', 'uk']);
  const shape = language => Object.entries(TEXTS[language]).map(([key, text]) => `${key} ${(text.match(/\{\w+\}/g) ?? []).sort()}`).sort();
  for (const language of LANGUAGES) assert.deepEqual(shape(language), shape('ru'), language);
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
  assert.match(sent('sendMessage').at(-1).text, /не найден/);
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
  // Until somebody opens the app, Telegram shows the commands in its own language.
  const described = Object.fromEntries(sent('setMyCommands').map(({ commands, language_code = 'other' }) => [language_code, commands.find(({ command }) => command === 'help').description]));
  assert.deepEqual(described, { other: 'Помощь и команды', ru: 'Помощь и команды', uk: 'Довідка та команди', fr: 'Aide et commandes' });
  local.apiCalls.length = 0;
  await task('setup');
  assert.equal(sent('setChatMenuButton')[0].menu_button.web_app.url, 'https://app2.tgcloud.ai', 'the address is known from before');
});

test('every REST request of the Mini App has a deployed endpoint', async () => {
  const endpoints = new Set((await readdir('tgcloud/endpoints')).map(file => file.replace('.js', '')));
  const requests = [
    ['/api/me'], ['/api/pc-app'], ['/api/tv', 'POST'], ['/api/tv', 'DELETE'], ['/api/players'], ['/api/players', 'POST'], ['/api/players/a1/commands', 'POST'], ['/api/playlists'], ['/api/playlists', 'POST'], ['/api/playlists/p1'], ['/api/playlists/p1', 'PATCH'], ['/api/playlists/p1', 'DELETE'],
    ['/api/playlists/p1/sync', 'POST'], ['/api/playlists/p1/tracks', 'POST'], ['/api/playlists/p1/tracks/i1', 'DELETE'], ['/api/history'], ['/api/history', 'POST'], ['/api/history/h1', 'PATCH'],
    ['/api/favorites'], ['/api/favorites/v1', 'POST'], ['/api/favorites/v1', 'DELETE'], ['/api/recommendations/my-vibe', 'POST'], ['/api/recommendations/artists'], ['/api/recommendations/artists', 'PUT'], ['/api/tracks/v1/signal', 'POST'],
    ['/api/youtube/search?q=%D1%96'], ['/api/youtube/preview', 'POST'], ['/api/youtube/import', 'POST'],
  ];
  const used = new Set(requests.map(([path, method = 'GET']) => resolveEndpoint(path, { method }).name));
  assert.deepEqual([...used].sort(), [...endpoints].sort());
  assert.deepEqual(resolveEndpoint('/api/youtube/search?q=%D1%96').input, { query: 'і' });
  assert.deepEqual(resolveEndpoint('/api/playlists/p1/tracks/i1', { method: 'DELETE' }).input, { playlistId: 'p1', itemId: 'i1' });
});

/** The translations of the Mini App: { ru, uk, fr }. */
async function appTexts() {
  const globals = { window: {}, localStorage: { getItem: () => null }, document: { readyState: 'loading', addEventListener() {} }, CustomEvent: class {} };
  new Function(...Object.keys(globals), await readFile('public/i18n.js', 'utf8'))(...Object.values(globals));
  return globals.window.LunaI18n.STRINGS;
}

test('the app has words in each of its languages for whatever the server answers', async () => {
  const strings = await appTexts();
  const { ERRORS } = await import('./tgcloud/lib/errors.js');
  const why = ['liked', 'own', 'settings', 'night', 'morning', 'day', 'evening', 'artists', 'similar', 'chart', 'latest', 'new'];
  const keys = [...Object.keys(ERRORS).map(code => `error_${code}`), ...why.map(code => `why_${code}`), ...['choose', 'favorites_over', 'settings_over', 'quota', 'youtube'].map(code => `note_${code}`)];
  for (const [language, texts] of Object.entries(strings)) assert.deepEqual(keys.filter(key => !texts[key]), [], language);
  assert.match(strings.uk.why_similar, /\{title\}/);
  assert.match(strings.uk.why_artists, /\{names\}/);
});

test('an error of the server is told in the language of the app', async () => {
  const strings = await appTexts();
  const outages = [];
  const failing = error => createApiClient({
    telegram: { initData: 'signed', Serverless: { call: (_name, _input, done) => done(error) } },
    getHealth: async () => ({ ok: true, serverless: true }),
    setConnection: failure => outages.push(failure),
  })('/api/me').then(() => null, failure => ['ru', 'uk', 'fr'].map(language => errorText(failure, key => strings[language][key] ?? key)));
  const missing = await call('getPlaylist', { playlistId: 'none' }).catch(error => Object.assign(error, { type: 'ENDPOINT_ERROR' }));
  assert.deepEqual(await failing(missing), ['Плейлист не найден.', 'Плейлист не знайдено.', 'Playlist introuvable.']);
  assert.equal(outages.length, 0, 'an answer is no outage');
  assert.deepEqual(await failing(Object.assign(new Error('Internal error'), { type: 'INTERNAL' })), ['Сервер недоступен. Попробуй позже.', 'Сервер недоступний. Спробуй пізніше.', strings.fr.error_OFFLINE]);
  assert.equal(outages.length, 1);
  const unknown = Object.assign(new Error('Something new'), { type: 'ENDPOINT_ERROR', parameters: { code: 'FROM_A_NEWER_SERVER' } });
  assert.equal((await failing(unknown))[0], strings.ru.error_BAD_REQUEST);
  assert.equal(errorText(new TypeError('x is not a function'), key => strings.fr[key] ?? key), strings.fr.error_BAD_REQUEST, 'a fault of the app itself');
});

test('a video that has no title is named in the language of the app', async () => {
  const { titleText } = await import('./public/js/format.js');
  const { trackView } = await import('./tgcloud/lib/metadata.js');
  const strings = await appTexts();
  const inFrench = key => strings.fr[key] ?? key;
  assert.equal(titleText('Deleted video', inFrench), 'Vidéo supprimée ou privée', 'the words of YouTube');
  assert.equal(titleText(trackView({ metadata_status: 'EXPIRED' }).title, inFrench), 'Vidéo YouTube');
  assert.equal(titleText(trackView({}).title, inFrench), 'Vidéo YouTube');
  assert.equal(titleText('Кино - Группа крови', inFrench), 'Кино - Группа крови');
});

test('the caption of a track is put into words by the app', async () => {
  const { whyText } = await import('./public/js/vibe-view.js');
  const strings = await appTexts();
  const tr = (key, vars = {}) => Object.entries(vars).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, () => value), strings.ru[key] ?? key);
  assert.equal(whyText({ code: 'settings' }, tr), 'Под твои настройки');
  assert.equal(whyText({ code: 'similar', title: 'Кино - Группа крови' }, tr), 'Похоже на «Кино - Группа крови»');
  assert.equal(whyText({ code: 'from_a_newer_server' }, tr), '');
  assert.equal(whyText(undefined, tr), '');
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

test('a television signs in: the bot opens the app with its key, the server hands the box to the relay', async () => {
  const id = `${'aB3'.repeat(13)}xy_-`;
  await say(`/start tv_${id}`);
  assert.match(buttons(sent('sendMessage').at(-1))[0].web_app.url, new RegExp(`\\?tv=${id}$`));
  await say('/start tv_evil');
  assert.doesNotMatch(JSON.stringify(sent('sendMessage').at(-1)), /tv=/);

  const before = local.fetch;
  const requests = [];
  local.fetch = async (url, options) => { requests.push([String(url), options]); return { ok: requests.length < 2, status: requests.length < 2 ? 200 : 429 }; };
  try {
    const topic = `luna-tv-${'0a'.repeat(16)}`;
    assert.deepEqual(await call('connectTv', { topic, box: 'aa.bb.cc' }), { sent: true });
    assert.equal(requests[0][0], `https://ntfy.sh/${topic}`);
    assert.equal(requests[0][1].body, 'aa.bb.cc');
    await assert.rejects(call('connectTv', { topic, box: 'aa.bb.cc' }), { parameters: { code: 'TV_RELAY' } });
    for (const input of [{}, { topic: '../x', box: 'aa.bb.cc' }, { topic, box: 'not a box' }, { topic, box: `a.b.${'c'.repeat(4000)}` }]) await assert.rejects(call('connectTv', input));
    assert.equal(requests.length, 2);
  } finally {
    local.fetch = before;
  }
});

test('a television that has signed in gets newer data from every Luna that opens', async () => {
  const id = 'a'.repeat(43);
  const other = 'b'.repeat(43);
  const topic = `luna-tv-${'0a'.repeat(16)}`;
  const day = 1_800_000_000;
  const televisions = async (signedAt, user) => (await call('getMe', { signedAt }, user)).televisions;
  const before = local.fetch;
  const requests = [];
  let answers = [];
  local.fetch = async (url, options) => { requests.push(options); return { ok: true, status: 200, ...answers.shift() }; };
  try {
    assert.deepEqual(await televisions(day), { count: 0, due: [] });
    await call('connectTv', { topic, box: 'aa.bb.cc', id, signedAt: day });
    assert.deepEqual(requests.map(({ headers }) => headers.Delay), [undefined, '11h'], 'a second copy for a television that is off, as the relay forgets after 12 hours');
    assert.deepEqual(await televisions(day), { count: 1, due: [] });
    assert.deepEqual(await televisions(day - 86_400), { count: 1, due: [] }, 'older data is no use');
    assert.deepEqual(await televisions(String(day + 4 * 3600)), { count: 1, due: [id] });
    assert.deepEqual(await televisions(undefined), { count: 1, due: [] });
    assert.deepEqual(await televisions(day + 86_400, { ...mira, id: 77 }), { count: 0, due: [] }, 'nobody learns of the televisions of others');

    answers = [{ ok: false, status: 429 }];
    await assert.rejects(call('connectTv', { topic, box: 'aa.bb.cc', id, signedAt: day + 86_400 }));
    assert.deepEqual((await televisions(day + 86_400)).due, [id], 'what did not arrive is sent again');
    answers = [{}, { ok: false, status: 429 }];
    assert.deepEqual(await call('connectTv', { topic, box: 'aa.bb.cc', id, signedAt: day + 86_400 }), { sent: true });
    assert.deepEqual((await televisions(day + 86_400)).due, []);

    await call('connectTv', { topic, box: 'aa.bb.cc', id: other, signedAt: day });
    await call('forgetTvs', { id });
    assert.deepEqual(await televisions(day + 86_400), { count: 1, due: [other] });
    await call('forgetTvs');
    assert.deepEqual(await televisions(day + 86_400), { count: 0, due: [] });
    for (const input of [{ id: 'x', signedAt: day }, { id }, { id, signedAt: 'soon' }]) await assert.rejects(call('connectTv', { topic, box: 'aa.bb.cc', ...input }));
    await assert.rejects(call('forgetTvs', { id: 'x' }));
  } finally {
    local.fetch = before;
  }
});

test('a phone controls a player: it sees what plays, and its commands arrive once and in order', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const [tv, pc] = ['0123456789abcdef', 'fedcba9876543210'];
  const state = { track: { id: 'AAAA0000001', name: 'Song' }, playing: true, time: 12 };
  const report = (player, done, user) => call('reportPlayer', { player, kind: player === tv ? 'tv' : 'pc', state, ...(done ? { done } : {}) }, user);
  await assert.rejects(call('sendCommand', { player: tv, name: 'next' }), { parameters: { code: 'PLAYER_GONE' } });
  let { now: done, watched } = await report(tv);
  assert.equal(watched, false, 'nobody looks yet');
  await report(pc);

  t.mock.timers.tick(2000);
  const players = await call('listPlayers', { watch: tv });
  assert.deepEqual(players.map(({ id, kind, age }) => [id, kind, age]), [[tv, 'tv', 2000], [pc, 'pc', 2000]]);
  assert.deepEqual(players[0].state, state);
  assert.deepEqual(await call('listPlayers', {}, other), [], 'only the own players');
  await assert.rejects(call('sendCommand', { player: tv, name: 'next' }, other), { parameters: { code: 'PLAYER_GONE' } });

  const ids = [];
  for (const [name, value] of [['next'], ['volume', 30]]) ids.push((await call('sendCommand', { player: tv, name, value })).id);
  assert.ok(ids[1] > ids[0] && ids[0] > done, 'also within one millisecond');
  let answer = await report(tv, done);
  assert.equal(answer.watched, true);
  assert.deepEqual(answer.commands, [{ id: ids[0], name: 'next', value: null }, { id: ids[1], name: 'volume', value: 30 }]);
  assert.deepEqual((await report(pc, done)).commands, [], 'the other one gets nothing');
  done = ids[1];
  assert.deepEqual((await report(tv, done)).commands, []);
  assert.equal((await call('listPlayers'))[0].done, done, 'the phone learns that it was done');

  await call('sendCommand', { player: tv, name: 'next' });
  await call('sendCommand', { player: tv, name: 'vibe', value: { settings: {} } });
  assert.deepEqual((await report(tv, done)).commands.map(({ name }) => name), ['vibe'], 'new music replaces what waited before it');
  assert.deepEqual((await report(tv)).commands, [], 'a player that has just started does not carry out old commands');
  await call('sendCommand', { player: tv, name: 'pause' });
  t.mock.timers.tick(31_000);
  assert.deepEqual((await report(tv, done)).commands, [], 'nor does one that slept');
  assert.deepEqual((await call('listPlayers')).map(({ id }) => id), [tv], 'a player that says nothing is gone');

  for (const input of [{ player: tv, name: 'eval' }, { player: '../x', name: 'next' }, { player: tv, name: 'start', value: 'x'.repeat(30_000) }]) await assert.rejects(call('sendCommand', input), { parameters: { code: 'BAD_REQUEST' } });
  for (const input of [{ player: tv, kind: 'fridge', state }, { player: tv, kind: 'tv' }, { player: tv, kind: 'tv', state: { x: 'x'.repeat(13_000) } }]) await assert.rejects(call('reportPlayer', input), { parameters: { code: 'BAD_REQUEST' } });
});

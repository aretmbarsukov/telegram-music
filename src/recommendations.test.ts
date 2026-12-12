import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPreferenceProfile,
  decodeCursor,
  deriveSeeds,
  encodeCursor,
  extractArtist,
  LIKE_WEIGHT,
  loadSeedCandidates,
  seedPlan,
  CURATED_QUERIES,
  PLAYLIST_WEIGHT,
  scoreRecommendations,
  titleKeywords,
  trackWeight,
  type PreferenceTrack,
  type RecommendationCandidate,
  type RecommendationYouTube,
} from './recommendations.js';
import type { PrismaClient } from './generated/prisma/client.js';

const track = (overrides: Partial<PreferenceTrack> = {}): PreferenceTrack => ({
  videoId: 'track000001',
  title: 'Okean Elzy - Obijmy',
  channel: 'Okean Elzy',
  channelId: 'UCokean',
  liked: false,
  inPlaylist: true,
  ...overrides,
});

const candidate = (overrides: Partial<RecommendationCandidate> = {}): RecommendationCandidate => ({
  sourceKey: 'artist:okean elzy',
  youtubeVideoId: 'cand0000001',
  title: 'Okean Elzy - Stinoyu',
  artist: 'Okean Elzy',
  channelId: 'UCokean',
  thumbnailUrl: null,
  duration: 'PT4M',
  position: 0,
  ...overrides,
});

test('weights likes at 2.0 and playlist tracks at 1.0, combining both', () => {
  assert.equal(LIKE_WEIGHT, 2);
  assert.equal(PLAYLIST_WEIGHT, 1);
  assert.equal(trackWeight({ liked: true, inPlaylist: false }), 2);
  assert.equal(trackWeight({ liked: false, inPlaylist: true }), 1);
  assert.equal(trackWeight({ liked: true, inPlaylist: true }), 3);
  assert.equal(trackWeight({ liked: false, inPlaylist: false }), 0);
});

test('builds the scoring matrix: artist, channel and keyword weights', () => {
  const profile = buildPreferenceProfile([
    track({ videoId: 'a0000000001', title: 'Okean Elzy - Obijmy', liked: true, inPlaylist: false }),
    track({ videoId: 'a0000000002', title: 'Okean Elzy - Vidpusty', inPlaylist: true }),
    track({ videoId: 'b0000000001', title: 'Midnight Drive', channel: 'Kalush - Topic', channelId: 'UCkalush', inPlaylist: true }),
  ]);
  assert.deepEqual(profile.artists.map(feature => [feature.key, feature.weight]), [['okean elzy', 3], ['kalush', 1]]);
  assert.deepEqual(profile.channelIds.map(feature => [feature.key, feature.weight]), [['UCokean', 3], ['UCkalush', 1]]);
  assert.equal(profile.artistAffinity.get('okean elzy'), 1);
  assert.ok(Math.abs((profile.artistAffinity.get('kalush') ?? 0) - 1 / 3) < 1e-9);
  assert.deepEqual(profile.keywords.find(feature => feature.key === 'obijmy')?.weight, 2);
  assert.equal(profile.keywords.find(feature => feature.key === 'okean'), undefined, 'artist words are not keywords');
  assert.equal(profile.likedCount, 1);
  assert.equal(profile.playlistTrackCount, 2);
});

test('counts a track once even if it is liked and in several playlists', () => {
  const profile = buildPreferenceProfile([
    track({ liked: true, inPlaylist: false }),
    track({ inPlaylist: true }),
    track({ inPlaylist: true }),
  ]);
  assert.equal(profile.artists[0]?.weight, 3);
  assert.equal(profile.excludedVideoIds.size, 1);
});

test('extracts artists from titles and channel names', () => {
  assert.equal(extractArtist('Jamala - 1944', 'Eurovision'), 'Jamala');
  assert.equal(extractArtist('Go_A feat. Somebody – Shum', null), 'Go_A');
  assert.equal(extractArtist('Shum', 'Go_A - Topic'), 'Go_A');
  assert.equal(extractArtist('Song', 'ArtistVEVO'), 'Artist');
  assert.equal(extractArtist(null, null), null);
  assert.deepEqual(titleKeywords('Official Video: Night Drive (Lyrics) 2024'), ['night', 'drive']);
});

test('derives shared seeds from the strongest features and cold-starts with the chart', () => {
  const profile = buildPreferenceProfile([
    track({ videoId: 'a0000000001', title: 'Okean Elzy - Night Sea', liked: true }),
    track({ videoId: 'a0000000002', title: 'Okean Elzy - Night Sea Live', inPlaylist: true }),
    track({ videoId: 'b0000000001', title: 'Kalush - Night Sea', channel: 'Kalush', channelId: 'UCkalush' }),
  ]);
  const seeds = deriveSeeds(profile);
  assert.deepEqual(seeds.map(seed => seed.sourceKey), ['artist:okean elzy', 'artist:kalush', 'keywords:night+sea']);
  assert.ok(seeds.every(seed => seed.weight > 0 && seed.weight <= 1));

  const empty = deriveSeeds(buildPreferenceProfile([]), { regionCode: 'PL' });
  assert.deepEqual(empty.map(seed => [seed.sourceKey, seed.kind]), [['trending:PL', 'trending']]);
});

test('uses a channel seed when only the channel ID identifies the source', () => {
  const profile = buildPreferenceProfile([track({ title: null, channel: null, channelId: 'UConly', liked: true })]);
  const seeds = deriveSeeds(profile);
  assert.equal(seeds[0]?.kind, 'channel');
  assert.equal(seeds[0]?.channelId, 'UConly');
});

test('scores, deduplicates across seeds and excludes tracks the user already has', () => {
  const profile = buildPreferenceProfile([
    track({ videoId: 'known000001', title: 'Okean Elzy - Obijmy', liked: true }),
    track({ videoId: 'known000002', title: 'Kalush - Stefania', channel: 'Kalush', channelId: 'UCkalush' }),
  ]);
  const seeds = deriveSeeds(profile);
  const ranking = scoreRecommendations([
    candidate({ youtubeVideoId: 'known000001', title: 'Okean Elzy - Obijmy' }),
    candidate({ youtubeVideoId: 'okean000001', position: 0 }),
    candidate({ sourceKey: 'artist:kalush', youtubeVideoId: 'okean000001', position: 3 }),
    candidate({ youtubeVideoId: 'okean000002', title: 'Okean Elzy - Kvitka', position: 5 }),
    candidate({ sourceKey: 'artist:kalush', youtubeVideoId: 'kalush00001', title: 'Kalush - Dodomu', artist: 'Kalush', channelId: 'UCkalush', position: 0 }),
    candidate({ sourceKey: 'unknown:seed', youtubeVideoId: 'ghost000001' }),
  ], seeds, profile);

  const ids = ranking.map(item => item.videoId);
  assert.ok(!ids.includes('known000001'), 'already liked tracks are excluded');
  assert.ok(!ids.includes('ghost000001'), 'candidates of seeds not in play are ignored');
  assert.equal(new Set(ids).size, ids.length, 'no duplicate video IDs');
  assert.equal(ids[0], 'okean000001', 'a track found by two seeds of the top artist ranks first');
  assert.match(ranking[0]?.reason ?? '', /Okean Elzy/);
  const scores = ranking.map(item => item.score);
  assert.ok(ranking.every(item => item.availability === 'AVAILABLE' && Number.isFinite(item.score)));
  assert.equal(scores.length, 3);
});

test('cursors round-trip and reject garbage', () => {
  assert.equal(decodeCursor(encodeCursor(40)), 40);
  assert.equal(decodeCursor('not-a-cursor'), null);
  assert.equal(decodeCursor(Buffer.from('{"o":-1}').toString('base64url')), null);
});

// ---------- cache layer ----------

interface Row extends RecommendationCandidate { expiresAt: Date }

function fakeDb(rows: Row[] = []) {
  const db = {
    rows,
    cachedRecommendation: {
      findMany: async ({ where }: { where: { sourceKey: { in: string[] } } }) => db.rows.filter(row => where.sourceKey.in.includes(row.sourceKey)).sort((a, b) => a.position - b.position),
      deleteMany: async ({ where }: { where: { sourceKey: string } }) => { db.rows = db.rows.filter(row => row.sourceKey !== where.sourceKey); },
      createMany: async ({ data }: { data: Row[] }) => { db.rows.push(...data); },
    },
    $transaction: async (_operations: unknown[]) => {},
  };
  return db;
}

// Prisma's batch $transaction takes deferred operations; mimic that so
// deleteMany always runs before createMany.
function lazyDb(rows: Row[] = []) {
  const db = fakeDb(rows);
  const deleteMany = db.cachedRecommendation.deleteMany;
  const createMany = db.cachedRecommendation.createMany;
  Object.assign(db.cachedRecommendation, {
    deleteMany: (args: { where: { sourceKey: string } }) => () => deleteMany(args),
    createMany: (args: { data: Row[] }) => () => createMany(args),
  });
  db.$transaction = async (operations: unknown[]) => {
    for (const operation of operations) await (operation as () => Promise<void>)();
  };
  return db as unknown as PrismaClient & { rows: Row[] };
}

function fakeYouTube() {
  const calls = { search: 0, videos: 0, trending: 0 };
  const youtube: RecommendationYouTube = {
    searchVideos: async query => {
      calls.search++;
      return { items: [1, 2].map(n => ({ sourceItemId: `s${n}`, videoId: `${query.slice(0, 4).padEnd(4, 'x')}000000${n}`.slice(0, 11), title: `${query} - Song ${n}`, channel: query, thumbnail: null, duration: null, availability: 'AVAILABLE' })), nextPageToken: null };
    },
    getVideos: async ids => {
      calls.videos++;
      return ids.map(id => ({ videoId: id, title: `Artist - ${id}`, channel: 'Artist', channelId: 'UCartist', thumbnail: null, duration: 'PT3M', embeddable: true, privacyStatus: 'public', liveBroadcastContent: 'none' }));
    },
    getTrendingMusic: async () => {
      calls.trending++;
      return [{ videoId: 'trend000001', title: 'Hit - Song', channel: 'Hit', thumbnail: null, duration: 'PT3M', embeddable: true, privacyStatus: 'public', liveBroadcastContent: 'none' }];
    },
  };
  return { youtube, calls };
}

const seeds = [
  { sourceKey: 'artist:alpha', kind: 'artist' as const, label: 'Alpha', query: 'Alpha', weight: 1 },
  { sourceKey: 'artist:beta', kind: 'artist' as const, label: 'Beta', query: 'Beta', weight: 0.5 },
];

test('fetches missing seeds in one batch, caches them and serves the cache next time', async () => {
  const db = lazyDb();
  const { youtube, calls } = fakeYouTube();
  const now = new Date('2026-12-01T00:00:00Z');
  const first = await loadSeedCandidates(db, seeds, { now, ttlMs: 7 * 86_400_000, youtube });
  assert.deepEqual(calls, { search: 2, videos: 1, trending: 0 }, 'one videos.list call for both seeds');
  assert.equal(first.candidates.length, 4);
  assert.deepEqual(first.fetchedSeeds.sort(), ['artist:alpha', 'artist:beta']);
  assert.equal(db.rows.length, 4);
  assert.ok(db.rows.every(row => row.expiresAt.getTime() === now.getTime() + 7 * 86_400_000));

  const second = await loadSeedCandidates(db, seeds, { now: new Date(now.getTime() + 86_400_000), youtube });
  assert.deepEqual(calls, { search: 2, videos: 1, trending: 0 }, 'no YouTube request while the cache is valid');
  assert.equal(second.candidates.length, 4);
  assert.deepEqual(second.fetchedSeeds, []);
});

test('refetches an expired seed and falls back to expired rows when YouTube fails', async () => {
  const expired = new Date('2026-11-01T00:00:00Z');
  const db = lazyDb([{ ...candidate({ sourceKey: 'artist:alpha', youtubeVideoId: 'old00000001' }), expiresAt: expired }]);
  const { youtube, calls } = fakeYouTube();
  const now = new Date('2026-12-01T00:00:00Z');
  const refreshed = await loadSeedCandidates(db, [seeds[0]!], { now, youtube });
  assert.equal(calls.search, 1);
  assert.ok(!db.rows.some(row => row.youtubeVideoId === 'old00000001'), 'expired rows are replaced');
  assert.equal(refreshed.degraded, false);

  const failing = lazyDb([{ ...candidate({ sourceKey: 'artist:alpha', youtubeVideoId: 'old00000001' }), expiresAt: expired }]);
  const broken: RecommendationYouTube = { ...youtube, searchVideos: async () => { throw new Error('quota'); } };
  const fallback = await loadSeedCandidates(failing, [seeds[0]!], { now, youtube: broken });
  assert.equal(fallback.degraded, true);
  assert.ok(fallback.notice);
  assert.deepEqual(fallback.candidates.map(item => item.youtubeVideoId), ['old00000001']);
});

test('drops videos that cannot play in the embedded player', async () => {
  const db = lazyDb();
  const { youtube } = fakeYouTube();
  const filtered: RecommendationYouTube = {
    ...youtube,
    getVideos: async ids => ids.map((id, index) => ({ videoId: id, title: `T ${id}`, channel: 'C', thumbnail: null, duration: index === 0 ? 'PT3M' : 'PT2H', embeddable: true, privacyStatus: 'public', liveBroadcastContent: 'none' })),
  };
  const result = await loadSeedCandidates(db, [seeds[0]!], { youtube: filtered });
  assert.equal(result.candidates.length, 1, 'a two-hour video is not a track');
});

test('plans endless seed tiers: personal seeds, then the chart, then curated genres', () => {
  const profile = buildPreferenceProfile([
    ...['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon'].map((artist, index) => track({ videoId: `art00000${index}0`, title: `${artist} - Song ${artist}word`, channel: artist, channelId: null, liked: index === 0 })),
  ]);
  const tiers = seedPlan(profile, { regionCode: 'UA' });
  const keys = tiers.flat().map(seed => seed.sourceKey);
  assert.deepEqual(tiers[0]?.map(seed => seed.sourceKey), deriveSeeds(profile, { regionCode: 'UA' }).map(seed => seed.sourceKey));
  assert.equal(new Set(keys).size, keys.length, 'every seed appears once');
  assert.ok(keys.includes('artist:epsilon'), 'weaker artists get their turn in later tiers');
  const trendingIndex = keys.indexOf('trending:UA');
  assert.ok(trendingIndex > keys.indexOf('artist:epsilon'), 'the chart comes after personal seeds');
  assert.equal(keys.filter(key => key.startsWith('curated:')).length, CURATED_QUERIES.length);
  assert.ok(tiers.every(tier => tier.length >= 1 && tier.length <= 3));

  const cold = seedPlan(buildPreferenceProfile([]), { regionCode: 'PL' });
  assert.deepEqual(cold[0]?.map(seed => seed.sourceKey), ['trending:PL']);
  assert.ok(cold.slice(1).every(tier => tier.every(seed => seed.kind === 'curated')));
});

test('caches an empty YouTube answer and skips fetching when the budget is spent', async () => {
  const db = lazyDb();
  const { youtube, calls } = fakeYouTube();
  const empty: RecommendationYouTube = { ...youtube, searchVideos: async () => { calls.search++; return { items: [], nextPageToken: null }; } };
  const first = await loadSeedCandidates(db, [seeds[0]!], { youtube: empty });
  assert.deepEqual(first.candidates, []);
  assert.equal(db.rows.length, 1, 'an empty marker row is stored');
  await loadSeedCandidates(db, [seeds[0]!], { youtube: empty });
  assert.equal(calls.search, 1, 'the empty answer is served from cache');

  const skipped = await loadSeedCandidates(db, [seeds[1]!], { youtube, allowFetch: false });
  assert.deepEqual(skipped.skippedSeeds, ['artist:beta']);
  assert.equal(calls.search, 1);
});

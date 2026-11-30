import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVibe,
  buildVibeProfile,
  normalizeVibeText,
  rankVibe,
  resetVibeCache,
  selectVibeBatch,
  scoreVibeCandidate,
  type VibeCandidate,
  type VibeSeed,
} from './vibe.js';
import { config } from './config.js';
import type { PrismaClient } from './generated/prisma/client.js';

const seed = (overrides: Partial<VibeSeed> = {}): VibeSeed => ({
  videoId: 'seed0000001',
  title: 'Night drive',
  channel: 'Lofi Girl',
  duration: 'PT3M30S',
  weight: 3,
  ...overrides,
});

const candidate = (overrides: Partial<VibeCandidate> = {}): VibeCandidate => ({
  videoId: 'cand0000001',
  title: 'Night drive',
  channel: 'Lofi Girl',
  thumbnail: null,
  duration: 'PT3M30S',
  source: 'discovery',
  favorite: false,
  recent: false,
  ...overrides,
});

test('normalizes Cyrillic, punctuation, and casing for matching', () => {
  assert.equal(normalizeVibeText('  Нічний   ВАЙБ! '), 'нічний вайб');
  assert.equal(normalizeVibeText('Lofi-Girl / Radio'), 'lofi girl radio');
});

test('builds channel and token weights from favorites and history', () => {
  const profile = buildVibeProfile([
    seed(),
    seed({ videoId: 'seed0000002' }),
    seed({ videoId: 'seed0000003', channel: 'Other Artist', title: 'Morning drive', weight: 1 }),
  ]);

  assert.equal(profile.topChannels[0], 'lofi girl');
  assert.equal(profile.channelWeights.get('lofi girl'), 1);
  assert.ok((profile.channelWeights.get('other artist') ?? 0) <= 1);
  assert.ok((profile.tokenWeights.get('drive') ?? 0) > 0);
  assert.equal(profile.averageDurationSeconds, 210);
});

test('scores a matching channel above an unrelated one and explains why', () => {
  const profile = buildVibeProfile([seed()]);
  const rng = () => 0.5;
  const match = scoreVibeCandidate(candidate(), profile, rng);
  const unrelated = scoreVibeCandidate(
    candidate({ videoId: 'cand0000002', channel: 'Random Channel', title: 'Something else' }),
    profile,
    rng,
  );

  assert.ok(match.score > unrelated.score);
  assert.match(match.reason, /Lofi Girl/);
  assert.equal(unrelated.reason, 'Нова музика для тебе');
});

test('ranking keeps discovery first and retains a large deduplicated candidate pool', () => {
  const profile = buildVibeProfile([seed()]);
  const discovery: VibeCandidate[] = [];
  for (let index = 0; index < 9; index++) {
    discovery.push(
      candidate({
        videoId: `disc${String(index).padStart(7, '0')}`,
        channel: 'Lofi Girl',
        title: `Night drive ${index}`,
      }),
    );
  }
  const library: VibeCandidate[] = [
    candidate({ videoId: 'libr0000001', source: 'library', favorite: true, channel: 'Lofi Girl' }),
    candidate({ videoId: 'libr0000002', source: 'library', channel: 'Other Artist', title: 'Morning drive' }),
  ];

  const ranked = rankVibe(profile, library, discovery, { limit: 8, rng: () => 0.5 });

  assert.ok(ranked.length >= 5 && ranked.length <= 8);
  assert.equal(new Set(ranked.map(track => track.videoId)).size, ranked.length);
  assert.ok(ranked.filter(track => track.videoId.startsWith('disc')).length >= 5);
  assert.equal(ranked.some(track => track.videoId === 'libr0000001'), false);
  assert.ok(ranked.every(track => track.availability === 'AVAILABLE' && track.reason));
  assert.ok(ranked.filter(track => track.channel === 'Lofi Girl').length > 5);
});

test('recommendation batches diversify channels without truncating the full pool', () => {
  const tracks = [
    ...Array.from({ length: 16 }, (_, index) => ({
      videoId: `lofi${String(index).padStart(7, '0')}`,
      title: `Lofi ${index}`,
      channel: 'Lofi Girl',
      thumbnail: null,
      duration: null,
      availability: 'AVAILABLE' as const,
      reason: 'Match',
    })),
    ...Array.from({ length: 10 }, (_, index) => ({
      videoId: `other${String(index).padStart(6, '0')}`,
      title: `Other ${index}`,
      channel: 'Other Artist',
      thumbnail: null,
      duration: null,
      availability: 'AVAILABLE' as const,
      reason: 'Match',
    })),
  ];
  const batch = selectVibeBatch(tracks, 20);
  assert.equal(batch.length, 20);
  assert.equal(batch.filter(track => track.channel === 'Lofi Girl').length, 12);
  assert.equal(batch.filter(track => track.channel === 'Other Artist').length, 8);
});

test('ranking falls back to library tracks when discovery is empty', () => {
  const profile = buildVibeProfile([seed()]);
  const ranked = rankVibe(
    profile,
    [
      candidate({ videoId: 'libr0000001', source: 'library', favorite: true }),
      candidate({ videoId: 'libr0000002', source: 'library', channel: 'Other Artist' }),
    ],
    [],
    { limit: 10, rng: () => 0.5 },
  );

  assert.equal(ranked.length, 1);
  assert.equal(ranked[0]?.videoId, 'libr0000002');
});

function fakeVibeDb(libraryIds: string[]): PrismaClient {
  const metadata = libraryIds.map((videoId, index) => ({
    videoId,
    title: `Library song ${index}`,
    channelTitle: 'Lofi Girl',
    duration: 'PT3M30S',
    thumbnailUrl: null,
    status: 'AVAILABLE',
  }));
  return {
    favorite: { findMany: async () => [] },
    playbackHistory: { findMany: async () => [] },
    playlistItem: {
      findMany: async () =>
        libraryIds.map((videoId, index) => ({ trackId: `track-${index}`, track: { youtubeVideoId: videoId } })),
    },
    youTubeMetadata: {
      findMany: async ({ where }: { where: { videoId: { in: string[] } } }) =>
        metadata.filter(row => where.videoId.in.includes(row.videoId)),
    },
  } as unknown as PrismaClient;
}

const libraryIds = Array.from({ length: 45 }, (_, index) => `lib${String(index).padStart(8, '0')}`);

test('buildVibe hands out unseen tracks before recycling any', async () => {
  const original = config.YOUTUBE_MOCK_MODE;
  config.YOUTUBE_MOCK_MODE = true;
  resetVibeCache();
  try {
    const db = fakeVibeDb(libraryIds);
    const first = await buildVibe(db, 'pager');
    const second = await buildVibe(db, 'pager');
    const third = await buildVibe(db, 'pager');
    const fourth = await buildVibe(db, 'pager');

    assert.equal(first.tracks.length, 20);
    assert.equal(second.tracks.length, 20);
    assert.equal(third.tracks.length, 6);
    assert.equal(fourth.tracks.length, 20);

    const seen = new Set([...first.tracks, ...second.tracks, ...third.tracks].map(track => track.videoId));
    assert.equal(seen.size, 46);
    assert.equal(first.exhausted, false);
    assert.equal(third.exhausted, false);
    assert.equal(fourth.exhausted, true);
    assert.equal(fourth.hasMore, false);
    assert.equal(new Set(fourth.tracks.map(track => track.videoId)).size, fourth.tracks.length);
  } finally {
    config.YOUTUBE_MOCK_MODE = original;
    resetVibeCache();
  }
});

test('refreshing the vibe returns a different batch than the one on screen', async () => {
  const original = config.YOUTUBE_MOCK_MODE;
  config.YOUTUBE_MOCK_MODE = true;
  resetVibeCache();
  try {
    const db = fakeVibeDb(libraryIds);
    const first = await buildVibe(db, 'refresher');
    const refreshed = await buildVibe(db, 'refresher', { refresh: true });
    const firstIds = new Set(first.tracks.map(track => track.videoId));

    assert.equal(refreshed.tracks.length, 20);
    assert.ok(refreshed.tracks.every(track => !firstIds.has(track.videoId)));
  } finally {
    config.YOUTUBE_MOCK_MODE = original;
    resetVibeCache();
  }
});

test('excluded tracks are skipped when paging through the vibe', async () => {
  const original = config.YOUTUBE_MOCK_MODE;
  config.YOUTUBE_MOCK_MODE = true;
  resetVibeCache();
  try {
    const db = fakeVibeDb(libraryIds);
    const first = await buildVibe(db, 'excluder');
    const excluded = first.tracks.map(track => track.videoId);
    const next = await buildVibe(db, 'excluder', { excludeIds: excluded });

    assert.equal(next.tracks.length, 20);
    assert.ok(next.tracks.every(track => !excluded.includes(track.videoId)));
  } finally {
    config.YOUTUBE_MOCK_MODE = original;
    resetVibeCache();
  }
});

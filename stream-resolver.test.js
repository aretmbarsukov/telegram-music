import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MEDIA_ERROR, buildStreamUrl, classifyMediaError, createStreamResolver } from './public/js/stream-resolver.js';

test('buildStreamUrl targets the Fastify proxy with the right credential', () => {
  assert.equal(buildStreamUrl('AAAA0000001', { initData: 'a=1&b=2' }), '/api/tracks/AAAA0000001/audio-stream?initData=a%3D1%26b%3D2');
  assert.equal(buildStreamUrl('AAAA0000001', { webToken: 'tok' }), '/api/tracks/AAAA0000001/audio-stream?webToken=tok');
  assert.equal(buildStreamUrl('AAAA0000001', { devUserId: '100000001' }), '/api/tracks/AAAA0000001/audio-stream?devUserId=100000001');
  assert.equal(buildStreamUrl('AAAA0000001'), '/api/tracks/AAAA0000001/audio-stream');
  assert.equal(buildStreamUrl('AAAA0000001', { initData: 'x' }, { fresh: true, attempt: 2 }), '/api/tracks/AAAA0000001/audio-stream?initData=x&fresh=1&attempt=2');
  assert.throws(() => buildStreamUrl('../../etc'), /Invalid track ID/);
});

test('classifyMediaError separates aborts from errors a fresh URL can fix', () => {
  assert.equal(classifyMediaError(MEDIA_ERROR.ABORTED), 'aborted');
  assert.equal(classifyMediaError(MEDIA_ERROR.NETWORK), 'expired');
  assert.equal(classifyMediaError(MEDIA_ERROR.SRC_NOT_SUPPORTED), 'expired');
  assert.equal(classifyMediaError(MEDIA_ERROR.DECODE), 'decode');
  assert.equal(classifyMediaError(undefined), 'expired');
});

test('stream resolver requests fresh URLs up to the retry limit, per track', () => {
  let initData = 'first';
  const resolver = createStreamResolver({ getAuth: () => ({ initData }), maxRetries: 2 });
  const id = 'BBBB0000002';
  assert.equal(resolver.urlFor(id), `/api/tracks/${id}/audio-stream?initData=first`);
  assert.ok(resolver.canRetry(id));
  initData = 'renewed';
  assert.equal(resolver.refresh(id), `/api/tracks/${id}/audio-stream?initData=renewed&fresh=1&attempt=1`);
  assert.equal(resolver.urlFor(id), `/api/tracks/${id}/audio-stream?initData=renewed&fresh=1&attempt=1`, 'a preload after a failure stays fresh');
  assert.ok(resolver.canRetry(id));
  resolver.refresh(id);
  assert.equal(resolver.canRetry(id), false);
  assert.ok(resolver.canRetry('CCCC0000003'), 'other tracks keep their own budget');
  resolver.reset(id);
  assert.equal(resolver.attemptsFor(id), 0);
  assert.ok(resolver.canRetry(id));
});

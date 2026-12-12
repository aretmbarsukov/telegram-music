import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Playback } from './public/js/playback.js';

class FakeSource {
  constructor() { this.handlers = new Map(); this.calls = []; this.playing = false; this.currentTime = 0; this.duration = 0; this.standbyId = null; }
  on(type, fn) { if (!this.handlers.has(type)) this.handlers.set(type, new Set()); this.handlers.get(type).add(fn); return () => this.handlers.get(type).delete(fn); }
  emit(type, detail) { for (const fn of this.handlers.get(type) ?? []) fn(detail); }
  load(id, options) { this.calls.push(['load', id, options]); }
  stop() { this.calls.push(['stop']); }
  preload(id) { this.calls.push(['preload', id]); }
  dropStandby() {}
  toggle() { this.calls.push(['toggle']); }
  setVolume(v) { this.calls.push(['volume', v]); }
  setMuted() {}
  unlock() {}
  destroy() { this.calls.push(['destroy']); }
}

function setup(storage = null) {
  const engine = new FakeSource();
  const fallback = new FakeSource();
  const playback = new Playback({ engine, fallback, storage });
  const events = [];
  for (const type of ['state', 'fatal', 'fallback', 'ended', 'retry']) playback.on(type, detail => events.push([type, detail]));
  return { engine, fallback, playback, events };
}

test('plays through the HTML5 stream by default', () => {
  const { engine, fallback, playback } = setup();
  playback.load('AAAA0000001');
  assert.deepEqual(engine.calls.at(-1), ['load', 'AAAA0000001', {}]);
  assert.equal(fallback.calls.length, 0);
  playback.toggle();
  assert.deepEqual(engine.calls.at(-1), ['toggle']);
});

test('a stream that fails before playing switches to YouTube instead of skipping', () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const { engine, fallback, playback, events } = setup(storage);
  playback.load('AAAA0000001');
  engine.emit('retry', { trackId: 'AAAA0000001', attempt: 1 });
  assert.deepEqual(fallback.calls.at(-1), ['load', 'AAAA0000001', { autoplay: true, startAt: 0 }]);
  assert.ok(engine.calls.some(([name]) => name === 'stop'));
  assert.equal(events.some(([type]) => type === 'fatal'), false);
  assert.equal(events.at(-1)[0], 'fallback');
  // Later tracks go straight to the fallback, and stream events are ignored.
  playback.load('BBBB0000002');
  assert.deepEqual(fallback.calls.at(-1), ['load', 'BBBB0000002', {}]);
  engine.emit('ended', {});
  assert.equal(events.some(([type]) => type === 'ended'), false);
  fallback.emit('ended', { trackId: 'BBBB0000002' });
  assert.deepEqual(events.at(-1), ['ended', { trackId: 'BBBB0000002' }]);
  assert.equal(store.get('luna:prefer-youtube'), '1');
});

test('an expiring stream mid-track is retried, and only a final failure falls back', () => {
  const { engine, fallback, playback, events } = setup();
  playback.load('AAAA0000001');
  engine.emit('state', { playing: true });
  engine.emit('retry', { trackId: 'AAAA0000001', attempt: 1 });
  assert.equal(fallback.calls.length, 0);
  assert.equal(events.at(-1)[0], 'retry');
  engine.currentTime = 42;
  engine.emit('fatal', { trackId: 'AAAA0000001' });
  assert.deepEqual(fallback.calls.at(-1), ['load', 'AAAA0000001', { autoplay: true, startAt: 42 }]);
});

test('a YouTube error is reported as fatal so the queue skips that track', () => {
  const { engine, fallback, playback, events } = setup();
  playback.load('AAAA0000001');
  engine.emit('retry', { trackId: 'AAAA0000001' });
  fallback.emit('error', { trackId: 'AAAA0000001', code: 150 });
  assert.deepEqual(events.at(-1), ['fatal', { trackId: 'AAAA0000001', code: 150, kind: 'youtube' }]);
});

test('volume reaches both sources and destroy tears both down', () => {
  const { engine, fallback, playback } = setup();
  playback.setVolume(0.4);
  assert.deepEqual(engine.calls.at(-1), ['volume', 0.4]);
  assert.deepEqual(fallback.calls.at(-1), ['volume', 0.4]);
  playback.destroy();
  assert.deepEqual(engine.calls.at(-1), ['destroy']);
  assert.deepEqual(fallback.calls.at(-1), ['destroy']);
  assert.equal(engine.handlers.get('state').size, 0);
});

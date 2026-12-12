import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AudioEngine } from './public/js/audio-engine.js';
import { createStreamResolver } from './public/js/stream-resolver.js';

// Minimal <audio> stand-in: real EventTarget (so AbortSignal listener removal
// is exercised) plus the media properties the engine touches.
class FakeAudio extends EventTarget {
  constructor(log) {
    super();
    this.log = log;
    this.attributes = new Map();
    this.paused = true;
    this.currentTime = 0;
    this.duration = NaN;
    this.volume = 1;
    this.muted = false;
    this.error = null;
    this.loads = 0;
    this.playImpl = () => Promise.resolve();
    this.listenerCount = 0;
  }
  addEventListener(type, listener, options) {
    this.listenerCount += 1;
    options?.signal?.addEventListener('abort', () => { this.listenerCount -= 1; });
    super.addEventListener(type, listener, options);
  }
  get src() { return this.attributes.get('src') ?? ''; }
  set src(value) { this.attributes.set('src', value); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  load() { this.loads += 1; this.error = null; }
  play() {
    this.log.push(['play', this.src]);
    return this.playImpl().then(() => { this.paused = false; this.fire('playing'); });
  }
  pause() { this.paused = true; this.fire('pause'); }
  fire(type) { this.dispatchEvent(new Event(type)); }
  fail(code) { this.error = { code }; this.paused = true; this.fire('error'); }
  metadata(duration) { this.duration = duration; this.fire('loadedmetadata'); }
}

function setup({ maxRetries = 2 } = {}) {
  const log = [];
  const elements = [];
  const resolver = createStreamResolver({ getAuth: () => ({ initData: 'tg' }), maxRetries });
  const contexts = [];
  class FakeContext { constructor() { this.state = 'suspended'; contexts.push(this); } resume() { this.state = 'running'; return Promise.resolve(); } close() { this.state = 'closed'; return Promise.resolve(); } }
  const engine = new AudioEngine({
    resolver,
    createElement: () => { const el = new FakeAudio(log); elements.push(el); return el; },
    AudioContextCtor: FakeContext,
  });
  const events = [];
  for (const type of ['retry', 'fatal', 'ended', 'blocked', 'track']) engine.on(type, detail => events.push([type, detail]));
  return { engine, elements, log, events, contexts, resolver };
}

const flush = () => new Promise(resolve => setImmediate(resolve));
const A = 'AAAA0000001';
const B = 'BBBB0000002';

test('load points the active element at the stream proxy and plays it', async () => {
  const { engine, log } = setup();
  engine.load(A);
  await flush();
  assert.equal(engine.active.src, `/api/tracks/${A}/audio-stream?initData=tg`);
  assert.deepEqual(log.at(-1), ['play', `/api/tracks/${A}/audio-stream?initData=tg`]);
  assert.equal(engine.playing, true);
});

test('preloaded next track is swapped in without a second request', async () => {
  const { engine, elements } = setup();
  engine.load(A);
  engine.preload(B);
  const standby = engine.standby;
  assert.equal(standby.src, `/api/tracks/${B}/audio-stream?initData=tg`);
  const loadsBefore = standby.loads;
  engine.load(B);
  await flush();
  assert.equal(engine.active, standby, 'the preloaded element becomes active');
  assert.equal(standby.loads, loadsBefore, 'no reload of the preloaded stream');
  assert.equal(elements.find(el => el !== standby).src, '', 'previous element is released');
  assert.equal(engine.trackId, B);
});

test('a playback error requests a fresh stream URL and resumes at the same position', async () => {
  const { engine, events } = setup();
  engine.load(A);
  await flush();
  const el = engine.active;
  el.duration = 200;
  el.currentTime = 73;
  el.fire('timeupdate');
  el.fail(2); // MEDIA_ERR_NETWORK, e.g. the signed URL expired mid-track
  assert.equal(el.src, `/api/tracks/${A}/audio-stream?initData=tg&fresh=1&attempt=1`);
  assert.deepEqual(events.find(([type]) => type === 'retry')[1].position, 73);
  el.currentTime = 0;
  el.metadata(200);
  assert.equal(el.currentTime, 73, 'resumes where it failed');
  await flush();
  assert.equal(engine.playing, true, 'keeps playing; the queue is not interrupted');
  assert.equal(events.some(([type]) => type === 'fatal'), false);
});

test('after the retry budget the engine reports a fatal error so the queue can skip', async () => {
  const { engine, events } = setup({ maxRetries: 2 });
  engine.load(A);
  await flush();
  engine.active.fail(4);
  engine.active.fail(4);
  engine.active.fail(4);
  assert.equal(events.filter(([type]) => type === 'retry').length, 2);
  assert.deepEqual(events.at(-1), ['fatal', { trackId: A, code: 4, kind: 'expired' }]);
});

test('successful playback past the failure point restores the retry budget', async () => {
  const { engine, resolver } = setup();
  engine.load(A);
  await flush();
  engine.active.fail(2);
  assert.equal(resolver.attemptsFor(A), 1);
  engine.active.currentTime = 10;
  engine.active.fire('timeupdate');
  assert.equal(resolver.attemptsFor(A), 0);
});

test('aborted loads and stale errors from released elements are ignored', async () => {
  const { engine, events } = setup();
  engine.load(A);
  engine.preload(B);
  engine.load(B);
  await flush();
  const released = engine.standby;
  released.fail(4);
  engine.active.fail(1);
  assert.equal(events.some(([type]) => type === 'retry' || type === 'fatal'), false);
});

test('autoplay blocked by the browser waits for the first user gesture', async () => {
  const { engine, events, contexts } = setup();
  engine.active.playImpl = () => Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }));
  engine.load(A);
  await flush();
  assert.equal(events.at(-1)[0], 'blocked');
  assert.equal(engine.playing, false);
  engine.active.playImpl = () => Promise.resolve();
  engine.unlock();
  await flush();
  assert.equal(engine.playing, true);
  assert.equal(contexts.length, 1);
  assert.equal(contexts[0].state, 'running');
  engine.unlock();
  assert.equal(contexts.length, 1, 'unlock runs once');
});

test('ended is emitted for auto-advance', async () => {
  const { engine, events } = setup();
  engine.load(A);
  await flush();
  engine.active.fire('ended');
  assert.deepEqual(events.at(-1), ['ended', { trackId: A }]);
});

test('volume and mute apply to both elements', () => {
  const { engine, elements } = setup();
  engine.setVolume(0.3);
  engine.setMuted(true);
  for (const el of elements) {
    assert.equal(el.volume, 0.3);
    assert.equal(el.muted, true);
  }
});

test('destroy removes every DOM listener and stops audio', async () => {
  const { engine, elements, events, contexts } = setup();
  engine.load(A);
  engine.unlock();
  await flush();
  assert.ok(elements.every(el => el.listenerCount > 0));
  engine.destroy();
  assert.ok(elements.every(el => el.listenerCount === 0), 'no dangling listeners');
  assert.equal(elements.every(el => el.src === ''), true);
  assert.equal(contexts[0].state, 'closed');
  const before = events.length;
  elements[0].fire('ended');
  assert.equal(events.length, before);
});

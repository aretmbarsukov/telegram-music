import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { bindMediaSession } from './public/js/media-keys.js';

function fakeNavigator() {
  const handlers = new Map();
  const session = {
    metadata: null,
    playbackState: 'none',
    position: null,
    setActionHandler(action, handler) {
      if (handler) handlers.set(action, handler);
      else handlers.delete(action);
    },
    setPositionState(state) { this.position = state; },
  };
  return { nav: { mediaSession: session }, session, handlers };
}

class FakeMetadata { constructor(init) { Object.assign(this, init); } }

test('next/previous media keys drive the queue, play/pause drive the player', () => {
  const { nav, handlers } = fakeNavigator();
  const calls = [];
  bindMediaSession(nav, {
    play: () => calls.push('play'),
    pause: () => calls.push('pause'),
    next: () => calls.push('next'),
    previous: () => calls.push('previous'),
    seekBy: delta => calls.push(`seekBy:${delta}`),
    seekTo: time => calls.push(`seekTo:${time}`),
  }, { MediaMetadataCtor: FakeMetadata });
  for (const action of ['play', 'pause', 'nexttrack', 'previoustrack', 'seekto', 'seekforward', 'seekbackward']) {
    assert.ok(handlers.has(action), `${action} handler`);
  }
  handlers.get('nexttrack')();
  handlers.get('previoustrack')();
  handlers.get('pause')();
  handlers.get('play')();
  handlers.get('seekto')({ seekTime: 42 });
  handlers.get('seekforward')({});
  handlers.get('seekbackward')({ seekOffset: 5 });
  assert.deepEqual(calls, ['next', 'previous', 'pause', 'play', 'seekTo:42', 'seekBy:10', 'seekBy:-5']);
});

test('update publishes metadata, playback state and position', () => {
  const { nav, session } = fakeNavigator();
  const keys = bindMediaSession(nav, {}, { MediaMetadataCtor: FakeMetadata });
  keys.update({ track: { id: 'a', title: 'Song', channel: 'Artist', thumbnail: 'https://i.ytimg.com/vi/a/hq.jpg' }, playing: true, currentTime: 12, duration: 200 });
  assert.equal(session.metadata.title, 'Song');
  assert.equal(session.metadata.artist, 'Artist');
  assert.equal(session.metadata.artwork[0].src, 'https://i.ytimg.com/vi/a/hq.jpg');
  assert.equal(session.playbackState, 'playing');
  assert.deepEqual(session.position, { duration: 200, playbackRate: 1, position: 12 });
  const first = session.metadata;
  keys.update({ track: { id: 'a', title: 'Song', channel: 'Artist', thumbnail: 'https://i.ytimg.com/vi/a/hq.jpg' }, playing: false, currentTime: 13, duration: 200 });
  assert.equal(session.metadata, first, 'metadata is not rebuilt on every tick');
  assert.equal(session.playbackState, 'paused');
  keys.update({ track: null });
  assert.equal(session.metadata, null);
  assert.equal(session.playbackState, 'none');
});

test('dispose clears every handler and works without the API', () => {
  const { nav, handlers, session } = fakeNavigator();
  const keys = bindMediaSession(nav, { next() {} }, { MediaMetadataCtor: FakeMetadata });
  keys.dispose();
  assert.equal(handlers.size, 0);
  assert.equal(session.playbackState, 'none');
  const noop = bindMediaSession({}, {});
  noop.update({ track: { id: 'x' } });
  noop.dispose();
});

test('main.js wires media keys to the queue and disposes them on unmount', async () => {
  const source = await readFile('public/js/main.js', 'utf8');
  assert.match(source, /bindMediaSession\(navigator/);
  assert.match(source, /next: \(\) => \{ if \(queue\.current\) step\(1\); \}/);
  assert.match(source, /previous: \(\) => \{ if \(queue\.current\) step\(-1\); \}/);
  assert.match(source, /cleanups\.push\(mediaKeys\.dispose\)/);
});

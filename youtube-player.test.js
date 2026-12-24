import assert from 'node:assert/strict';
import { test } from 'node:test';
import { YouTubePlayer } from './public/js/youtube-player.js';

function fakeEnvironment() {
  const players = [];
  const intervals = new Set();
  const timeouts = new Set();
  const doc = {
    nodes: new Map(),
    head: { append: () => {} },
    body: { append: node => doc.nodes.set(node.id, node) },
    getElementById: id => doc.nodes.get(id) ?? null,
    createElement: () => {
      const node = { id: '', className: '', children: [], setAttribute() {}, append(child) { this.children.push(child); }, remove() { doc.nodes.delete(this.id); } };
      Object.defineProperty(node, 'firstElementChild', { get() { return this.children[0]; } });
      return node;
    },
  };
  const win = {
    location: { origin: 'https://luna.test' },
    setInterval: fn => { const id = { fn }; intervals.add(id); return id; },
    clearInterval: id => intervals.delete(id),
    setTimeout: (fn, ms) => { const id = { fn, ms }; timeouts.add(id); return id; },
    clearTimeout: id => timeouts.delete(id),
    YT: {
      Player: function (element, options) {
        this.options = options;
        this.calls = [];
        this.time = 0;
        for (const name of ['loadVideoById', 'cueVideoById', 'playVideo', 'pauseVideo', 'stopVideo', 'seekTo', 'setVolume', 'mute', 'unMute', 'destroy']) {
          this[name] = (...args) => { this.calls.push([name, ...args]); if (name === 'seekTo') this.time = args[0]; };
        }
        this.getCurrentTime = () => this.time;
        this.getDuration = () => 180;
        players.push(this);
        queueMicrotask(() => options.events.onReady({}));
      },
    },
  };
  return { win, doc, players, intervals, timeouts };
}

test('loads tracks through the IFrame API and reports state and time', async () => {
  const { win, doc, players, intervals } = fakeEnvironment();
  const player = new YouTubePlayer({ win, doc });
  const events = [];
  for (const type of ['state', 'time', 'ended', 'error']) player.on(type, detail => events.push([type, detail]));
  await player.load('AAAA0000001');
  const yt = players[0];
  assert.deepEqual(yt.calls.find(([name]) => name === 'loadVideoById'), ['loadVideoById', 'AAAA0000001']);
  assert.equal(yt.options.playerVars.controls, 0);
  yt.options.events.onStateChange({ data: 1 });
  assert.equal(player.playing, true);
  assert.equal(intervals.size, 1, 'time is polled while playing');
  yt.time = 12;
  [...intervals][0].fn();
  assert.deepEqual(events.filter(([type]) => type === 'time').at(-1)[1], { currentTime: 12, duration: 180, trackId: 'AAAA0000001' });
  yt.options.events.onStateChange({ data: 0 });
  assert.deepEqual(events.at(-3), ['ended', { trackId: 'AAAA0000001' }]);
  assert.equal(intervals.size, 0);
});

test('embedding errors are reported so the queue can skip the track', async () => {
  const { win, doc, players } = fakeEnvironment();
  const player = new YouTubePlayer({ win, doc });
  let error = null;
  player.on('error', detail => { error = detail; });
  await player.load('BBBB0000002');
  players[0].options.events.onError({ data: 150 });
  assert.deepEqual(error, { trackId: 'BBBB0000002', code: 150 });
});

test('controls, volume and destroy', async () => {
  const { win, doc, players } = fakeEnvironment();
  const player = new YouTubePlayer({ win, doc });
  await player.load('CCCC0000003');
  const yt = players[0];
  player.seek(500);
  assert.deepEqual(yt.calls.at(-1), ['seekTo', 179.5, true]);
  player.setVolume(0.3);
  player.setMuted(true);
  assert.ok(yt.calls.some(call => call[0] === 'setVolume' && call[1] === 30));
  assert.deepEqual(yt.calls.at(-1), ['mute']);
  player.destroy();
  assert.ok(yt.calls.some(([name]) => name === 'destroy'));
  assert.equal(doc.getElementById('yt-player'), null);
});

test('a phone that wants a tap on the video first is noticed, and the wait ends when it plays', async () => {
  const { win, doc, players } = fakeEnvironment();
  const player = new YouTubePlayer({ win, doc });
  const blocked = [];
  player.on('blocked', detail => blocked.push(detail.blocked));
  await player.load('AAAA0000001');
  const { events } = players[0].options;
  events.onAutoplayBlocked({});
  assert.deepEqual(blocked, [true]);
  events.onAutoplayBlocked({});
  events.onStateChange({ data: 1 });
  events.onStateChange({ data: 1 });
  assert.deepEqual(blocked, [true, false], 'told once');
  events.onAutoplayBlocked({});
  player.pause();
  assert.deepEqual(blocked, [true, false, true, false], 'nobody waits for a tap any more');
});

test('a video that never begins counts as blocked, a slow one does not', async () => {
  const { win, doc, players, timeouts } = fakeEnvironment();
  const player = new YouTubePlayer({ win, doc });
  const blocked = [];
  player.on('blocked', detail => blocked.push(detail.blocked));
  await player.load('AAAA0000001');
  const { events } = players[0].options;
  events.onStateChange({ data: -1 });
  assert.equal(timeouts.size, 1);
  events.onStateChange({ data: 3 });
  assert.equal(timeouts.size, 0, 'it loads');
  await player.load('AAAA0000002');
  events.onStateChange({ data: -1 });
  const [wait] = timeouts;
  assert.ok(wait.ms >= 5000);
  wait.fn();
  assert.deepEqual(blocked, [true]);
  await player.load('AAAA0000003', { autoplay: false });
  assert.deepEqual([blocked, timeouts.size], [[true, false], 0]);
});

test('the wait begins with the load, also after a track that ended, and an error ends it', async () => {
  const { win, doc, players, timeouts } = fakeEnvironment();
  const player = new YouTubePlayer({ win, doc });
  const blocked = [];
  player.on('blocked', detail => blocked.push(detail.blocked));
  await player.load('AAAA0000001');
  const { events } = players[0].options;
  events.onStateChange({ data: 0 });
  assert.equal(timeouts.size, 0);
  await player.load('AAAA0000002');
  assert.equal(timeouts.size, 1);
  events.onError({ data: 150 });
  assert.equal(timeouts.size, 0);
  assert.deepEqual(blocked, []);
});

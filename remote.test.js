import assert from 'node:assert/strict';
import { test } from 'node:test';
import { announcePlayer, createRemote, playerId } from './public/js/remote.js';
import { PlayerQueue } from './public/js/player-queue.js';
import { serverlessRequest } from './public/js/serverless-api.js';

const settle = async () => { for (let turn = 0; turn < 20; turn++) await Promise.resolve(); };
/** Goes on in small steps, so that answers get their turn between the timers. */
async function pass(t, ms) {
  for (let gone = 0; gone < ms; gone += 20) { t.mock.timers.tick(20); await settle(); }
}
const withCode = code => Object.assign(new Error(code), { code });

test('a player keeps its id', () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  assert.match(playerId(storage), /^[\da-f]{16}$/);
  assert.equal(playerId(storage), playerId(storage));
});

test('a player reports rarely until a phone looks, and carries out each command once', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const reports = [], ran = [];
  let answer = { now: 100, watched: false, commands: [] };
  const beacon = announcePlayer({
    player: 'p', kind: 'tv', read: () => ({ playing: true }), run: (name, value) => { ran.push([name, value]); if (name === 'bad') throw new Error('no'); },
    report: async input => { reports.push(input); return answer; },
  });
  await settle();
  assert.equal('done' in reports[0], false);
  await pass(t, 10_100);
  assert.equal(reports.length, 3);
  assert.equal(reports.at(-1).done, 100);

  const error = t.mock.method(console, 'error', () => {});
  answer = { now: 1, watched: true, commands: [{ id: 101, name: 'bad' }, { id: 102, name: 'volume', value: 5 }] };
  await pass(t, 5000);
  assert.deepEqual(ran, [['bad', undefined], ['volume', 5]], 'a command that fails does not stop the next one, and none is repeated');
  assert.equal(error.mock.callCount(), 1);
  answer = { now: 1, watched: true, commands: [] };
  const before = reports.length;
  await pass(t, 3000);
  assert.ok(reports.length - before >= 2 && reports.length - before <= 4);
  const at = reports.length;
  beacon.touch();
  await pass(t, 200);
  assert.equal(reports.length, at + 1, 'a change is told at once');
  beacon.stop();
  await pass(t, 5000);
  assert.equal(reports.length, at + 1);
});

test('a player whose sign-in has expired is quiet until somebody signs in', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  let calls = 0, failure = withCode('OFFLINE');
  const beacon = announcePlayer({ player: 'p', kind: 'pc', read: () => ({}), run() {}, report: async () => { calls += 1; if (failure) throw failure; return { now: 1, watched: false, commands: [] }; } });
  await pass(t, 16_000);
  assert.equal(calls, 3, 'after 5 and 10 seconds');
  failure = withCode('PC_EXPIRED');
  await pass(t, 200_000);
  assert.equal(calls, 4);
  failure = null;
  beacon.resume();
  await pass(t, 5200);
  assert.equal(calls, 6);
  beacon.stop();
});

test('a call in the background neither asks to sign in nor shows an error', async () => {
  const telegram = { initData: 'x', Serverless: { call: (_name, _input, done) => done(Object.assign(new Error('gone'), { type: 'NETWORK' })) } };
  const shown = [];
  await assert.rejects(serverlessRequest(telegram, '/api/players', { quiet: true }, error => shown.push(error)), { code: 'OFFLINE' });
  assert.equal(shown.length, 0);
  await assert.rejects(serverlessRequest(telegram, '/api/players', {}, error => shown.push(error)));
  assert.equal(shown.length, 1);
});

function phone(overrides = {}) {
  const log = { sent: [], states: [], lost: 0, fails: [] };
  const tv = { id: 'tv', done: 0, state: {} };
  const server = { players: [tv], nextId: 1 };
  const remote = createRemote({
    list: async () => server.players.map(player => ({ ...player })),
    send: async (player, name, value) => { log.sent.push([player, name, value]); return { id: server.nextId++ }; },
    onList() {}, onState: player => log.states.push(player.done), onLost: () => { log.lost += 1; }, onFail: error => log.fails.push(error?.code ?? null),
    ...overrides(server, log),
  });
  return { remote, server, tv, log };
}

test('the phone shows what the player does, but not what it did before the last command', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const { remote, tv, log, server } = phone(() => ({}));
  assert.equal(remote.send('next'), false, 'nothing is controlled');
  await remote.look();
  remote.connect('tv');
  await pass(t, 1100);
  const seen = log.states.length;
  assert.ok(seen >= 1);
  assert.equal(remote.send('next'), true);
  await pass(t, 3000);
  assert.equal(log.states.length, seen);
  tv.done = 1;
  await pass(t, 1100);
  assert.equal(log.states.at(-1), 1);

  remote.send('pause');
  await pass(t, 17_000);
  assert.deepEqual(log.fails, [null], 'told once that nobody answers');
  tv.done = 2;
  server.players = [];
  await pass(t, 1100);
  assert.equal(log.lost, 1);
  assert.equal(remote.target, null);
  assert.equal(remote.send('next'), false);
  remote.stop();
});

test('commands go one after the other, and of a moved slider only the last place counts', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const free = [];
  const { remote, log } = phone((_server, sent) => ({ send: (player, name, value) => { sent.sent.push([name, value]); return new Promise((resolve, reject) => free.push({ resolve, reject })); } }));
  await remote.look();
  remote.connect('tv');
  for (const [name, value] of [['volume', 1], ['volume', 2], ['volume', 3], ['next', null], ['volume', 4]]) remote.send(name, value);
  assert.deepEqual(log.sent, [['volume', 1]]);
  for (let id = 1; id < 4; id++) { free.shift().resolve({ id }); await settle(); }
  assert.deepEqual(log.sent, [['volume', 1], ['volume', 3], ['next', null], ['volume', 4]]);
  free.shift().reject(withCode('PLAYER_GONE'));
  await settle();
  assert.equal(log.lost, 1);
  remote.stop();
});

test('the queue of another player is shown in the place of the own one, which comes back', () => {
  const queue = new PlayerQueue();
  queue.load(['a', 'b', 'c'], { startId: 'b', context: { type: 'recent' } });
  const saved = queue.save();
  let changes = 0;
  queue.subscribe(() => { changes += 1; });
  const theirs = { items: ['x', 'y'], shuffle: true, repeat: 'one', context: { type: 'vibe' } };
  queue.mirror(theirs);
  queue.mirror({ ...theirs, items: ['x', 'y'] });
  assert.equal(changes, 1, 'the same again changes nothing');
  assert.deepEqual([queue.current, queue.repeat], ['x', 'one']);
  queue.mirror({ items: [], shuffle: false, repeat: 'off', context: null });
  assert.equal(queue.current, null);
  queue.restore(saved);
  assert.deepEqual([queue.current, queue.items, queue.shuffle, queue.context.type], ['b', ['b', 'c', 'a'], false, 'recent']);
});

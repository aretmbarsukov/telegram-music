import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildQueue, firstPlayableIndex, nextPlayableIndex, previousPlayableIndex, shuffleUpcoming } from './public/js/player-queue.js';

test('shuffle puts selected track first and shuffles the remaining queue deterministically', () => {
  const result = buildQueue(['a', 'b', 'c', 'd'], 'b', true, () => 0);
  assert.deepEqual(result, { queue: ['b', 'd', 'a', 'c'], currentIndex: 0 });
  assert.equal(new Set(result.queue).size, 4);
});

test('shuffle upcoming keeps current and already-played entries fixed', () => {
  assert.deepEqual(shuffleUpcoming(['a', 'b', 'c', 'd'], 1, () => 0), ['a', 'b', 'd', 'c']);
});

test('next and previous move through the queue and stop at either end without repeat', () => {
  assert.equal(nextPlayableIndex(['a', 'b', 'c'], 0), 1);
  assert.equal(nextPlayableIndex(['a', 'b', 'c'], 2), null);
  assert.equal(previousPlayableIndex(['a', 'b', 'c'], 2), 1);
  assert.equal(previousPlayableIndex(['a', 'b', 'c'], 0), null);
});

test('repeat queue wraps and skips unavailable tracks in both directions', () => {
  const unavailable = new Set(['a', 'c']);
  assert.equal(nextPlayableIndex(['a', 'b', 'c'], 2, unavailable, 'queue'), 1);
  assert.equal(previousPlayableIndex(['a', 'b', 'c'], 1, unavailable, 'queue'), 1);
});

test('repeat one restarts only on natural end; manual next still advances', () => {
  assert.equal(nextPlayableIndex(['a', 'b'], 0, new Set(), 'one', 'ended'), 0);
  assert.equal(nextPlayableIndex(['a', 'b'], 0, new Set(), 'one', 'manual'), 1);
  assert.equal(nextPlayableIndex(['a', 'b'], 1, new Set(), 'one', 'manual'), null);
});

test('automatic skip selects the next available item and stops if every item is unavailable', () => {
  assert.equal(firstPlayableIndex(['bad-1', 'bad-2', 'good'], 0, new Set(['bad-1', 'bad-2'])), 2);
  assert.equal(firstPlayableIndex(['bad-1', 'bad-2'], 0, new Set(['bad-1', 'bad-2'])), null);
  assert.equal(nextPlayableIndex(['a', 'b'], 0, new Set(['a', 'b']), 'queue'), null);
});

// ---------- PlayerQueue (stateful queue used by the desktop player) ----------
import { PlayerQueue, moveItem } from './public/js/player-queue.js';

function sequence(...values) {
  let index = 0;
  return () => values[index++ % values.length];
}

test('PlayerQueue loads from a start track and walks forward/back', () => {
  const queue = new PlayerQueue();
  assert.equal(queue.load(['a', 'b', 'c', 'a'], { startId: 'b' }), 'b');
  assert.deepEqual(queue.items, ['b', 'c', 'a']);
  assert.equal(queue.next(), 'c');
  assert.equal(queue.next(), 'a');
  assert.equal(queue.next(), null, 'stops at the end without repeat');
  assert.equal(queue.current, 'a');
  assert.equal(queue.previous(), 'c');
});

test('PlayerQueue peekNext drives preloading and respects repeat modes', () => {
  const queue = new PlayerQueue();
  queue.load(['a', 'b']);
  assert.equal(queue.peekNext(), 'b');
  queue.next();
  assert.equal(queue.peekNext(), null, 'nothing to preload at the end');
  queue.setRepeat('queue');
  assert.equal(queue.peekNext(), 'a', 'repeat queue preloads the first track');
  queue.setRepeat('one');
  assert.equal(queue.peekNext(), null, 'repeat one replays the same element');
  assert.equal(queue.next('ended'), 'b', 'auto-advance stays on the track');
  assert.equal(queue.next('manual'), null, 'manual next still moves on (and stops at the end)');
});

test('PlayerQueue cycles repeat off → queue → one → off', () => {
  const queue = new PlayerQueue();
  assert.deepEqual([queue.cycleRepeat(), queue.cycleRepeat(), queue.cycleRepeat()], ['queue', 'one', 'off']);
});

test('PlayerQueue shuffle keeps the current track and restores the original order', () => {
  const queue = new PlayerQueue({ random: () => 0 });
  queue.load(['a', 'b', 'c', 'd', 'e']);
  queue.next();
  assert.equal(queue.current, 'b');
  queue.setShuffle(true);
  assert.equal(queue.current, 'b');
  assert.deepEqual(queue.items.slice(0, 2), ['a', 'b'], 'played history and current stay in place');
  assert.deepEqual([...queue.items].sort(), ['a', 'b', 'c', 'd', 'e']);
  assert.notDeepEqual(queue.items, ['a', 'b', 'c', 'd', 'e']);
  queue.next();
  const playing = queue.current;
  queue.setShuffle(false);
  assert.deepEqual(queue.items, ['a', 'b', 'c', 'd', 'e']);
  assert.equal(queue.current, playing, 'turning shuffle off does not change the playing track');
});

test('PlayerQueue load with shuffle puts the chosen track first', () => {
  const queue = new PlayerQueue({ random: sequence(0.9, 0.1, 0.5) });
  queue.load(['a', 'b', 'c', 'd'], { startId: 'c', shuffle: true });
  assert.equal(queue.current, 'c');
  assert.equal(queue.index, 0);
  assert.equal(new Set(queue.items).size, 4);
});

test('PlayerQueue manual reordering keeps the current track playing', () => {
  const queue = new PlayerQueue();
  queue.load(['a', 'b', 'c', 'd']);
  queue.next(); // b
  queue.move(3, 2);
  assert.deepEqual(queue.items, ['a', 'b', 'd', 'c']);
  assert.equal(queue.current, 'b');
  assert.equal(queue.peekNext(), 'd');
  queue.move(1, 3); // move the current track itself
  assert.deepEqual(queue.items, ['a', 'd', 'c', 'b']);
  assert.equal(queue.current, 'b');
  assert.equal(queue.index, 3);
  assert.deepEqual(moveItem(['x', 'y'], 0, 99), ['y', 'x']);
});

test('PlayerQueue playNext, enqueue and remove adjust the play position', () => {
  const queue = new PlayerQueue();
  queue.load(['a', 'b', 'c']);
  queue.playNext('z');
  assert.deepEqual(queue.items, ['a', 'z', 'b', 'c']);
  queue.playNext('c');
  assert.deepEqual(queue.items, ['a', 'c', 'z', 'b']);
  assert.equal(queue.enqueue(['b', 'y']), 1, 'only new tracks are appended');
  queue.next(); // c
  queue.remove(0);
  assert.equal(queue.current, 'c');
  assert.equal(queue.index, 0);
  queue.remove(0);
  assert.equal(queue.current, 'z', 'removing the current track promotes the next one');
});

test('PlayerQueue skips unavailable tracks and notifies subscribers', () => {
  const queue = new PlayerQueue();
  const snapshots = [];
  const unsubscribe = queue.subscribe(snapshot => snapshots.push(snapshot));
  queue.load(['a', 'b', 'c']);
  queue.markUnavailable('b');
  assert.equal(queue.next('error'), 'c');
  unsubscribe();
  queue.clear();
  assert.equal(snapshots.length, 3, 'no events after unsubscribe');
  assert.deepEqual(snapshots.at(-1).upcoming, []);
});

test('PlayerQueue replaceUpcoming swaps the rest of the queue but keeps what the listener added', () => {
  const queue = new PlayerQueue();
  queue.load(['a', 'b', 'c', 'd']);
  queue.next();
  queue.playNext('mine');
  queue.replaceUpcoming(['x', 'b', 'a', 'y']);
  assert.equal(queue.current, 'b');
  assert.deepEqual(queue.snapshot().upcoming, ['mine', 'x', 'a', 'y']);
  assert.equal(queue.next(), 'mine');
  queue.replaceUpcoming([]);
  assert.equal(queue.current, 'mine');
  assert.deepEqual(queue.snapshot().upcoming, []);
});

test('My Vibe never starts its queue over, even with repeat on', () => {
  const queue = new PlayerQueue();
  queue.setRepeat('queue');
  queue.load(['a', 'b'], { startId: 'b', context: { type: 'playlist' } });
  assert.equal(queue.next(), 'a');
  queue.load(['a'], { context: { type: 'vibe' } });
  assert.equal(queue.next('ended'), null);
});

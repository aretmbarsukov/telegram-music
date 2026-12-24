import assert from 'node:assert/strict';
import test from 'node:test';
import { createTurns } from './public/js/turns.js';

test('an answer is used although a newer request is on its way', () => {
  const turns = createTurns();
  const [first, second] = [turns.take(), turns.take()];
  assert.equal(turns.use(first), true);
  assert.deepEqual([turns.isLast(first), turns.isLast(second)], [false, true]);
  assert.equal(turns.use(second), true);
});

test('an answer that was overtaken by a newer one is dropped', () => {
  const turns = createTurns();
  const [first, second] = [turns.take(), turns.take()];
  assert.equal(turns.use(second), true);
  assert.equal(turns.use(first), false);
});

test('what was asked for before the wish changed is dropped', () => {
  const turns = createTurns();
  const before = turns.take();
  turns.forget();
  assert.deepEqual([turns.isLast(before), turns.use(before)], [false, false]);
  assert.equal(turns.use(turns.take()), true);
});

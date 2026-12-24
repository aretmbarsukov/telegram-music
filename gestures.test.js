import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindSwipe, swipeOf } from './public/js/gestures.js';

test('a quick flick or a long pull is a swipe, a tap that slipped is none', () => {
  assert.equal(swipeOf({ dx: -120, dy: 14, ms: 400 }), 'left');
  assert.equal(swipeOf({ dx: 40, dy: 6, ms: 60 }), 'right', 'short but quick');
  assert.equal(swipeOf({ dx: 40, dy: 6, ms: 600 }), null, 'short and slow');
  assert.equal(swipeOf({ dx: 10, dy: 140, ms: 500 }), 'down');
  assert.equal(swipeOf({ dx: 4, dy: -90, ms: 200 }), 'up');
  assert.equal(swipeOf({ dx: 7, dy: 9, ms: 20 }), null);
  assert.equal(swipeOf({ dx: 80, dy: 76, ms: 200 }), null, 'neither across nor along');
});

function fakeElement() {
  const handlers = {};
  return {
    captured: null,
    addEventListener: (type, handler) => { handlers[type] = handler; },
    setPointerCapture(id) { this.captured = id; },
    send: (type, event) => handlers[type]({ pointerId: 1, pointerType: 'touch', target: { closest: () => null }, preventDefault() {}, ...event }),
  };
}

test('a swipe follows one finger and tells the way at the end', () => {
  const element = fakeElement();
  const moves = [], ends = [];
  bindSwipe(element, { onMove: way => moves.push(way), onEnd: way => ends.push(way) }, {});
  element.send('pointerdown', { clientX: 100, clientY: 100, timeStamp: 0 });
  element.send('pointermove', { clientX: 100, clientY: 160, timeStamp: 50 });
  element.send('pointermove', { pointerId: 2, clientX: 300, clientY: 100, timeStamp: 60 });
  element.send('pointerup', { clientX: 102, clientY: 220, timeStamp: 120 });
  assert.deepEqual(moves, [{ dx: 0, dy: 60 }]);
  assert.deepEqual(ends, ['down']);
  element.send('pointerup', { clientX: 400, clientY: 220, timeStamp: 200 });
  assert.deepEqual(ends, ['down'], 'a finger that is up says nothing more');
});

test('the browser may take a finger away, and buttons and the mouse are left alone', () => {
  const element = fakeElement();
  const ends = [];
  bindSwipe(element, { onEnd: way => ends.push(way) }, {});
  element.send('pointerdown', { clientX: 0, clientY: 0, timeStamp: 0 });
  element.send('pointercancel', { clientX: 200, clientY: 0, timeStamp: 50 });
  assert.deepEqual(ends, [null]);
  element.send('pointerdown', { clientX: 0, clientY: 0, timeStamp: 100, target: { closest: () => ({}) } });
  element.send('pointerup', { clientX: 200, clientY: 0, timeStamp: 150 });
  element.send('pointerdown', { clientX: 0, clientY: 0, timeStamp: 200, pointerType: 'mouse' });
  element.send('pointerup', { clientX: 200, clientY: 0, timeStamp: 250, pointerType: 'mouse' });
  assert.deepEqual(ends, [null]);
});

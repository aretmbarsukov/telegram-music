import assert from 'node:assert/strict';
import test from 'node:test';
import { PlayMeter } from './public/js/play-meter.js';

test('counts the seconds really heard: a jump, a pause and the previous track do not count', () => {
  let time = 0;
  const meter = new PlayMeter({ now: () => time });
  const heardAfter = steps => {
    for (const [seconds, position] of steps) {
      time = seconds * 1000;
      meter.tick(position);
    }
    return Math.round(meter.heard);
  };
  assert.equal(heardAfter([[0, 180], [0.5, 0], [1.5, 1], [2.5, 2]]), 2, 'the first position may be of the track before');
  assert.equal(heardAfter([[3, 150], [4, 151]]), 3, 'a jump to the end is not listening');
  assert.equal(heardAfter([[60, 151], [61, 152]]), 4, 'nor is a pause');
  assert.equal(heardAfter([[62, 20], [122, 80]]), 64, 'a hidden window reports once a minute');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlayLine } from './public/js/play-line.js';

/** An element whose animations run on a clock of the test, like the browser runs them between two calls. */
function makePage() {
  const page = { now: 0, elements: [] };
  page.add = className => {
    const element = {
      className,
      animations: [],
      animate(frames, { duration, fill }) {
        const animation = {
          frames, duration, fill, playState: 'running', cancelled: false, from: page.now, at: 0,
          get currentTime() { return this.playState === 'running' ? Math.min(duration, this.at + page.now - this.from) : this.at; },
          set currentTime(value) { this.at = value; this.from = page.now; },
          play() { if (this.currentTime >= duration) this.at = 0; else this.at = this.currentTime; this.from = page.now; this.playState = 'running'; },
          pause() { this.at = this.currentTime; this.playState = 'paused'; },
          cancel() { this.cancelled = true; },
        };
        element.animations.push(animation);
        return animation;
      },
      classList: { contains: name => className.split(' ').includes(name) },
    };
    page.elements.push(element);
    return element;
  };
  page.line = createPlayLine(() => page.elements);
  page.wait = ms => { page.now += ms; };
  return page;
}
const last = element => element.animations.at(-1);

test('the line runs by itself between two reports of the player', () => {
  const page = makePage();
  const [fill, knob] = [page.add('play-fill'), page.add('play-slide')];
  page.line.update({ time: 10, duration: 200, playing: true });
  assert.deepEqual([last(fill).duration, last(fill).currentTime, last(fill).fill], [200_000, 10_000, 'both']);
  page.wait(480);
  assert.equal(last(fill).currentTime, 10_480);
  assert.equal(last(knob).currentTime, 10_480, 'the knob stays on the end of the line');
  page.line.update({ time: 10.5, duration: 200, playing: true });
  page.wait(500);
  assert.equal(last(fill).currentTime, 10_980, 'a report a few milliseconds off does not make it jump');
  assert.equal(fill.animations.length, 1);
});

test('a jump, a pause and the next track move the line at once', () => {
  const page = makePage();
  const fill = page.add('play-fill');
  page.line.update({ time: 10, duration: 200, playing: true });
  page.wait(500);
  page.line.update({ time: 90, duration: 200, playing: true });
  assert.equal(last(fill).currentTime, 90_000);
  page.line.update({ time: 90.2, duration: 200, playing: false });
  page.wait(5_000);
  assert.deepEqual([last(fill).currentTime, last(fill).playState], [90_200, 'paused']);
  page.line.update({ time: 90.2, duration: 200, playing: true });
  page.wait(100);
  assert.equal(last(fill).currentTime, 90_300);
  page.line.update({ time: 0, duration: 0, playing: false });
  assert.equal(last(fill).currentTime, 0);
  page.line.update({ time: 1, duration: 150, playing: true });
  assert.deepEqual([last(fill).duration, last(fill).currentTime], [150_000, 1_000]);
  assert.ok(fill.animations.slice(0, -1).every(animation => animation.cancelled));
});

test('the line stops at the end and starts again when the track does', () => {
  const page = makePage();
  const fill = page.add('play-fill');
  page.line.update({ time: 199, duration: 200, playing: true });
  page.wait(1_500);
  page.line.update({ time: 200, duration: 200, playing: true });
  assert.equal(last(fill).currentTime, 200_000);
  page.line.update({ time: 0.1, duration: 200, playing: true });
  page.wait(400);
  assert.equal(last(fill).currentTime, 500);
});

test('while the listener drags, the line stays under the finger', () => {
  const page = makePage();
  const fill = page.add('play-fill');
  page.line.update({ time: 10, duration: 200, playing: true });
  page.line.hold(0.6);
  page.wait(700);
  page.line.update({ time: 10.7, duration: 200, playing: true });
  assert.equal(last(fill).currentTime, 120_000);
  // The player needs a moment to get there and still tells the old time.
  page.line.release();
  page.line.update({ time: 10.8, duration: 200, playing: true });
  assert.equal(last(fill).currentTime, 120_000);
  page.line.update({ time: 120.2, duration: 200, playing: true });
  page.wait(300);
  assert.equal(last(fill).currentTime, 120_500);
});

test('a player that never gets there is believed after a few reports', () => {
  const page = makePage();
  const fill = page.add('play-fill');
  page.line.update({ time: 10, duration: 200, playing: true });
  page.line.hold(0.6);
  page.line.release();
  for (const time of [10.5, 11, 11.5, 12, 12.5]) page.line.update({ time, duration: 200, playing: true });
  assert.equal(last(fill).currentTime, 12_500);
  page.line.hold(0.6);
  page.line.release();
  page.line.update({ time: 0.4, duration: 150, playing: true });
  assert.equal(last(fill).currentTime, 400, 'nor does the next track wait');
});

test('a line drawn later joins, one that is gone is let go', () => {
  const page = makePage();
  const fill = page.add('play-fill');
  page.line.update({ time: 10, duration: 200, playing: true });
  page.wait(500);
  const second = page.add('play-fill');
  page.elements.shift();
  page.line.update({ time: 10.5, duration: 200, playing: true });
  assert.equal(last(second).currentTime, 10_500);
  assert.equal(last(fill).cancelled, true);
});

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { lightUp } from './public/js/vibe-light.js';

const COLOURS = { '': ['#ffffff', '#000000', '#000000'], calm: ['#000000', '#ffffff', '#000000'], track: ['#000000', '#000000', '#ffffff', '2'] };

/** Just enough of a page: frames run one by one, and WebGL only notes what it is told. */
function createPage({ webgl = true, still = false } = {}) {
  const frames = [], page = { draws: 0, released: 0, looks: 0, uniforms: {} };
  const gl = new Proxy({}, {
    get: (_, name) => ({
      getProgramParameter: () => true,
      getUniformLocation: (_program, uniform) => uniform,
      getExtension: () => ({ loseContext: () => { page.released++; } }),
      uniform1f: (uniform, value) => { page.uniforms[uniform] = value; },
      uniform3fv: (uniform, value) => { page.uniforms[uniform] = value; },
      drawArrays: () => { page.draws++; },
    })[name] ?? (() => ({})),
  });
  const element = () => {
    const classes = new Set();
    return {
      dataset: {}, isConnected: false,
      classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
      append(child) { child.isConnected = true; page.canvas = child; },
      addEventListener() {},
      getContext: () => (webgl ? gl : null),
      getBoundingClientRect: () => { page.looks++; return { left: 0, top: 0, width: 800, height: 600, bottom: 600 }; },
    };
  };
  const parts = { '.wave-art': element(), '#wave-play': element(), '#wave-track': element(), '.wave-tools': element() };
  const wave = Object.assign(element(), { querySelector: selector => parts[selector] });
  wave.dataset.mood = '';
  wave.style = { cssText: '' };
  globalThis.document = { createElement: element, hasFocus: () => true };
  globalThis.window = {
    requestAnimationFrame: callback => { frames.push(callback); },
    matchMedia: () => ({ matches: still }),
    getComputedStyle: () => ({ getPropertyValue: name => ` ${COLOURS[wave.style.cssText || wave.dataset.mood][['--wave-a', '--wave-b', '--wave-c', '--wave-pace'].indexOf(name)] ?? ''}` }),
  };
  let now = 0;
  return Object.assign(page, { wave, art: parts['.wave-art'], frames, run: (count, ms = 33) => { for (let i = 0; i < count; i++) frames.shift()?.(now += ms); } });
}

afterEach(() => { delete globalThis.window; delete globalThis.document; });

test('without WebGL the circles of the stylesheet stay', () => {
  const page = createPage({ webgl: false });
  assert.equal(lightUp(page.wave), false);
  assert.equal(page.canvas, undefined);
  assert.equal(page.art.classList.contains('is-live'), false);
});

test('the light flows while it is on the page, faster with music, and lets go of the graphics card afterwards', () => {
  const page = createPage();
  assert.equal(lightUp(page.wave), true);
  page.run(30);
  assert.equal(page.draws, 30);
  const start = page.uniforms.time;
  page.run(30);
  const idle = page.uniforms.time - start;
  page.wave.classList.add('is-playing');
  page.run(120);
  const before = page.uniforms.time;
  page.run(30);
  assert.ok(page.uniforms.time - before > 2 * idle);
  page.canvas.isConnected = false;
  const { draws } = page;
  page.run(5);
  assert.deepEqual([page.draws - draws, page.released, page.frames.length], [0, 1, 0]);
});

test('a usual screen gets a new picture every time, a fast one every second time', () => {
  for (const [hertz, pictures] of [[60, 60], [75, 75], [120, 60], [144, 72]]) {
    const page = createPage();
    lightUp(page.wave);
    page.run(hertz, 1000 / hertz);
    assert.ok(Math.abs(page.draws - pictures) <= 1, `${page.draws} pictures at ${hertz} Hz`);
  }
});

test('in the PC app it stays smooth beside another window, and slows down after five minutes without focus', () => {
  const page = createPage();
  globalThis.lunaDesktop = {};
  globalThis.document.hasFocus = () => false;
  lightUp(page.wave);
  page.run(60, 1000 / 60);
  assert.ok(page.draws >= 59, `${page.draws} pictures beside another window`);
  page.run(310, 1000);
  const { draws } = page;
  page.run(60, 1000 / 60);
  assert.ok(page.draws - draws <= 11, `${page.draws - draws} pictures after five minutes`);
  delete globalThis.lunaDesktop;
});

test('after a stall the light goes on where it was instead of jumping', () => {
  const page = createPage();
  lightUp(page.wave);
  page.run(30, 1000 / 60);
  const { time } = page.uniforms;
  page.run(1, 700);
  assert.ok(page.uniforms.time - time < .06, `${page.uniforms.time - time} s ahead`);
});

test('the positions on the page are read only a few times a second', () => {
  const page = createPage();
  lightUp(page.wave);
  page.run(60, 1000 / 60);
  assert.ok(page.looks <= 6 * 4, `${page.looks} positions`);
});

test('a slow graphics card gets a smaller picture, a good one keeps it', () => {
  const sizeAfter = (count, ms) => { const page = createPage(); lightUp(page.wave); page.run(count, ms); return page.canvas.width * page.canvas.height; };
  const good = sizeAfter(600, 1000 / 60);
  assert.equal(sizeAfter(2, 1000 / 60), good);
  assert.ok(sizeAfter(100, 40) < .7 * good);
  assert.ok(sizeAfter(600, 40) > .15 * good, 'but never a tiny one');
});

test('a new mood changes the colours gently', () => {
  const page = createPage();
  lightUp(page.wave);
  page.run(2);
  assert.deepEqual(page.uniforms.a, [1, 1, 1]);
  page.wave.dataset.mood = 'calm';
  page.run(8);
  assert.ok(page.uniforms.a[0] > .6 && page.uniforms.a[0] < 1, String(page.uniforms.a[0]));
  page.run(200);
  assert.ok(page.uniforms.a[0] < .01 && page.uniforms.b[0] > .99);
});

test('a track brings its own colours and pace', () => {
  const page = createPage();
  lightUp(page.wave);
  page.run(200);
  const speed = () => { const start = page.uniforms.time; page.run(30); return page.uniforms.time - start; };
  const usual = speed();
  page.wave.style.cssText = 'track';
  page.run(200);
  assert.ok(page.uniforms.a[0] < .01 && page.uniforms.c[0] > .99);
  assert.ok(Math.abs(speed() / usual - 2) < .05);
});

test('with reduced motion a still picture is drawn, and again only when something changes', () => {
  const page = createPage({ still: true });
  lightUp(page.wave);
  page.run(50);
  assert.equal(page.draws, 1);
  page.wave.dataset.mood = 'calm';
  page.run(50);
  assert.equal(page.draws, 2);
  assert.deepEqual(page.uniforms.b, [1, 1, 1]);
});

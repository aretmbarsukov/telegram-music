import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  MINI_PLAYER_POSITIONS, DEFAULT_MINI_PLAYER_POSITION, normalizePosition, normalizeFloating,
  floatingBounds, clampToBounds, snapFloating, floatingPoint, floatingClearance, bindFloatingDrag,
} from './public/js/mini-player.js';

const viewport = { width: 1200, height: 800 };
const size = { width: 360, height: 64 };

test('positions: four modes, unknown values fall back to bottom-docked', () => {
  assert.deepEqual(MINI_PLAYER_POSITIONS, ['bottom-docked', 'top-docked', 'nav-integrated', 'floating']);
  assert.equal(DEFAULT_MINI_PLAYER_POSITION, 'bottom-docked');
  for (const position of MINI_PLAYER_POSITIONS) assert.equal(normalizePosition(position), position);
  assert.equal(normalizePosition('sideways'), 'bottom-docked');
  assert.equal(normalizePosition(undefined), 'bottom-docked');
});

test('floating preference is sanitised', () => {
  assert.deepEqual(normalizeFloating(undefined), { side: 'right', y: 1 });
  assert.deepEqual(normalizeFloating({ side: 'left', y: 0.25 }), { side: 'left', y: 0.25 });
  assert.deepEqual(normalizeFloating({ side: 'up', y: 7 }), { side: 'right', y: 1 });
  assert.deepEqual(normalizeFloating({ side: 'left', y: -3 }), { side: 'left', y: 0 });
  assert.deepEqual(normalizeFloating({ y: 'x' }), { side: 'right', y: 1 });
});

test('bounds keep the pill inside the viewport and the safe area', () => {
  const bounds = floatingBounds(size, viewport, { top: 20, bottom: 30, left: 0, right: 10 }, 12);
  assert.deepEqual(bounds, { left: 12, top: 32, right: 1200 - 10 - 12 - 360, bottom: 800 - 30 - 12 - 64 });
  assert.deepEqual(clampToBounds({ x: -500, y: 5000 }, bounds), { x: 12, y: bounds.bottom });
  // A window narrower than the pill pins it to the top-left instead of offscreen.
  const tiny = floatingBounds(size, { width: 200, height: 50 }, {}, 12);
  assert.deepEqual(tiny, { left: 12, top: 12, right: 12, bottom: 12 });
});

test('drops snap to the nearest side and remember the height as a ratio', () => {
  const left = snapFloating({ x: 100, y: 300 }, size, viewport, {}, 12);
  assert.equal(left.side, 'left');
  assert.equal(left.point.x, 12);
  assert.equal(left.point.y, 300);
  const right = snapFloating({ x: 700, y: -40 }, size, viewport, {}, 12);
  assert.equal(right.side, 'right');
  assert.deepEqual(right.point, { x: 1200 - 12 - 360, y: 12 });
  assert.equal(right.y, 0);
  const restored = floatingPoint({ side: left.side, y: left.y }, size, viewport, {}, 12);
  assert.deepEqual(restored, left.point);
  // After a resize the same preference lands inside the new viewport.
  const smaller = floatingPoint({ side: 'right', y: 1 }, size, { width: 900, height: 500 }, {}, 12);
  assert.deepEqual(smaller, { x: 900 - 12 - 360, y: 500 - 12 - 64 });
});

test('clearance covers the pill plus margins', () => {
  assert.equal(floatingClearance({ height: 64 }, 12), 88);
  assert.equal(floatingClearance(null, 12), 24);
});

function fakeElement(rect) {
  const listeners = {};
  return {
    classList: { set: new Set(), add(n) { this.set.add(n); }, remove(n) { this.set.delete(n); } },
    getBoundingClientRect: () => rect,
    setPointerCapture() {}, releasePointerCapture() {},
    addEventListener(type, fn, options) {
      (listeners[type] ||= []).push(fn);
      options?.signal?.addEventListener('abort', () => { listeners[type] = listeners[type].filter(f => f !== fn); });
    },
    fire(type, event = {}) { for (const fn of listeners[type] || []) fn({ button: 0, pointerId: 1, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...event }); },
    count: type => (listeners[type] || []).length,
  };
}
function fakeWindow() {
  const target = fakeElement({});
  return { ...target, fire: target.fire, requestAnimationFrame: fn => { fn(); return 1; }, cancelAnimationFrame() {} };
}

test('drag moves with transforms, snaps on drop and swallows the click after it', () => {
  const win = fakeWindow();
  const el = fakeElement({ left: 800, top: 700, width: 360, height: 64 });
  const moves = [];
  let dropped = null;
  const dispose = bindFloatingDrag(el, {
    isEnabled: () => true, getViewport: () => viewport, getInsets: () => ({}),
    onMove: point => moves.push(point), onDrop: result => { dropped = result; },
  }, win);
  el.fire('pointerdown', { clientX: 820, clientY: 720 });
  win.fire('pointermove', { clientX: 821, clientY: 720 });
  assert.equal(moves.length, 0, 'below the threshold nothing moves');
  win.fire('pointermove', { clientX: 120, clientY: 400 });
  assert.equal(el.classList.set.has('is-dragging'), true);
  assert.deepEqual(moves.at(-1), { x: 100, y: 380 });
  win.fire('pointerup', {});
  assert.equal(win.count('pointermove'), 0, 'window listeners end with the drag');
  assert.equal(dropped.side, 'left');
  assert.equal(el.classList.set.has('is-dragging'), false);
  const click = { prevented: false };
  el.fire('click', { preventDefault() { click.prevented = true; } });
  assert.equal(click.prevented, true, 'the click that ends a drag is swallowed');
  dispose();
  assert.equal(el.count('pointerdown'), 0);
});

test('a press without movement stays a click, and drag is off outside floating mode', () => {
  const el = fakeElement({ left: 0, top: 0, width: 360, height: 64 });
  const win = fakeWindow();
  let enabled = false;
  let dropped = false;
  bindFloatingDrag(el, { isEnabled: () => enabled, getViewport: () => viewport, getInsets: () => ({}), onDrop: () => { dropped = true; } }, win);
  el.fire('pointerdown', { clientX: 10, clientY: 10 });
  win.fire('pointermove', { clientX: 300, clientY: 300 });
  win.fire('pointerup', {});
  assert.equal(dropped, false);
  enabled = true;
  el.fire('pointerdown', { clientX: 10, clientY: 10 });
  win.fire('pointerup', {});
  const click = { prevented: false };
  el.fire('click', { preventDefault() { click.prevented = true; } });
  assert.equal(dropped, false);
  assert.equal(click.prevented, false);
});

test('Mini App wires the mini-player, full player and settings picker', async () => {
  const [html, main, css, bridge] = await Promise.all(['public/index.html', 'public/js/main.js', 'public/css/app.css', 'public/js/telegram-bridge.js'].map(path => readFile(path, 'utf8')));
  for (const id of ['mini-player', 'mini-slot', 'mini-open', 'mini-progress-fill', 'full-player', 'full-seek']) assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
  assert.match(html, /data-action="settings"/);
  assert.match(html, /data-action="open-full-player"/);
  assert.match(html, /data-action="close-full-player"/);
  assert.match(main, /bindFloatingDrag\(miniPlayer/);
  assert.match(main, /miniPlayer: normalizePosition\(saved\.miniPlayer\)/);
  assert.match(main, /name="mini-player-position"/);
  assert.match(main, /bindMediaSession\(navigator/, 'desktop media keys stay bound');
  for (const position of ['top-docked', 'nav-integrated', 'floating']) assert.match(css, new RegExp(`data-mini-player="${position}"`));
  assert.match(css, /--mini-clearance/);
  assert.match(css, /\.mini-button \{[^}]*width: 44px; height: 44px/);
  assert.match(bridge, /safeAreaChanged/);
  assert.match(bridge, /contentSafeAreaInset/);
});

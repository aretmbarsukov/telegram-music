import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindPlaybackShortcuts, shortcutFor } from './public/js/keyboard.js';

const element = (tagName, extra = {}) => ({ tagName, getAttribute: name => extra[name] ?? null, ...extra });
const key = (k, extra = {}) => ({ key: k, code: k === ' ' ? 'Space' : k, target: element('DIV'), ...extra });

test('Space toggles playback and arrows seek', () => {
  assert.deepEqual(shortcutFor(key(' ')), { action: 'toggle' });
  assert.deepEqual(shortcutFor(key('ArrowLeft')), { action: 'seek', delta: -5 });
  assert.deepEqual(shortcutFor(key('ArrowRight')), { action: 'seek', delta: 5 });
  assert.deepEqual(shortcutFor(key('ArrowRight', { shiftKey: true })), { action: 'seek', delta: 15 });
  assert.deepEqual(shortcutFor(key('m')), { action: 'mute' });
});

test('shortcuts ignore typing, modifiers and focused sliders', () => {
  assert.equal(shortcutFor(key(' ', { target: element('INPUT') })), null);
  assert.equal(shortcutFor(key(' ', { target: element('TEXTAREA') })), null);
  assert.equal(shortcutFor(key(' ', { target: { tagName: 'DIV', isContentEditable: true } })), null);
  assert.equal(shortcutFor(key('ArrowLeft', { ctrlKey: true })), null);
  assert.equal(shortcutFor(key('ArrowLeft', { target: element('DIV', { role: 'slider' }) })), null);
  assert.equal(shortcutFor(key('x')), null);
});

test('bindPlaybackShortcuts dispatches, prevents scrolling and cleans up', () => {
  const target = new EventTarget();
  const calls = [];
  const dispose = bindPlaybackShortcuts(target, { toggle: () => calls.push('toggle'), seek: ({ delta }) => calls.push(delta) });
  const fire = (k, extra = {}) => {
    const event = new Event('keydown', { cancelable: true });
    Object.assign(event, { key: k, code: k === ' ' ? 'Space' : k, ...extra });
    Object.defineProperty(event, 'target', { value: element('BODY') });
    target.dispatchEvent(event);
    return event;
  };
  assert.equal(fire(' ').defaultPrevented, true);
  fire(' ', { repeat: true });
  fire('ArrowLeft');
  fire('ArrowLeft', { repeat: true });
  dispose();
  fire(' ');
  assert.deepEqual(calls, ['toggle', -5, -5]);
});

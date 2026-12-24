import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyTelegramTheme, initializeTelegramWebApp } from './public/js/telegram-bridge.js';

const page = () => {
  const styles = new Map();
  return { styles, documentElement: { dataset: {}, style: { setProperty: (name, value) => styles.set(name, value), removeProperty: name => styles.delete(name) } }, querySelector: () => null };
};

test('a finger that pulls the player down moves the player, not the Mini App around it', () => {
  const asked = [];
  const doc = page();
  initializeTelegramWebApp({ platform: 'ios', viewportStableHeight: 612.4, ready: () => asked.push('ready'), expand: () => asked.push('expand'), disableVerticalSwipes: () => asked.push('swipes off') }, doc);
  assert.deepEqual(asked, ['ready', 'expand', 'swipes off']);
  assert.equal(doc.styles.get('--app-height'), '612px');
  assert.equal(doc.documentElement.dataset.platform, 'ios');
});

test('an old Telegram without these calls still opens the page', () => {
  const old = () => { throw new Error('WebAppMethodUnsupported'); };
  const doc = page();
  assert.doesNotThrow(() => initializeTelegramWebApp({ ready() {}, expand() {}, disableVerticalSwipes: old }, doc));
  assert.doesNotThrow(() => initializeTelegramWebApp({ ready() {}, expand() {} }, page()));
  assert.doesNotThrow(() => initializeTelegramWebApp(undefined, page()));
});

test('the bars of Telegram above and below take the colour of the page', () => {
  const painted = {};
  const win = { document: page() };
  applyTelegramTheme({ colorScheme: 'light', setHeaderColor: value => { painted.header = value; }, setBackgroundColor: value => { painted.background = value; }, setBottomBarColor: value => { painted.bottom = value; } }, () => 'system', win);
  assert.deepEqual(painted, { header: '#f4f3f8', background: '#f4f3f8', bottom: '#f4f3f8' });
});

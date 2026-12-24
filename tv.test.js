import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createLink, readLink, readTvId, seal, unseal } from './public/js/tv-link.js';
import { buildTv } from './tv/build.mjs';
import { nearest } from './tv/src/focus.js';

const box = (left, top, width = 100, height = 50) => ({ rect: { left, top, right: left + width, bottom: top + height } });
const name = (from, items, direction) => Object.keys(items).find(key => items[key] === nearest(from.rect, Object.values(items), direction)) ?? null;

test('the arrows go to the nearest thing on their side', () => {
  const from = box(200, 200);
  const items = { up: box(200, 100), down: box(210, 300), left: box(50, 200), right: box(350, 200), farRight: box(500, 200) };
  for (const direction of ['up', 'down', 'left', 'right']) assert.equal(name(from, items, direction), direction);
});

test('left and right stay on the same line, up and down may go aside', () => {
  const from = box(200, 200);
  assert.equal(name(from, { lower: box(350, 400) }, 'right'), null);
  assert.equal(name(from, { lower: box(350, 400) }, 'down'), 'lower');
  assert.equal(name(from, { aside: box(600, 260), below: box(200, 420) }, 'down'), 'below');
});

test('only the television that shows the code opens the box', async () => {
  const [tv, stranger] = await Promise.all([createLink(), createLink()]);
  assert.ok(`tv_${tv.id}`.length <= 64, 'fits into a start link');
  const phone = await readLink(tv.id);
  assert.equal(tv.topic, phone.topic);
  assert.equal(tv.code, phone.code);
  assert.match(tv.topic, /^luna-tv-[\da-f]{32}$/);
  assert.match(tv.code, /^\d{4}$/);
  assert.notEqual(tv.topic, stranger.topic);

  const data = { initData: 'user=%7B%22first_name%22%3A%22Їжак%22%7D&hash=abc', lang: 'uk' };
  const sealed = await seal(phone, data);
  assert.ok(!sealed.includes('hash'));
  assert.deepEqual(await unseal(tv, sealed), data);
  assert.equal(await unseal(stranger, sealed), null);
  assert.equal(await unseal(phone, sealed), null, 'the code on the screen is not enough');
  for (const junk of ['', 'hello', 'a.b', null]) assert.equal(await unseal(tv, junk), null);
});

test('every key of a television can be answered', async () => {
  for (let i = 0; i < 25; i++) {
    const tv = await createLink();
    assert.deepEqual(await unseal(tv, await seal(await readLink(tv.id), { i })), { i });
  }
  await assert.rejects(seal({ id: '_'.repeat(43) }, {}));
});

test('the key is taken only from a link made by a television', async () => {
  const { id } = await createLink();
  assert.equal(readTvId(`?tv=${id}`), id);
  for (const search of ['', '?tv=', '?tv=short', `?tv=${id}x`, '?pc=1']) assert.equal(readTvId(search), null);
});

test('the television page was built from the current sources (npm run tv:build)', async () => {
  for (const [path, text] of Object.entries(await buildTv())) assert.ok(await readFile(path, 'utf8') === text, `${path} is out of date`);
});

test('the page for televisions has nothing that webOS 5 does not know', async () => {
  // The variables for the edges of phones come along with tokens.css; nothing here uses them.
  const css = (await readFile('public/tv/app.css', 'utf8')).replace(/--safe-\w+:[^;}]*/g, '');
  assert.doesNotMatch(css, /var\(--safe-/);
  assert.doesNotMatch(css, /color-mix\(|:is\(|:where\(|:has\(|aspect-ratio:|[;{]inset:|:focus-visible|\b(min|max|clamp)\(/);
  assert.doesNotMatch(await readFile('public/tv.html', 'utf8'), /telegram\.org|type="module"/);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readPcLink } from '../../public/js/desktop-bridge.js';
import { readCode, startLinkServer } from '../src/link-server.js';
import { coversScreen, miniBounds, panelBounds } from '../src/placement.js';
import { cleanInitData, createSession, signedAt, userOf } from '../src/session.js';
import { TEXTS, textsIn } from '../ui/texts.js';

const initData = new URLSearchParams({ user: JSON.stringify({ id: 7, first_name: 'Міра' }), auth_date: '1798000000', hash: 'ab12' }).toString();

test('signing in: the Mini App answers the link the Windows app opened', async t => {
  const received = [];
  const link = await startLinkServer(value => received.push(value), textsIn('fr'));
  t.after(link.close);
  assert.ok(`pc_${link.port}_${link.key}`.length <= 64, 'fits a Telegram start parameter');
  const { url } = readPcLink(`?pc=${link.port}.${link.key}`, initData);
  const { origin, hash } = new URL(url);
  const post = body => fetch(`${origin}/connect`, { method: 'POST', body }).then(response => response.status);

  const page = await fetch(origin);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  const html = await page.text();
  for (const key of ['linkWait', 'linkDone', 'linkExpired']) assert.ok(html.includes(TEXTS.fr[key]), key);
  assert.equal(await post(`${'0'.repeat(32)}.${hash.split('.')[1]}`), 400, 'a wrong key');
  assert.equal(await post(`${link.key}.bm90aGluZw`), 400, 'not init data');
  assert.equal(await post('x'.repeat(20_000)), 413);
  const foreignHost = await new Promise(resolve => {
    request({ port: link.port, host: '127.0.0.1', headers: { host: 'evil.example' } }, response => { response.resume(); resolve(response.statusCode); }).end();
  });
  assert.equal(foreignHost, 403, 'DNS rebinding');
  assert.deepEqual(received, []);
  assert.equal(await post(hash.slice(1)), 204);
  assert.deepEqual(received, [initData]);
});

test('signing in again: the start parameter names this computer, and the Mini App gets its place back', async t => {
  const received = [];
  const device = randomBytes(16).toString('base64url');
  const link = await startLinkServer(value => received.push(value), textsIn('uk'), 'https://luna.example');
  t.after(link.close);
  const start = `pc_${link.port}_${link.key}_${device}`;
  assert.ok(start.length <= 64, 'fits a Telegram start parameter');
  const answer = readPcLink('', initData, start);
  assert.equal(answer.device, device);
  assert.ok((await fetch(answer.url).then(response => response.text())).includes('"https://luna.example/?pc=done"'));
  const { origin, hash } = new URL(`${answer.url}.back`);
  assert.equal((await fetch(`${origin}/connect`, { method: 'POST', body: hash.slice(1) })).status, 204);
  assert.deepEqual(received, [initData]);
});

test('the Mini App offers to connect only for a well-formed link', () => {
  const key = 'a'.repeat(32);
  assert.equal(readPcLink('', initData), null);
  assert.equal(readPcLink(`?pc=5000.${key}`, ''), null);
  assert.equal(readPcLink(`?pc=99999.${key}`, initData), null);
  assert.equal(readPcLink(`?pc=evil.example.${key}`, initData), null);
  assert.equal(readPcLink('', initData, `5000_${key}`), null);
  assert.equal(readPcLink('', initData, `pc_5000_${key}_short`), null);
  assert.equal(readPcLink('', initData, undefined), null);
  assert.equal(readPcLink(`?pc=5000.${key}`, initData).device, undefined, 'the button of the bot');
  assert.equal(readCode(readPcLink(`?pc=5000.${key}`, initData).code, key), initData);
});

test('the session is stored encrypted and checked when read', async () => {
  const flip = buffer => Buffer.from(buffer.map(byte => byte ^ 0x55));
  const safeStorage = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async text => flip(Buffer.from(text)),
    decryptStringAsync: async buffer => ({ result: flip(buffer).toString(), shouldReEncrypt: false }),
  };
  const file = join(await mkdtemp(join(tmpdir(), 'luna-')), 'data', 'session.bin');
  const session = createSession({ file, safeStorage });
  assert.equal(await session.load(), null);
  await session.save(initData);
  assert.ok(!(await readFile(file)).includes('hash'));
  assert.equal(await createSession({ file, safeStorage }).load(), initData);
  await session.clear();
  assert.equal(await createSession({ file, safeStorage }).load(), null);
  assert.equal(cleanInitData('user=%7B%7D&hash=1&auth_date=1'), null);
  assert.equal(signedAt(initData), 1_798_000_000_000);
  assert.equal(userOf(initData), 7);
});

const screen = { x: 0, y: 0, width: 1920, height: 1080 };
const workArea = { ...screen, height: 1032 };
const taskbar = { x: 0, y: 1032, width: 1920, height: 48 };
const tray = { x: 1650, y: 1032, width: 270, height: 48 };

test('the strip sits on the taskbar next to the clock, the panel above it', () => {
  const mini = miniBounds({ taskbar, tray, screen, workArea });
  assert.deepEqual(mini, { x: 1374, y: 1034, width: 268, height: 44 });
  assert.equal(miniBounds({ taskbar, tray, screen, workArea, side: 'left' }).x, 8);
  const small = { x: 0, y: 720, width: 1280, height: 48 };
  assert.equal(miniBounds({ taskbar: small, tray: { ...tray, x: 1040, y: 720 }, screen: { ...screen, width: 1280, height: 768 }, workArea }).width, 142, 'compact on a small screen');
  const panel = panelBounds(mini, screen);
  assert.ok(panel.y + panel.height <= mini.y && panel.y >= 0);
  assert.ok(panel.x + panel.width <= 1920);
  const top = miniBounds({ taskbar: { ...taskbar, y: 0 }, tray: { ...tray, y: 0 }, screen, workArea });
  assert.ok(panelBounds(top, screen).y > 0, 'below a taskbar at the top');
  assert.ok(panelBounds(miniBounds({ taskbar, tray, screen, workArea, side: 'left' }), screen).x >= 0);
});

test('the strip hides with the taskbar and under full-screen windows', () => {
  assert.equal(miniBounds({ taskbar: { ...taskbar, y: 1078 }, tray, screen, workArea }), null, 'auto-hide');
  assert.equal(coversScreen(screen, screen), true);
  assert.equal(coversScreen({ x: -8, y: -8, width: 1936, height: 1048 }, screen), false, 'a maximised window');
  const vertical = miniBounds({ taskbar: { x: 0, y: 0, width: 62, height: 1080 }, tray: null, screen, workArea: { ...screen, x: 62, width: 1858 } });
  assert.ok(vertical.y + vertical.height <= 1080);
});

test('every text comes from ui/texts.js and exists in every language', async () => {
  const keys = Object.keys(TEXTS.ru);
  const names = text => [...text.matchAll(/\{\w+\}/g)].map(String);
  for (const [language, texts] of Object.entries(TEXTS)) {
    assert.deepEqual(Object.keys(texts), keys, language);
    for (const key of keys) assert.deepEqual(names(texts[key]), names(TEXTS.ru[key]), `${language}: ${key}`);
  }
  const used = new Set();
  for (const folder of ['../src/', '../ui/']) {
    for (const name of await readdir(new URL(folder, import.meta.url))) {
      if (name === 'texts.js') continue;
      const source = await readFile(new URL(folder + name, import.meta.url), 'utf8');
      assert.doesNotMatch(source, /[а-яёіїєґ]/i, name);
      for (const [, key] of source.matchAll(/data-(?:text|label|tip|hint)="(\w+)"/g)) used.add(key);
      for (const [call] of source.matchAll(/say\([^)]*/g)) for (const [, key] of call.matchAll(/'(\w+)'/g)) used.add(key);
    }
  }
  assert.deepEqual([...used].filter(key => key !== 'language').sort(), [...keys].sort());
});

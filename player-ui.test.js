import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';

const read = path => readFile(path, 'utf8');
const miniAppScripts = [
  'public/js/main.js', 'public/js/player-queue.js', 'public/js/media-keys.js',
  'public/js/keyboard.js', 'public/js/gestures.js', 'public/js/telegram-bridge.js', 'public/js/theme-boot.js', 'public/js/format.js', 'public/js/api.js', 'public/js/vibe-view.js', 'public/js/vibe-light.js', 'public/js/track-colours.js', 'public/js/turns.js', 'public/js/play-line.js', 'public/js/remote.js',
];

test('Mini App has the desktop layout: sidebar, main view, queue pane and sticky player bar', async () => {
  const html = await read('public/index.html');
  for (const nav of ['home', 'vibe', 'search', 'playlists', 'favorites', 'recent']) {
    assert.match(html, new RegExp(`data-nav="${nav}"`), `sidebar link ${nav}`);
  }
  assert.match(html, /data-action="import"/, 'sidebar import button');
  for (const id of ['sidebar-playlists', 'main-scroll', 'view', 'queue-pane', 'player-bar', 'now-playing', 'play-toggle', 'prev-button', 'next-button', 'shuffle-toggle', 'repeat-toggle', 'seek', 'time-current', 'time-total', 'mute-toggle', 'volume', 'queue-toggle']) {
    assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
  }
  assert.match(html, /<input id="seek"[^>]*type="range"/);
  assert.match(html, /<input id="volume"[^>]*type="range"/);
  assert.doesNotMatch(html, /<iframe|<audio/i, 'audio elements and the fallback player are created by script');
  assert.match(html, /src="\/js\/main\.js\?v=43"/);
});

test('a phone gets a menu within reach of the thumb, a player over the whole screen and sheets from below', async () => {
  const [html, main, view, css, tokens] = await Promise.all(['public/index.html', 'public/js/main.js', 'public/js/vibe-view.js', 'public/css/app.css', 'public/css/tokens.css'].map(read));
  assert.match(html, /<meta name="viewport" content="[^"]*viewport-fit=cover/, 'the page may use the edges and keeps clear of them itself');
  const menu = html.match(/<nav[^>]*id="tabbar"[\s\S]*?<\/nav>/)?.[0] ?? '';
  assert.deepEqual([...menu.matchAll(/data-nav="(\w+)"/g)].map(([, name]) => name), ['home', 'vibe', 'search', 'library']);
  for (const id of ['menu-sheet', 'settings-sheet', 'player-cover', 'player-from']) assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
  // Language and look have no room in the bar at the top, the buttons of a row none beside its title.
  const settings = html.match(/<dialog[^>]*id="settings-sheet"[\s\S]*?<\/dialog>/)?.[0] ?? '';
  for (const value of ['ru', 'uk', 'fr']) assert.match(settings, new RegExp(`data-set-lang="${value}"`));
  for (const value of ['light', 'dark', 'system']) assert.match(settings, new RegExp(`data-theme="${value}"`));
  assert.match(main, /data-action="track-menu"|'track-menu'/);
  assert.match(main, /bindSwipe\(/);
  assert.match(main, /bindReorder\(/);
  assert.match(main, /BackButton/);
  assert.match(view, /panel-head only-phone/);
  // Nothing may depend on a pointer that hovers, and no field may make an iPhone zoom in.
  assert.match(css, /@media \(hover: none\), \(max-width: 760px\)/);
  assert.match(css, /\.field, \.search-form input \{ font-size: 16px; \}/);
  assert.match(css, /@media \(max-width: 760px\), \(max-height: 500px\) and \(hover: none\)/);
  assert.match(css, /@media \(max-height: 500px\) and \(min-width: 560px\) and \(hover: none\)/, 'a phone held sideways');
  assert.match(tokens, /--safe-top:.*--tg-content-safe-area-inset-top/);
  assert.match(tokens, /--safe-bottom:.*safe-area-inset-bottom/);
});

test('every element main.js looks up by id exists in the served HTML', async () => {
  const [source, html] = await Promise.all([read('public/js/main.js'), read('public/index.html')]);
  const dynamic = new Set(['search-form', 'search-input', 'search-results', 'modal-submit', 'modal-error', 'playlist-name', 'playlist-url', 'import-preview', 'video-url', 'target-playlist', 'queue-body', 'pc-copy', 'elsewhere']);
  for (const [, id] of source.matchAll(/\$\('#([\w-]+)/g)) {
    if (dynamic.has(id) && !html.includes(`id="${id}"`)) assert.match(source, new RegExp(`id="${id}"`), `#${id} is rendered by main.js`);
    else assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
  }
});

test('every sign that the page shows is drawn in the sprite', async () => {
  const [html, ...sources] = await Promise.all(['public/index.html', ...miniAppScripts].map(read));
  const drawn = new Set([...html.matchAll(/<symbol id="icon-([\w-]+)"/g)].map(([, name]) => name));
  const shown = [html, ...sources].flatMap(text => [...text.matchAll(/#icon-([\w-]+)"|icon\('([\w-]+)'\)/g)]).map(([, used, called]) => used ?? called);
  assert.ok(shown.length >= 12);
  for (const name of [...shown, 'repeat-one', 'volume-low', 'muted']) assert.ok(drawn.has(name), `no sign ${name}`);
});

test('mobile background playback hacks are gone from the Mini App', async () => {
  const sources = await Promise.all(miniAppScripts.map(read));
  const joined = sources.join('\n');
  for (const pattern of [/wakeLock/i, /audioSession/, /visibilitychange/, /"deactivated"|'deactivated'/, /isActive === false/, /YT\.Player|loadVideoById|youtube\.com\/iframe_api/, /serviceWorker\.register/, /loop\s*=\s*true/]) {
    assert.doesNotMatch(joined, pattern, `unexpected ${pattern}`);
  }
  for (const removed of ['public/web.html', 'public/js/web-player.js', 'public/manifest.webmanifest']) {
    await assert.rejects(read(removed), `${removed} should be gone with the phone PWA`);
  }
});

test('Telegram Mini App is expanded and keyboard shortcuts are bound', async () => {
  const [source, bridge] = await Promise.all([read('public/js/main.js'), read('public/js/telegram-bridge.js')]);
  assert.match(bridge, /webApp\.expand/);
  assert.match(bridge, /webApp\.ready/);
  assert.match(bridge, /viewportChanged/);
  assert.match(bridge, /--app-height/);
  assert.match(source, /initializeTelegramWebApp\(telegram\)/);
  assert.match(source, /bindPlaybackShortcuts\(document/);
  assert.match(source, /new YouTubePlayer\(\)/);
  assert.doesNotMatch(source, /audio-stream|AudioEngine|stream-resolver/, 'the Mini App no longer uses the server audio stream');
});

test('DOM listeners are registered once with an AbortSignal and torn down on unmount', async () => {
  const source = await read('public/js/main.js');
  const chunks = source.split('addEventListener(').slice(1);
  assert.ok(chunks.length >= 10);
  for (const chunk of chunks) {
    const call = chunk.slice(0, chunk.indexOf('\n}') === -1 ? 400 : Math.min(chunk.length, 1200));
    assert.match(call, /\{ (signal|once: true)/, `listener without signal: ${chunk.slice(0, 60)}`);
  }
  assert.match(source, /export function unmount\(\)/);
  assert.match(source, /domController\.abort\(\)/);
  assert.match(source, /engine\.destroy\(\)/);
});

test('desktop CSS uses a grid shell with responsive breakpoints', async () => {
  const [css, tokens] = await Promise.all([read('public/css/app.css'), read('public/css/tokens.css')]);
  assert.match(css, /\.app\s*\{[^}]*display:\s*grid/s);
  assert.match(css, /grid-template-areas:\s*"sidebar main queue"\s*"player player player"/);
  assert.match(css, /@media \(max-width: 1280px\)/);
  assert.match(css, /@media \(max-width: 900px\)/);
  assert.match(css, /var\(--app-height/);
  assert.match(tokens, /:root\[data-theme="light"\]/);
  assert.doesNotMatch(tokens, /--tg-theme-/);
});

test('every text comes from the translations, so that the app speaks one language at a time', async () => {
  const withoutComments = source => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  // Lists of words to look for in titles are no texts.
  const scripts = [...miniAppScripts.filter(path => !path.endsWith('track-colours.js')), 'public/js/serverless-api.js', 'public/js/tv-link.js', ...(await readdir('tv/src')).filter(name => name.endsWith('.js')).map(name => `tv/src/${name}`)];
  const server = ['bot', 'chat-menu', 'endpoint', 'errors', 'library', 'my-vibe', 'notifications', 'playlists', 'seeds', 'sync', 'users'].map(name => `tgcloud/lib/${name}.js`);
  const endpoints = (await readdir('tgcloud/endpoints')).map(name => `tgcloud/endpoints/${name}`);
  for (const path of [...scripts, ...server, ...endpoints]) assert.deepEqual(withoutComments(await read(path)).match(/.*[а-яёіїєґ]{2}.*/gi) ?? [], [], path);
  // main.js names these three by what they do at the moment.
  const labels = [...(await read('public/index.html')).matchAll(/<\w+ [^>]*aria-label="([^"]+)"[^>]*>/g)].filter(([tag]) => !/data-i18n-aria|id="(play|repeat|mute)-toggle"/.test(tag));
  assert.deepEqual([...new Set(labels.map(([, label]) => label))], ['Luna']);
});

test('the app tells the server its language, and a change of it is seen at once', async () => {
  const main = await read('public/js/main.js');
  assert.match(main, /\/api\/me\?language=/);
  assert.match(main, /addEventListener\('luna:lang'/);
  assert.doesNotMatch(main, /toLocaleString\(\)/, 'dates follow the language of the app, not of the device');
});

test('translations cover the same keys in every language', async () => {
  const source = await read('public/i18n.js');
  const globals = { window: {}, localStorage: { getItem: () => null }, document: { readyState: 'loading', addEventListener() {} }, CustomEvent: class {} };
  new Function(...Object.keys(globals), source)(...Object.values(globals));
  const { STRINGS } = globals.window.LunaI18n;
  const keys = Object.keys(STRINGS.ru).sort();
  assert.deepEqual(Object.keys(STRINGS.uk).sort(), keys);
  assert.deepEqual(Object.keys(STRINGS.fr).sort(), keys);
  const main = await read('public/js/main.js');
  for (const [, key] of main.matchAll(/tr\('([\w]+)'/g)) assert.ok(keys.includes(key), `missing translation ${key}`);
});

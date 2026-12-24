// Drives the real app against the local dev server (npm run tg:dev):
//   npm i --no-save playwright-core && node desktop/test/smoke.mjs [folder for screenshots]
// Signing in, playback state, the mini-player and its commands. On Windows it
// also checks the strip on the real taskbar. YouTube is a stub unless REAL_YOUTUBE=1.
// LUNA_EXE: test an installed Luna.exe instead of the sources.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEXTS } from '../ui/texts.js';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.PLAYWRIGHT ?? 'playwright-core');
const root = fileURLToPath(new URL('../../', import.meta.url));
const shots = resolve(process.argv[2] ?? join(tmpdir(), 'luna-smoke'));
await mkdir(shots, { recursive: true });
const wait = ms => new Promise(done => { setTimeout(done, ms); });
async function until(check, what, timeout = 15_000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await wait(100);
  }
}

const origin = 'http://127.0.0.1:8791';
const data = await mkdtemp(join(tmpdir(), 'luna-data-'));
const server = spawn(process.execPath, [join(root, 'scripts/dev-tgcloud.mjs')], { cwd: root, env: { ...process.env, PORT: '8791' }, stdio: 'inherit' });
let app;
try {
  await until(() => fetch(`${origin}/api/health`).then(r => r.ok, () => false), 'dev server');
  const { ELECTRON_RUN_AS_NODE: _ignored, ...env } = process.env;
  app = await _electron.launch({
    executablePath: process.env.LUNA_EXE ?? require('electron'),
    args: [...(process.env.LUNA_EXE ? [] : [join(root, 'desktop')]), `--user-data-dir=${data}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
    env: { ...env, LUNA_ORIGIN: origin },
  });
  await app.context().addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => window.lunaDesktop?.onShown(value => { window.windowShown = value; }));
  });
  if (!process.env.REAL_YOUTUBE) {
    await app.context().addInitScript(() => {
      window.YT = {
        Player: class {
          constructor(_host, { events }) { this.events = events; this.at = 0; this.state = -1; setInterval(() => { if (this.state === 1) this.at += 0.25; }, 250); setTimeout(() => events.onReady(), 0); }
          change(state) { this.state = state; this.events.onStateChange({ data: state }); }
          loadVideoById() { this.at = 0; setTimeout(() => this.change(1), 50); }
          cueVideoById() {} playVideo() { this.change(1); } pauseVideo() { this.change(2); } stopVideo() {} destroy() {}
          seekTo(value) { this.at = value; } getCurrentTime() { return this.at; } getDuration() { return 212; }
          setVolume(value) { window.stubVolume = value; } mute() {} unMute() {}
        },
      };
    });
  }
  const windowOf = name => until(() => app.windows().find(page => page.url().includes(name)), `window ${name}`);

  // Signing in.
  const connect = await windowOf('connect.html');
  await connect.waitForLoadState();
  await app.evaluate(({ shell }) => { shell.openExternal = async url => { globalThis.opened = url; }; });
  await connect.screenshot({ path: join(shots, 'connect.png') });
  assert.equal(await connect.textContent('#start'), TEXTS.ru.connectStart);
  await connect.click('#start');
  const opened = await until(() => app.evaluate(() => globalThis.opened), 'Telegram link');
  const signed = hash => new URLSearchParams({ user: JSON.stringify({ id: 1 }), auth_date: String(Math.floor(Date.now() / 1_000)), hash }).toString();
  /** What the Mini App does with the link that Luna opened. */
  async function answer(url, data) {
    const [, port, key, device] = /^tg:\/\/resolve\?domain=\w+&startapp=pc_(\d+)_([\da-f]{32})_([\w-]{22})$/.exec(url.replace(/^https:\/\/t\.me\/(\w+)\?/, 'tg://resolve?domain=$1&'));
    assert.equal((await fetch(`http://127.0.0.1:${port}/connect`, { method: 'POST', body: `${key}.${Buffer.from(data).toString('base64url')}` })).status, 204);
    return device;
  }
  const initData = signed('first');
  const header = data => `TMA ${Buffer.from(data).toString('base64')}`;
  const device = await answer(opened, initData);

  // The library opens, signed in with the same header as in Telegram.
  const page = await windowOf(origin);
  const authorized = page.waitForRequest(request => request.url().includes('/api/') && request.method() === 'POST');
  assert.equal((await authorized).headers().authorization, header(initData));
  await page.waitForSelector('#connection-banner[hidden]', { state: 'attached' });

  // Play is pressed in the mini-player while nothing is queued: My Vibe starts.
  const strip = await windowOf('mini.html');
  const panel = await windowOf('panel.html');
  await page.evaluate(() => window.Luna.engine.on('error', ({ trackId, code }) => console.log(`YouTube error ${code} for ${trackId}`)));
  page.on('console', message => { if (/YouTube|youtube|CSP|Refused/.test(message.text())) console.log('Page:', message.text().slice(0, 300)); });
  await strip.evaluate(() => document.getElementById('toggle').click());
  await until(() => strip.evaluate(() => document.getElementById('root').classList.contains('is-playing')), 'playback', 40_000);
  const title = () => strip.evaluate(() => document.getElementById('title').textContent);
  const first = await title();
  console.log('Playing:', first);
  await until(() => panel.evaluate(() => Number(document.getElementById('seek').value) > 0), 'progress in the panel');
  await panel.evaluate(() => document.querySelector('[data-command="next"]').click());
  await until(async () => await title() !== first, 'the next track');
  await panel.evaluate(() => document.querySelector('[data-command="favorite"]').click());
  await until(() => panel.evaluate(() => document.getElementById('root').classList.contains('is-favorite')), 'favourite');
  await panel.evaluate(() => { const volume = document.getElementById('volume'); volume.value = '35'; volume.dispatchEvent(new Event('input')); });
  await until(() => page.evaluate(() => document.getElementById('volume').value === '35'), 'volume');
  await page.screenshot({ path: join(shots, 'main.png') });

  // A day later Telegram's server refuses the old data. Luna gets new data from Telegram by itself and plays on.
  await page.route('**/api/*', route => (route.request().headers().authorization === header(initData)
    ? route.fulfill({ status: 401, json: { ok: false, description: 'Unauthorized', error_code: 401, error_type: 'UNAUTHORIZED' } })
    : route.continue()));
  await app.evaluate(() => { globalThis.opened = null; });
  const like = () => panel.evaluate(() => document.querySelector('[data-command="favorite"]').click());
  await wait(3_000); // Right after signing in Luna takes a refusal for the answer to an older request.
  await like();
  const again = await until(() => app.evaluate(() => globalThis.opened), 'Telegram opens again');
  assert.ok(!app.windows().some(win => win.url().includes('connect.html')), 'without a window of its own');
  assert.equal(await answer(again, signed('second')), device, 'the page in Telegram can know this computer');
  await page.waitForSelector('#connection-banner[hidden]', { state: 'attached' });
  await until(() => panel.evaluate(() => document.getElementById('root').classList.contains('is-favorite')), 'the library again');
  await like();
  await until(() => panel.evaluate(() => !document.getElementById('root').classList.contains('is-favorite')), 'a change after the new sign-in');
  assert.ok(await strip.evaluate(() => document.getElementById('root').classList.contains('is-playing')), 'plays on');

  // The page hears whether its window can be seen, so that it draws nothing in vain.
  const pageShown = (value, what) => until(() => page.evaluate(expected => window.windowShown === expected, value), what, 5_000);
  await pageShown(true, 'the page hears after loading that its window is open');

  // Everything follows the language chosen in the page, at once and at the next start.
  await app.evaluate(({ Menu }) => { Menu.buildFromTemplate = lines => { globalThis.menuLabels = lines.map(({ label }) => label); return { popup() {} }; }; });
  for (const language of ['fr', 'uk', 'ru']) {
    const texts = TEXTS[language];
    await page.click(`[data-set-lang="${language}"]`);
    await until(() => strip.evaluate(label => document.getElementById('toggle').getAttribute('aria-label') === label, texts.pause), `the strip in ${language}`);
    await until(() => panel.evaluate(tip => document.getElementById('open').title === tip, texts.open), `the panel in ${language}`);
    await strip.evaluate(() => window.mini.menu());
    await until(() => app.evaluate((_electron, label) => globalThis.menuLabels?.includes(label), texts.quit), `the menu in ${language}`);
    assert.equal(JSON.parse(await readFile(join(data, 'luna.json'), 'utf8')).language, language);
  }

  // Closing the window keeps the music and the mini-player.
  const shown = name => app.evaluate(({ BrowserWindow }, part) => {
    const win = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().includes(part));
    return Boolean(win?.isVisible() && win.getBounds().y < 5_000); // The mini-player hides below the screen.
  }, name);
  const bounds = name => app.evaluate(({ BrowserWindow }, part) => BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes(part)).getBounds(), name);
  const mainClose = () => app.evaluate(({ BrowserWindow }, part) => BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes(part)).close(), origin);
  await mainClose();
  await pageShown(false, 'the page hears that its window is closed');
  await wait(1_500);
  assert.equal(await shown(origin), false);
  assert.ok(await strip.evaluate(() => document.getElementById('root').classList.contains('is-playing')), 'plays while hidden');

  if (process.platform === 'win32') {
    const screenshot = name => execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location,[Drawing.Point]::Empty,$b.Size); $i.Save('${join(shots, name)}')`]);
    const mouse = (x, y, click = false) => execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.Cursor]::Position=New-Object Drawing.Point ${Math.round(x)},${Math.round(y)}; ${click ? `Add-Type -Name M -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f,uint x,uint y,uint d,int e);'; Start-Sleep -Milliseconds 150; [W.M]::mouse_event(2,0,0,0,0); Start-Sleep -Milliseconds 250; [W.M]::mouse_event(4,0,0,0,0)` : ''}`]);
    /** A black full-screen window for three seconds. */
    const startGame = () => spawn('powershell', ['-NoProfile', '-Command', "Add-Type -AssemblyName System.Windows.Forms; $f=New-Object Windows.Forms.Form; $f.FormBorderStyle='None'; $f.WindowState='Maximized'; $f.TopMost=$true; $f.BackColor='Black'; $f.Add_Shown({ $f.Activate() }); $t=New-Object Windows.Forms.Timer; $t.Interval=3000; $t.Add_Tick({ $f.Close() }); $t.Start(); [void]$f.ShowDialog()"]);
    await until(() => shown('mini.html'), 'the strip on the taskbar');
    // The accent-coloured cover, read from the screen: a buried window still counts as visible.
    const coverOnScreen = () => {
      const pixel = execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Drawing; $i=New-Object Drawing.Bitmap 1,1; [Drawing.Graphics]::FromImage($i).CopyFromScreen(${mini.x + 20},${mini.y + 22},0,0,$i.Size); $c=$i.GetPixel(0,0); "$($c.R) $($c.G) $($c.B)"`]).toString().trim().split(' ').map(Number);
      return pixel[2] > 150 && pixel[2] - pixel[1] > 60;
    };
    const area = await app.evaluate(({ screen }) => { const { bounds: all, workArea, scaleFactor } = screen.getPrimaryDisplay(); return { all, workArea, scaleFactor }; });
    // Real pixels: the scale is not 1 with a larger "Text size" either.
    const pixels = async name => app.evaluate(({ screen }, rect) => screen.dipToScreenRect(null, rect), await bounds(name));
    const scale = area.scaleFactor;
    const mini = await pixels('mini.html');
    console.log('Screen', JSON.stringify(area), 'strip', JSON.stringify(mini));
    assert.ok(mini.y >= (area.workArea.y + area.workArea.height) * scale - 3, 'inside the taskbar');
    const moves = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().includes('mini.html'));
      let count = 0;
      const { setBounds } = win;
      win.setBounds = (...args) => { count += 1; return setBounds.apply(win, args); };
      await new Promise(done => { setTimeout(done, 1_500); });
      win.setBounds = setBounds;
      return count;
    });
    console.log('Moves of the strip at rest:', moves);
    mouse(400, 300);
    await wait(500);
    screenshot('taskbar.png');
    assert.equal(await shown('panel.html'), false);
    assert.ok(coverOnScreen(), 'the strip is drawn on the taskbar');
    mouse(mini.x + 20, mini.y + 20);
    await until(() => shown('panel.html'), 'the panel on hover');
    await wait(400);
    screenshot('hover.png');
    // Across the gap into the panel, then a real click on Next.
    const large = await pixels('panel.html');
    const target = await panel.evaluate(() => { const r = document.querySelector('[data-command="next"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }).then(({ x, y }) => ({ x: x * scale, y: y * scale }));
    const before = await title();
    mouse(large.x + target.x, large.y + target.y);
    await wait(600);
    assert.ok(await shown('panel.html'), 'stays open under the pointer');
    mouse(large.x + target.x, large.y + target.y, true);
    await until(async () => await title() !== before, 'a real click on Next');
    // Real clicks on the strip itself: next, then pause and play.
    const onStrip = async selector => {
      const { x, y } = await strip.evaluate(part => { const r = document.querySelector(part).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, selector);
      return [mini.x + x * scale, mini.y + y * scale];
    };
    const third = await title();
    mouse(...await onStrip('[data-command="next"]'), true);
    await until(async () => await title() !== third, 'a real click on Next on the strip');
    const isPlaying = () => strip.evaluate(() => document.getElementById('root').classList.contains('is-playing'));
    await until(isPlaying, 'playing after Next');
    mouse(...await onStrip('#toggle'), true);
    await until(async () => !await isPlaying(), 'a real click on Pause on the strip');
    mouse(...await onStrip('#toggle'), true);
    await until(isPlaying, 'a real click on Play on the strip');
    // A game covers the screen, the strip hides and comes back: it must still feel the mouse.
    // (Playwright's debugger hides some of these bugs: see mouse.mjs.)
    for (const round of [1, 2]) {
      mouse(400, 300);
      await until(async () => !(await shown('panel.html')), 'the panel closes before the game');
      const game = startGame();
      await until(async () => !(await shown('mini.html')), `the strip hides under a game (${round})`);
      await new Promise(done => { game.on('exit', done); });
      await until(() => shown('mini.html'), `the strip returns after a game (${round})`);
      await wait(500);
      mouse(mini.x + 20, mini.y + 20);
      await until(() => shown('panel.html'), `the panel on hover after a game (${round})`, 5_000);
      const track = await title();
      mouse(...await onStrip('[data-command="next"]'), true);
      await until(async () => await title() !== track, `a real click on Next on the strip after a game (${round})`, 5_000);
      const inPanel = await title();
      mouse(large.x + target.x, large.y + target.y, true);
      await until(async () => await title() !== inPanel, `a real click on Next in the reopened panel (${round})`, 5_000);
      await until(isPlaying, 'playing after the game');
      console.log('The mini-player works after a game, round', round);
    }
    // The same with the main window minimized instead of closed to the tray.
    const minimize = on => app.evaluate(({ BrowserWindow }, [part, value]) => {
      const win = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().includes(part));
      if (value) win.minimize(); else win.hide();
    }, [origin, on]);
    await minimize(true);
    await wait(800);
    const fourth = await title();
    mouse(...await onStrip('[data-command="next"]'), true);
    await until(async () => await title() !== fourth, 'a real click on Next while the main window is minimized');
    await minimize(false);
    // The page also hears about a minimized window and about a game that covers it.
    const main = method => app.evaluate(({ BrowserWindow }, [part, name]) => { BrowserWindow.getAllWindows().find(item => item.webContents.getURL().includes(part))[name](); }, [origin, method]);
    await main('restore');
    await main('show');
    await pageShown(true, 'the page hears that its window is open again');
    await main('minimize');
    await pageShown(false, 'the page hears that its window is minimized');
    await main('restore');
    await pageShown(true, 'the page hears that its window is restored');
    const cover = startGame();
    await pageShown(false, 'the page hears that a game covers its window');
    await new Promise(done => { cover.on('exit', done); });
    await pageShown(true, 'the page hears that the game is over');
    await main('hide');
    // Windows draws the taskbar over every window while Start or Search is open; the strip must return afterwards.
    mouse(mini.x + mini.width + 120, mini.y - 200);
    execFileSync('powershell', ['-NoProfile', '-Command', "(New-Object -ComObject WScript.Shell).SendKeys('^{ESC}')"]);
    await wait(1_500);
    screenshot('start-open.png');
    execFileSync('powershell', ['-NoProfile', '-Command', "(New-Object -ComObject WScript.Shell).SendKeys('{ESC}')"]);
    await until(async () => !(await shown('panel.html')), 'the panel closes');
    await until(coverOnScreen, 'the strip after Start closes');
    // A click on the taskbar itself (the clock) raises it over other windows.
    mouse(area.all.width * scale - 60, mini.y + 20, true);
    await wait(1_000);
    screenshot('after-taskbar-click.png');
    mouse(area.all.width * scale - 60, mini.y + 20, true);
    await until(coverOnScreen, 'the strip after a click on the taskbar');
    assert.ok(moves <= 1, 'the strip stays where it is');
  }
  console.log(`OK, screenshots in ${shots}`);
} catch (error) {
  for (const [index, window] of (app?.windows() ?? []).entries()) {
    console.log(`Window ${index}: ${window.url()}`);
    for (const frame of window.frames().slice(1)) console.log('Frame says:', (await frame.evaluate(() => document.body.innerText).catch(() => '')).slice(0, 300));
    await window.screenshot({ path: join(shots, `failure-${index}.png`), timeout: 5_000 }).catch(() => {});
  }
  throw error;
} finally {
  await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {});
  server.kill();
}

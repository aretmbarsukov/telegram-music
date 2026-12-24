// The app under a remote control, on an Android TV that `adb` can see (an
// emulator in GitHub Actions, .github/workflows/tv.yml):
//   node tv/android/test.mjs luna-tv-test.apk shots
// The APK has to be built with LUNA_ORIGIN=http://127.0.0.1:8787.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const [apk, shots = 'shots'] = process.argv.slice(2);
const APP = 'ai.tgcloud.luna.tv';
mkdirSync(shots, { recursive: true });
const adb = (...args) => execFileSync('adb', args, { maxBuffer: 64 * 1024 * 1024 });
const shell = (...args) => adb('shell', ...args).toString().trim();
const key = async (name, times = 1) => { for (let i = 0; i < times; i++) { shell('input', 'keyevent', `KEYCODE_${name}`); await sleep(250); } };
const shot = name => writeFileSync(join(shots, `${name}.png`), adb('exec-out', 'screencap', '-p'));
const until = async (what, check, seconds = 20) => {
  const stop = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < stop) {
    try { last = await check(); if (last) return last; } catch (error) { last = error.message; }
    await sleep(300);
  }
  throw new Error(`Waited in vain: ${what} (${last})`);
};

const server = spawn(process.execPath, ['scripts/dev-tgcloud.mjs'], { env: { ...process.env, PORT: '8787' }, stdio: 'inherit' });
const call = async (name, input) => {
  const { ok, result, description } = await (await fetch(`http://127.0.0.1:8787/api/${name}`, { method: 'POST', body: JSON.stringify(input) })).json();
  if (!ok) throw new Error(`${name}: ${description}`);
  return result;
};

let socket;
/** A command of the DevTools protocol for the page of the app. */
async function devtools(method, params = {}) {
  if (socket?.readyState !== WebSocket.OPEN) {
    const pid = shell('pidof', APP);
    adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
    const target = (await (await fetch('http://127.0.0.1:9333/json')).json()).find(({ type, url }) => type === 'page' && url.includes('tv.html'));
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('No debugger')); });
  }
  const id = Math.floor(Math.random() * 1e9);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The page does not answer')), 5000);
    const listen = ({ data }) => {
      const message = JSON.parse(data);
      if (message.id !== id) return;
      clearTimeout(timer);
      socket.removeEventListener('message', listen);
      if (message.result?.exceptionDetails) reject(new Error(message.result.exceptionDetails.exception?.description));
      else resolve(message.result);
    };
    socket.addEventListener('message', listen);
    socket.send(JSON.stringify({ id, method, params }));
  });
}
const page = async expression => (await devtools('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;

/** Stands in for YouTube's player: every video "plays" for three minutes. */
const FAKE_YOUTUBE = `(() => {
  if (window !== top) return;
  class Player {
    constructor(host, { events }) { host.replaceWith(document.createElement('iframe')); this.events = events; this.time = 0; setInterval(() => { if (this.state === 1) this.time += .25; }, 250); setTimeout(() => events.onReady({ target: this }), 50); }
    set(state) { this.state = state; this.events.onStateChange({ data: state }); }
    loadVideoById() { this.time = 0; this.set(3); setTimeout(() => this.set(1), 100); }
    cueVideoById() { this.time = 0; this.set(5); }
    playVideo() { this.set(1); }
    pauseVideo() { if (this.state === 1 || this.state === 3) this.set(2); }
    seekTo(time) { this.time = time; }
    getCurrentTime() { return this.time; }
    getDuration() { return 180; }
    stopVideo() {} setVolume() {} mute() {} unMute() {} destroy() {}
  }
  window.YT = { Player };
})()`;
const focused = () => page('(e => (e.getAttribute("aria-label") || e.textContent || e.placeholder || "").trim() + " " + location.hash)(document.activeElement)');
const inFront = () => new RegExp(`(mResumedActivity|topResumedActivity).*${APP}`).test(shell('dumpsys', 'activity', 'activities'));
const keepsScreenOn = () => /KEEP_SCREEN_ON/.test(shell('dumpsys', 'window', 'windows').split(/Window #\d+/).find(part => part.includes(`${APP}/`)) ?? '');
const launch = () => shell('am', 'start', '-W', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LEANBACK_LAUNCHER', '-n', `${APP}/.MainActivity`);

try {
  await until('the server', () => call('getMe', {}));
  const playlist = await call('createPlaylist', { name: 'Вечірній вайб' });
  // Real videos, in case YouTube plays to this machine.
  for (const [videoId, title, channel] of [['M7lc1UVf-VE', 'YouTube Developers Live', 'Google for Developers'], ['aqz-KE-bpKQ', 'Big Buck Bunny', 'Blender'], ['eRsGyueVLvQ', 'Sintel', 'Blender'], ['R6MlUcmOul8', 'Tears of Steel', 'Blender']]) {
    await call('addTrack', { playlistId: playlist.id, videoId, title, channel });
  }

  adb('install', '-r', apk);
  // Without the server first: the message with its button.
  launch();
  await until('the app in front', inFront);
  await sleep(6000);
  shot('1-no-connection');
  adb('reverse', 'tcp:8787', 'tcp:8787');
  await key('DPAD_CENTER');
  await until('the player', () => page('Boolean(document.querySelector(".quick-tile"))'), 60);
  console.log('WebView', await page('navigator.userAgent.match(/Chrome.[\\d.]+/)[0]'), await page('[innerWidth, innerHeight, devicePixelRatio].join()'));
  await until('something in focus', () => page('document.activeElement !== document.body && document.hasFocus()'));
  assert.ok(Math.abs(await page('visualViewport.width - innerWidth')) < 2 && await page('visualViewport.scale') === 1, 'the whole page is on the screen');
  shot('2-home');

  // Arrows and OK: the sidebar, then the search.
  await key('DPAD_LEFT', 3);
  await until('the sidebar', () => page('Boolean(document.activeElement.closest(".sidebar"))'));
  await page('document.querySelector(".sidebar [data-nav=search]").focus()');
  await key('DPAD_CENTER');
  await until('the search', () => page('location.hash.startsWith("#/search")'));
  await until('the field in focus', () => page('document.activeElement.tagName === "INPUT"'));
  const keyboard = () => /mInputShown=true/.test(shell('dumpsys', 'input_method'));
  assert.equal(keyboard(), false, 'the keyboard waits for OK');
  await key('DPAD_CENTER');
  const shown = await until('the keyboard', keyboard, 10).catch(error => { console.log(error.message); return false; });
  shot('3-search');
  shell('input', 'text', 'neon');
  await until('the typed word', () => page('document.querySelector("#main input, main input").value === "neon"'));
  if (shown) {
    await key('BACK');
    await until('no keyboard', () => !keyboard());
    assert.match(await page('location.hash'), /search/, 'Back closed only the keyboard');
  }

  // A playlist, a track, the media keys.
  await key('BACK');
  await page('document.querySelector("#sidebar-playlists a").focus()');
  await key('DPAD_CENTER');
  await until('the playlist', () => page('document.querySelectorAll(".track-row").length === 4'));
  await key('DPAD_RIGHT');
  await page('document.querySelector(".track-row .row-play").focus()');
  await key('DPAD_CENTER');
  await until('the track in the bar', () => page('document.querySelector(".player-bar").textContent.includes("YouTube Developers Live")'));
  const playing = () => page('document.documentElement.classList.contains("is-playing")');
  // YouTube may refuse a computer in a data centre. Then a stand-in plays, for the sake of the keys.
  const plays = await until('YouTube to play', playing, 25).catch(() => false);
  console.log(plays ? 'YouTube plays' : 'YouTube does not play here');
  if (!plays) {
    await devtools('Page.enable');
    await devtools('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_YOUTUBE });
    await devtools('Page.reload');
    await sleep(3000);
    await until('the playlist again', () => page('document.querySelectorAll(".track-row").length === 4'));
    await page('document.querySelector(".track-row .row-play").focus()');
    await key('DPAD_CENTER');
    await until('the stand-in to play', playing);
  }
  shot('4-playlist');
  const title = name => page(`document.querySelector(".player-bar").textContent.includes(${JSON.stringify(name)})`);
  await until('the first track', () => title('YouTube Developers Live'));
  await until('a screen that stays on', keepsScreenOn);
  await key('MEDIA_PLAY_PAUSE');
  await until('a pause', async () => !await playing());
  await key('MEDIA_PLAY_PAUSE');
  await until('music again', playing);
  await key('MEDIA_NEXT');
  await until('the next track', () => title('Big Buck Bunny'));
  await sleep(4000);
  shot('5-next');

  // Away and back: silence, the same place.
  const place = await page('location.hash');
  await key('HOME');
  await until('the launcher', () => !inFront());
  await sleep(1500);
  launch();
  await until('the app again', inFront);
  await until('the page again', async () => await page('location.hash') === place);
  assert.equal(await playing(), false, 'the music stopped with the picture');

  // Back leads home, asks, and OK closes.
  for (let i = 0; i < 6 && !await page('Boolean(document.querySelector("dialog[open]"))'); i++) await key('BACK');
  shot('6-exit');
  console.log('In the exit dialog:', await focused());
  await key('DPAD_CENTER');
  await until('the end', () => !inFront());
  console.log('All of it works');
} catch (error) {
  shot('failed');
  console.log('In focus:', await focused().catch(() => 'no page'));
  throw error;
} finally {
  server.kill();
  socket?.close();
}

// Windows only: node desktop/test/mouse.mjs <folder for screenshots> [Luna.exe]
// The mini-player under a real mouse, with no debugger attached. smoke.mjs
// drives the app through Playwright, and a debugged page counts as focused and
// visible, which hides bugs in how windows get the mouse.
// Nobody is signed in here, so every click must bring up the sign-in window.
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(join(root, 'package.json'));
const koffi = require('koffi');
const shots = resolve(process.argv[2] ?? join(tmpdir(), 'luna-mouse'));
await mkdir(shots, { recursive: true });

const user32 = koffi.load('user32.dll');
koffi.struct('RECT', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' });
const FindWindowEx = user32.func('intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, const char16_t *cls, const char16_t *title)');
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(intptr_t hwnd, _Out_ RECT *rect)');
const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ uint32_t *pid)');
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(intptr_t hwnd)');
const PostMessage = user32.func('bool __stdcall PostMessageW(intptr_t hwnd, uint32_t msg, uintptr_t w, intptr_t l)');
const SetCursorPos = user32.func('bool __stdcall SetCursorPos(int x, int y)');
koffi.struct('POINT', { x: 'int32_t', y: 'int32_t' });
const GetCursorPos = user32.func('bool __stdcall GetCursorPos(_Out_ POINT *point)');
const WindowFromPoint = user32.func('intptr_t __stdcall WindowFromPoint(POINT point)');
const GetForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()');
const GetClassName = user32.func('int __stdcall GetClassNameW(intptr_t hwnd, _Out_ uint16_t *name, int size)');
const mouseEvent = user32.func('void __stdcall mouse_event(uint32_t flags, uint32_t x, uint32_t y, uint32_t data, uintptr_t extra)');

const wait = ms => new Promise(done => { setTimeout(done, ms); });
async function until(check, timeout = 4_000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = check();
    if (value || Date.now() > end) return value;
    await wait(50);
  }
}

let at = { x: 400, y: 300 };
async function move(x, y) {
  const from = at;
  for (let step = 1; step <= 25; step++) {
    SetCursorPos(Math.round(from.x + (x - from.x) * step / 25), Math.round(from.y + (y - from.y) * step / 25));
    await wait(10);
  }
  at = { x, y };
}
async function click(x, y) {
  await move(x, y);
  await wait(150);
  mouseEvent(2, 0, 0, 0, 0);
  await wait(110);
  mouseEvent(4, 0, 0, 0, 0);
}
const screenshot = name => execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location,[Drawing.Point]::Empty,$b.Size); $i.Save('${join(shots, name)}')`]);

const exe = process.argv[3];
const { ELECTRON_RUN_AS_NODE: _ignored, ...env } = process.env;
const luna = spawn(exe ?? require('electron'), [...(exe ? [] : [root]), `--user-data-dir=${await mkdtemp(join(tmpdir(), 'luna-mouse-'))}`], { env, stdio: 'inherit' });

function windows() {
  const found = [];
  for (let hwnd = 0; (hwnd = FindWindowEx(0, hwnd, 'Chrome_WidgetWin_1', null));) {
    const pid = [0];
    GetWindowThreadProcessId(hwnd, pid);
    if (pid[0] !== luna.pid || !IsWindowVisible(hwnd)) continue;
    const rect = {};
    GetWindowRect(hwnd, rect);
    if (rect.left < -10_000) continue; // Moved away.
    found.push({ hwnd, x: rect.left, y: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top });
  }
  return found;
}
const strip = () => windows().find(win => win.height > 20 && win.height < 70);
const panel = () => windows().find(win => win.height > 180 && win.height < 300);
const signIn = () => windows().find(win => win.height > 400);
async function closeSignIn() {
  const open = signIn();
  if (open) PostMessage(open.hwnd, 0x10, 0, 0);
  return until(() => !signIn());
}

const describe = hwnd => {
  if (!hwnd) return 'nothing';
  const name = Buffer.alloc(512);
  const length = GetClassName(hwnd, name, 256);
  const pid = [0];
  GetWindowThreadProcessId(hwnd, pid);
  return `${name.toString('utf16le', 0, length * 2)}${pid[0] === luna.pid ? ' (Luna)' : ''}`;
};
function mouseReport() {
  const point = {};
  GetCursorPos(point);
  console.log(`       cursor ${point.x},${point.y} over ${describe(WindowFromPoint(point))}; in front: ${describe(GetForegroundWindow())}`);
}

let failed = 0;
function report(what, ok) {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok    ' : 'FAILED'} ${what}`);
}

async function round(name) {
  const where = await until(strip, 15_000);
  if (!where) return report(`${name}: the strip is on the taskbar`, false);
  console.log(`${name}: strip ${where.x},${where.y} ${where.width}x${where.height}`);
  await closeSignIn();
  await move(400, 300);
  await until(() => !panel());
  await move(where.x + 20, where.y + where.height / 2);
  const start = Date.now();
  const large = await until(panel, 8_000);
  if (!large || Date.now() - start > 1_000) mouseReport();
  report(`${name}: hover opens the large player (${Date.now() - start} ms)`, Boolean(large));
  await wait(1_200);
  report(`${name}: it stays open under the mouse`, Boolean(panel()));
  screenshot(`${name.replaceAll(' ', '-')}.png`);
  if (process.env.LUNA_SHOW && name === 'first') { // TEMPORARY: the picture through the log.
    const text = execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Drawing; $i=[Drawing.Image]::FromFile('${join(shots, `${name}.png`)}'); $s=New-Object Drawing.Bitmap $i,800,([int](800*$i.Height/$i.Width)); $m=New-Object IO.MemoryStream; $s.Save($m,[Drawing.Imaging.ImageFormat]::Jpeg); [Convert]::ToBase64String($m.ToArray())`], { maxBuffer: 1e8 }).toString().trim();
    for (let from = 0; from < text.length; from += 4_000) console.log(`IMG:${text.slice(from, from + 4_000)}`);
  }
  // The middle button of the strip: play.
  await click(where.x + where.width - 54, where.y + where.height / 2);
  report(`${name}: a click on the strip works`, Boolean(await until(signIn)));
  await closeSignIn();
  if (!large) return;
  await move(where.x + 20, where.y + where.height / 2);
  await until(panel);
  await click(large.x + 60, large.y + 60);
  report(`${name}: a click in the large player works`, Boolean(await until(signIn)));
  await closeSignIn();
}

const cover = seconds => new Promise(done => {
  const game = spawn('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms; $f=New-Object Windows.Forms.Form; $f.FormBorderStyle='None'; $f.WindowState='Maximized'; $f.TopMost=$true; $f.BackColor='Black'; $f.Add_Shown({ $f.Activate() }); $t=New-Object Windows.Forms.Timer; $t.Interval=${seconds * 1_000}; $t.Add_Tick({ $f.Close() }); $t.Start(); [void]$f.ShowDialog()`]);
  let hidden = false;
  const watch = setInterval(() => { hidden ||= !strip(); }, 100);
  game.on('exit', () => { clearInterval(watch); done(hidden); });
});

try {
  await until(signIn, 15_000);
  await round('first');
  await round('second');
  await move(400, 300);
  report('the strip hides under a full-screen window', await cover(3));
  await round('after a game');
  const where = strip();
  if (where) await move(where.x + 20, where.y + where.height / 2);
  await until(panel);
  await cover(8); // The mouse stays on the strip and the large player is open.
  await round('after a longer game');
} finally {
  luna.kill();
}
console.log(failed ? `${failed} checks failed` : 'OK');
process.exitCode = failed ? 1 : 0;

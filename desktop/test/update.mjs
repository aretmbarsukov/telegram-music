// Installs a build silently and lets it update itself to a newer one from a
// local server. Windows only; for CI, because it really installs Luna.
//   node desktop/test/update.mjs <installer> <folder of the newer build> <newer version>
import { execFileSync, spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';

const [installer, next, version] = process.argv.slice(2);
const wait = ms => new Promise(done => { setTimeout(done, ms); });
const powershell = command => execFileSync('powershell', ['-NoProfile', '-Command', command]).toString().trim();
const folder = join(process.env.LOCALAPPDATA, 'Programs', 'luna-desktop');
const exe = join(folder, 'Luna.exe');
const installed = () => { try { return powershell(`(Get-Item '${exe}').VersionInfo.ProductVersion`); } catch { return ''; } };
const running = () => powershell("@(Get-Process Luna -ErrorAction SilentlyContinue).Count") !== '0';

execFileSync(resolve(installer), ['/S']);
console.log('Installed', installed());
const feed = join(folder, 'resources', 'app-update.yml');
console.log(await readFile(feed, 'utf8'));
if (process.argv.includes('--install-only')) process.exit(0);
await writeFile(feed, 'provider: generic\nurl: http://127.0.0.1:8793\nupdaterCacheDirName: luna-desktop-updater\n');

const asked = [];
const server = createServer(async (request, response) => {
  const name = decodeURIComponent(new URL(request.url, 'http://x').pathname).replace(/[^\w.-]/g, '');
  asked.push(name);
  try {
    const file = join(next, name);
    response.writeHead(200, { 'Content-Length': (await stat(file)).size });
    createReadStream(file).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
}).listen(8793, '127.0.0.1');

spawn(exe, ['--hidden'], { detached: true, stdio: 'ignore' }).unref();
const end = Date.now() + 120_000;
while (!installed().startsWith(version) && Date.now() < end) await wait(1_000);
console.log('Asked for', [...new Set(asked)].join(', '), '| installed now', installed());
if (!installed().startsWith(version)) throw new Error('Luna did not update itself');
const restarted = Date.now() + 30_000;
while (!running() && Date.now() < restarted) await wait(500);
if (!running()) throw new Error('Luna did not start again after the update');
console.log('OK, updated and started again');
powershell('Stop-Process -Name Luna -Force');
server.close();

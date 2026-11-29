import { access, chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const binaryName = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
const target = join(process.cwd(), 'data', 'bin', binaryName);

try {
  await access(target);
  console.log(`yt-dlp is already available at ${target}`);
  process.exit(0);
} catch {
  /* Download below. */
}

const asset = process.platform === 'win32'
  ? 'yt-dlp.exe'
  : process.platform === 'darwin'
    ? 'yt-dlp_macos'
    : process.arch === 'arm64'
      ? 'yt-dlp_linux_aarch64'
      : 'yt-dlp_linux';

console.log(`Downloading ${asset}…`);
const response = await fetch(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`, {
  redirect: 'follow',
  signal: AbortSignal.timeout(180_000),
});
if (!response.ok) throw new Error(`Could not download yt-dlp (HTTP ${response.status})`);
const buffer = Buffer.from(await response.arrayBuffer());
if (buffer.length < 1_000_000) throw new Error('Downloaded yt-dlp binary is incomplete');
await mkdir(join(process.cwd(), 'data', 'bin'), { recursive: true });
await writeFile(target, buffer);
if (process.platform !== 'win32') await chmod(target, 0o755);
console.log(`yt-dlp saved to ${target} (${(buffer.length / 1024 / 1024).toFixed(1)} MiB)`);

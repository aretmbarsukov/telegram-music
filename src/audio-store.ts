import { spawn } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';

const AUDIO_EXTENSIONS = ['.m4a', '.mp3', '.webm', '.opus', '.ogg', '.aac', '.wav'] as const;
const MIME_BY_EXTENSION: Record<string, string> = {
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.webm': 'audio/webm',
  '.opus': 'audio/ogg',
  '.ogg': 'audio/ogg',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
};

export interface LocalAudioFile {
  path: string;
  mimeType: string;
  size: number;
}

export interface DownloadResult {
  videoId: string;
  status: 'downloaded' | 'skipped' | 'failed';
  message?: string;
}

export interface DownloadProgress {
  total: number;
  completed: number;
  failed: number;
  skipped: number;
  current: string | null;
  errors: { videoId: string; message: string }[];
}

export interface DownloadJob extends DownloadProgress {
  id: string;
  playlistId: string;
  userId: string;
  status: 'running' | 'done' | 'failed';
  startedAt: number;
  finishedAt?: number;
}

export interface DownloadJobHandle extends DownloadJob {
  promise: Promise<void>;
}

const jobs = new Map<string, DownloadJobHandle>();
const playlistJobs = new Map<string, string>();
let ensureYtDlpPromise: Promise<string> | null = null;
let downloadQueue: Promise<unknown> = Promise.resolve();

export function audioStorageDir(): string {
  return resolve(process.cwd(), config.AUDIO_STORAGE_DIR?.trim() || 'data/audio');
}

function ytDlpBinaryName(): string {
  if (process.platform === 'win32') return 'yt-dlp.exe';
  return 'yt-dlp';
}

export function ytDlpPath(): string {
  const configured = config.YTDLP_BIN?.trim();
  if (configured) return resolve(process.cwd(), configured);
  const bundled = join(process.cwd(), 'data', 'bin', ytDlpBinaryName());
  if (existsSync(bundled)) return bundled;
  if (process.platform !== 'win32' && existsSync('/usr/local/bin/yt-dlp')) return '/usr/local/bin/yt-dlp';
  return join(process.cwd(), ytDlpBinaryName());
}

export function isYtDlpAvailable(): boolean {
  return existsSync(ytDlpPath());
}

function ytDlpReleaseAsset(): string {
  if (process.platform === 'win32') return 'yt-dlp.exe';
  if (process.platform === 'darwin') return 'yt-dlp_macos';
  if (process.arch === 'arm64') return 'yt-dlp_linux_aarch64';
  return 'yt-dlp_linux';
}

export function ensureYtDlp(): Promise<string> {
  const existing = ytDlpPath();
  if (existsSync(existing)) return Promise.resolve(existing);
  if (!ensureYtDlpPromise) {
    ensureYtDlpPromise = (async () => {
      const asset = ytDlpReleaseAsset();
      const target = join(process.cwd(), 'data', 'bin', ytDlpBinaryName());
      await mkdir(join(process.cwd(), 'data', 'bin'), { recursive: true });
      const response = await fetch(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`, {
        redirect: 'follow',
        signal: AbortSignal.timeout(180_000),
      });
      if (!response.ok) throw new Error(`Could not download yt-dlp (HTTP ${response.status})`);
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length < 1_000_000) throw new Error('Downloaded yt-dlp binary is incomplete');
      await writeFile(target, buffer);
      if (process.platform !== 'win32') await chmod(target, 0o755);
      return target;
    })().finally(() => {
      ensureYtDlpPromise = null;
    });
  }
  return ensureYtDlpPromise;
}

export function findLocalAudio(videoId: string): LocalAudioFile | null {
  if (!/^[\w-]{11}$/.test(videoId)) return null;
  const dir = audioStorageDir();
  for (const extension of AUDIO_EXTENSIONS) {
    const path = join(dir, `${videoId}${extension}`);
    if (!existsSync(path)) continue;
    try {
      const size = statSync(path).size;
      if (size > 0) return { path, mimeType: MIME_BY_EXTENSION[extension] ?? 'audio/mp4', size };
    } catch {
      return null;
    }
  }
  return null;
}

export function isTrackDownloaded(videoId: string): boolean {
  return Boolean(findLocalAudio(videoId));
}

function lastMeaningfulLine(value: string): string {
  return value
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .at(-1) ?? '';
}

interface YtDlpResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function runYtDlp(args: string[], timeoutMs: number): Promise<YtDlpResult> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(ytDlpPath(), args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('yt-dlp timed out'));
    }, timeoutMs);
    child.stdout?.on('data', chunk => { stdout += String(chunk); });
    child.stderr?.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-8000); });
    child.on('error', error => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', code => {
      clearTimeout(timer);
      resolvePromise({ code, stdout, stderr });
    });
  });
}

export async function downloadTrack(videoId: string): Promise<DownloadResult> {
  if (!/^[\w-]{11}$/.test(videoId)) return { videoId, status: 'failed', message: 'Invalid video ID' };
  if (findLocalAudio(videoId)) return { videoId, status: 'skipped' };
  if (!config.YTDLP_ENABLED) return { videoId, status: 'failed', message: 'yt-dlp is disabled' };

  await ensureYtDlp();
  const dir = audioStorageDir();
  await mkdir(dir, { recursive: true });
  const template = join(dir, `${videoId}.%(ext)s`);
  const args = [
    '--no-playlist',
    '--no-warnings',
    '--no-call-home',
    '--max-filesize', `${config.AUDIO_MAX_TRACK_MB}M`,
    '-f', '140/bestaudio[ext=m4a]/bestaudio',
    '-o', template,
    `https://www.youtube.com/watch?v=${videoId}`,
  ];
  const result = await runYtDlp(args, config.AUDIO_DOWNLOAD_TIMEOUT_MS);
  const downloaded = findLocalAudio(videoId);
  if (!downloaded) {
    return {
      videoId,
      status: 'failed',
      message: lastMeaningfulLine(result.stderr) || `yt-dlp exited with code ${result.code ?? 'unknown'}`,
    };
  }
  return { videoId, status: 'downloaded' };
}

export async function resolveYtDlpStream(videoId: string): Promise<{ url: string; mimeType?: string }> {
  if (!/^[\w-]{11}$/.test(videoId)) throw new Error('Invalid video ID');
  await ensureYtDlp();
  const result = await runYtDlp([
    '--no-playlist',
    '--no-warnings',
    '--no-call-home',
    '-f', '140/bestaudio[ext=m4a]/bestaudio',
    '-g',
    `https://www.youtube.com/watch?v=${videoId}`,
  ], 45_000);
  const url = result.stdout
    .split(/\r?\n/)
    .map(line => line.trim())
    .find(line => line.startsWith('http://') || line.startsWith('https://'));
  if (!url) {
    throw new Error(lastMeaningfulLine(result.stderr) || `yt-dlp exited with code ${result.code ?? 'unknown'}`);
  }
  const mimeType = url.includes('mime=audio%2Fmp4') || url.includes('mime=audio/mp4') ? 'audio/mp4' : undefined;
  return mimeType ? { url, mimeType } : { url };
}

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = downloadQueue.then(task, task);
  downloadQueue = run.then(() => undefined, () => undefined);
  return run;
}

export async function downloadPlaylistTracks(
  videoIds: string[],
  onProgress?: (progress: DownloadProgress) => void,
): Promise<DownloadProgress> {
  const unique = [...new Set(videoIds.filter(id => /^[\w-]{11}$/.test(id)))];
  const progress: DownloadProgress = {
    total: unique.length,
    completed: 0,
    failed: 0,
    skipped: 0,
    current: null,
    errors: [],
  };
  onProgress?.({ ...progress, errors: [...progress.errors] });
  for (const videoId of unique) {
    progress.current = videoId;
    onProgress?.({ ...progress, errors: [...progress.errors] });
    try {
      const result = await downloadTrack(videoId);
      if (result.status === 'skipped') progress.skipped++;
      else if (result.status === 'downloaded') progress.completed++;
      else {
        progress.failed++;
        progress.errors.push({ videoId, message: result.message ?? 'Download failed' });
      }
    } catch (error) {
      progress.failed++;
      progress.errors.push({ videoId, message: error instanceof Error ? error.message : String(error) });
    }
    onProgress?.({ ...progress, errors: [...progress.errors] });
  }
  progress.current = null;
  onProgress?.({ ...progress, errors: [...progress.errors] });
  return progress;
}

function cleanupJobs(): void {
  const cutoff = Date.now() - 60 * 60_000;
  for (const [id, job] of jobs) {
    if (job.status !== 'running' && job.startedAt < cutoff) {
      jobs.delete(id);
      if (playlistJobs.get(job.playlistId) === id) playlistJobs.delete(job.playlistId);
    }
  }
}

export function getDownloadJob(jobId: string): DownloadJobHandle | undefined {
  return jobs.get(jobId);
}

export function getPlaylistDownloadJob(playlistId: string): DownloadJobHandle | undefined {
  const jobId = playlistJobs.get(playlistId);
  return jobId ? jobs.get(jobId) : undefined;
}

export function startPlaylistDownload(
  userId: string,
  playlistId: string,
  videoIds: string[],
): DownloadJobHandle {
  cleanupJobs();
  const existing = getPlaylistDownloadJob(playlistId);
  if (existing && existing.status === 'running') return existing;

  const job: DownloadJobHandle = {
    id: randomUUID(),
    playlistId,
    userId,
    total: videoIds.length,
    completed: 0,
    failed: 0,
    skipped: 0,
    current: null,
    errors: [],
    status: 'running',
    startedAt: Date.now(),
    promise: Promise.resolve(),
  };
  jobs.set(job.id, job);
  playlistJobs.set(playlistId, job.id);

  job.promise = enqueue(async () => {
    try {
      await downloadPlaylistTracks(videoIds, progress => {
        job.total = progress.total;
        job.completed = progress.completed;
        job.failed = progress.failed;
        job.skipped = progress.skipped;
        job.current = progress.current;
        job.errors = progress.errors;
      });
      job.status = 'done';
    } catch (error) {
      job.status = 'failed';
      job.errors.push({ videoId: '', message: error instanceof Error ? error.message : String(error) });
    } finally {
      job.current = null;
      job.finishedAt = Date.now();
    }
  });

  return job;
}

export function publicDownloadJob(job: DownloadJob): Omit<DownloadJob, 'userId'> {
  return {
    id: job.id,
    playlistId: job.playlistId,
    total: job.total,
    completed: job.completed,
    failed: job.failed,
    skipped: job.skipped,
    current: job.current,
    errors: job.errors,
    status: job.status,
    startedAt: job.startedAt,
    ...(job.finishedAt !== undefined ? { finishedAt: job.finishedAt } : {}),
  };
}

export function createLocalAudioStream(file: LocalAudioFile, range?: string): {
  statusCode: 200 | 206 | 416;
  headers: Record<string, string>;
  stream?: ReturnType<typeof createReadStream>;
} {
  const headers: Record<string, string> = {
    'Accept-Ranges': 'bytes',
    'Content-Type': file.mimeType,
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
  };
  if (!range) {
    headers['Content-Length'] = String(file.size);
    return { statusCode: 200, headers, stream: createReadStream(file.path) };
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!match) {
    headers['Content-Range'] = `bytes */${file.size}`;
    return { statusCode: 416, headers };
  }
  let start = match[1] ? Number(match[1]) : 0;
  let end = match[2] ? Number(match[2]) : file.size - 1;
  if (!match[1] && match[2]) {
    const suffix = Number(match[2]);
    start = Math.max(0, file.size - suffix);
    end = file.size - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= file.size) {
    headers['Content-Range'] = `bytes */${file.size}`;
    return { statusCode: 416, headers };
  }
  end = Math.min(end, file.size - 1);
  headers['Content-Range'] = `bytes ${start}-${end}/${file.size}`;
  headers['Content-Length'] = String(end - start + 1);
  return { statusCode: 206, headers, stream: createReadStream(file.path, { start, end }) };
}

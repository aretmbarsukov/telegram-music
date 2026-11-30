import { config } from './config.js';
import { ensureYtDlp, isYtDlpAvailable, resolveYtDlpStream } from './audio-store.js';

export class AudioProviderError extends Error {
  constructor(message: string, readonly statusCode = 502) {
    super(message);
  }
}

interface ResolvedAudio {
  url: string;
  mimeType?: string;
  expiresAt: number;
}

const cache = new Map<string, ResolvedAudio>();
const pendingResolutions = new Map<string, Promise<{ url: string; mimeType?: string }>>();
const CACHE_MS = 2 * 60 * 60 * 1000;
const PROVIDER_COOLDOWN_MS = 5 * 60 * 1000;
let providerCooldownUntil = 0;

export function getAudioProviderUrl(): string | null {
  const value = config.AUDIO_STREAM_PROVIDER_URL?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function isAudioStreamAvailable(): boolean {
  if (config.NODE_ENV === 'test') return Boolean(getAudioProviderUrl());
  return Boolean(getAudioProviderUrl()) || (config.YTDLP_ENABLED && isYtDlpAvailable());
}

export function prepareAudioProvider(): void {
  if (config.NODE_ENV === 'test' || !config.YTDLP_ENABLED) return;
  void ensureYtDlp().catch(error => {
    console.warn('Could not prepare yt-dlp:', error instanceof Error ? error.message : String(error));
  });
}

async function resolveFromProvider(providerTemplate: string, trackId: string): Promise<{ url: string; mimeType?: string }> {
  const providerUrl = providerTemplate.includes('{id}')
    ? providerTemplate.replace('{id}', encodeURIComponent(trackId))
    : `${providerTemplate}${providerTemplate.includes('?') ? '&' : '?'}id=${encodeURIComponent(trackId)}`;

  let response: Response;
  try {
    response = await fetch(providerUrl, { signal: AbortSignal.timeout(12_000) });
  } catch {
    throw new AudioProviderError('Audio stream provider is unavailable', 502);
  }
  if (!response.ok) throw new AudioProviderError(`Audio stream provider returned HTTP ${response.status}`, response.status === 429 ? 429 : 502);

  const payload = await response.json().catch(() => null) as { url?: unknown; mimeType?: unknown } | null;
  if (!payload || typeof payload.url !== 'string') throw new AudioProviderError('Audio stream provider returned invalid response', 502);
  let resolvedUrl: URL;
  try {
    resolvedUrl = new URL(payload.url);
  } catch {
    throw new AudioProviderError('Audio stream provider returned invalid URL', 502);
  }
  if (resolvedUrl.protocol !== 'http:' && resolvedUrl.protocol !== 'https:') {
    throw new AudioProviderError('Audio stream provider returned unsupported URL', 502);
  }
  const mimeType = typeof payload.mimeType === 'string' ? payload.mimeType : undefined;
  return mimeType ? { url: resolvedUrl.toString(), mimeType } : { url: resolvedUrl.toString() };
}

export async function resolveDirectAudio(trackId: string): Promise<{ url: string; mimeType?: string }> {
  if (!/^[\w-]{11}$/.test(trackId)) throw new AudioProviderError('Invalid track ID', 400);

  const now = Date.now();
  const cached = cache.get(trackId);
  if (cached && cached.expiresAt > now) return { url: cached.url, ...(cached.mimeType ? { mimeType: cached.mimeType } : {}) };
  if (cached) cache.delete(trackId);

  const pending = pendingResolutions.get(trackId);
  if (pending) return pending;

  const resolution = resolveUncachedAudio(trackId, now);
  pendingResolutions.set(trackId, resolution);
  try {
    return await resolution;
  } finally {
    if (pendingResolutions.get(trackId) === resolution) pendingResolutions.delete(trackId);
  }
}

async function resolveUncachedAudio(trackId: string, now: number): Promise<{ url: string; mimeType?: string }> {

  const providerTemplate = getAudioProviderUrl();
  let providerError: AudioProviderError | null = null;

  if (providerTemplate && now >= providerCooldownUntil) {
    try {
      const resolved = await resolveFromProvider(providerTemplate, trackId);
      cache.set(trackId, { url: resolved.url, ...(resolved.mimeType ? { mimeType: resolved.mimeType } : {}), expiresAt: now + CACHE_MS });
      return resolved;
    } catch (error) {
      if (error instanceof AudioProviderError) {
        providerError = error;
        providerCooldownUntil = now + PROVIDER_COOLDOWN_MS;
      }
    }
  }

  if (config.YTDLP_ENABLED) {
    try {
      const resolved = await resolveYtDlpStream(trackId);
      cache.set(trackId, { url: resolved.url, ...(resolved.mimeType ? { mimeType: resolved.mimeType } : {}), expiresAt: now + CACHE_MS });
      return resolved;
    } catch (error) {
      if (!providerError) {
        throw new AudioProviderError(error instanceof Error ? `Could not resolve audio: ${error.message}` : 'Could not resolve audio', 502);
      }
    }
  }

  if (providerError) throw providerError;
  throw new AudioProviderError('Audio stream provider is not configured', 503);
}

export function clearAudioProviderCache(): void {
  cache.clear();
  pendingResolutions.clear();
  providerCooldownUntil = 0;
}

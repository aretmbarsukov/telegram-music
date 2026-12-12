// Builds authenticated URLs for the Fastify audio proxy
// (`/api/tracks/:id/audio-stream`) and decides how to recover from playback
// errors. Signed YouTube stream URLs expire; when the <audio> element fails we
// ask the server for a fresh resolution (`fresh=1`) instead of dropping the
// track, up to `maxRetries` times per track.

export const MEDIA_ERROR = Object.freeze({ ABORTED: 1, NETWORK: 2, DECODE: 3, SRC_NOT_SUPPORTED: 4 });
const VIDEO_ID = /^[\w-]{11}$/;

export function buildStreamUrl(videoId, auth = {}, { fresh = false, attempt = 0 } = {}) {
  if (!VIDEO_ID.test(String(videoId))) throw new Error('Invalid track ID');
  const params = new URLSearchParams();
  if (auth.initData) params.set('initData', auth.initData);
  else if (auth.webToken) params.set('webToken', auth.webToken);
  else if (auth.devUserId) params.set('devUserId', String(auth.devUserId));
  if (fresh) params.set('fresh', '1');
  // A changing query makes the browser drop its cached failed response.
  if (attempt > 0) params.set('attempt', String(attempt));
  const query = params.toString();
  return `/api/tracks/${encodeURIComponent(videoId)}/audio-stream${query ? `?${query}` : ''}`;
}

/**
 * Turn a media error into a recovery decision.
 * - `aborted`: the user or the engine replaced the source, ignore.
 * - `expired`: network/source errors that a fresh stream URL can fix.
 * - `decode`: the bytes were bad; one fresh try is still worth it.
 */
export function classifyMediaError(code) {
  switch (Number(code)) {
    case MEDIA_ERROR.ABORTED: return 'aborted';
    case MEDIA_ERROR.NETWORK: return 'expired';
    case MEDIA_ERROR.SRC_NOT_SUPPORTED: return 'expired';
    case MEDIA_ERROR.DECODE: return 'decode';
    default: return 'expired';
  }
}

export function createStreamResolver({ getAuth, maxRetries = 2 } = {}) {
  const attempts = new Map();
  return {
    maxRetries,
    /** URL for a first play (or a preload) of a track. */
    urlFor(videoId) {
      return buildStreamUrl(videoId, getAuth?.() ?? {}, { attempt: attempts.get(videoId) ?? 0, fresh: (attempts.get(videoId) ?? 0) > 0 });
    },
    canRetry(videoId) {
      return (attempts.get(videoId) ?? 0) < maxRetries;
    },
    /** Register a failed attempt and return the URL that forces a fresh resolution. */
    refresh(videoId) {
      const attempt = (attempts.get(videoId) ?? 0) + 1;
      attempts.set(videoId, attempt);
      return buildStreamUrl(videoId, getAuth?.() ?? {}, { fresh: true, attempt });
    },
    attemptsFor(videoId) {
      return attempts.get(videoId) ?? 0;
    },
    /** Playback succeeded (or the user picked the track again): start over. */
    reset(videoId) {
      attempts.delete(videoId);
    },
  };
}

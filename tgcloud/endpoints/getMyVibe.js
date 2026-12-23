import { endpoint, requireVideoId } from '../lib/endpoint.js';
import { getMyVibe } from '../lib/my-vibe.js';
import { cleanSettings } from '../lib/wave.js';

/** `session`: videos already played in this run of My Vibe, oldest first; `utcOffset`: of the listener, in minutes. */
export default endpoint('getMyVibe', (user, input) => getMyVibe(user.id, {
  limit: Math.min(20, Math.max(1, Math.trunc(Number(input.limit)) || 5)),
  settings: cleanSettings(input.settings),
  session: (Array.isArray(input.session) ? input.session : []).slice(-50).map(requireVideoId),
  trackId: input.trackId ? requireVideoId(input.trackId) : null,
  ...(Math.abs(input.utcOffset) <= 14 * 60 ? { utcOffset: Number(input.utcOffset) } : {}),
}), { limit: 60 });

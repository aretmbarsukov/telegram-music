import { fetch } from 'sdk';
import { endpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import { isTelevision, rememberTelevision } from '../lib/televisions.js';

/** The relay keeps a message for 12 hours. The second copy is for a television that is switched on later. */
const AGAIN_AFTER = '11h';

/**
 * Hands the box that signs in a television to the relay it listens to, see
 * public/js/tv-link.js. Only the TV can open it. Sent from here because the
 * relay takes no messages from other websites. `id` and `signedAt`: the
 * television to remember, so that it gets newer data in time.
 */
export default endpoint('connectTv', async (user, { topic, box, id, signedAt }) => {
  if (!/^luna-tv-[\da-f]{32}$/.test(topic) || typeof box !== 'string' || box.length > 4_000 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(box)) throw new AppError('BAD_REQUEST');
  if (id !== undefined && !(isTelevision(id) && Number.isSafeInteger(signedAt))) throw new AppError('BAD_REQUEST');
  const send = headers => fetch(`https://ntfy.sh/${topic}`, { method: 'POST', headers: { 'Content-Type': 'text/plain', ...headers }, body: box });
  const response = await send();
  if (!response.ok) {
    console.error('TV relay', response.status);
    throw new AppError('TV_RELAY');
  }
  if (id) {
    await rememberTelevision(user.id, id, signedAt);
    const later = await send({ Delay: AGAIN_AFTER }).catch(error => ({ status: error.message }));
    if (!later.ok) console.error('TV relay, second copy', later.status);
  }
  return { sent: true };
}, { limit: 20, windowSeconds: 600 });

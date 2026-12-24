import { fetch } from 'sdk';
import { endpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';

/**
 * Hands the box that signs in a television to the relay it listens to, see
 * public/js/tv-link.js. Only the TV can open it. Sent from here because the
 * relay takes no messages from other websites.
 */
export default endpoint('connectTv', async (user, { topic, box }) => {
  if (!/^luna-tv-[\da-f]{32}$/.test(topic) || typeof box !== 'string' || box.length > 4_000 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(box)) throw new AppError('Invalid link');
  const response = await fetch(`https://ntfy.sh/${topic}`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: box });
  if (!response.ok) {
    console.error('TV relay', response.status);
    throw new AppError('Не вдалося зв’язатися з телевізором. Спробуй ще раз за хвилину.');
  }
  return { sent: true };
}, { limit: 10, windowSeconds: 600 });

import { endpoint, requireVideoId } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import { addSignal, SIGNALS } from '../lib/library.js';

export default endpoint('addSignal', async (user, input) => {
  const videoId = requireVideoId(input.videoId);
  if (!SIGNALS.includes(input.signal)) throw new AppError('BAD_REQUEST', 'Invalid signal');
  await addSignal(user.id, videoId, input.signal);
  return { saved: true };
}, { limit: 60 });

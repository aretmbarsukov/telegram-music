import { endpoint, requireId } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import { setPlayTime } from '../lib/library.js';

/** `heard` of `duration` seconds of a track in the history; My Vibe learns from it. */
export default endpoint('setPlayTime', async (user, input) => {
  const [heard, duration] = [input.heard, input.duration].map(value => Math.round(Number(value)));
  if (!(heard >= 0 && duration > 0 && duration < 86_400)) throw new AppError('BAD_REQUEST', 'Invalid play time');
  await setPlayTime(user.id, requireId(input.id), Math.min(heard, duration), duration);
  return { saved: true };
});

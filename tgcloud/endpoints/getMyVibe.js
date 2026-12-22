import { endpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import { decodeCursor, getMyVibe } from '../lib/my-vibe.js';

export default endpoint('getMyVibe', (user, input) => {
  const offset = input.cursor ? decodeCursor(input.cursor) : 0;
  if (offset === null) throw new AppError('Invalid cursor');
  const limit = Math.min(50, Math.max(1, Math.trunc(Number(input.limit)) || 20));
  return getMyVibe(user.id, { limit, offset });
}, { limit: 30 });

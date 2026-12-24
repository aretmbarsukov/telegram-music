import { endpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import { forgetTelevisions, isTelevision } from '../lib/televisions.js';

/** `id`: the television that signs out. Without it no television gets new data any more. */
export default endpoint('forgetTvs', async (user, { id }) => {
  if (id !== undefined && !isTelevision(id)) throw new AppError('BAD_REQUEST');
  await forgetTelevisions(user.id, id);
  return { forgotten: true };
});

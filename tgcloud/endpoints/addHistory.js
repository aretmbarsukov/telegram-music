import { endpoint, requireVideoId } from '../lib/endpoint.js';
import { addHistory } from '../lib/library.js';

export default endpoint('addHistory', async (user, input) => {
  await addHistory(user.id, requireVideoId(input.videoId));
  return { saved: true };
});

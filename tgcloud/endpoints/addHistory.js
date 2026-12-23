import { endpoint, requireVideoId } from '../lib/endpoint.js';
import { addHistory } from '../lib/library.js';

export default endpoint('addHistory', async (user, input) => ({
  id: await addHistory(user.id, requireVideoId(input.videoId), input.source === 'vibe' ? 'vibe' : null),
}));

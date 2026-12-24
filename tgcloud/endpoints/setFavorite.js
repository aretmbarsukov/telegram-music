import { endpoint, requireVideoId } from '../lib/endpoint.js';
import { addFavorite, removeFavorite } from '../lib/library.js';

export default endpoint('setFavorite', async (user, input) => {
  const videoId = requireVideoId(input.videoId);
  if (input.liked) await addFavorite(user.id, videoId);
  else await removeFavorite(user.id, videoId);
  return { videoId, liked: Boolean(input.liked) };
});

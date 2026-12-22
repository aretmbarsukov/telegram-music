import { endpoint, requireId, requireVideoId } from '../lib/endpoint.js';
import { addTrack } from '../lib/playlists.js';

export default endpoint('addTrack', (user, input) => addTrack(user.id, requireId(input.playlistId), {
  videoId: requireVideoId(input.videoId),
  title: typeof input.title === 'string' ? input.title.trim().slice(0, 300) : null,
}));

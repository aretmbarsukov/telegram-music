import { endpoint, requireId } from '../lib/endpoint.js';
import { removeTrack } from '../lib/playlists.js';

export default endpoint('removeTrack', async (user, input) => {
  await removeTrack(user.id, requireId(input.playlistId), requireId(input.itemId));
  return { removed: true };
});

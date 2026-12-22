import { endpoint, requireId } from '../lib/endpoint.js';
import { deletePlaylist } from '../lib/playlists.js';

export default endpoint('deletePlaylist', async (user, input) => {
  await deletePlaylist(user.id, requireId(input.playlistId));
  return { deleted: true };
});

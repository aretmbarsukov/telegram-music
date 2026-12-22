import { endpoint, requireId, requireText } from '../lib/endpoint.js';
import { renamePlaylist } from '../lib/playlists.js';

export default endpoint('renamePlaylist', (user, input) =>
  renamePlaylist(user.id, requireId(input.playlistId), requireText(input.name, 120, 'Invalid playlist name')));

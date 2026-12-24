import { endpoint, requireId } from '../lib/endpoint.js';
import { getPlaylist } from '../lib/playlists.js';

export default endpoint('getPlaylist', (user, input) => getPlaylist(user.id, requireId(input.playlistId)));

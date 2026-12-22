import { endpoint, requireText } from '../lib/endpoint.js';
import { createPlaylist } from '../lib/playlists.js';

export default endpoint('createPlaylist', (user, input) => createPlaylist(user.id, requireText(input.name, 120, 'Invalid playlist name')));

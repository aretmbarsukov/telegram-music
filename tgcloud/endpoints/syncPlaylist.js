import { endpoint, requireId } from '../lib/endpoint.js';
import { syncPlaylist } from '../lib/sync.js';

export default endpoint('syncPlaylist', (user, input) => syncPlaylist(user.id, requireId(input.playlistId)), { limit: 10, windowSeconds: 3600 });

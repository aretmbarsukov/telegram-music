import { endpoint, requireText } from '../lib/endpoint.js';
import { importPlaylist } from '../lib/playlists.js';

export default endpoint('importPlaylist', (user, input) => importPlaylist(user.id, requireText(input.url, 2048, 'Invalid YouTube URL')), { limit: 5, windowSeconds: 3600 });

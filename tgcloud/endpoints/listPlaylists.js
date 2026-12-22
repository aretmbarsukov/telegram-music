import { endpoint } from '../lib/endpoint.js';
import { listPlaylists } from '../lib/playlists.js';

export default endpoint('listPlaylists', user => listPlaylists(user.id));

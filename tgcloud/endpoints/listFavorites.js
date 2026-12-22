import { endpoint } from '../lib/endpoint.js';
import { listFavorites } from '../lib/library.js';

export default endpoint('listFavorites', user => listFavorites(user.id));

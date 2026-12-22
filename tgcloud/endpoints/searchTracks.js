import { endpoint, requireText } from '../lib/endpoint.js';
import { searchTracks } from '../lib/library.js';

export default endpoint('searchTracks', (user, input) =>
  searchTracks(user.id, requireText(input.query, 100, 'Search query must be between 2 and 100 characters', 2)), { limit: 10 });

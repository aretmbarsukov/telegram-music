import { endpoint } from '../lib/endpoint.js';
import { loadArtists, MAX_ARTISTS, offeredArtists } from '../lib/artists.js';
import { spokenLanguage } from '../lib/recommendations.js';

/** The artists to choose from and the ones the listener chose for My Vibe. */
export default endpoint('getVibeArtists', async user => ({
  groups: offeredArtists(spokenLanguage(user.language_code)),
  chosen: await loadArtists(user.id),
  max: MAX_ARTISTS,
}));

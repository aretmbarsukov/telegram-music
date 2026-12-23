import { endpoint, requireText } from '../lib/endpoint.js';
import { MAX_ARTISTS } from '../lib/artists.js';
import { chooseArtists } from '../lib/my-vibe.js';
import { nameKey } from '../lib/songs.js';

/** Replaces the artists the listener chose for My Vibe. */
export default endpoint('setVibeArtists', async (user, input) => {
  const names = (Array.isArray(input.artists) ? input.artists : []).slice(0, MAX_ARTISTS)
    .map(name => requireText(name, 60, 'Некоректне ім\'я виконавця'));
  const chosen = names.filter((name, index) => nameKey(name) && names.findIndex(other => nameKey(other) === nameKey(name)) === index);
  await chooseArtists(user.id, chosen);
  return { chosen };
}, { limit: 20 });

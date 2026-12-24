import { endpoint } from '../lib/endpoint.js';
import { listPlayers } from '../lib/remote.js';

/** For the phone: the televisions and computers where Luna is open. */
export default endpoint('listPlayers', (user, input) => listPlayers(user.id, input), { limit: 200 });

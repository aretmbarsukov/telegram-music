import { endpoint } from '../lib/endpoint.js';
import { reportPlayer } from '../lib/remote.js';

/** From Luna on a television or a computer: what it plays. The answer brings what the phone wants from it. */
export default endpoint('reportPlayer', (user, input) => reportPlayer(user.id, input), { limit: 400 });

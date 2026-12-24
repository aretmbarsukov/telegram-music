import { endpoint } from '../lib/endpoint.js';
import { sendCommand } from '../lib/remote.js';

/** From the phone to one of its players. */
export default endpoint('sendCommand', (user, input) => sendCommand(user.id, input), { limit: 200 });

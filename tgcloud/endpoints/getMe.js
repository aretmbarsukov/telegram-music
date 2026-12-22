import { endpoint } from '../lib/endpoint.js';
import { ensureUser } from '../lib/users.js';

export default endpoint('getMe', async user => {
  const { id, firstName, username, language } = await ensureUser(user);
  return { id, firstName, username, language };
});

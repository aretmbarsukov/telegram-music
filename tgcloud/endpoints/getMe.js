import { translateMenu } from '../lib/chat-menu.js';
import { endpoint } from '../lib/endpoint.js';
import { LANGUAGES } from '../lib/texts.js';
import { ensureUser } from '../lib/users.js';

/** `language`: the one the app is shown in. The bot writes in it, too. */
export default endpoint('getMe', async (user, input) => {
  const told = LANGUAGES.find(name => name === input.language);
  const { id, firstName, username, language } = await ensureUser(user, told);
  if (told) await translateMenu(id, told);
  return { id, firstName, username, language };
});

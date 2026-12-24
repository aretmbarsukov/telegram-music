import { translateMenu } from '../lib/chat-menu.js';
import { endpoint } from '../lib/endpoint.js';
import { listTelevisions } from '../lib/televisions.js';
import { LANGUAGES } from '../lib/texts.js';
import { ensureUser } from '../lib/users.js';

/**
 * `language`: the one the app is shown in. The bot writes in it, too.
 * `signedAt`: when Telegram signed the data of the app, in Unix seconds.
 */
export default endpoint('getMe', async (user, input) => {
  const told = LANGUAGES.find(name => name === input.language);
  const { id, firstName, username, language } = await ensureUser(user, told);
  if (told) await translateMenu(id, told);
  return { id, firstName, username, language, televisions: await listTelevisions(user.id, Number(input.signedAt) || 0) };
});

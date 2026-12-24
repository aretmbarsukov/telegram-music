import { api } from 'sdk';
import { commandsIn, menuButtonIn } from '../lib/chat-menu.js';
import { getAppOrigin, saveConfig } from '../lib/config.js';
import { DEFAULT_LANGUAGE, LANGUAGES } from '../lib/texts.js';

/**
 * Run by hand after the first push, and again to change a value or, with `{}`,
 * after the commands of the bot have changed:
 *   npx tgcloud run tasks/setup "{ appOrigin: 'https://app123.tgcloud.ai', youtubeApiKey: '...' }"
 */
export default async function setup({ appOrigin, youtubeApiKey }) {
  if (appOrigin !== undefined && !/^https:\/\/[^/\s]+\/?$/.test(appOrigin)) throw new Error('appOrigin must look like https://app123.tgcloud.ai');
  await saveConfig({ appOrigin: appOrigin?.replace(/\/$/, ''), youtubeApiKey });
  const origin = await getAppOrigin();
  // For those who have not opened the app yet, by the language of their Telegram. Then lib/chat-menu.js takes over.
  await api.setMyCommands({ commands: commandsIn(DEFAULT_LANGUAGE) });
  for (const language of LANGUAGES) await api.setMyCommands({ commands: commandsIn(language), language_code: language });
  if (origin) await api.setChatMenuButton({ menu_button: menuButtonIn(DEFAULT_LANGUAGE, origin) });
  return { appOriginSaved: Boolean(appOrigin), youtubeApiKeySaved: Boolean(youtubeApiKey) };
}

import { api } from 'sdk';
import { COMMANDS } from '../lib/bot.js';
import { saveConfig } from '../lib/config.js';

/**
 * Run by hand after the first push (and again to change a value):
 *   npx tgcloud run tasks/setup "{ appOrigin: 'https://app123.tgcloud.ai', youtubeApiKey: '...' }"
 */
export default async function setup({ appOrigin, youtubeApiKey }) {
  if (appOrigin !== undefined && !/^https:\/\/[^/\s]+\/?$/.test(appOrigin)) throw new Error('appOrigin must look like https://app123.tgcloud.ai');
  const origin = appOrigin?.replace(/\/$/, '');
  await saveConfig({ appOrigin: origin, youtubeApiKey });
  await api.setMyCommands({ commands: COMMANDS });
  if (origin) await api.setChatMenuButton({ menu_button: { type: 'web_app', text: 'Music', web_app: { url: origin } } });
  return { appOriginSaved: Boolean(origin), youtubeApiKeySaved: Boolean(youtubeApiKey) };
}

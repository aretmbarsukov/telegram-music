import { api, cache } from 'sdk';
import { getAppOrigin } from './config.js';
import { textsIn } from './texts.js';

/** The commands of the bot and the button beside the message field. */

const COMMANDS = ['start', 'help', 'app', 'playlists', 'vibe', 'pc', 'sync', 'add', 'settings'];

export const commandsIn = language => COMMANDS.map(command => ({ command, description: textsIn(language)(`command_${command}`) }));
export const menuButtonIn = (language, origin) => ({ type: 'web_app', text: textsIn(language)('menuButton'), web_app: { url: origin } });

/** Shows both to one user in the language of the app. Telegram keeps them, so they are sent only when something is new. */
export async function translateMenu(userId, language) {
  const origin = await getAppOrigin();
  const commands = commandsIn(language);
  const key = `chat-menu:${userId}`;
  const menu = JSON.stringify([commands, origin]);
  if (await cache.get(key) === menu) return;
  try {
    await Promise.all([
      api.setMyCommands({ commands, scope: { type: 'chat', chat_id: userId } }),
      ...(origin ? [api.setChatMenuButton({ chat_id: userId, menu_button: menuButtonIn(language, origin) })] : []),
    ]);
  } catch (error) {
    // For example, the user came through a link and has no chat with the bot.
    console.warn('Could not translate the menu', error?.description ?? error?.message);
  }
  await cache.set(key, menu);
}

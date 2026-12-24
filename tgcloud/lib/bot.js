import { api, cache, InputFile } from 'sdk';
import { db, eq } from 'sdk/db';
import { youtubeSources } from '../schema.js';
import { getAppOrigin } from './config.js';
import { AppError } from './errors.js';
import { backgroundPlaybackUrl, buildM3u, m3uFileName } from './export.js';
import { getMyVibe } from './my-vibe.js';
import { getPcAppUrl } from './pc-app.js';
import { getPlaylist, listPlaylists } from './playlists.js';
import { syncPlaylist, syncSource } from './sync.js';
import { languageOf, textsIn } from './texts.js';
import { ensureUser, getUser, updateUser } from './users.js';
import { MINUTE, utf8 } from './util.js';

const INTERVALS = [15, 30, 60, 120];
const VIBE_PAGE = 8;

/** Whom the bot talks to: `say(key, vars)` gives a text of lib/texts.js in the language of the app. */
async function openChat(id, from) {
  const user = await getUser(from.id);
  return { id, from, say: textsIn(user?.language ?? languageOf(from.language_code)) };
}

// ---------- keyboards ----------
const button = (text, callback_data) => ({ text, callback_data });
const keyboard = rows => ({ inline_keyboard: rows.filter(row => row.length) });

/** A row with a Mini App button; empty until tasks/setup has saved the address. */
async function appRow(text, query = '') {
  const origin = await getAppOrigin();
  return origin ? [{ text, web_app: { url: `${origin}/${query}` } }] : [];
}
const openAppRow = ({ say }) => appRow(say('openApp'));

async function reply(chat, text, rows) {
  return api.sendMessage({ chat_id: chat.id, text, reply_markup: keyboard(rows ?? [await openAppRow(chat)]) });
}

async function playlistRows({ say }, playlist) {
  const background = backgroundPlaybackUrl(playlist);
  return [
    await appRow(say('listenAll'), `?play=${encodeURIComponent(playlist.id)}`),
    background ? [{ text: say('listenInBackground'), url: background }] : [],
    [button(say('downloadM3u'), `playlist:m3u:${playlist.id}`)],
    playlist.youtube ? [button(say('sync'), `playlist:sync:${playlist.id}`)] : [],
    [button(say('backToPlaylists'), 'playlist:list')],
  ];
}

// ---------- screens ----------
async function sendPlaylists(chat) {
  const playlists = (await listPlaylists(chat.from.id)).slice(0, 20);
  await reply(chat, chat.say(playlists.length ? 'choosePlaylist' : 'noPlaylists'), [
    ...playlists.map(playlist => [button(`${playlist.name.slice(0, 60)} · ${playlist.trackCount}`, `playlist:${playlist.id}`)]),
    await openAppRow(chat),
  ]);
}

const formatDate = iso => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}, ${iso.slice(11, 16)} UTC`;

async function sendPlaylist(chat, playlist) {
  const { say } = chat;
  const synced = playlist.youtube?.lastSuccessAt;
  const lines = [
    playlist.name,
    `${say('trackCount', { count: playlist.items.length })} ${synced ? say('lastSync', { date: formatDate(synced) }) : say('neverSynced')}`,
    '',
    say('playlistHelp'),
  ];
  await reply(chat, lines.join('\n'), await playlistRows(chat, playlist));
}

async function sendM3u(chat, playlist) {
  if (!playlist.items.length) return reply(chat, chat.say('emptyPlaylist'));
  return api.sendDocument({
    chat_id: chat.id,
    document: new InputFile(utf8(buildM3u(playlist)), m3uFileName(playlist.name), { type: 'audio/x-mpegurl' }),
    caption: chat.say('m3uCaption', { name: playlist.name.slice(0, 100), count: playlist.items.length }),
    reply_markup: keyboard(await playlistRows(chat, playlist)),
  });
}

async function sendVibe(chat) {
  const { from, say } = chat;
  // "More tracks" must not repeat what the chat already shows.
  const key = `vibe-shown:${from.id}`;
  const shown = await cache.get(key) ?? [];
  const page = await getMyVibe(from.id, { limit: VIBE_PAGE, session: shown });
  const note = page.note ? [say(`note_${page.note}`)] : [];
  if (!page.tracks.length) return reply(chat, note[0] ?? say('vibeEmpty'));
  await cache.set(key, [...shown, ...page.tracks.map(track => track.videoId)].slice(-50), { ttl: 3_600 });
  const tracks = page.tracks.map((track, index) =>
    `${index + 1}. ${track.title}${track.channel ? ` — ${track.channel}` : ''}\nhttps://www.youtube.com/watch?v=${track.videoId}`);
  return reply(chat, [say('vibeTracks'), ...tracks, ...note].join('\n\n'), [
    await appRow(say('vibePlay'), '?view=vibe'),
    [button(say('vibeMore'), 'vibe:more')],
  ]);
}

// The installer is over 50 MB, the most a bot may send, so the button opens a link.
async function sendPcApp(chat) {
  await reply(chat, chat.say('pcAppHelp'), [[{ text: chat.say('pcAppDownload'), url: await getPcAppUrl() }]]);
}

async function syncAll(chat) {
  const sources = await db.select().from(youtubeSources).where(eq(youtubeSources.ownerId, chat.from.id)).all();
  if (!sources.length) return reply(chat, chat.say('nothingToSync'));
  let synced = 0;
  let added = 0;
  for (const source of sources) {
    try {
      added += (await syncSource(source)).added;
      synced++;
    } catch (error) {
      console.error('Manual sync failed', source.id, error?.message);
    }
  }
  return reply(chat, chat.say('allSynced', { synced, failed: sources.length - synced, added }));
}

async function settingsScreen(chat, user) {
  const { say } = chat;
  const state = say(user.notificationsEnabled ? 'on' : 'off');
  return {
    text: say('settings', { minutes: user.syncIntervalMins, state }),
    reply_markup: keyboard([
      INTERVALS.map(minutes => button(`${user.syncIntervalMins === minutes ? '✓ ' : ''}${say('minutes', { minutes })}`, `setting:interval:${minutes}`)),
      [button(say('notifications', { state }), 'setting:notifications:toggle')],
      await openAppRow(chat),
    ]),
  };
}

// ---------- commands ----------
const commands = {
  async start(chat, payload) {
    const { from, say } = chat;
    await ensureUser(from);
    // Luna for Windows opened the bot to sign in: pc_<port>_<one-time key>.
    const pc = /^pc_(\d{4,5})_([\da-f]{32})$/.exec(payload);
    if (pc) {
      await reply(chat, say('pcQuestion'), [await appRow(say('pcConnect'), `?pc=${pc[1]}.${pc[2]}`)]);
      return;
    }
    // Luna on a television shows this link as a QR code: tv_<one-time public key>, see public/js/tv-link.js.
    const tv = /^tv_([\w-]{43})$/.exec(payload);
    if (tv) {
      await reply(chat, say('tvQuestion'), [await appRow(say('tvConnect'), `?tv=${tv[1]}`)]);
      return;
    }
    // t.me/<bot>?start=pc: a link to share the PC app.
    if (payload === 'pc') return sendPcApp(chat);
    await reply(chat, say('hello', { name: from.first_name }), [await openAppRow(chat), [button(say('pcApp'), 'pc')]]);
  },
  help: chat => reply(chat, chat.say('help')),
  app: chat => reply(chat, chat.say('openLibrary')),
  playlists: sendPlaylists,
  vibe: sendVibe,
  pc: sendPcApp,
  sync: syncAll,
  add: chat => reply(chat, chat.say('howToAdd')),
  async settings(chat) {
    await api.sendMessage({ chat_id: chat.id, ...await settingsScreen(chat, await ensureUser(chat.from)) });
  },
};

export async function onMessage(message) {
  const [, command, payload = ''] = /^\/([a-z]+)(?:@\w+)?(?:\s+(\S+)|\s|$)/i.exec(message.text ?? '') ?? [];
  const name = command?.toLowerCase();
  if (!message.from || !name || !Object.hasOwn(commands, name)) return;
  await commands[name](await openChat(message.chat.id, message.from), payload);
}

// ---------- inline buttons ----------
/** `[pattern, handler(chat, match, message)]`. */
const callbacks = [
  [/^vibe:/, sendVibe],
  [/^pc$/, sendPcApp],
  [/^playlist:list$/, sendPlaylists],
  [/^playlist:m3u:([\w-]+)$/, async (chat, [, id]) => { await sendM3u(chat, await getPlaylist(chat.from.id, id)); }],
  [/^playlist:sync:([\w-]+)$/, async (chat, [, id]) => {
    const { added, removed } = await syncPlaylist(chat.from.id, id);
    await reply(chat, chat.say('synced', { added, removed }), await playlistRows(chat, await getPlaylist(chat.from.id, id)));
  }],
  [/^playlist:([\w-]+)$/, async (chat, [, id]) => { await sendPlaylist(chat, await getPlaylist(chat.from.id, id)); }],
  [/^setting:interval:(\d+)$/, async (chat, [, value], message) => {
    const { from } = chat;
    const syncIntervalMins = Number(value);
    if (!INTERVALS.includes(syncIntervalMins)) return;
    const user = await ensureUser(from);
    if (user.syncIntervalMins === syncIntervalMins) return;
    await updateUser(from.id, { syncIntervalMins });
    await db.update(youtubeSources).set({ intervalMins: syncIntervalMins, nextSyncAt: Date.now() + syncIntervalMins * MINUTE })
      .where(eq(youtubeSources.ownerId, from.id)).run();
    await refreshSettings(chat, message);
  }],
  [/^setting:notifications:toggle$/, async (chat, _match, message) => {
    const user = await ensureUser(chat.from);
    await updateUser(user.id, { notificationsEnabled: !user.notificationsEnabled });
    await refreshSettings(chat, message);
  }],
];

async function refreshSettings(chat, message) {
  await api.editMessageText({ chat_id: chat.id, message_id: message.message_id, ...await settingsScreen(chat, await getUser(chat.from.id)) });
}

export async function onCallbackQuery(query) {
  const entry = callbacks.find(([pattern]) => pattern.test(query.data ?? ''));
  const chatId = query.message?.chat.id;
  // Answer first: the button stops spinning even when the work takes a while.
  await api.answerCallbackQuery({ callback_query_id: query.id }).catch(error => console.warn('answerCallbackQuery', error?.description));
  if (!entry || !chatId) return;
  const [pattern, handler] = entry;
  const chat = await openChat(chatId, query.from);
  try {
    await handler(chat, pattern.exec(query.data), query.message);
  } catch (error) {
    console.error('Callback failed', query.data, error);
    const told = error instanceof AppError && ['NOT_FOUND', 'BUSY', 'QUOTA', 'YOUTUBE', 'PLAYLIST_UNAVAILABLE'].includes(error.code);
    await reply(chat, chat.say(`error_${told ? error.code : 'OTHER'}`));
  }
}

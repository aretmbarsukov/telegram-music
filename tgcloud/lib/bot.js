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
import { ensureUser, getUser, updateUser } from './users.js';
import { MINUTE, utf8 } from './util.js';

const INTERVALS = [15, 30, 60, 120];
const VIBE_PAGE = 8;
const OPEN_APP = 'Відкрити музичний застосунок';
const PC_APP = '💻 Luna для комп’ютера';

export const COMMANDS = [
  { command: 'start', description: 'Почати роботу' },
  { command: 'help', description: 'Довідка та команди' },
  { command: 'app', description: 'Відкрити музичний застосунок' },
  { command: 'playlists', description: 'Мої плейлисти' },
  { command: 'vibe', description: 'Мій вайб — персональна добірка' },
  { command: 'pc', description: 'Завантажити Luna для комп’ютера' },
  { command: 'sync', description: 'Синхронізувати плейлисти' },
  { command: 'add', description: 'Як додати музику' },
  { command: 'settings', description: 'Налаштування синхронізації' },
];

// ---------- keyboards ----------
const button = (text, callback_data) => ({ text, callback_data });
const keyboard = rows => ({ inline_keyboard: rows.filter(row => row.length) });

/** A row with a Mini App button; empty until tasks/setup has saved the address. */
async function appRow(text = OPEN_APP, query = '') {
  const origin = await getAppOrigin();
  return origin ? [{ text, web_app: { url: `${origin}/${query}` } }] : [];
}

async function reply(chatId, text, rows) {
  return api.sendMessage({ chat_id: chatId, text, reply_markup: keyboard(rows ?? [await appRow()]) });
}

async function playlistRows(playlist) {
  const background = backgroundPlaybackUrl(playlist);
  return [
    await appRow('▶️ Слухати все', `?play=${encodeURIComponent(playlist.id)}`),
    background ? [{ text: '🎧 Слухати у фоні', url: background }] : [],
    [button('⬇️ Завантажити .m3u', `playlist:m3u:${playlist.id}`)],
    playlist.youtube ? [button('🔄 Синхронізувати', `playlist:sync:${playlist.id}`)] : [],
    [button('⬅️ До плейлистів', 'playlist:list')],
  ];
}

// ---------- screens ----------
async function sendPlaylists(chatId, from) {
  const playlists = (await listPlaylists(from.id)).slice(0, 20);
  await reply(chatId, playlists.length ? 'Обери плейлист, щоб слухати його або отримати список посилань .m3u:' : 'Тут поки немає плейлистів.', [
    ...playlists.map(playlist => [button(`${playlist.name.slice(0, 60)} · ${playlist.trackCount}`, `playlist:${playlist.id}`)]),
    await appRow(),
  ]);
}

const formatDate = iso => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}, ${iso.slice(11, 16)} UTC`;

async function sendPlaylist(chatId, playlist) {
  const synced = playlist.youtube?.lastSuccessAt;
  const lines = [
    playlist.name,
    `${playlist.items.length} треків. ${synced ? `Остання синхронізація: ${formatDate(synced)}.` : 'Синхронізація ще не виконувалась.'}`,
    '',
    '▶️ «Слухати все» відкриє Mini App і одразу запустить цей плейлист. 🎧 «Слухати у фоні» відкриє офіційний YouTube Music або YouTube — там заблокований екран підтримується застосунком (потрібен YouTube Premium). ⬇️ .m3u — це лише список офіційних посилань YouTube; аудіофайли не завантажуються.',
  ];
  await reply(chatId, lines.join('\n'), await playlistRows(playlist));
}

async function sendM3u(chatId, playlist) {
  if (!playlist.items.length) return reply(chatId, 'У цьому плейлисті ще немає треків.');
  return api.sendDocument({
    chat_id: chatId,
    document: new InputFile(utf8(buildM3u(playlist)), m3uFileName(playlist.name), { type: 'audio/x-mpegurl' }),
    caption: `«${playlist.name.slice(0, 100)}» · ${playlist.items.length} треків\nM3U містить офіційні посилання YouTube. Аудіо не завантажується; для заблокованого екрана відкрий плейлист у YouTube Music або YouTube (потрібен Premium).`,
    reply_markup: keyboard(await playlistRows(playlist)),
  });
}

async function sendVibe(chatId, from) {
  // "Ще треки" must not repeat what the chat already shows.
  const key = `vibe-shown:${from.id}`;
  const shown = await cache.get(key) ?? [];
  const page = await getMyVibe(from.id, { limit: VIBE_PAGE, session: shown });
  if (!page.tracks.length) return reply(chatId, page.notice ?? 'Додай треки та познач улюблені, щоб зібрати свій вайб.');
  await cache.set(key, [...shown, ...page.tracks.map(track => track.videoId)].slice(-50), { ttl: 3_600 });
  const tracks = page.tracks.map((track, index) =>
    `${index + 1}. ${track.title}${track.channel ? ` — ${track.channel}` : ''}\nhttps://www.youtube.com/watch?v=${track.videoId}`);
  return reply(chatId, ['Мій вайб — треки під тебе:', ...tracks, ...(page.notice ? [page.notice] : [])].join('\n\n'), [
    await appRow('▶️ Увімкнути вайб', '?view=vibe'),
    [button('🔄 Ще треки', 'vibe:more')],
  ]);
}

// The installer is over 50 MB, the most a bot may send, so the button opens a link.
async function sendPcApp(chatId) {
  await reply(chatId, [
    'Luna для Windows 10 і 11: твоя музика в окремій програмі та міні-плеєр на панелі завдань.',
    '1. Відкрий цей чат на комп’ютері, натисни «Завантажити» і запусти файл.',
    '2. Якщо Windows покаже синє вікно з попередженням, натисни «Докладніше» (More info) і все одно запусти програму (Run anyway). Воно з’являється, бо в Luna ще немає платного цифрового підпису.',
    '3. У Luna натисни «Підключити Telegram», і відкриється твоя бібліотека.',
    'Далі Luna оновлюється сама.',
  ].join('\n\n'), [[{ text: '⬇️ Завантажити для Windows', url: await getPcAppUrl() }]]);
}

async function syncAll(chatId, from) {
  const sources = await db.select().from(youtubeSources).where(eq(youtubeSources.ownerId, from.id)).all();
  if (!sources.length) return reply(chatId, 'У тебе ще немає імпортованих YouTube-плейлистів.');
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
  return reply(chatId, `Синхронізацію завершено: ${synced} успішно, ${sources.length - synced} з помилкою; нових треків: ${added}.`);
}

async function settingsScreen(user) {
  const notifications = user.notificationsEnabled ? 'увімкнені' : 'вимкнені';
  return {
    text: `Налаштування синхронізації\nІнтервал: кожні ${user.syncIntervalMins} хвилин.\nСповіщення про нові треки: ${notifications}.`,
    reply_markup: keyboard([
      INTERVALS.map(minutes => button(`${user.syncIntervalMins === minutes ? '✓ ' : ''}${minutes} хв`, `setting:interval:${minutes}`)),
      [button(`Сповіщення: ${notifications}`, 'setting:notifications:toggle')],
      await appRow(),
    ]),
  };
}

// ---------- commands ----------
const commands = {
  async start(chatId, from, payload) {
    await ensureUser(from);
    // Luna for Windows opened the bot to sign in: pc_<port>_<one-time key>.
    const pc = /^pc_(\d{4,5})_([\da-f]{32})$/.exec(payload);
    if (pc) {
      await reply(chatId, 'Підключити Luna на твоєму комп’ютері до цього акаунта? Натисни кнопку, лише якщо ти щойно відкрив Luna на ПК.', [
        await appRow('💻 Підключити ПК', `?pc=${pc[1]}.${pc[2]}`),
      ]);
      return;
    }
    // Luna on a television shows this link as a QR code: tv_<one-time public key>, see public/js/tv-link.js.
    const tv = /^tv_([\w-]{43})$/.exec(payload);
    if (tv) {
      await reply(chatId, 'Підключити Luna на телевізорі до цього акаунта? Натисни кнопку, лише якщо ти щойно відсканував код зі свого телевізора.', [
        await appRow('📺 Підключити телевізор', `?tv=${tv[1]}`),
      ]);
      return;
    }
    // t.me/<bot>?start=pc: a link to share the PC app.
    if (payload === 'pc') return sendPcApp(chatId);
    await reply(chatId, `Привіт, ${from.first_name}! Твоя музика чекає на тебе.`, [await appRow(), [button(PC_APP, 'pc')]]);
  },
  help: chatId => reply(chatId, 'Команди: /app — відкрити застосунок; /playlists — список плейлистів і посилання .m3u; /vibe — персональна добірка на основі улюблених треків; /pc — завантажити Luna для комп’ютера; /sync — синхронізувати YouTube-плейлисти; /add — додати музику; /settings — інтервал і сповіщення.'),
  app: chatId => reply(chatId, 'Відкрий музичну бібліотеку:'),
  playlists: sendPlaylists,
  vibe: (chatId, from) => sendVibe(chatId, from),
  pc: sendPcApp,
  sync: syncAll,
  add: chatId => reply(chatId, 'Щоб додати музику: відкрий застосунок → вибери плейлист → «Додати трек» → встав посилання на окреме YouTube-відео. Для імпорту добірки скористайся «Імпортувати плейлист».'),
  async settings(chatId, from) {
    await api.sendMessage({ chat_id: chatId, ...await settingsScreen(await ensureUser(from)) });
  },
};

export async function onMessage(message) {
  const [, command, payload = ''] = /^\/([a-z]+)(?:@\w+)?(?:\s+(\S+)|\s|$)/i.exec(message.text ?? '') ?? [];
  const name = command?.toLowerCase();
  if (!message.from || !name || !Object.hasOwn(commands, name)) return;
  await commands[name](message.chat.id, message.from, payload);
}

// ---------- inline buttons ----------
/** `[pattern, handler(chatId, from, match, message)]`. */
const callbacks = [
  [/^vibe:/, (chatId, from) => sendVibe(chatId, from)],
  [/^pc$/, chatId => sendPcApp(chatId)],
  [/^playlist:list$/, async (chatId, from) => { await sendPlaylists(chatId, from); }],
  [/^playlist:m3u:([\w-]+)$/, async (chatId, from, [, id]) => { await sendM3u(chatId, await getPlaylist(from.id, id)); }],
  [/^playlist:sync:([\w-]+)$/, async (chatId, from, [, id]) => {
    const result = await syncPlaylist(from.id, id);
    await reply(chatId, `Синхронізацію завершено: додано ${result.added}, прибрано ${result.removed}.`, await playlistRows(await getPlaylist(from.id, id)));
  }],
  [/^playlist:([\w-]+)$/, async (chatId, from, [, id]) => { await sendPlaylist(chatId, await getPlaylist(from.id, id)); }],
  [/^setting:interval:(\d+)$/, async (chatId, from, [, value], message) => {
    const syncIntervalMins = Number(value);
    if (!INTERVALS.includes(syncIntervalMins)) return;
    const user = await ensureUser(from);
    if (user.syncIntervalMins === syncIntervalMins) return;
    await updateUser(from.id, { syncIntervalMins });
    await db.update(youtubeSources).set({ intervalMins: syncIntervalMins, nextSyncAt: Date.now() + syncIntervalMins * MINUTE })
      .where(eq(youtubeSources.ownerId, from.id)).run();
    await refreshSettings(chatId, from, message);
  }],
  [/^setting:notifications:toggle$/, async (chatId, from, _match, message) => {
    const user = await ensureUser(from);
    await updateUser(from.id, { notificationsEnabled: !user.notificationsEnabled });
    await refreshSettings(chatId, from, message);
  }],
];

async function refreshSettings(chatId, from, message) {
  await api.editMessageText({ chat_id: chatId, message_id: message.message_id, ...await settingsScreen(await getUser(from.id)) });
}

export async function onCallbackQuery(query) {
  const entry = callbacks.find(([pattern]) => pattern.test(query.data ?? ''));
  const chatId = query.message?.chat.id;
  // Answer first: the button stops spinning even when the work takes a while.
  await api.answerCallbackQuery({ callback_query_id: query.id }).catch(error => console.warn('answerCallbackQuery', error?.description));
  if (!entry || !chatId) return;
  const [pattern, handler] = entry;
  try {
    await handler(chatId, query.from, pattern.exec(query.data), query.message);
  } catch (error) {
    console.error('Callback failed', query.data, error);
    await reply(chatId, callbackError(error));
  }
}

function callbackError(error) {
  if (error instanceof AppError) {
    if (error.code === 'NOT_FOUND') return 'Плейлист не знайдено.';
    if (error.code === 'BUSY') return 'Синхронізація вже триває.';
    if (error.code === 'YOUTUBE') return 'YouTube зараз не відповідає. Спробуй ще раз трохи пізніше.';
  }
  return 'Щось пішло не так. Спробуй ще раз трохи пізніше.';
}

import { cache } from 'sdk';
import { AppError } from './errors.js';

// Luna on a phone as the remote control of Luna on a television or a computer.
// Players tell what they play and take the commands along with the answer; the
// phone reads the one and leaves the other. Nothing here outlives a day, so it
// all lies in `cache`: a lost value comes back with the next report.

export const KINDS = ['tv', 'pc', 'telegram'];
export const COMMANDS = ['play', 'pause', 'next', 'previous', 'seek', 'volume', 'mute', 'shuffle', 'repeat', 'start', 'vibe', 'dislike', 'favorite', 'add', 'jump', 'move', 'remove'];
/** What chooses new music: the commands before it have no meaning any more. */
const FRESH_START = ['start', 'vibe'];

/** A player that said nothing for so long is gone. It reports at least every 10 seconds, see public/js/remote.js. */
const GONE_MS = 30_000;
const COMMAND_MS = 30_000;
const MAX_PLAYERS = 5;
const MAX_COMMANDS = 20;
const MAX_STATE = 12_000;
const MAX_VALUE = 24_000;

const keyOf = userId => `remote:${userId}`;
const commandsKey = (userId, player) => `remote:${userId}:${player}:commands`;
const watchKey = (userId, player) => `remote:${userId}:${player}:watched`;

const sizeOf = value => JSON.stringify(value ?? null).length;

function requirePlayer(value) {
  if (typeof value !== 'string' || !/^[\da-f]{16}$/.test(value)) throw new AppError('BAD_REQUEST', 'Invalid player');
  return value;
}

/** Changes a value that others may change at the same moment. False when they were always faster. */
async function change(key, ttl, update) {
  let current = await cache.get(key);
  for (let attempt = 0; attempt < 5; attempt++) {
    const result = await cache.compareAndSwap(key, current, update(current), { ttl });
    if (result.ok) return true;
    current = result.value;
  }
  return false;
}

/**
 * A player tells its `state` and gets the commands after `done`, the last one
 * it carried out. A player that has just started sends no `done` and gets none:
 * they were meant for the one before it.
 */
export async function reportPlayer(userId, { player, kind, done, state }) {
  requirePlayer(player);
  if (!KINDS.includes(kind) || !state || typeof state !== 'object' || sizeOf(state) > MAX_STATE) throw new AppError('BAD_REQUEST', 'Invalid player state');
  const now = Date.now();
  const isNew = !Number.isSafeInteger(done);
  await change(keyOf(userId), 3600, players => {
    const others = Object.entries(players ?? {}).filter(([id, { at }]) => id !== player && now - at < GONE_MS);
    others.sort(([, a], [, b]) => b.at - a.at);
    return Object.fromEntries([...others.slice(0, MAX_PLAYERS - 1), [player, { kind, at: now, done: isNew ? now : done, state }]]);
  });
  const [commands, watched] = await cache.getMany([commandsKey(userId, player), watchKey(userId, player)]);
  return {
    now,
    watched: Boolean(watched),
    commands: isNew ? [] : (commands ?? []).filter(({ id, at }) => id > done && now - at < COMMAND_MS).map(({ id, name, value }) => ({ id, name, value })),
  };
}

/** The players that are open now. `watch`: the one a phone looks at, which then reports every second. */
export async function listPlayers(userId, { watch } = {}) {
  if (watch) await cache.set(watchKey(userId, requirePlayer(watch)), 1, { ttl: 15 });
  const now = Date.now();
  return Object.entries(await cache.get(keyOf(userId)) ?? {})
    .map(([id, { kind, at, done, state }]) => ({ id, kind, age: Math.max(0, now - at), done, state }))
    .filter(({ age }) => age < GONE_MS)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Leaves a command for a player. Its id grows from command to command, also when the list was lost. */
export async function sendCommand(userId, { player, name, value = null }) {
  requirePlayer(player);
  if (!COMMANDS.includes(name) || sizeOf(value) > MAX_VALUE) throw new AppError('BAD_REQUEST', 'Invalid command');
  if (!(await listPlayers(userId)).some(({ id }) => id === player)) throw new AppError('PLAYER_GONE');
  let id = 0;
  const saved = await change(commandsKey(userId, player), 60, commands => {
    const at = Date.now();
    const waiting = FRESH_START.includes(name) ? [] : (commands ?? []).filter(command => at - command.at < COMMAND_MS).slice(1 - MAX_COMMANDS);
    id = Math.max(at, (commands?.at(-1)?.id ?? 0) + 1);
    return [...waiting, { id, at, name, value }];
  });
  if (!saved) throw new AppError('RATE_LIMITED');
  return { id };
}

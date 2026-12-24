import { kv } from 'sdk';

// The televisions a person has signed in. Telegram's server takes signed data
// for about a day, and a television cannot get new data by itself. So whenever
// Luna opens inside Telegram or on the computer, it learns here which
// televisions have older data and sends them its own, see public/js/tv-link.js.

const MAX_TELEVISIONS = 5;
/** Data that is only a little newer is not worth a message. */
const NEWER_BY_SECONDS = 3 * 3600;
/** A television that got nothing for so long is forgotten. */
const TTL = 30 * 86_400;

const keyOf = userId => `televisions:${userId}`;

export const isTelevision = id => typeof id === 'string' && /^[\w-]{43}$/.test(id);

async function change(userId, update) {
  let current = await kv.get(keyOf(userId));
  for (let attempt = 0; attempt < 5; attempt++) {
    const result = await kv.compareAndSwap(keyOf(userId), current, update(current ?? []), { ttl: TTL });
    if (result.ok) return;
    current = result.value;
  }
  throw new Error('The televisions kept changing');
}

/** `signedAt`: when Telegram signed the caller's data. `due`: the televisions whose data is older. */
export async function listTelevisions(userId, signedAt) {
  const list = await kv.get(keyOf(userId)) ?? [];
  return { count: list.length, due: list.filter(tv => signedAt - tv.signedAt >= NEWER_BY_SECONDS).map(({ id }) => id) };
}

export const rememberTelevision = (userId, id, signedAt) => change(userId, list => [{ id, signedAt }, ...list.filter(tv => tv.id !== id)].slice(0, MAX_TELEVISIONS));

/** Without an `id` all of them. */
export const forgetTelevisions = (userId, id) => change(userId, list => (id ? list.filter(tv => tv.id !== id) : []));

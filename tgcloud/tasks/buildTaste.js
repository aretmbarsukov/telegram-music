import { tasks } from 'sdk';
import { buildTaste } from '../lib/my-vibe.js';

const MAX_ROUNDS = 25;

/** Queued by My Vibe once a day per listener. A run has 3 seconds, so it does a part and queues the next one. */
export default async function run({ userId, round = 1 }) {
  const more = await buildTaste(userId, { first: round === 1 });
  if (more && round < MAX_ROUNDS) await tasks.enqueue('buildTaste', { userId, round: round + 1 });
}

import { tasks } from 'sdk';
import { buildTaste } from '../lib/my-vibe.js';

const MAX_ROUNDS = 3;

/** Queued by My Vibe once a day per listener. One run looks up a part of the tracks and queues the next. */
export default async function run({ userId, round = 1 }) {
  const left = await buildTaste(userId);
  if (left && round < MAX_ROUNDS) await tasks.enqueue('buildTaste', { userId, round: round + 1 });
}

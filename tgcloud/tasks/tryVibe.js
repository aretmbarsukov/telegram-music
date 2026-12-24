import { db, sql } from 'sdk/db';
import { getMyVibe } from '../lib/my-vibe.js';

/** A run is stopped after 3 seconds, and every request takes a part of a second. */
const STEP = 5;

/**
 * What My Vibe would play next, to check a change on a real library before a
 * deploy: `tgcloud run` executes the local code. It records no plays, only the
 * cached answers of YouTube may change.
 * userId: by default the listener with the most plays
 */
export default async function run({ userId = null, settings = {}, count = 20 } = {}) {
  const listener = userId ?? (await db.all(sql`SELECT user_id FROM playback_history GROUP BY user_id ORDER BY count(*) DESC LIMIT 1`))[0]?.user_id;
  const session = [];
  const lines = [];
  while (session.length < count) {
    const { tracks, note } = await getMyVibe(listener, { limit: STEP, settings, session: [...session] });
    if (note) lines.push(`! ${note}`);
    if (!tracks.length) break;
    for (const track of tracks) {
      session.push(track.videoId);
      lines.push(`${Object.values(track.why).join(' ')} | ${track.title} | ${track.channel}`);
    }
  }
  return lines.join('\n');
}

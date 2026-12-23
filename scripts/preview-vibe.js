// What My Vibe would play for a listener, with the live library and the real
// YouTube, before a deploy. Nothing is stored except the count of YouTube quota.
// Copy this file to tgcloud/tasks/previewVibe.js of a scratch copy, then:
//   npx tgcloud run tasks/previewVibe '{ userId: 1 }'
// The copy must not be deployed.
import { db } from 'sdk/db';
import { recommendationSeeds } from '../schema.js';
import * as vibe from '../lib/my-vibe.js';

const STREAM = 25;
const VARIANTS = { calm: { mood: 'calm' }, workout: { activity: 'workout' }, unfamiliar: { character: 'unfamiliar' }, favorite: { character: 'favorite' } };

export default async function previewVibe({ userId, budget = { lookups: 40, searches: 6 } }) {
  // Writes are dropped; what the taste build stores is handed to getMyVibe below.
  let tasteRow;
  db.insert = () => ({ values: row => ({ onConflictDoUpdate: () => ({ run: async () => { if (row.sourceKey?.startsWith('taste:')) tasteRow = row; } }) }) });
  const select = db.select.bind(db);
  db.select = (...columns) => ({
    from: table => ({
      where: condition => {
        const query = select(...columns).from(table).where(condition);
        return { all: () => query.all(), get: () => (table === recommendationSeeds ? tasteRow : query.get()) };
      },
    }),
  });

  const line = track => `${track.familiar ? '♥ ' : ''}${track.title} | ${track.channel} | ${track.reason}`;
  if (vibe.buildTaste) {
    await vibe.buildTaste(userId, { budget });
    const { map, genres } = tasteRow.candidates;
    console.log('TASTE MAP', map.length, JSON.stringify(genres), `\n${map.slice(0, 40).map(song => `${song.score} ${song.title} | ${song.artist} | ${song.label ?? ''}`).join('\n')}`);
  }
  const session = [];
  const lines = [];
  while (session.length < STREAM) {
    const { tracks, notice } = await vibe.getMyVibe(userId, { session });
    if (!tracks.length) break;
    session.push(...tracks.map(track => track.videoId));
    lines.push(...tracks.map(line), ...(notice ? [`(${notice})`] : []));
  }
  console.log(`STREAM\n${lines.join('\n')}`);
  for (const [name, settings] of Object.entries(VARIANTS)) {
    const { tracks } = await vibe.getMyVibe(userId, { limit: 8, settings });
    console.log(`${name.toUpperCase()}\n${tracks.map(line).join('\n')}`);
  }
}

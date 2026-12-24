import { api } from 'sdk';
import { db, eq } from 'sdk/db';
import { playlists } from '../schema.js';
import { textsIn } from './texts.js';
import { getUser } from './users.js';

/** One message per sync that brought new tracks, unless the user turned them off. */
export async function notifyAddedTracks(source, tracks) {
  if (!tracks.length) return;
  const user = await getUser(source.ownerId);
  if (user?.notificationsEnabled === false) return;
  const playlist = await db.select().from(playlists).where(eq(playlists.id, source.playlistId)).get();
  const say = textsIn(user?.language);
  const name = playlist?.title ?? source.cachedTitle ?? say('someYouTubePlaylist');
  const lines = tracks.slice(0, 10).map(track => `• ${track.title.slice(0, 160)}`);
  if (tracks.length > lines.length) lines.push(say('moreTracks', { count: tracks.length - lines.length }));
  try {
    await api.sendMessage({ chat_id: source.ownerId, text: [say('newTracks', { name: name.slice(0, 180) }), ...lines].join('\n') });
  } catch (error) {
    // For example, the user blocked the bot. The sync itself succeeded.
    console.warn('Could not send new-track notification', error?.description ?? error?.message);
  }
}

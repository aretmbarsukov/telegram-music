import { isoDurationToSeconds } from './util.js';

const singleLine = value => value.replace(/\s+/g, ' ').trim();

/** Extended M3U with official YouTube links only. `playlist` comes from getPlaylist(). */
export function buildM3u(playlist) {
  const lines = ['#EXTM3U', `#PLAYLIST:${singleLine(playlist.name) || 'Luna playlist'}`];
  for (const { track } of playlist.items) {
    const label = [track.channel, track.title].filter(part => part?.trim()).map(singleLine).join(' - ') || 'YouTube video';
    lines.push(`#EXTINF:${isoDurationToSeconds(track.duration)},${label}`, `https://www.youtube.com/watch?v=${track.id}`);
  }
  return `${lines.join('\n')}\n`;
}

export function m3uFileName(title) {
  const cleaned = singleLine(title).replace(/[\\/:*?"<>|]/g, '-').replace(/\.+$/, '').slice(0, 80).trim();
  return `${cleaned || 'luna-playlist'}.m3u`;
}

/** Official link that opens the whole playlist in YouTube Music or YouTube. */
export function backgroundPlaybackUrl(playlist) {
  if (playlist.youtube) return `https://music.youtube.com/playlist?list=${playlist.youtube.youtubeId}`;
  const ids = playlist.items.slice(0, 50).map(item => item.track.id);
  return ids.length ? `https://www.youtube.com/watch_videos?video_ids=${ids.join(',')}` : null;
}

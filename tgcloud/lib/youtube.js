import { fetch, kv } from 'sdk';
import { getYouTubeApiKey, YOUTUBE_DAILY_QUOTA_LIMIT } from './config.js';
import { YouTubeError } from './errors.js';
import { isOwnSong } from './songs.js';
import { isoDurationToSeconds } from './util.js';

// Official YouTube Data API v3 client. Every request reserves its cost from a
// daily budget first, so the app stops before Google's own limit does.

const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be']);

/** `{ kind: 'playlist' | 'video', id }`, or null for anything that is not a YouTube link. */
export function parseYouTubeUrl(raw) {
  const match = /^https?:\/\/([^/?#]+)([^?#]*)(?:\?([^#]*))?/i.exec(String(raw).trim());
  if (!match) return null;
  const host = match[1].toLowerCase().replace(/:\d+$/, '');
  if (!HOSTS.has(host)) return null;
  const path = match[2];
  const param = name => (match[3] ?? '').split('&').find(part => part.startsWith(`${name}=`))?.slice(name.length + 1);
  const list = param('list');
  if (list && /^[\w-]{1,100}$/.test(list)) return { kind: 'playlist', id: list };
  let video = host.endsWith('youtu.be') ? path.split('/').filter(Boolean)[0] : param('v');
  video ??= path.match(/\/(?:embed|shorts)\/([^/?]+)/)?.[1];
  return video && /^[\w-]{11}$/.test(video) ? { kind: 'video', id: video } : null;
}

const quotaKey = () => `youtube-quota:${new Date().toISOString().slice(0, 10)}`;

/** False once My Vibe should stop searching, so sync and the search tab still work today. */
export const hasSpareQuota = async () => (await kv.get(quotaKey()) ?? 0) < YOUTUBE_DAILY_QUOTA_LIMIT * 0.6;

async function reserveQuota(cost) {
  const key = quotaKey();
  const used = await kv.incr(key, cost, { ttl: 3 * 86_400 });
  if (used <= YOUTUBE_DAILY_QUOTA_LIMIT) return;
  await kv.incr(key, -cost);
  throw new YouTubeError('Daily YouTube API quota budget reached', 'daily_quota_budget_reached');
}

async function request(path, params, cost = 1) {
  const key = await getYouTubeApiKey();
  if (!key) throw new YouTubeError('YouTube Data API is not configured', 'api_key_missing');
  const query = Object.entries({ ...params, key }).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&');
  const url = `https://www.googleapis.com/youtube/v3/${path}?${query}`;
  // There are no timers here, so a retry is immediate and there is only one.
  for (let attempt = 0; ; attempt++) {
    await reserveQuota(cost);
    let response;
    try {
      response = await fetch(url);
    } catch (error) {
      if (attempt) {
        console.error('YouTube API is unreachable', String(error?.message ?? error).replaceAll(key, '***'));
        throw new YouTubeError('Could not reach YouTube API', 'network_error');
      }
      continue;
    }
    if (response.ok) return response.json();
    const payload = await response.json().catch(() => null);
    const reason = payload?.error?.errors?.[0]?.reason ?? `http_${response.status}`;
    const retryable = response.status >= 500 || reason === 'backendError';
    if (retryable && !attempt) continue;
    throw new YouTubeError(reason === 'quotaExceeded' ? 'YouTube API quota is exhausted' : `YouTube API request failed (${reason})`, reason);
  }
}

function thumbnail(sizes) {
  return sizes?.maxres?.url ?? sizes?.standard?.url ?? sizes?.high?.url ?? sizes?.medium?.url ?? sizes?.default?.url ?? null;
}

export async function getPlaylist(id) {
  const result = await request('playlists', { part: 'snippet,contentDetails,status', id, maxResults: '1' });
  const item = result.items?.[0];
  if (!item || item.status?.privacyStatus !== 'public') throw new YouTubeError('Playlist is missing or is not public', 'playlist_unavailable');
  return { id: item.id, title: item.snippet?.title || 'YouTube playlist', thumbnail: thumbnail(item.snippet?.thumbnails), itemCount: item.contentDetails?.itemCount ?? 0 };
}

/** YouTube's automatic mixes ("RD…") are endless and change on every request. */
export const isMix = playlistId => playlistId.startsWith('RD');

/** All items of a playlist; of a mix, only the first page (50 tracks). */
export async function getPlaylistItems(id) {
  const tracks = [];
  let pageToken;
  let pages = 0;
  do {
    const result = await request('playlistItems', { part: 'snippet,contentDetails', playlistId: id, maxResults: '50', ...(pageToken ? { pageToken } : {}) });
    for (const item of result.items ?? []) {
      tracks.push({
        sourceItemId: item.id ?? `unavailable-${tracks.length}`,
        videoId: item.contentDetails?.videoId ?? item.snippet?.resourceId?.videoId ?? null,
        title: item.snippet?.title || 'Unavailable video',
        // `channelTitle` is whoever made the playlist; the track's artist is the video owner.
        channel: item.snippet?.videoOwnerChannelTitle ?? item.snippet?.channelTitle ?? null,
        channelId: item.snippet?.videoOwnerChannelId ?? null,
        thumbnail: thumbnail(item.snippet?.thumbnails),
        duration: null,
        availability: /^(deleted|private) video$/i.test(item.snippet?.title ?? '') ? 'UNAVAILABLE' : 'AVAILABLE',
      });
    }
    pageToken = isMix(id) ? undefined : result.nextPageToken;
    if (++pages >= 100 && pageToken) throw new YouTubeError('Playlist exceeds the current import page limit', 'playlist_too_large');
  } while (pageToken);
  return tracks;
}

function videoDetail(item) {
  return {
    videoId: item.id,
    title: item.snippet?.title || 'YouTube video',
    channel: item.snippet?.channelTitle ?? null,
    channelId: item.snippet?.channelId ?? null,
    thumbnail: thumbnail(item.snippet?.thumbnails),
    duration: item.contentDetails?.duration ?? null,
    embeddable: item.status?.embeddable,
    privacyStatus: item.status?.privacyStatus ?? null,
    liveBroadcastContent: item.snippet?.liveBroadcastContent ?? null,
    categoryId: item.snippet?.categoryId ?? null,
    language: item.snippet?.defaultAudioLanguage ?? item.snippet?.defaultLanguage ?? null,
    published: Date.parse(item.snippet?.publishedAt) || null,
    views: Number(item.statistics?.viewCount) || 0,
    // "https://en.wikipedia.org/wiki/Hip_hop_music" -> "Hip_hop_music"; plain "Music" says nothing.
    genres: (item.topicDetails?.topicCategories ?? []).map(url => url.split('/').at(-1)).filter(genre => genre !== 'Music'),
  };
}

/** Details of up to 50 videos; missing videos are left out. */
export async function getVideos(ids) {
  if (!ids.length) return [];
  const result = await request('videos', { part: 'snippet,contentDetails,status,statistics,topicDetails', id: ids.join(','), maxResults: '50' });
  return (result.items ?? []).map(videoDetail);
}

export async function getVideo(id) {
  const [video] = await getVideos([id]);
  if (!video) throw new YouTubeError('Video is missing or unavailable', 'video_unavailable');
  return video;
}

async function listVideoIds(playlistId) {
  try {
    const result = await request('playlistItems', { part: 'contentDetails', playlistId, maxResults: '50' });
    return [...new Set((result.items ?? []).map(item => item.contentDetails?.videoId).filter(Boolean))];
  } catch (error) {
    if (error instanceof YouTubeError && ['playlistNotFound', 'playlistItemsNotAccessible', 'http_404'].includes(error.reason)) return [];
    throw error;
  }
}

/**
 * Tracks YouTube plays after a video: the first page of its automatic mix.
 * Costs 1 quota unit against 100 for a search. Not every video has a mix.
 */
export const getSimilarIds = async videoId => (await listVideoIds(`RD${videoId}`)).filter(id => id !== videoId);

/**
 * The 50 most viewed videos of a channel, the most viewed first, for 1 quota
 * unit. Google does not document this list, and "- Topic" channels have none.
 */
export const getPopularIds = channelId => listVideoIds(`UULP${channelId.slice(2)}`);

/** The 50 latest videos of a channel without Shorts and streams, also undocumented. */
export const getLatestIds = channelId => listVideoIds(`UULF${channelId.slice(2)}`);

/** Regional music chart. Costs 1 quota unit, so it backs the cold start of My Vibe. */
export async function getTrendingMusic(regionCode) {
  const result = await request('videos', { part: 'snippet,contentDetails,status,statistics,topicDetails', chart: 'mostPopular', videoCategoryId: '10', regionCode, maxResults: '50' });
  return (result.items ?? []).map(videoDetail);
}

/**
 * Video ids for a music search. `search.list` costs 100 units: cache the results.
 * short: under 4 minutes, so songs and not hour-long compilations
 * popular: the most viewed first, because general words bring up spam otherwise
 */
export async function searchVideoIds(query, { maxResults = 25, short = false, popular = false, language } = {}) {
  const result = await request('search', {
    part: 'snippet',
    q: query,
    ...(short ? { videoDuration: 'short' } : {}),
    ...(popular ? { order: 'viewCount' } : {}),
    ...(language ? { relevanceLanguage: language } : {}),
    type: 'video',
    videoCategoryId: '10',
    videoEmbeddable: 'true',
    maxResults: String(maxResults),
    safeSearch: 'none',
  }, 100);
  return [...new Set((result.items ?? []).map(item => item.id?.videoId).filter(id => /^[\w-]{11}$/.test(id ?? '')))];
}

export function isPlayable(video, { minSeconds, maxSeconds }) {
  if (video.embeddable === false) return false;
  if (video.privacyStatus && video.privacyStatus !== 'public') return false;
  if (video.liveBroadcastContent && video.liveBroadcastContent !== 'none') return false;
  const seconds = isoDurationToSeconds(video.duration);
  return seconds >= minSeconds && seconds <= maxSeconds;
}

/** "Artist - Song", on the artist's own channel also "Artist | Song" */
export const hasSongTitle = ({ title, channel }) => /\s[-–—]\s/.test(title) || (/\s\|\s/.test(title) && isOwnSong({ title, channel }));

/** Music by its category or by its title: some artists file their songs under other categories. */
export const looksLikeMusic = video => !video.categoryId || video.categoryId === '10' || hasSongTitle(video);

export const NON_MUSIC_TITLE = /\b(?:podcasts?|reviews?|reactions?|interviews?|commentary|tutorials?|analysis|explained|documentar(?:y|ies)|movies?|films?|livestreams?|live\s+streams?|radio|full\s+albums?|compilations?|top\s+\d+)\b|(?:подкаст|обзор|реакци|интервью|стрим|эфир|разбор|документал|фильм|огляд|реакці|інтерв['’]ю|стрім|ефір|розбір|документал|фільм|критик|émission|critique|en\s+direct)/iu;

/** Search for the Mini App: songs of 1 to 10 minutes, without podcasts, reviews and the like. */
export async function searchMusicTracks(query) {
  const ids = await searchVideoIds(query, { maxResults: 20 });
  const byId = new Map((await getVideos(ids)).map(video => [video.videoId, video]));
  return ids.map(id => byId.get(id))
    .filter(video => video && isPlayable(video, { minSeconds: 60, maxSeconds: 600 }) && !NON_MUSIC_TITLE.test(video.title))
    .map(video => ({ ...video, availability: 'AVAILABLE' }));
}

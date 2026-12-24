// Small pure helpers shared by the desktop UI.

export function escapeHtml(value = '') {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

/** A sign from the sprite in index.html. */
export const icon = name => `<svg class="icon" aria-hidden="true"><use href="#icon-${name}"/></svg>`;

/** What stands where YouTube has no title for a video, from YouTube or from our server, and our words for it. */
const NO_TITLE = new Map([
  ...['Deleted video', 'Private video', 'Unavailable video'].map(title => [title, 'videoGone']),
  ...['YouTube video', 'YouTube metadata expired'].map(title => [title, 'videoUntitled']),
]);
export const titleText = (title, tr) => (NO_TITLE.has(title) ? tr(NO_TITLE.get(title)) : title);

export function formatDuration(value = '') {
  const text = String(value ?? '');
  const match = text.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return text;
  const hours = Number(match[1] || 0);
  const minutes = Number(match[2] || 0);
  const seconds = Number(match[3] || 0);
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

export function safeThumbnail(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && (url.hostname === 'i.ytimg.com' || url.hostname === 'img.youtube.com' || url.hostname.endsWith('.ytimg.com'))) return url.href;
  } catch { /* Missing or malformed thumbnail. */ }
  return '';
}

const YOUTUBE_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'];

export function parseVideoId(raw) {
  try {
    const url = new URL(String(raw).trim());
    let id = '';
    if (url.hostname === 'youtu.be') id = url.pathname.split('/').filter(Boolean)[0] || '';
    else if (YOUTUBE_HOSTS.includes(url.hostname)) {
      id = url.searchParams.get('v') || '';
      if (!id) id = url.pathname.match(/\/(?:embed|shorts|live)\/([^/?]+)/)?.[1] || '';
    }
    return /^[\w-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function parsePlaylistId(raw) {
  try {
    const url = new URL(String(raw).trim());
    if (!YOUTUBE_HOSTS.includes(url.hostname)) return null;
    const id = url.searchParams.get('list');
    return id && /^[\w-]+$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

const PALETTES = [
  ['#5b3fd1', '#c06cf0'], ['#1f6f8b', '#58c7c2'], ['#8a3b5c', '#f08a8a'],
  ['#2f4d9e', '#7aa2ff'], ['#7a4a1f', '#f0b35a'], ['#2d6b45', '#7fd69b'],
];

export function paletteFor(id = '') {
  let hash = 0;
  for (const char of String(id)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return PALETTES[hash % PALETTES.length];
}

const $ = selector => document.querySelector(selector);
const audio = $('#audio');
const status = $('#status');
const playlistsView = $('#view-playlists');
const playlistView = $('#view-playlist');
const playerBar = $('#player-bar');
const installButton = $('#install-btn');

let token = '';
let queue = [];
let queueIndex = -1;
audio.preload = 'auto';

function updateMediaSession() {
  if (!('mediaSession' in navigator)) return;
  const track = queue[queueIndex];
  if (track && typeof MediaMetadata !== 'undefined') {
    const artwork = track.thumbnail ? [{ src: track.thumbnail, sizes: '512x512', type: 'image/jpeg' }] : [];
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title || 'YouTube track',
      artist: track.channel || 'YouTube',
      album: $('#playlist-name').textContent || 'Luna',
      artwork,
    });
  }
  navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
  const handler = (action, callback) => {
    try { navigator.mediaSession.setActionHandler(action, callback); } catch { /* Unsupported action. */ }
  };
  handler('play', () => audio.play().catch(() => undefined));
  handler('pause', () => audio.pause());
  handler('previoustrack', () => playAt(Math.max(0, queueIndex - 1)));
  handler('nexttrack', () => playAt(Math.min(queue.length - 1, queueIndex + 1)));
  handler('seekto', details => {
    if (Number.isFinite(details.seekTime)) audio.currentTime = details.seekTime;
  });
}

function prefetchTrack(track) {
  if (track) void api(`/api/tracks/${encodeURIComponent(track.id)}/prefetch`, { method: 'POST' }).catch(() => undefined);
}

function readToken() {
  const fromHash = new URLSearchParams(location.hash.slice(1)).get('tk');
  if (fromHash) {
    token = fromHash;
    localStorage.setItem('luna-web-token', token);
    history.replaceState(null, '', location.pathname + location.search);
    return;
  }
  token = localStorage.getItem('luna-web-token') || '';
}

function setStatus(message) {
  status.textContent = message;
  status.hidden = !message;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(body || `HTTP ${response.status}`);
  }
  return response.status === 204 ? null : response.json();
}

function showPlaylists(playlists) {
  playlistView.hidden = true;
  playlistsView.hidden = false;
  const container = $('#playlists');
  container.replaceChildren();
  if (!playlists.length) {
    setStatus('У тебе ще немає плейлистів. Додай їх у Telegram-застосунку.');
    return;
  }
  setStatus('');
  for (const playlist of playlists) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'card';
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    const name = document.createElement('b');
    name.textContent = playlist.name;
    const count = document.createElement('small');
    count.textContent = `${playlist.trackCount ?? 0} треків`;
    card.append(swatch, name, count);
    card.addEventListener('click', () => openPlaylist(playlist.id));
    container.append(card);
  }
}

async function openPlaylist(id) {
  try {
    setStatus('Завантажуємо плейлист…');
    const detail = await api(`/api/playlists/${encodeURIComponent(id)}`);
    playlistsView.hidden = true;
    playlistView.hidden = false;
    $('#playlist-name').textContent = detail.name;
    $('#playlist-note').textContent = detail.items.some(item => item.track?.downloaded)
      ? 'Частина треків збережена на сервері — грає без YouTube.'
      : 'Треки грають через офіційний YouTube-потік або iframe у Telegram.';
    queue = detail.items.map(item => ({
      id: item.track.id,
      title: item.track.title,
      channel: item.track.channel || '',
      thumbnail: item.track.thumbnail || '',
    })).filter(track => /^[\w-]{11}$/.test(track.id));
    queue.slice(0, 3).forEach(prefetchTrack);
    renderTracks();
    setStatus('');
  } catch (error) {
    setStatus(`Не вдалося відкрити плейлист: ${error.message}`);
  }
}

function renderTracks() {
  const container = $('#tracks');
  container.replaceChildren();
  queue.forEach((track, index) => {
    const row = document.createElement('div');
    row.className = 'track';
    const number = document.createElement('span');
    number.textContent = String(index + 1).padStart(2, '0');
    number.style.color = 'var(--color-muted)';
    const info = document.createElement('span');
    const title = document.createElement('b');
    title.textContent = track.title;
    const channel = document.createElement('small');
    channel.textContent = track.channel;
    info.append(title, channel);
    const play = document.createElement('button');
    play.type = 'button';
    play.className = 'primary';
    play.textContent = '▶';
    play.addEventListener('click', () => playAt(index));
    row.append(number, info, play);
    container.append(row);
  });
}

async function playAt(index) {
  if (!queue[index]) return;
  queueIndex = index;
  const track = queue[index];
  $('#now-title').textContent = track.title;
  $('#now-channel').textContent = track.channel;
  playerBar.hidden = false;
  updateMediaSession();
  prefetchTrack(queue[index + 1]);
  const url = `/api/tracks/${encodeURIComponent(track.id)}/audio-stream?webToken=${encodeURIComponent(token)}`;
  audio.src = url;
  try {
    await audio.play();
    $('#play-btn').textContent = 'Ⅱ';
    setStatus('');
  } catch (error) {
    setStatus(`Не вдалося запустити аудіо: ${error.message}. Спробуй повторно після завантаження треку в Telegram.`);
  }
}

$('#play-btn').addEventListener('click', () => {
  if (audio.paused) audio.play().then(() => { $('#play-btn').textContent = 'Ⅱ'; }).catch(() => undefined);
  else { audio.pause(); $('#play-btn').textContent = '▶'; }
});
$('#prev-btn').addEventListener('click', () => playAt(Math.max(0, queueIndex - 1)));
$('#next-btn').addEventListener('click', () => playAt(Math.min(queue.length - 1, queueIndex + 1)));
$('#back-btn').addEventListener('click', () => showPlaylistsFromCache());
audio.addEventListener('ended', () => { if (queueIndex < queue.length - 1) playAt(queueIndex + 1); });
audio.addEventListener('pause', () => { $('#play-btn').textContent = '▶'; updateMediaSession(); });
audio.addEventListener('play', () => { $('#play-btn').textContent = 'Ⅱ'; updateMediaSession(); });

let cachedPlaylists = [];
function showPlaylistsFromCache() { showPlaylists(cachedPlaylists); }

$('#vibe-btn').addEventListener('click', async () => {
  try {
    setStatus('Збираємо вайб…');
    const vibe = await api('/api/vibe');
    queue = (vibe.tracks || []).map(track => ({
      id: track.videoId || track.id,
      title: track.title || 'YouTube track',
      channel: track.channelTitle || track.channel || '',
      thumbnail: track.thumbnail || '',
    })).filter(track => /^[\w-]{11}$/.test(track.id));
    queue.slice(0, 3).forEach(prefetchTrack);
    renderTracks();
    playlistsView.hidden = true;
    playlistView.hidden = false;
    $('#playlist-name').textContent = 'Мій вайб';
    $('#playlist-note').textContent = vibe.notice || 'Персональна добірка з твоєї бібліотеки.';
    setStatus('');
    if (queue.length) playAt(0);
  } catch (error) {
    setStatus(`Не вдалося зібрати вайб: ${error.message}`);
  }
});

let deferredInstall = null;
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  deferredInstall = event;
  installButton.hidden = false;
});
installButton.addEventListener('click', async () => {
  if (deferredInstall) {
    deferredInstall.prompt();
    await deferredInstall.userChoice;
    deferredInstall = null;
    installButton.hidden = true;
    return;
  }
  const mobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
  installButton.textContent = mobile
    ? 'Додай у головний екран через меню браузера'
    : 'У меню браузера вибери «Встановити застосунок»';
});
if (window.matchMedia('(display-mode: standalone)').matches) installButton.hidden = true;

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => undefined);

readToken();
if (!token) {
  setStatus('Відкрий бота, надішли /web і натисни кнопку з посиланням на цей плеєр.');
} else {
  api('/api/me')
    .then(() => api('/api/playlists'))
    .then(playlists => { cachedPlaylists = playlists; showPlaylists(playlists); })
    .catch(error => setStatus(`Помилка входу: ${error.message}. Отримай нове посилання через /web у боті.`));
}

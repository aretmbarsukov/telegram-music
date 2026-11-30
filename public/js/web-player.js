const $ = selector => document.querySelector(selector);
const audio = $('#audio');
const status = $('#status');
const playlistsView = $('#view-playlists');
const playlistView = $('#view-playlist');
const playerBar = $('#player-bar');
const installButton = $('#install-btn');
const youtubeStage = $('#web-youtube-stage');

let token = '';
let playlists = [];
let queue = [];
let queueIndex = -1;
let shuffleEnabled = false;
let repeatMode = 0;
let playRequestId = 0;
let sleepTimer = null;
let toastTimer = null;
let streamStartTimer = null;
let youtubePlayer = null;
let youtubePlayerReady = false;
let youtubeFallbackActive = false;
let youtubeFallbackPlaying = false;

function safeArtwork(value) {
  try {
    const url = new URL(value, location.origin);
    if (url.protocol !== 'https:' && url.origin !== location.origin) return '';
    if (url.origin !== location.origin && !['i.ytimg.com', 'img.youtube.com'].includes(url.hostname) && !url.hostname.endsWith('.ytimg.com')) return '';
    return url.href;
  } catch { return ''; }
}

function artNode(url, className, fallback = '♫') {
  const node = document.createElement('div');
  node.className = className;
  const safeUrl = safeArtwork(url);
  if (safeUrl) {
    const img = document.createElement('img');
    img.src = safeUrl;
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.remove(), { once: true });
    node.append(img);
  } else {
    const glyph = document.createElement('span');
    glyph.className = 'cover-glyph';
    glyph.textContent = fallback;
    node.append(glyph);
  }
  return node;
}

function readToken() {
  const fromHash = new URLSearchParams(location.hash.slice(1)).get('tk');
  try {
    if (fromHash) {
      token = fromHash;
      localStorage.setItem('luna-web-token', token);
      history.replaceState(null, '', `${location.pathname}${location.search}`);
    } else token = localStorage.getItem('luna-web-token') || '';
  } catch {
    token = fromHash || '';
  }
}

function setStatus(message = '', kind = '') {
  status.textContent = message;
  status.classList.toggle('error', kind === 'error');
  status.hidden = !message;
}

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3600);
}

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      ...options,
      headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new Error('Немає зв’язку із сервером. Перевір інтернет і спробуй ще раз.');
  }
  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json') ? await response.json().catch(() => null) : null;
  if (!response.ok) throw new Error(payload?.error || `Помилка сервера (${response.status})`);
  return response.status === 204 ? null : payload;
}

function showPlaylists() {
  playlistView.hidden = true;
  playlistsView.hidden = false;
  setStatus('');
  $('#empty-playlists').hidden = playlists.length > 0;
  renderPlaylistCards();
}

function renderPlaylistCards() {
  const term = $('#playlist-search').value.trim().toLocaleLowerCase('uk');
  const visible = playlists.filter(item => item.name.toLocaleLowerCase('uk').includes(term));
  $('#empty-playlists').hidden = visible.length > 0 || playlists.length === 0;
  $('#empty-playlists').textContent = playlists.length ? 'Не знайшла такого плейлиста.' : 'Поки немає плейлистів. Додай музику в Telegram — вона з’явиться тут.';
  const container = $('#playlists');
  container.replaceChildren();
  for (const playlist of visible) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'playlist-card';
    card.setAttribute('aria-label', `Відкрити ${playlist.name}`);
    const cover = artNode(playlist.artworkUrl, 'playlist-cover');
    const playGlyph = document.createElement('span');
    playGlyph.className = 'card-play';
    playGlyph.setAttribute('aria-hidden', 'true');
    playGlyph.textContent = '▶';
    cover.append(playGlyph);
    const meta = document.createElement('span');
    meta.className = 'playlist-card-meta';
    const name = document.createElement('b');
    name.textContent = playlist.name;
    const count = document.createElement('small');
    count.textContent = `${playlist.trackCount ?? 0} треків`;
    meta.append(name, count);
    card.append(cover, meta);
    card.addEventListener('click', () => openPlaylist(playlist.id));
    container.append(card);
  }
}

function formatTime(value) {
  if (!Number.isFinite(value) || value < 0) return '0:00';
  const seconds = Math.floor(value);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function isPlaying() {
  return youtubeFallbackActive ? youtubeFallbackPlaying : !audio.paused;
}

function clearStreamFallback() {
  if (streamStartTimer) clearTimeout(streamStartTimer);
  streamStartTimer = null;
}

function stopYouTubeFallback() {
  youtubeFallbackActive = false;
  youtubeFallbackPlaying = false;
  youtubeStage.hidden = true;
  try { youtubePlayer?.pauseVideo(); } catch { /* Player may still be loading. */ }
}

function pauseCurrentPlayback() {
  if (youtubeFallbackActive) {
    youtubePlayer?.pauseVideo();
    return;
  }
  audio.pause();
}

function resumeCurrentPlayback() {
  if (youtubeFallbackActive) {
    youtubePlayer?.playVideo();
    return;
  }
  audio.play().catch(() => setStatus('Не вдалося відновити потокове відтворення. Спробуй ще раз.', 'error'));
}

function renderTracks() {
  const term = $('#track-search').value.trim().toLocaleLowerCase('uk');
  const visible = queue.map((track, index) => ({ track, index })).filter(({ track }) => `${track.title} ${track.channel}`.toLocaleLowerCase('uk').includes(term));
  $('#empty-tracks').hidden = visible.length > 0 || queue.length === 0;
  $('#empty-tracks').textContent = queue.length ? 'Не знайшла такого треку.' : 'У цьому плейлисті ще немає треків.';
  const container = $('#tracks');
  container.replaceChildren();
  for (const { track, index } of visible) {
    const row = document.createElement('div');
    row.className = `track-row${index === queueIndex ? ' is-current' : ''}`;
    row.dataset.trackIndex = String(index);
    const number = document.createElement('span');
    number.className = 'track-number';
    number.textContent = index === queueIndex && isPlaying() ? '♫' : String(index + 1).padStart(2, '0');
    const cover = artNode(track.thumbnail, 'track-thumb');
    const info = document.createElement('span');
    info.className = 'track-copy';
    const title = document.createElement('b');
    title.textContent = track.title;
    const channel = document.createElement('small');
    channel.textContent = track.channel || 'YouTube';
    info.append(title, channel);
    const duration = document.createElement('span');
    duration.className = 'track-duration';
    duration.textContent = track.duration || '';
    const play = document.createElement('button');
    play.type = 'button';
    play.className = 'track-play';
    play.setAttribute('aria-label', `Відтворити ${track.title}`);
    play.textContent = index === queueIndex && isPlaying() ? 'Ⅱ' : '▶';
    play.addEventListener('click', () => {
      if (index === queueIndex && isPlaying()) pauseCurrentPlayback();
      else void playAt(index);
    });
    row.append(number, cover, info, duration, play);
    container.append(row);
  }
}

async function openPlaylist(id) {
  setStatus('Відкриваю плейлист…');
  try {
    const detail = await api(`/api/playlists/${encodeURIComponent(id)}`);
    queue = detail.items.map(item => ({
      id: item.track.id,
      title: item.track.title,
      channel: item.track.channel || '',
      thumbnail: item.track.thumbnail || '',
      duration: item.track.duration || '',
    })).filter(track => /^[\w-]{11}$/.test(track.id));
    $('#playlist-name').textContent = detail.name;
    $('#playlist-meta').textContent = `${queue.length} ${queue.length === 1 ? 'трек' : 'треків'} · фонове відтворення`;
    const playlist = playlists.find(item => item.id === id);
    const art = $('#playlist-art');
    const cover = artNode(playlist?.artworkUrl || queue[0]?.thumbnail, 'playlist-art');
    art.replaceWith(cover);
    cover.id = 'playlist-art';
    queueIndex = -1;
    $('#track-search').value = '';
    renderTracks();
    playlistsView.hidden = true;
    playlistView.hidden = false;
    setStatus('');
    if (queue[0]) void prefetchTrack(queue[0]);
  } catch (error) {
    setStatus(error.message, 'error');
  }
}

async function prefetchTrack(track) {
  if (!track) return;
  try { await api(`/api/tracks/${encodeURIComponent(track.id)}/prefetch`, { method: 'POST' }); } catch { /* Direct playback reports stream failures. */ }
}

function shuffleQueue(startIndex) {
  const current = queue[startIndex];
  const rest = queue.filter((_, index) => index !== startIndex);
  for (let index = rest.length - 1; index > 0; index--) {
    const target = Math.floor(Math.random() * (index + 1));
    [rest[index], rest[target]] = [rest[target], rest[index]];
  }
  queue = [current, ...rest];
  queueIndex = 0;
}

function setPlayingUi(playing) {
  const button = $('#play-btn');
  button.textContent = playing ? 'Ⅱ' : '▶';
  button.setAttribute('aria-label', playing ? 'Пауза' : 'Відтворити');
  button.classList.remove('is-loading');
  updateMediaSession();
  renderTracks();
}

async function playAt(index) {
  if (!queue[index]) return;
  const requestId = ++playRequestId;
  clearStreamFallback();
  stopYouTubeFallback();
  queueIndex = index;
  const track = queue[index];
  $('#now-title').textContent = track.title;
  $('#now-channel').textContent = track.channel || 'YouTube';
  const nowArt = artNode(track.thumbnail, 'now-art');
  $('#now-art').replaceWith(nowArt);
  nowArt.id = 'now-art';
  playerBar.hidden = false;
  $('#play-btn').classList.add('is-loading');
  setStatus('Запускаю фоновий аудіопотік…');
  updateMediaSession();
  updateFavorite();
  renderTracks();
  void prefetchTrack(queue[index + 1]);
  audio.src = `/api/tracks/${encodeURIComponent(track.id)}/audio-stream?webToken=${encodeURIComponent(token)}`;
  streamStartTimer = setTimeout(() => {
    if (requestId === playRequestId && audio.paused && audio.readyState < 2) playThroughYouTube(track);
  }, 2500);
  try {
    await audio.play();
    if (requestId === playRequestId) {
      clearStreamFallback();
      setStatus('');
    }
  } catch (error) {
    if (requestId !== playRequestId || error?.name === 'AbortError') return;
    if (error?.name === 'NotAllowedError') setStatus('Натисни відтворення, щоб дозволити аудіо.', 'error');
    else playThroughYouTube(track);
  }
}

function createYouTubePlayer() {
  if (!window.YT?.Player || youtubePlayer) return;
  youtubePlayer = new window.YT.Player('web-youtube-player', {
    width: '100%',
    height: '100%',
    playerVars: { autoplay: 0, playsinline: 1, rel: 0, origin: location.origin, controls: 1 },
    events: {
      onReady: () => {
        youtubePlayerReady = true;
        const track = queue[queueIndex];
        if (youtubeFallbackActive && track) youtubePlayer.loadVideoById(track.id);
      },
      onStateChange: event => {
        const state = event.data;
        youtubeFallbackPlaying = state === window.YT.PlayerState.PLAYING;
        if (state === window.YT.PlayerState.PLAYING) {
          setStatus('Відтворюється через офіційний YouTube-плеєр.');
          setPlayingUi(true);
        } else if (state === window.YT.PlayerState.PAUSED) setPlayingUi(false);
        else if (state === window.YT.PlayerState.ENDED) {
          youtubeFallbackPlaying = false;
          if (repeatMode === 2) youtubePlayer.playVideo();
          else nextTrack();
        }
      },
      onError: () => setStatus('YouTube не дозволив відтворення цього відео у вбудованому плеєрі.', 'error'),
    },
  });
}

function loadYouTubeApi() {
  if (window.YT?.Player) {
    createYouTubePlayer();
    return;
  }
  if (document.querySelector('script[data-luna-youtube-api]')) return;
  const previousReady = window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady = () => {
    previousReady?.();
    createYouTubePlayer();
  };
  const script = document.createElement('script');
  script.src = 'https://www.youtube.com/iframe_api';
  script.async = true;
  script.dataset.lunaYoutubeApi = 'true';
  script.onerror = () => setStatus('Не вдалося завантажити YouTube-плеєр.', 'error');
  document.head.append(script);
}

function playThroughYouTube(track) {
  if (!track || queue[queueIndex]?.id !== track.id || youtubeFallbackActive) return;
  clearStreamFallback();
  youtubeFallbackActive = true;
  youtubeFallbackPlaying = false;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  youtubeStage.hidden = false;
  setStatus('Офіційний YouTube-плеєр готовий. Натисни ▶ у відео.');
  const start = () => {
    if (!youtubePlayerReady || !youtubePlayer || queue[queueIndex]?.id !== track.id) return;
    youtubePlayer.loadVideoById(track.id);
  };
  if (youtubePlayerReady) start();
  else {
    loadYouTubeApi();
    const readyTimer = setInterval(() => {
      if (!youtubePlayerReady) return;
      window.clearInterval(readyTimer);
      start();
    }, 100);
    setTimeout(() => window.clearInterval(readyTimer), 10_000);
  }
}

function updateMediaSession() {
  if (!('mediaSession' in navigator)) return;
  const track = queue[queueIndex];
  if (track && typeof MediaMetadata !== 'undefined') {
    const artwork = safeArtwork(track.thumbnail);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title || 'Luna',
      artist: track.channel || 'YouTube',
      album: $('#playlist-name').textContent || 'Luna',
      artwork: artwork ? [{ src: artwork, sizes: '512x512', type: 'image/jpeg' }] : [],
    });
  }
  navigator.mediaSession.playbackState = isPlaying() ? 'playing' : 'paused';
  const handler = (action, callback) => {
    try { navigator.mediaSession.setActionHandler(action, callback); } catch { /* Not supported by this browser. */ }
  };
  handler('play', resumeCurrentPlayback);
  handler('pause', pauseCurrentPlayback);
  handler('stop', () => { pauseCurrentPlayback(); if (!youtubeFallbackActive) audio.currentTime = 0; });
  handler('previoustrack', () => void playAt(Math.max(0, queueIndex - 1)));
  handler('nexttrack', () => void nextTrack());
  handler('seekto', details => { if (Number.isFinite(details.seekTime)) youtubeFallbackActive ? youtubePlayer?.seekTo(details.seekTime, true) : audio.currentTime = details.seekTime; });
  handler('seekbackward', details => { const offset = details.seekOffset || 10; youtubeFallbackActive ? youtubePlayer?.seekTo(Math.max(0, (youtubePlayer.getCurrentTime?.() || 0) - offset), true) : audio.currentTime = Math.max(0, audio.currentTime - offset); });
  handler('seekforward', details => { const offset = details.seekOffset || 10; youtubeFallbackActive ? youtubePlayer?.seekTo((youtubePlayer.getCurrentTime?.() || 0) + offset, true) : audio.currentTime = Math.min(audio.duration || Infinity, audio.currentTime + offset); });
}

function updateFavorite() {
  const favorites = new Set();
  try { JSON.parse(localStorage.getItem('luna-web-favorites') || '[]').forEach(id => favorites.add(id)); } catch { /* Ignore unavailable storage. */ }
  const id = queue[queueIndex]?.id;
  const button = $('#favorite-btn');
  const liked = id && favorites.has(id);
  button.classList.toggle('is-favorite', Boolean(liked));
  button.textContent = liked ? '♥' : '♡';
  button.setAttribute('aria-pressed', String(Boolean(liked)));
}

function toggleFavorite() {
  const id = queue[queueIndex]?.id;
  if (!id) return;
  let favorites = [];
  try { favorites = JSON.parse(localStorage.getItem('luna-web-favorites') || '[]'); } catch { /* Storage may be disabled. */ }
  favorites = favorites.includes(id) ? favorites.filter(value => value !== id) : [...favorites, id];
  try { localStorage.setItem('luna-web-favorites', JSON.stringify(favorites)); } catch { /* Ignore unavailable storage. */ }
  updateFavorite();
  toast(favorites.includes(id) ? 'Додано до улюбленого на цьому пристрої.' : 'Прибрано з улюбленого.');
}

function updateTimeline() {
  if (youtubeFallbackActive && youtubePlayer?.getDuration) {
    const duration = youtubePlayer.getDuration();
    const current = youtubePlayer.getCurrentTime();
    if (Number.isFinite(duration) && duration > 0) {
      $('#seek').value = String(Math.round((current / duration) * 1000));
      $('#current-time').textContent = formatTime(current);
      $('#duration').textContent = formatTime(duration);
    }
    return;
  }
  if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
  $('#seek').value = String(Math.round((audio.currentTime / audio.duration) * 1000));
  $('#current-time').textContent = formatTime(audio.currentTime);
  $('#duration').textContent = formatTime(audio.duration);
}

function nextTrack() {
  if (!queue.length) return;
  if (queueIndex < queue.length - 1) void playAt(queueIndex + 1);
  else if (repeatMode === 1) void playAt(0);
}

function previousTrack() {
  const currentTime = youtubeFallbackActive ? youtubePlayer?.getCurrentTime?.() || 0 : audio.currentTime;
  if (currentTime > 3) {
    if (youtubeFallbackActive) youtubePlayer?.seekTo(0, true);
    else audio.currentTime = 0;
    return;
  }
  void playAt(Math.max(0, queueIndex - 1));
}

function setRepeatMode(next) {
  repeatMode = next % 3;
  const button = $('#repeat-btn');
  button.classList.toggle('is-active', repeatMode !== 0);
  button.textContent = repeatMode === 2 ? '↻¹' : '↻';
  const label = repeatMode === 0 ? 'Повтор вимкнено' : repeatMode === 1 ? 'Повтор плейлиста' : 'Повтор треку';
  button.title = label;
  button.setAttribute('aria-label', label);
}

async function playAll(shuffle = false) {
  if (!queue.length) return;
  if (shuffle) shuffleQueue(0);
  else queueIndex = 0;
  await playAt(queueIndex);
}

function applyTheme(theme) {
  const selected = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = selected;
  document.querySelector('meta[name="theme-color"]').content = selected === 'dark' ? '#101013' : '#f5f5f7';
  $('#theme-btn').textContent = selected === 'dark' ? '☀' : '☾';
  try { localStorage.setItem('luna-web-theme', selected); } catch { /* Ignore unavailable storage. */ }
}

$('#back-btn').addEventListener('click', showPlaylists);
$('#playlist-search').addEventListener('input', renderPlaylistCards);
$('#track-search').addEventListener('input', renderTracks);
$('#play-all-btn').addEventListener('click', () => void playAll(shuffleEnabled));
$('#shuffle-btn').addEventListener('click', () => {
  shuffleEnabled = !shuffleEnabled;
  $('#shuffle-btn').setAttribute('aria-pressed', String(shuffleEnabled));
  $('#shuffle-toggle').classList.toggle('is-active', shuffleEnabled);
  if (shuffleEnabled && queueIndex >= 0) shuffleQueue(queueIndex);
});
$('#shuffle-toggle').addEventListener('click', () => {
  shuffleEnabled = !shuffleEnabled;
  $('#shuffle-toggle').classList.toggle('is-active', shuffleEnabled);
  $('#shuffle-btn').setAttribute('aria-pressed', String(shuffleEnabled));
});
$('#repeat-btn').addEventListener('click', () => setRepeatMode(repeatMode + 1));
$('#prev-btn').addEventListener('click', previousTrack);
$('#next-btn').addEventListener('click', nextTrack);
$('#play-btn').addEventListener('click', () => {
  if (!isPlaying()) {
    if (queueIndex < 0 && queue.length) void playAt(0);
    else resumeCurrentPlayback();
  } else pauseCurrentPlayback();
});
$('#seek').addEventListener('input', event => {
  const ratio = Number(event.target.value) / 1000;
  if (youtubeFallbackActive && youtubePlayer?.getDuration) youtubePlayer.seekTo(ratio * youtubePlayer.getDuration(), true);
  else if (Number.isFinite(audio.duration)) audio.currentTime = ratio * audio.duration;
});
$('#favorite-btn').addEventListener('click', toggleFavorite);
$('#theme-btn').addEventListener('click', () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
$('#sleep-timer').addEventListener('change', event => {
  clearTimeout(sleepTimer);
  const minutes = Number(event.target.value);
  $('#sleep-cancel').hidden = !minutes;
  if (minutes) {
    sleepTimer = setTimeout(() => {
      pauseCurrentPlayback();
      $('#sleep-timer').value = '0';
      $('#sleep-cancel').hidden = true;
      toast('Таймер сну зупинив відтворення.');
    }, minutes * 60_000);
    toast(`Таймер сну · ${minutes} хв`);
  }
});
$('#sleep-cancel').addEventListener('click', () => {
  clearTimeout(sleepTimer);
  $('#sleep-timer').value = '0';
  $('#sleep-cancel').hidden = true;
  toast('Таймер сну вимкнено.');
});

audio.addEventListener('timeupdate', updateTimeline);
audio.addEventListener('durationchange', updateTimeline);
audio.addEventListener('play', () => { clearStreamFallback(); setPlayingUi(true); setStatus(''); });
audio.addEventListener('pause', () => setPlayingUi(false));
audio.addEventListener('waiting', () => $('#play-btn').classList.add('is-loading'));
audio.addEventListener('canplay', () => $('#play-btn').classList.remove('is-loading'));
audio.addEventListener('ended', () => {
  if (repeatMode === 2) {
    audio.currentTime = 0;
    audio.play().catch(() => undefined);
  } else {
    setPlayingUi(false);
    nextTrack();
  }
});
audio.addEventListener('error', () => {
  if (!queue[queueIndex]) return;
  $('#play-btn').classList.remove('is-loading');
  if (youtubeFallbackActive) return;
  playThroughYouTube(queue[queueIndex]);
});

document.addEventListener('keydown', event => {
  if (event.target?.closest?.('input,select,button')) return;
  if (event.code === 'Space') {
    event.preventDefault();
    $('#play-btn').click();
  } else if (event.code === 'ArrowRight') youtubeFallbackActive ? youtubePlayer?.seekTo((youtubePlayer.getCurrentTime?.() || 0) + 10, true) : Number.isFinite(audio.duration) && (audio.currentTime = Math.min(audio.duration, audio.currentTime + 10));
  else if (event.code === 'ArrowLeft') youtubeFallbackActive ? youtubePlayer?.seekTo(Math.max(0, (youtubePlayer.getCurrentTime?.() || 0) - 10), true) : Number.isFinite(audio.duration) && (audio.currentTime = Math.max(0, audio.currentTime - 10));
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
  } else {
    const mobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
    toast(mobile ? 'У меню браузера обери «Додати на головний екран».' : 'У меню браузера обери «Встановити Luna».');
  }
});
if (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone) installButton.hidden = true;
try { applyTheme(localStorage.getItem('luna-web-theme') || 'light'); } catch { applyTheme('light'); }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => undefined);
loadYouTubeApi();
setInterval(updateTimeline, 500);

readToken();
if (!token) {
  setStatus('Відкрий бота, надішли /web і скористайся персональним посиланням.', 'error');
} else {
  api('/api/me')
    .then(() => api('/api/playlists'))
    .then(rows => {
      playlists = rows;
      showPlaylists();
    })
    .catch(error => setStatus(`${error.message} Отримай нове посилання через /web у боті.`, 'error'));
}

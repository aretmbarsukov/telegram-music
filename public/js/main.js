// Luna desktop player for Telegram Desktop / Telegram Web.
// One long-lived YouTube player + PlayerQueue sit outside the views, so moving
// between Home, Vibe, Search and playlists never interrupts playback. Views are
// re-rendered as HTML strings; all interaction goes through a handful of
// delegated listeners registered once with a shared AbortSignal.

import { PlayerQueue } from './player-queue.js';
import { YouTubePlayer } from './youtube-player.js';
import { bindPlaybackShortcuts } from './keyboard.js';
import { bindMediaSession } from './media-keys.js';
import { initializeTelegramWebApp, applyTelegramTheme } from './telegram-bridge.js';
import { MINI_PLAYER_POSITIONS, bindFloatingDrag, floatingClearance, floatingPoint, normalizeFloating, normalizePosition } from './mini-player.js';
import { createApiClient } from './api.js';
import { escapeHtml as esc, formatDuration, formatTime, paletteFor, parsePlaylistId, parseVideoId, safeThumbnail } from './format.js';

const SETTINGS_KEY = 'luna:settings-v1';
const VIBE_STALE_MS = 15 * 60_000;

const telegram = window.Telegram?.WebApp;
const localApi = ['localhost', '127.0.0.1'].includes(location.hostname);
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const tr = (key, vars) => {
  let text = window.LunaI18n?.t?.(key) || key;
  if (vars) for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value));
  return text;
};

// ---------- settings ----------
function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
    return {
      theme: ['light', 'dark', 'system'].includes(saved.theme) ? saved.theme : 'system',
      volume: Number.isFinite(saved.volume) ? Math.min(100, Math.max(0, saved.volume)) : 80,
      muted: Boolean(saved.muted),
      miniPlayer: normalizePosition(saved.miniPlayer),
      miniFloating: normalizeFloating(saved.miniFloating),
    };
  } catch {
    return { theme: 'system', volume: 80, muted: false, miniPlayer: normalizePosition(), miniFloating: normalizeFloating() };
  }
}
const settings = loadSettings();
function saveSettings() {
  try {
    const previous = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {};
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...previous, ...settings }));
  } catch { /* Storage is optional. */ }
}

// ---------- state ----------
const state = {
  me: null,
  playlists: [],
  tracks: {},
  favorites: [],
  recent: [],
  vibe: null,
  vibeFetchedAt: 0,
  vibeLoading: false,
  search: { query: '', status: 'idle', results: [], error: '' },
  route: { name: 'home', id: null },
  connection: { status: 'loading', message: '' },
  queueOpen: false,
  fullPlayerOpen: false,
  playback: { playing: false, loading: false, currentTime: 0, duration: 0 },
  rows: [],
};
const playlistDetails = new Map();
let health = null;
let healthPromise = null;
let seeking = false;
let lastRecorded = null;
let vibeExtending = false;
let toastTimer = null;

async function getHealth() {
  if (health) return health;
  healthPromise ||= fetch('/api/health').then(response => {
    if (!response.ok) throw new Error(`API ${response.status}`);
    return response.json();
  }).then(data => { health = data; return data; }).catch(() => { healthPromise = null; return null; });
  return healthPromise;
}

const api = createApiClient({
  telegram,
  localApi,
  getHealth,
  setConnection: (message, status) => setConnection(status, message),
});

const queue = new PlayerQueue();
// Playback goes through the official YouTube player; the server audio stream is not used.
const engine = new YouTubePlayer();

// ---------- helpers ----------
function rememberTrack(row) {
  const id = row?.videoId || row?.id;
  if (!id) return null;
  const previous = state.tracks[id] || {};
  state.tracks[id] = {
    id,
    title: row.title || previous.title || 'YouTube',
    channel: row.channel || previous.channel || 'YouTube',
    thumbnail: row.thumbnail || previous.thumbnail || '',
    duration: row.duration || previous.duration || '',
    availability: row.availability || previous.availability || 'AVAILABLE',
  };
  return id;
}

function notify(message) {
  const toast = $('#toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2800);
}

function setConnection(status, message = '') {
  state.connection = { status, message };
  const badge = $('#connection-banner');
  if (!badge) return;
  badge.hidden = status === 'ready';
  badge.dataset.status = status;
  badge.querySelector('span').textContent = message;
}

function cover(art, seed, className = '') {
  const url = safeThumbnail(art);
  const [a, b] = paletteFor(seed);
  return url
    ? `<span class="art ${className}"><img src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer"></span>`
    : `<span class="art ${className}" style="background:linear-gradient(135deg,${a},${b})" aria-hidden="true">♫</span>`;
}

function playlistArt(playlist) {
  const detail = playlistDetails.get(playlist.id);
  const firstThumb = detail?.ids?.map(id => state.tracks[id]?.thumbnail).find(Boolean);
  return playlist.artwork || firstThumb || '';
}

function trackCountLabel(count) {
  return tr('trackCount', { count });
}

// ---------- data loading ----------
async function bootstrap() {
  setConnection('loading', tr('connecting'));
  const ready = await getHealth();
  if (!ready) {
    setConnection('error', tr('apiUnavailable'));
    render();
    return;
  }
  if (!telegram?.initData && !(localApi && health.devAuthEnabled)) {
    setConnection('error', tr('openInTelegram'));
    render();
    return;
  }
  try {
    const [me, playlists, history, favorites] = await Promise.all([
      api('/api/me'),
      api('/api/playlists'),
      api('/api/history'),
      api('/api/favorites'),
    ]);
    state.me = me;
    state.playlists = playlists.map(mapPlaylistSummary);
    playlistsRefreshedAt = Date.now();
    state.recent = [...new Set(history.map(rememberTrack).filter(Boolean))];
    state.favorites = favorites.map(rememberTrack).filter(Boolean);
    setConnection('ready');
  } catch (error) {
    setConnection('error', tr('libraryFailed', { message: error.message }));
  }
  render();
  const deepLink = new URLSearchParams(location.search);
  if (deepLink.get('view') === 'vibe' && !location.hash) navigate('#/vibe');
  const playId = deepLink.get('play');
  if (playId) void playPlaylist(playId);
}

function mapPlaylistSummary(p) {
  return {
    id: p.id,
    name: p.name,
    artwork: p.artworkUrl || '',
    trackCount: p.trackCount || 0,
    updated: new Date(p.updatedAt).getTime(),
    youtube: p.youtube || null,
  };
}

let playlistsRefreshedAt = 0;
// Re-read the playlist list (names, counts, sync state) so tracks synced from
// YouTube show up without reopening the Mini App. Throttled.
async function refreshPlaylists({ includeCurrent = false } = {}) {
  if (state.connection.status === 'error' || !state.me || Date.now() - playlistsRefreshedAt < 15_000) return;
  playlistsRefreshedAt = Date.now();
  try {
    const rows = await api('/api/playlists');
    const before = new Map(state.playlists.map(p => [p.id, p]));
    state.playlists = rows.map(mapPlaylistSummary);
    for (const p of state.playlists) {
      const old = before.get(p.id);
      if (old && (old.trackCount !== p.trackCount || old.updated !== p.updated)) playlistDetails.delete(p.id);
    }
    if (includeCurrent && state.route.name === 'playlist' && state.route.id) await loadPlaylist(state.route.id, { force: true });
    renderSidebar();
    if (state.route.name !== 'search') renderView();
  } catch { /* Keep the current list. */ }
}

async function loadPlaylist(id, { force = false } = {}) {
  if (!force && playlistDetails.has(id)) return playlistDetails.get(id);
  const data = await api(`/api/playlists/${encodeURIComponent(id)}`);
  const detail = {
    id: data.id,
    name: data.name,
    ids: data.items.map(item => rememberTrack(item.track)),
    itemIds: Object.fromEntries(data.items.map(item => [item.track.id, item.id])),
    youtube: data.youtube || null,
  };
  playlistDetails.set(id, detail);
  const summary = state.playlists.find(p => p.id === id);
  if (summary) {
    summary.name = detail.name;
    summary.trackCount = detail.ids.length;
  }
  return detail;
}

async function loadVibe({ refresh = false, append = false, quiet = false } = {}) {
  if (state.vibeLoading) return [];
  // After a failed first load there is nothing to append to, so load from the top.
  if (append && !state.vibe?.rows?.length) append = false;
  if (append && !state.vibe.nextCursor) {
    if (!quiet) notify(tr('vibeNoMore'));
    return [];
  }
  state.vibeLoading = true;
  if (state.route.name === 'vibe') renderView();
  try {
    // My Vibe recommendations: new tracks only (nothing from the user's own
    // playlists or likes), ranked on the server and paged with a cursor.
    const params = new URLSearchParams({ limit: '20' });
    if (append && !refresh && state.vibe?.nextCursor) params.set('cursor', state.vibe.nextCursor);
    const data = await api(`/api/recommendations/my-vibe?${params}`);
    const incoming = (data?.tracks || []).map(row => {
      const id = rememberTrack(row);
      return id ? { id, reason: row.reason || '' } : null;
    }).filter(Boolean);
    const rows = append ? [...(state.vibe?.rows || []), ...incoming] : incoming;
    const unique = [...new Map(rows.map(row => [row.id, row])).values()];
    state.vibe = { rows: unique, ids: unique.map(row => row.id), notice: data?.notice || '', nextCursor: data?.nextCursor || null };
    state.vibeFetchedAt = Date.now();
    if (append && !incoming.length && !quiet) notify(tr('vibeNoMore'));
    return incoming.map(row => row.id);
  } catch (error) {
    notify(tr('vibeFailed', { message: error.message }));
    state.vibe ||= { rows: [], ids: [], notice: error.message, nextCursor: null };
    return [];
  } finally {
    state.vibeLoading = false;
    if (state.route.name === 'vibe') renderView();
  }
}

async function runSearch(query) {
  const text = query.trim();
  if (text.length < 2) {
    notify(tr('searchMinQuery'));
    return;
  }
  state.search = { query: text, status: 'loading', results: [], error: '' };
  renderView();
  try {
    const data = await api(`/api/youtube/search?q=${encodeURIComponent(text)}`);
    const results = (data?.tracks || []).filter(row => row.videoId);
    for (const row of results) rememberTrack(row);
    state.search = { query: text, status: results.length ? 'results' : 'empty', results, error: '' };
  } catch (error) {
    state.search = { query: text, status: 'error', results: [], error: error.message };
  }
  if (state.route.name === 'search') renderView();
}

// ---------- playback ----------
function startTrack(id) {
  if (!id) return;
  lastRecorded = null;
  engine.load(id, { autoplay: true });
  renderNowPlaying();
  syncMediaSession();
  renderQueue();
  highlightRows();
}

function playIds(ids, startId, context) {
  const playable = ids.filter(id => state.tracks[id]?.availability !== 'UNAVAILABLE');
  if (!playable.length) {
    notify(tr('nothingToPlay'));
    return;
  }
  const first = queue.load(playable, { startId: playable.includes(startId) ? startId : null, context });
  startTrack(first);
}

async function playPlaylist(id, { shuffle = false } = {}) {
  try {
    const detail = await loadPlaylist(id);
    if (shuffle) queue.setShuffle(true);
    playIds(detail.ids, null, { type: 'playlist', id });
  } catch (error) {
    notify(tr('playlistFailed', { message: error.message }));
  }
}

function step(direction, reason = 'manual') {
  if (direction < 0 && engine.currentTime > 3) {
    engine.seek(0);
    return;
  }
  const id = direction > 0 ? queue.next(reason) : queue.previous();
  if (id) {
    startTrack(id);
    if (direction > 0) void maybeExtendVibe();
    return;
  }
  if (direction > 0 && queue.context?.type === 'vibe') {
    void maybeExtendVibe(true);
    return;
  }
  if (reason === 'ended') notify(tr('queueFinished'));
  renderNowPlaying();
}

// My Vibe plays endlessly: when the queue gets close to its end, the next
// page of recommendations is appended. The server keeps producing new pages
// (and starts over from the top once everything was played).
async function maybeExtendVibe(advance = false) {
  if (queue.context?.type !== 'vibe' || vibeExtending) return;
  if (!advance && queue.snapshot().upcoming.length > 3) return;
  vibeExtending = true;
  try {
    const before = queue.length;
    // Two tries: a page can come back empty while the server is still
    // gathering the next batch from YouTube.
    for (let attempt = 0; attempt < 2 && queue.length === before; attempt++) {
      if (state.vibe && !state.vibe.nextCursor) break;
      queue.enqueue(await loadVibe({ append: true, quiet: true }));
    }
    if (!advance) return;
    if (queue.length > before) {
      const id = queue.next('manual');
      if (id) startTrack(id);
    } else if (state.vibe?.ids?.length) {
      // Nothing new to add: start the vibe over instead of stopping.
      playIds(state.vibe.ids, null, { type: 'vibe' });
    } else {
      notify(tr('vibeNoMore'));
    }
  } finally {
    vibeExtending = false;
  }
}

function recordPlayback(id) {
  if (!id || lastRecorded === id) return;
  lastRecorded = id;
  if (!state.recent.includes(id)) state.recent.unshift(id);
  else state.recent = [id, ...state.recent.filter(item => item !== id)];
  api('/api/history', { method: 'POST', body: JSON.stringify({ videoId: id }) }).catch(() => {});
}

function setVolume(percent) {
  settings.volume = Math.round(Math.min(100, Math.max(0, percent)));
  settings.muted = settings.volume === 0 ? settings.muted : false;
  engine.setVolume(settings.volume / 100);
  engine.setMuted(settings.muted);
  saveSettings();
}

function toggleMute() {
  settings.muted = !settings.muted;
  if (!settings.muted && settings.volume === 0) settings.volume = 50;
  engine.setVolume(settings.volume / 100);
  engine.setMuted(settings.muted);
  saveSettings();
}

// ---------- favourites & playlist edits ----------
async function toggleFavorite(id) {
  if (!id) return;
  const wasFavorite = state.favorites.includes(id);
  try {
    await api(`/api/favorites/${encodeURIComponent(id)}`, { method: wasFavorite ? 'DELETE' : 'POST' });
    state.favorites = wasFavorite ? state.favorites.filter(item => item !== id) : [id, ...state.favorites];
      renderNowPlaying();
    renderView();
  } catch (error) {
    notify(tr('favoriteFailed', { message: error.message }));
  }
}

async function addToPlaylist(playlistId, videoId) {
  const track = state.tracks[videoId];
  if (!track) return;
  try {
    await api(`/api/playlists/${encodeURIComponent(playlistId)}/tracks`, {
      method: 'POST',
      body: JSON.stringify({ videoId, title: track.title, channel: track.channel }),
    });
    const summary = state.playlists.find(p => p.id === playlistId);
    if (summary) summary.trackCount += 1;
    playlistDetails.delete(playlistId);
    for (const row of state.search.results) if (row.videoId === videoId) (row.playlistIds ||= []).push(playlistId);
    notify(tr('addedTo', { name: summary?.name || '' }));
    renderSidebar();
    renderView();
  } catch (error) {
    notify(/already/i.test(error.message) ? tr('alreadyInPlaylist') : error.message);
  }
}

// ---------- modals ----------
function openModal({ title, body, submit, onSubmit, danger = false }) {
  const dialog = $('#modal');
  $('#modal-content').innerHTML = `<h2 class="modal-title">${esc(title)}</h2>${body}<p id="modal-error" class="form-error" role="alert" hidden></p><div class="modal-actions"><button type="submit" value="cancel" class="button ghost" formnovalidate>${esc(tr('cancel'))}</button><button type="button" id="modal-submit" class="button ${danger ? 'danger' : 'primary'}">${esc(submit)}</button></div>`;
  dialog.showModal();
  const submitButton = $('#modal-submit');
  submitButton.onclick = async () => {
    const error = $('#modal-error');
    error.hidden = true;
    submitButton.disabled = true;
    try {
      const result = await onSubmit({ setSubmitLabel: label => { submitButton.textContent = label; } });
      if (result !== false) dialog.close();
    } catch (failure) {
      error.textContent = failure instanceof Error ? failure.message : String(failure);
      error.hidden = false;
    } finally {
      submitButton.disabled = false;
    }
  };
  setTimeout(() => $('#modal-content input, #modal-content select')?.focus(), 30);
}

function modalError(message) {
  const error = $('#modal-error');
  error.textContent = message;
  error.hidden = false;
  return false;
}

function playlistOptions(selected) {
  return state.playlists.map(p => `<option value="${esc(p.id)}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
}

function createPlaylistModal() {
  openModal({
    title: tr('newPlaylist'),
    body: `<label class="field-label" for="playlist-name">${esc(tr('name'))}</label><input class="field" id="playlist-name" maxlength="120" placeholder="${esc(tr('playlistNamePlaceholder'))}">`,
    submit: tr('create'),
    onSubmit: async () => {
      const name = $('#playlist-name').value.trim();
      if (!name) return modalError(tr('nameRequired'));
      const created = await api('/api/playlists', { method: 'POST', body: JSON.stringify({ name }) });
      state.playlists.unshift({ id: created.id, name: created.name, artwork: '', trackCount: 0, updated: Date.now(), youtube: null });
      renderSidebar();
      navigate(`#/playlist/${created.id}`);
    },
  });
}

function importModal() {
  let preview = null;
  openModal({
    title: tr('importPlaylist'),
    body: `<p class="modal-copy">${esc(tr('importCopy'))}</p><label class="field-label" for="playlist-url">${esc(tr('playlistLink'))}</label><input class="field" id="playlist-url" placeholder="https://youtube.com/playlist?list=…"><p class="notice" id="import-preview"></p>`,
    submit: tr('check'),
    onSubmit: async ({ setSubmitLabel }) => {
      const url = $('#playlist-url').value.trim();
      if (!parsePlaylistId(url)) return modalError(parseVideoId(url) ? tr('videoNotPlaylist') : tr('invalidPlaylistLink'));
      if (!preview) {
        preview = await api('/api/youtube/preview', { method: 'POST', body: JSON.stringify({ url }) });
        if (preview.kind !== 'playlist') { preview = null; return modalError(tr('videoNotPlaylist')); }
        $('#import-preview').textContent = tr('importPreview', { title: preview.title, count: preview.itemCount });
        setSubmitLabel(tr('import'));
        return false;
      }
      const created = await api('/api/youtube/import', { method: 'POST', body: JSON.stringify({ url }) });
      state.playlists.unshift({ id: created.id, name: created.name, artwork: '', trackCount: created.trackCount, updated: Date.now(), youtube: { youtubeId: created.sourcePlaylistId } });
      renderSidebar();
      notify(tr('imported', { count: created.trackCount }));
      navigate(`#/playlist/${created.id}`);
    },
  });
  $('#playlist-url').addEventListener('input', () => {
    preview = null;
    $('#modal-submit').textContent = tr('check');
    $('#import-preview').textContent = '';
  }, { once: true });
}

function addTrackModal(playlistId) {
  openModal({
    title: tr('addTrack'),
    body: `<label class="field-label" for="video-url">${esc(tr('videoLink'))}</label><input class="field" id="video-url" placeholder="https://youtu.be/…"><label class="field-label" for="target-playlist">${esc(tr('playlist'))}</label><select class="field" id="target-playlist">${playlistOptions(playlistId)}</select>`,
    submit: tr('add'),
    onSubmit: async () => {
      const url = $('#video-url').value.trim();
      const videoId = parseVideoId(url);
      if (!videoId) return modalError(parsePlaylistId(url) ? tr('playlistNotVideo') : tr('invalidVideoLink'));
      const target = $('#target-playlist').value;
      if (!target) return modalError(tr('choosePlaylist'));
      const preview = await api('/api/youtube/preview', { method: 'POST', body: JSON.stringify({ url }) });
      if (preview.kind !== 'video') return modalError(tr('playlistNotVideo'));
      rememberTrack({ videoId, ...preview });
      await addToPlaylist(target, videoId);
    },
  });
}

function addToPlaylistModal(videoId) {
  if (!state.playlists.length) return notify(tr('createPlaylistFirst'));
  openModal({
    title: tr('addToPlaylist'),
    body: `<p class="modal-copy">${esc(state.tracks[videoId]?.title || '')}</p><label class="field-label" for="target-playlist">${esc(tr('playlist'))}</label><select class="field" id="target-playlist">${playlistOptions()}</select>`,
    submit: tr('add'),
    onSubmit: async () => { await addToPlaylist($('#target-playlist').value, videoId); },
  });
}

function renamePlaylistModal(id) {
  const playlist = state.playlists.find(p => p.id === id);
  if (!playlist) return;
  openModal({
    title: tr('rename'),
    body: `<label class="field-label" for="playlist-name">${esc(tr('name'))}</label><input class="field" id="playlist-name" maxlength="120" value="${esc(playlist.name)}">`,
    submit: tr('save'),
    onSubmit: async () => {
      const name = $('#playlist-name').value.trim();
      if (!name) return modalError(tr('nameRequired'));
      await api(`/api/playlists/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name }) });
      playlist.name = name;
      const detail = playlistDetails.get(id);
      if (detail) detail.name = name;
      renderSidebar();
      renderView();
    },
  });
}

function deletePlaylistModal(id) {
  const playlist = state.playlists.find(p => p.id === id);
  if (!playlist) return;
  openModal({
    title: tr('deletePlaylist'),
    body: `<p class="modal-copy">${esc(tr('deleteConfirm', { name: playlist.name }))}</p>`,
    submit: tr('delete'),
    danger: true,
    onSubmit: async () => {
      await api(`/api/playlists/${encodeURIComponent(id)}`, { method: 'DELETE' });
      state.playlists = state.playlists.filter(p => p.id !== id);
      playlistDetails.delete(id);
      renderSidebar();
      navigate('#/home');
    },
  });
}

async function removeFromPlaylist(playlistId, videoId) {
  const detail = playlistDetails.get(playlistId);
  const itemId = detail?.itemIds?.[videoId];
  if (!itemId) return;
  try {
    await api(`/api/playlists/${encodeURIComponent(playlistId)}/tracks/${encodeURIComponent(itemId)}`, { method: 'DELETE' });
    await loadPlaylist(playlistId, { force: true });
    renderSidebar();
    renderView();
    notify(tr('removed'));
  } catch (error) {
    notify(error.message);
  }
}

async function syncPlaylist(id) {
  try {
    notify(tr('syncing'));
    const result = await api(`/api/playlists/${encodeURIComponent(id)}/sync`, { method: 'POST' });
    await loadPlaylist(id, { force: true });
    renderView();
    notify(tr('synced', { added: result.added ?? 0, removed: result.removed ?? 0 }));
  } catch (error) {
    notify(tr('syncFailed', { message: error.message }));
  }
}

// ---------- routing ----------
function parseRoute(hash = location.hash) {
  const [, name = 'home', id = null] = hash.replace(/^#\/?/, '').match(/^([\w-]*)\/?(.*)$/) || [];
  const known = ['home', 'vibe', 'search', 'playlists', 'playlist', 'favorites', 'recent'];
  return { name: known.includes(name) ? name : 'home', id: id ? decodeURIComponent(id) : null };
}

function navigate(hash) {
  if (location.hash === hash) onRouteChange();
  else location.hash = hash;
}

function onRouteChange() {
  state.route = parseRoute();
  renderSidebar();
  renderView();
  $('#main-scroll')?.scrollTo?.({ top: 0 });
  const back = telegram?.BackButton;
  if (back) state.route.name === 'home' && !state.fullPlayerOpen ? back.hide() : back.show();
  if (state.fullPlayerOpen) setFullPlayer(false);
  if (state.route.name === 'playlist' && state.route.id) {
    // Always refetch: tracks added on YouTube arrive through the server sync.
    const hadCache = playlistDetails.has(state.route.id);
    const id = state.route.id;
    loadPlaylist(id, { force: true }).then(() => { if (state.route.id === id) { renderSidebar(); renderView(); } }).catch(error => {
      if (!hadCache && state.route.id === id) $('#view').innerHTML = emptyState(tr('playlistFailed', { message: error.message }));
    });
  }
  if (state.route.name === 'home' || state.route.name === 'playlists') void refreshPlaylists();
  if (state.route.name === 'vibe' && (!state.vibe || Date.now() - state.vibeFetchedAt > VIBE_STALE_MS) && state.connection.status !== 'error') {
    void loadVibe();
  }
  if (state.route.name === 'search') setTimeout(() => $('#search-input')?.focus(), 0);
}

// ---------- rendering ----------
function render() {
  renderSidebar();
  renderView();
  renderNowPlaying();
  renderQueue();
  renderVolume();
}

function renderSidebar() {
  const route = state.route;
  $$('[data-nav]').forEach(link => {
    const active = link.dataset.nav === route.name || (link.dataset.nav === 'playlists' && route.name === 'playlist' && !route.id);
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  const list = $('#sidebar-playlists');
  if (!list) return;
  const currentPlaylistId = queue.context?.type === 'playlist' ? queue.context.id : null;
  list.innerHTML = state.playlists.length
    ? state.playlists.map(p => `<a class="side-playlist${route.name === 'playlist' && route.id === p.id ? ' active' : ''}${currentPlaylistId === p.id ? ' is-playing' : ''}" href="#/playlist/${encodeURIComponent(p.id)}">${cover(playlistArt(p), p.id, 'art-sm')}<span class="side-playlist-text"><b>${esc(p.name)}</b><small>${esc(p.youtube ? tr('youtubePlaylist') : tr('playlist'))} · ${esc(trackCountLabel(p.trackCount))}</small></span></a>`).join('')
    : `<p class="side-empty">${esc(tr('noPlaylistsYet'))}</p>`;
  const account = $('#account-name');
  if (account && state.me) account.textContent = state.me.firstName || (state.me.username ? `@${state.me.username}` : '');
}

function emptyState(message) {
  return `<div class="empty-state">${esc(message)}</div>`;
}

function trackTable(ids, { context, reasons = null, playlistId = null, showAdd = false } = {}) {
  state.rows = ids;
  state.rowsContext = context;
  if (!ids.length) return '';
  const current = queue.current;
  const rows = ids.map((id, index) => {
    const track = state.tracks[id] || { title: id, channel: 'YouTube' };
    const unavailable = track.availability === 'UNAVAILABLE' || queue.isUnavailable(id);
    const favorite = state.favorites.includes(id);
    const extra = reasons?.[id] ? `<span class="reason">${esc(reasons[id])}</span>` : '';
    return `<div class="track-row${id === current ? ' is-current' : ''}${unavailable ? ' is-unavailable' : ''}" role="row" data-row="${index}" data-id="${esc(id)}" tabindex="-1">
      <span class="col-index" role="cell"><span class="index-number">${index + 1}</span><span class="index-eq" aria-hidden="true"><i></i><i></i><i></i></span><button class="row-play" type="button" data-action="play-row" aria-label="${esc(tr('play'))}">▶</button></span>
      <span class="col-title" role="cell">${cover(track.thumbnail, id, 'art-row')}<span class="title-text"><b title="${esc(track.title)}">${esc(track.title)}</b><small>${esc(unavailable ? tr('unavailable') : track.channel || 'YouTube')}</small></span></span>
      ${reasons ? `<span class="col-extra" role="cell">${extra}</span>` : ''}
      <span class="col-actions" role="cell">
        <button type="button" class="icon-button heart${favorite ? ' is-active' : ''}" data-action="favorite" aria-pressed="${favorite}" aria-label="${esc(tr(favorite ? 'removeFavorite' : 'addFavorite'))}" title="${esc(tr(favorite ? 'removeFavorite' : 'addFavorite'))}">${favorite ? '♥' : '♡'}</button>
        <button type="button" class="icon-button" data-action="play-next" aria-label="${esc(tr('playNext'))}" title="${esc(tr('playNext'))}">⤴</button>
        <button type="button" class="icon-button" data-action="enqueue" aria-label="${esc(tr('addToQueue'))}" title="${esc(tr('addToQueue'))}">≡+</button>
        ${showAdd ? `<button type="button" class="icon-button" data-action="add-to-playlist" aria-label="${esc(tr('addToPlaylist'))}" title="${esc(tr('addToPlaylist'))}">＋</button>` : ''}
        ${playlistId ? `<button type="button" class="icon-button" data-action="remove-from-playlist" data-playlist="${esc(playlistId)}" aria-label="${esc(tr('removeFromPlaylist'))}" title="${esc(tr('removeFromPlaylist'))}">×</button>` : ''}
      </span>
      <span class="col-duration" role="cell">${esc(formatDuration(track.duration))}</span>
    </div>`;
  }).join('');
  return `<div class="track-table${reasons ? ' has-extra' : ''}" role="table" aria-label="${esc(tr('tracks'))}">
    <div class="track-head" role="row"><span role="columnheader">#</span><span role="columnheader">${esc(tr('title'))}</span>${reasons ? `<span role="columnheader">${esc(tr('why'))}</span>` : ''}<span role="columnheader" class="sr-only">${esc(tr('actions'))}</span><span role="columnheader" class="col-duration">◷</span></div>
    ${rows}
  </div>`;
}

function pageHeader({ eyebrow, title, meta = '', art = '', seed = title, actions = '', tone }) {
  const [a] = paletteFor(tone || seed);
  return `<header class="page-header" style="--header-tint:${a}">
    ${art}
    <div class="page-header-text"><span class="eyebrow">${esc(eyebrow)}</span><h1>${esc(title)}</h1>${meta ? `<p class="page-meta">${meta}</p>` : ''}</div>
  </header>${actions ? `<div class="action-bar">${actions}</div>` : ''}`;
}

function bigPlayButton(action, extra = '') {
  return `<button type="button" class="play-fab" data-action="${action}" ${extra} aria-label="${esc(tr('play'))}" title="${esc(tr('play'))}">▶</button>`;
}

function renderView() {
  const view = $('#view');
  if (!view) return;
  const { name, id } = state.route;
  const crumb = $('#crumb');
  if (state.connection.status === 'error' && !state.playlists.length && name !== 'search') {
    view.innerHTML = pageHeader({ eyebrow: 'LUNA', title: tr('welcome') }) + emptyState(state.connection.message);
    if (crumb) crumb.textContent = tr('home');
    return;
  }
  let html = '';
  if (name === 'home') html = renderHome();
  else if (name === 'vibe') html = renderVibe();
  else if (name === 'search') html = renderSearch();
  else if (name === 'playlists') html = renderPlaylists();
  else if (name === 'playlist') html = renderPlaylist(id);
  else if (name === 'favorites') html = renderTrackPage('favorites', state.favorites, tr('favorites'), tr('favoritesEmpty'));
  else if (name === 'recent') html = renderTrackPage('recent', state.recent, tr('recent'), tr('recentEmpty'));
  if (crumb) crumb.textContent = { home: tr('home'), vibe: tr('vibe'), search: tr('search'), playlists: tr('playlists'), playlist: playlistDetails.get(id)?.name || tr('playlist'), favorites: tr('favorites'), recent: tr('recent') }[name];
  // Search keeps its input so typing is never interrupted by a re-render.
  if (name === 'search' && view.querySelector('#search-form')) {
    view.querySelector('#search-results').innerHTML = renderSearchResults();
    return;
  }
  view.innerHTML = html;
}

function greeting() {
  const hour = new Date().getHours();
  return tr(hour < 5 ? 'goodNight' : hour < 12 ? 'goodMorning' : hour < 18 ? 'goodAfternoon' : 'goodEvening');
}

function renderHome() {
  const tiles = state.playlists.slice(0, 6).map(p => `<a class="quick-tile" href="#/playlist/${encodeURIComponent(p.id)}">${cover(playlistArt(p), p.id, 'art-tile')}<b>${esc(p.name)}</b><button type="button" class="tile-play" data-action="play-playlist" data-playlist="${esc(p.id)}" aria-label="${esc(tr('play'))}">▶</button></a>`).join('');
  const recent = state.recent.slice(0, 10);
  return `<section class="home-hero"><h1>${esc(greeting())}</h1><p>${esc(tr('homeCopy'))}</p></section>
    ${tiles ? `<div class="quick-grid">${tiles}</div>` : `<div class="empty-state">${esc(tr('noPlaylistsYet'))} <button type="button" class="button primary" data-action="import">${esc(tr('importPlaylist'))}</button></div>`}
    <section class="shelf"><div class="shelf-head"><h2>${esc(tr('myVibe'))}</h2><a href="#/vibe">${esc(tr('open'))}</a></div><a class="vibe-banner" href="#/vibe"><span class="vibe-orb" aria-hidden="true"></span><span><b>${esc(tr('vibe'))}</b><small>${esc(tr('vibeCopy'))}</small></span><button type="button" class="play-fab small" data-action="play-vibe" aria-label="${esc(tr('vibePlay'))}">▶</button></a></section>
    <section class="shelf"><div class="shelf-head"><h2>${esc(tr('recentTracks'))}</h2>${recent.length ? `<a href="#/recent">${esc(tr('all'))}</a>` : ''}</div>${trackTable(recent, { context: { type: 'recent' }, showAdd: true }) || emptyState(tr('recentEmpty'))}</section>`;
}

function renderVibe() {
  const vibe = state.vibe;
  const reasons = vibe ? Object.fromEntries(vibe.rows.filter(row => row.reason).map(row => [row.id, row.reason])) : null;
  const header = pageHeader({
    eyebrow: tr('personal'),
    title: tr('vibe'),
    meta: esc(tr('vibeCopy')),
    art: '<span class="art art-header vibe-art" aria-hidden="true">✦</span>',
    tone: 'vibe',
    actions: `${bigPlayButton('play-vibe')}<button type="button" class="button ghost" data-action="vibe-refresh">${esc(tr('refresh'))}</button><button type="button" class="button ghost" data-action="vibe-more" ${state.vibeLoading ? 'disabled' : ''}>${esc(tr('more'))}</button>`,
  });
  if (!vibe && state.vibeLoading) return header + emptyState(tr('loading'));
  const notice = vibe?.notice ? `<p class="notice">${esc(vibe.notice)}</p>` : '';
  return header + notice + (trackTable(vibe?.ids || [], { context: { type: 'vibe' }, reasons, showAdd: true }) || emptyState(tr('vibeEmpty')));
}

function renderSearchResults() {
  const search = state.search;
  if (search.status === 'loading') return `<div class="skeleton" aria-label="${esc(tr('loading'))}">${'<i></i>'.repeat(6)}</div>`;
  if (search.status === 'error') return emptyState(search.error);
  if (search.status === 'empty') return emptyState(tr('noResults'));
  if (search.status === 'idle') return emptyState(tr('searchHint'));
  return trackTable(search.results.map(row => row.videoId), { context: { type: 'search' }, showAdd: true });
}

function renderSearch() {
  return `<section class="search-page"><h1>${esc(tr('search'))}</h1>
    <form id="search-form" class="search-form" role="search"><span aria-hidden="true">⌕</span><input id="search-input" type="search" autocomplete="off" value="${esc(state.search.query)}" placeholder="${esc(tr('searchPlaceholder'))}" aria-label="${esc(tr('searchPlaceholder'))}"><button class="button primary" type="submit">${esc(tr('search'))}</button></form>
    <div id="search-results">${renderSearchResults()}</div></section>`;
}

function renderPlaylists() {
  const cards = state.playlists.map(p => `<a class="card" href="#/playlist/${encodeURIComponent(p.id)}">${cover(playlistArt(p), p.id, 'art-card')}<button type="button" class="card-play" data-action="play-playlist" data-playlist="${esc(p.id)}" aria-label="${esc(tr('play'))}">▶</button><b>${esc(p.name)}</b><small>${esc(trackCountLabel(p.trackCount))}</small></a>`).join('');
  return pageHeader({
    eyebrow: tr('library'),
    title: tr('playlists'),
    actions: `<button type="button" class="button primary" data-action="create-playlist">＋ ${esc(tr('newPlaylist'))}</button><button type="button" class="button ghost" data-action="import">↧ ${esc(tr('importPlaylist'))}</button>`,
  }) + (cards ? `<div class="card-grid">${cards}</div>` : emptyState(tr('noPlaylistsYet')));
}

function renderPlaylist(id) {
  const summary = state.playlists.find(p => p.id === id);
  const detail = playlistDetails.get(id);
  if (!summary && !detail) return emptyState(state.connection.status === 'loading' ? tr('loading') : tr('playlistMissing'));
  const name = detail?.name || summary?.name || '';
  const youtube = detail?.youtube || summary?.youtube;
  const count = detail ? detail.ids.length : summary.trackCount;
  const meta = [esc(trackCountLabel(count))];
  if (youtube?.lastSuccessAt) meta.push(esc(tr('lastSync', { date: new Date(youtube.lastSuccessAt).toLocaleString() })));
  const header = pageHeader({
    eyebrow: youtube ? tr('youtubePlaylist') : tr('playlist'),
    title: name,
    meta: meta.join(' · '),
    art: cover(summary ? playlistArt(summary) : '', id, 'art-header'),
    seed: id,
    actions: `${bigPlayButton('play-playlist', `data-playlist="${esc(id)}"`)}
      <button type="button" class="icon-button big${queue.shuffle ? ' is-active' : ''}" data-action="shuffle-playlist" data-playlist="${esc(id)}" aria-label="${esc(tr('shufflePlay'))}" title="${esc(tr('shufflePlay'))}">⤨</button>
      <button type="button" class="button ghost" data-action="add-track" data-playlist="${esc(id)}">＋ ${esc(tr('addTrack'))}</button>
      ${youtube ? `<button type="button" class="button ghost" data-action="sync" data-playlist="${esc(id)}">⟳ ${esc(tr('sync'))}</button>` : ''}
      <button type="button" class="button ghost" data-action="rename" data-playlist="${esc(id)}">${esc(tr('rename'))}</button>
      <button type="button" class="button ghost danger-text" data-action="delete-playlist" data-playlist="${esc(id)}">${esc(tr('delete'))}</button>`,
  });
  if (!detail) return header + emptyState(tr('loading'));
  return header + (trackTable(detail.ids, { context: { type: 'playlist', id }, playlistId: id }) || emptyState(tr('playlistEmpty')));
}

function renderTrackPage(type, ids, title, emptyText) {
  return pageHeader({
    eyebrow: tr('library'),
    title,
    meta: esc(trackCountLabel(ids.length)),
    art: `<span class="art art-header ${type}-art" aria-hidden="true">${type === 'favorites' ? '♥' : '◷'}</span>`,
    tone: type,
    actions: ids.length ? bigPlayButton('play-rows') : '',
  }) + (trackTable(ids, { context: { type }, showAdd: true }) || emptyState(emptyText));
}

function highlightRows() {
  const current = queue.current;
  $$('.track-row').forEach(row => {
    row.classList.toggle('is-current', row.dataset.id === current);
    row.classList.toggle('is-playing', row.dataset.id === current && state.playback.playing);
  });
}

function renderNowPlaying() {
  const id = queue.current;
  const track = id ? state.tracks[id] : null;
  const favorite = Boolean(id && state.favorites.includes(id));
  const box = $('#now-playing');
  if (box) {
    // Art and title open the full player; the heart keeps its own action.
    box.innerHTML = track
      ? `<button type="button" class="now-open" data-action="open-full-player" title="${esc(tr('openPlayer'))}">${cover(track.thumbnail, id, 'art-now')}<span class="now-text"><b>${esc(track.title)}</b><small>${esc(track.channel || 'YouTube')}</small></span></button><button type="button" class="icon-button heart${favorite ? ' is-active' : ''}" data-action="favorite-current" aria-label="${esc(tr(favorite ? 'removeFavorite' : 'addFavorite'))}">${favorite ? '♥' : '♡'}</button>`
      : `<span class="art art-now" aria-hidden="true">♫</span><span class="now-text"><b>${esc(tr('nothingPlaying'))}</b><small>${esc(tr('pickTrack'))}</small></span>`;
  }
  const { playing, loading } = state.playback;
  const status = !id ? 'empty' : loading ? 'loading' : playing ? 'playing' : 'paused';
  // Every play/pause button: player bar, mini-player and full player.
  $$('[data-action="toggle"]').forEach(toggle => {
    toggle.textContent = playing ? '❚❚' : '▶';
    toggle.setAttribute('aria-label', tr(playing ? 'pause' : 'play'));
    toggle.title = `${tr(playing ? 'pause' : 'play')} (Space)`;
    toggle.classList.toggle('is-loading', loading);
    toggle.disabled = !id;
  });
  $$('[data-action="previous"], [data-action="next"]').forEach(button => { button.disabled = !id; });
  $('#player-bar')?.classList.toggle('is-empty', !id);
  $$('[data-action="shuffle"]').forEach(shuffle => {
    shuffle.classList.toggle('is-active', queue.shuffle);
    shuffle.setAttribute('aria-pressed', String(queue.shuffle));
  });
  $$('[data-action="repeat"]').forEach(repeat => {
    repeat.classList.toggle('is-active', queue.repeat !== 'off');
    repeat.dataset.mode = queue.repeat;
    repeat.textContent = queue.repeat === 'one' ? '↻¹' : '↻';
    repeat.setAttribute('aria-label', tr(`repeat_${queue.repeat}`));
    repeat.title = tr(`repeat_${queue.repeat}`);
  });
  renderMiniPlayer(id, track, status);
  renderFullPlayer(id, track, favorite);
  renderProgress();
  highlightRows();
}

function renderMiniPlayer(id, track, status) {
  const mini = $('#mini-player');
  if (!mini) return;
  mini.dataset.state = status;
  mini.classList.toggle('is-empty', !id);
  $('#mini-title').textContent = track ? track.title : tr('nothingPlaying');
  $('#mini-channel').textContent = track ? (status === 'loading' ? tr('loading') : track.channel || 'YouTube') : tr('pickTrack');
  const open = $('#mini-open');
  open.disabled = !id;
  open.setAttribute('aria-label', track ? `${tr('openPlayer')}: ${track.title}` : tr('nothingPlaying'));
  const art = $('#mini-art');
  const key = id ? `${id}|${track?.thumbnail || ''}` : '';
  if (art.dataset.key !== key) {
    art.dataset.key = key;
    art.outerHTML = (id ? cover(track?.thumbnail, id, 'art-mini') : '<span class="art art-mini" aria-hidden="true">♫</span>').replace('<span class="art', `<span id="mini-art" data-key="${esc(key)}" class="art`);
  }
}

function renderFullPlayer(id, track, favorite) {
  const panel = $('#full-player');
  if (!panel) return;
  if (!id && state.fullPlayerOpen) setFullPlayer(false);
  $('#full-title').textContent = track ? track.title : tr('nothingPlaying');
  $('#full-channel').textContent = track ? track.channel || 'YouTube' : tr('pickTrack');
  const art = $('#full-art');
  const key = id ? `${id}|${track?.thumbnail || ''}` : '';
  if (art.dataset.key !== key) {
    art.dataset.key = key;
    art.innerHTML = id ? cover(track?.thumbnail, id, 'art-full') : '<span class="art art-full" aria-hidden="true">♫</span>';
  }
  const heart = panel.querySelector('[data-action="favorite-current"]');
  heart.disabled = !id;
  heart.classList.toggle('is-active', favorite);
  heart.textContent = favorite ? '♥' : '♡';
  heart.setAttribute('aria-label', tr(favorite ? 'removeFavorite' : 'addFavorite'));
  heart.setAttribute('aria-pressed', String(favorite));
}

function renderProgress() {
  const { currentTime, duration } = state.playback;
  $$('[data-time="current"], #time-current').forEach(node => { if (!seeking) node.textContent = formatTime(currentTime); });
  $$('[data-time="total"], #time-total').forEach(node => { node.textContent = formatTime(duration); });
  const ratio = duration ? Math.min(currentTime, duration) / duration : 0;
  $$('.slider.seek').forEach(seek => {
    seek.max = String(Math.max(1, Math.floor(duration)));
    seek.disabled = !duration;
    if (!seeking) {
      seek.value = String(Math.floor(currentTime));
      seek.style.setProperty('--fill', `${ratio * 100}%`);
    }
    seek.setAttribute('aria-valuetext', `${formatTime(currentTime)} / ${formatTime(duration)}`);
  });
  // The slim mini-player bar moves with a transform: no layout work per tick.
  const fill = $('#mini-progress-fill');
  if (fill) fill.style.transform = `scaleX(${ratio})`;
}

function renderVolume() {
  const level = settings.muted ? 0 : settings.volume;
  $$('.slider.volume').forEach(range => {
    range.value = String(level);
    range.style.setProperty('--fill', `${level}%`);
  });
  $$('[data-action="mute"]').forEach(mute => {
    mute.textContent = level === 0 ? '🔇' : level < 50 ? '🔉' : '🔊';
    mute.setAttribute('aria-label', tr(settings.muted ? 'unmute' : 'mute'));
    mute.setAttribute('aria-pressed', String(settings.muted));
  });
}

function renderQueue() {
  const pane = $('#queue-pane');
  document.body.classList.toggle('queue-open', state.queueOpen);
  $$('[data-action="queue"]').forEach(toggle => {
    toggle.classList.toggle('is-active', state.queueOpen);
    toggle.setAttribute('aria-expanded', String(state.queueOpen));
  });
  if (!pane) return;
  pane.hidden = !state.queueOpen;
  if (!state.queueOpen) return;
  const snap = queue.snapshot();
  const item = (id, index, isCurrent) => {
    const track = state.tracks[id] || { title: id, channel: '' };
    return `<li class="queue-item${isCurrent ? ' is-current' : ''}${queue.isUnavailable(id) ? ' is-unavailable' : ''}" data-queue-index="${index}" draggable="${isCurrent ? 'false' : 'true'}">
      <span class="drag-handle" aria-hidden="true">⋮⋮</span>${cover(track.thumbnail, id, 'art-sm')}
      <button type="button" class="queue-title" data-action="queue-jump"><b>${esc(track.title)}</b><small>${esc(track.channel || '')}</small></button>
      ${isCurrent ? '' : `<span class="queue-tools"><button type="button" class="icon-button" data-action="queue-up" aria-label="${esc(tr('moveUp'))}">↑</button><button type="button" class="icon-button" data-action="queue-down" aria-label="${esc(tr('moveDown'))}">↓</button><button type="button" class="icon-button" data-action="queue-remove" aria-label="${esc(tr('removeFromQueue'))}">×</button></span>`}
    </li>`;
  };
  const upcoming = snap.items.map((id, index) => ({ id, index })).filter(({ index }) => index > snap.index);
  $('#queue-body').innerHTML = snap.index < 0
    ? emptyState(tr('queueEmpty'))
    : `<h3>${esc(tr('nowPlaying'))}</h3><ol class="queue-list">${item(snap.current, snap.index, true)}</ol>
       <h3>${esc(tr('nextUp'))}${queue.repeat === 'queue' ? ` · ${esc(tr('repeat_queue'))}` : ''}</h3>
       ${upcoming.length ? `<ol class="queue-list" data-droppable>${upcoming.map(({ id, index }) => item(id, index, false)).join('')}</ol>` : emptyState(tr('queueEnd'))}`;
}

// ---------- engine & queue wiring ----------
const cleanups = [];
cleanups.push(engine.on('state', ({ playing, loading }) => {
  state.playback.playing = playing;
  state.playback.loading = loading;
  renderNowPlaying();
  if (playing) recordPlayback(queue.current);
}));
cleanups.push(engine.on('time', ({ currentTime, duration }) => {
  state.playback.currentTime = currentTime;
  state.playback.duration = duration;
  renderProgress();
}));
cleanups.push(engine.on('ended', () => step(1, 'ended')));
cleanups.push(engine.on('volume', renderVolume));
cleanups.push(engine.on('error', ({ trackId }) => {
  queue.markUnavailable(trackId);
  const track = state.tracks[trackId];
  notify(tr('trackFailed', { title: track?.title || trackId }));
  const next = queue.next('error');
  if (next) startTrack(next);
  else renderNowPlaying();
}));
cleanups.push(queue.subscribe(() => renderQueue()));

// ---------- DOM events (registered once) ----------
const domController = new AbortController();
const { signal } = domController;

function rowContextIds() {
  return [...state.rows];
}

function handleAction(button, event) {
  const action = button.dataset.action;
  const row = button.closest('.track-row');
  const rowId = row?.dataset.id;
  const queueItem = button.closest('.queue-item');
  const queueIndex = queueItem ? Number(queueItem.dataset.queueIndex) : -1;
  const playlistId = button.dataset.playlist;
  switch (action) {
    case 'play-row':
      if (rowId === queue.current) engine.toggle();
      else playIds(rowContextIds(), rowId, state.rowsContext);
      break;
    case 'play-rows': playIds(rowContextIds(), null, state.rowsContext); break;
    case 'favorite': toggleFavorite(rowId); break;
    case 'favorite-current': toggleFavorite(queue.current); break;
    case 'play-next': queue.playNext(rowId); notify(tr('willPlayNext')); break;
    case 'enqueue': notify(queue.enqueue([rowId]) ? tr('addedToQueue') : tr('alreadyQueued')); break;
    case 'add-to-playlist': addToPlaylistModal(rowId); break;
    case 'remove-from-playlist': removeFromPlaylist(playlistId, rowId); break;
    case 'play-playlist':
      event.preventDefault();
      if (queue.context?.type === 'playlist' && queue.context.id === playlistId && queue.current) engine.toggle();
      else { queue.setShuffle(false); void playPlaylist(playlistId); }
      break;
    case 'shuffle-playlist': void playPlaylist(playlistId, { shuffle: true }); break;
    case 'play-vibe':
      event.preventDefault();
      (state.vibe?.ids?.length ? Promise.resolve() : loadVibe()).then(() => playIds(state.vibe?.ids || [], null, { type: 'vibe' }));
      break;
    case 'vibe-refresh': void loadVibe({ refresh: true }); break;
    case 'vibe-more': void loadVibe({ append: true }); break;
    case 'add-track': addTrackModal(playlistId); break;
    case 'sync': void syncPlaylist(playlistId); break;
    case 'rename': renamePlaylistModal(playlistId); break;
    case 'delete-playlist': deletePlaylistModal(playlistId); break;
    case 'create-playlist': createPlaylistModal(); break;
    case 'import': importModal(); break;
    case 'toggle': engine.toggle(); break;
    case 'next': step(1); break;
    case 'previous': step(-1); break;
    case 'shuffle': queue.toggleShuffle(); renderNowPlaying(); break;
    case 'repeat': queue.cycleRepeat(); renderNowPlaying(); break;
    case 'mute': toggleMute(); break;
    case 'queue': state.queueOpen = !state.queueOpen; renderQueue(); break;
    case 'queue-close': state.queueOpen = false; renderQueue(); break;
    case 'queue-jump': if (queueIndex >= 0 && queueIndex !== queue.index) startTrack(queue.jumpTo(queueIndex)); break;
    case 'queue-up': queue.move(queueIndex, Math.max(queue.index + 1, queueIndex - 1)); break;
    case 'queue-down': queue.move(queueIndex, queueIndex + 1); break;
    case 'queue-remove': queue.remove(queueIndex); break;
    case 'theme': chooseTheme(button.dataset.theme); break;
    case 'open-full-player': if (queue.current) setFullPlayer(true); break;
    case 'close-full-player': setFullPlayer(false); break;
    case 'settings': settingsModal(); break;
    case 'reload': location.reload(); break;
    default: return;
  }
}

document.addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (button && !button.disabled) {
    handleAction(button, event);
    return;
  }
}, { signal });

document.addEventListener('dblclick', event => {
  const row = event.target.closest('.track-row');
  if (!row || event.target.closest('button')) return;
  playIds(rowContextIds(), row.dataset.id, state.rowsContext);
}, { signal });

document.addEventListener('submit', event => {
  if (event.target.id !== 'search-form') return;
  event.preventDefault();
  void runSearch($('#search-input').value);
}, { signal });

// Queue drag & drop reordering.
let dragIndex = -1;
document.addEventListener('dragstart', event => {
  const item = event.target.closest?.('.queue-item');
  if (!item) return;
  dragIndex = Number(item.dataset.queueIndex);
  item.classList.add('is-dragging');
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', String(dragIndex));
}, { signal });
document.addEventListener('dragover', event => {
  if (dragIndex < 0 || !event.target.closest?.('[data-droppable]')) return;
  event.preventDefault();
  $$('.queue-item.drop-target').forEach(node => node.classList.remove('drop-target'));
  event.target.closest('.queue-item')?.classList.add('drop-target');
}, { signal });
document.addEventListener('drop', event => {
  const target = event.target.closest?.('.queue-item');
  if (dragIndex < 0 || !target) return;
  event.preventDefault();
  const to = Number(target.dataset.queueIndex);
  queue.move(dragIndex, Math.max(queue.index + 1, to));
  dragIndex = -1;
}, { signal });
document.addEventListener('dragend', () => {
  dragIndex = -1;
  $$('.queue-item.is-dragging, .queue-item.drop-target').forEach(node => node.classList.remove('is-dragging', 'drop-target'));
}, { signal });

// Seek and volume sliders (player bar and full player share the handlers).
document.addEventListener('input', event => {
  const input = event.target;
  if (input.matches?.('.slider.volume')) {
    setVolume(Number(input.value));
    renderVolume();
    return;
  }
  if (!input.matches?.('.slider.seek')) return;
  seeking = true;
  const value = Number(input.value);
  $$('[data-time="current"], #time-current').forEach(node => { node.textContent = formatTime(value); });
  $$('.slider.seek').forEach(seek => {
    seek.value = String(value);
    seek.style.setProperty('--fill', `${(value / Math.max(1, Number(seek.max))) * 100}%`);
  });
}, { signal });
document.addEventListener('change', event => {
  // The layout picker in Settings applies the new place immediately.
  if (event.target.name === 'mini-player-position') {
    chooseMiniPlayerPosition(event.target.value);
    return;
  }
  if (!event.target.matches?.('.slider.seek')) return;
  seeking = false;
  engine.seek(Number(event.target.value));
}, { signal });

// Warm up the YouTube player API on the first interaction so the first Play is quick.
const warmUp = () => { void engine.ensurePlayer().catch(() => {}); };
document.addEventListener('pointerdown', warmUp, { signal, once: true, capture: true });

cleanups.push(bindPlaybackShortcuts(document, {
  toggle: () => { if (queue.current) engine.toggle(); },
  seek: ({ delta }) => engine.seekBy(delta),
  mute: () => toggleMute(),
}));

// Headset buttons, keyboard media keys and the Windows media overlay.
const mediaKeys = bindMediaSession(navigator, {
  play: () => { if (queue.current) engine.play(); },
  pause: () => engine.pause(),
  next: () => { if (queue.current) step(1); },
  previous: () => { if (queue.current) step(-1); },
  seekBy: delta => engine.seekBy(delta),
  seekTo: seconds => engine.seek(seconds),
});
cleanups.push(mediaKeys.dispose);
function syncMediaSession() {
  const id = queue.current;
  mediaKeys.update({
    track: id ? { id, ...state.tracks[id] } : null,
    playing: state.playback.playing,
    currentTime: state.playback.currentTime,
    duration: state.playback.duration,
  });
}
cleanups.push(engine.on('state', syncMediaSession));
cleanups.push(engine.on('time', syncMediaSession));

window.addEventListener('hashchange', onRouteChange, { signal });
// Coming back to the Telegram window (e.g. after adding tracks on YouTube): refresh the library.
window.addEventListener('focus', () => { void refreshPlaylists({ includeCurrent: true }); }, { signal });
window.addEventListener('luna:lang', () => render(), { signal });

// Escape (or Telegram's Back button) folds the full player back into the mini-player.
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !state.fullPlayerOpen || $('#modal')?.open) return;
  event.preventDefault();
  setFullPlayer(false);
}, { signal });

const backButtonHandler = () => { if (state.fullPlayerOpen) setFullPlayer(false); else history.back(); };
try { telegram?.BackButton?.onClick?.(backButtonHandler); } catch { /* Optional API. */ }
cleanups.push(() => { try { telegram?.BackButton?.offClick?.(backButtonHandler); } catch { /* Optional API. */ } });

// ---------- full player ----------
function setFullPlayer(open) {
  const panel = $('#full-player');
  if (!panel || state.fullPlayerOpen === open) return;
  state.fullPlayerOpen = open;
  panel.hidden = !open;
  document.documentElement.classList.toggle('full-player-open', open);
  const back = telegram?.BackButton;
  if (back) open || state.route.name !== 'home' ? back.show() : back.hide();
  if (open) {
    renderNowPlaying();
    renderVolume();
    panel.querySelector('[data-action="close-full-player"]')?.focus();
  } else if (panel.contains(document.activeElement) || document.activeElement === document.body) {
    // Give focus back to whatever opened the full player.
    (settings.miniPlayer === 'nav-integrated' || settings.miniPlayer === 'floating' ? $('#mini-open') : $('#play-toggle'))?.focus();
  }
}

// ---------- mini-player placement ----------
const miniPlayer = $('#mini-player');
const miniSlot = $('#mini-slot');
const appShell = $('#app');
// Resolves env(safe-area-inset-*) together with Telegram's insets into pixels.
const safeProbe = document.createElement('div');
safeProbe.className = 'safe-probe';
safeProbe.setAttribute('aria-hidden', 'true');
document.body.append(safeProbe);

function safeInsets() {
  const style = window.getComputedStyle(safeProbe);
  return {
    top: parseFloat(style.paddingTop) || 0,
    right: parseFloat(style.paddingRight) || 0,
    bottom: parseFloat(style.paddingBottom) || 0,
    left: parseFloat(style.paddingLeft) || 0,
  };
}

// Telegram's viewport (it shrinks while the Mini App is collapsed) and the
// visual viewport (a soft keyboard) both bound the floating pill.
function viewportSize() {
  const heights = [window.innerHeight, window.visualViewport?.height, Number(telegram?.viewportHeight) || 0].filter(value => value > 0);
  return { width: document.documentElement.clientWidth || window.innerWidth, height: Math.min(...heights) };
}

let miniSize = { width: 0, height: 0 };
function placeFloating(point) {
  miniPlayer.style.transform = `translate3d(${Math.round(point.x)}px, ${Math.round(point.y)}px, 0)`;
}

function layoutFloating() {
  if (settings.miniPlayer !== 'floating') return;
  const rect = miniPlayer.getBoundingClientRect();
  miniSize = { width: rect.width, height: rect.height };
  placeFloating(floatingPoint(settings.miniFloating, miniSize, viewportSize(), safeInsets()));
  document.documentElement.style.setProperty('--mini-clearance', `${floatingClearance(miniSize)}px`);
}

function applyMiniPlayerPosition(position) {
  settings.miniPlayer = normalizePosition(position);
  const root = document.documentElement;
  root.dataset.miniPlayer = settings.miniPlayer;
  const compact = settings.miniPlayer === 'nav-integrated' || settings.miniPlayer === 'floating';
  // Docked modes use the full player bar; the compact modes use the mini-player.
  $('#player-bar').hidden = compact;
  miniPlayer.hidden = !compact;
  if (settings.miniPlayer === 'nav-integrated') miniSlot.append(miniPlayer);
  else appShell.append(miniPlayer);
  if (settings.miniPlayer === 'floating') {
    layoutFloating();
  } else {
    miniPlayer.style.transform = '';
    root.style.removeProperty('--mini-clearance');
  }
  $$('[name="mini-player-position"]').forEach(input => { input.checked = input.value === settings.miniPlayer; });
}

function chooseMiniPlayerPosition(position) {
  applyMiniPlayerPosition(position);
  saveSettings();
}

cleanups.push(bindFloatingDrag(miniPlayer, {
  isEnabled: () => settings.miniPlayer === 'floating',
  getViewport: viewportSize,
  getInsets: safeInsets,
  onMove: placeFloating,
  onDrop: ({ side, y, point }) => {
    settings.miniFloating = { side, y };
    placeFloating(point);
    saveSettings();
  },
}));

let layoutFrame = 0;
const scheduleLayout = () => {
  if (layoutFrame) return;
  layoutFrame = window.requestAnimationFrame(() => { layoutFrame = 0; layoutFloating(); });
};
cleanups.push(() => window.cancelAnimationFrame(layoutFrame));
window.addEventListener('resize', scheduleLayout, { signal });
window.addEventListener('luna:viewport', scheduleLayout, { signal });
window.visualViewport?.addEventListener('resize', scheduleLayout, { signal });
if (typeof window.ResizeObserver === 'function') {
  const observer = new window.ResizeObserver(scheduleLayout);
  observer.observe(miniPlayer);
  cleanups.push(() => observer.disconnect());
}

function settingsModal() {
  const options = MINI_PLAYER_POSITIONS.map(position => `<label class="layout-option">
      <input type="radio" name="mini-player-position" value="${position}" ${position === settings.miniPlayer ? 'checked' : ''}>
      <span class="layout-preview layout-${position}" aria-hidden="true"><i></i></span>
      <span class="layout-text"><b>${esc(tr(`miniPlayer_${position}`))}</b><small>${esc(tr(`miniPlayerHint_${position}`))}</small></span>
    </label>`).join('');
  openModal({
    title: tr('settings'),
    body: `<fieldset class="layout-picker"><legend class="field-label">${esc(tr('miniPlayerLayout'))}</legend>${options}</fieldset>`,
    submit: tr('done'),
    onSubmit: async () => true,
  });
}

// ---------- theme ----------
function chooseTheme(choice) {
  settings.theme = ['light', 'dark', 'system'].includes(choice) ? choice : 'system';
  document.documentElement.dataset.themeChoice = settings.theme;
  saveSettings();
  theme.sync();
  $$('[data-action="theme"]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.theme === settings.theme)));
}

cleanups.push(initializeTelegramWebApp(telegram));
const theme = applyTelegramTheme(telegram, () => settings.theme);
cleanups.push(theme.dispose);
$$('[data-action="theme"]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.theme === settings.theme)));

// ---------- unmount ----------
export function unmount() {
  domController.abort();
  for (const cleanup of cleanups.splice(0)) {
    try { cleanup(); } catch { /* Keep tearing down. */ }
  }
  engine.destroy();
  clearTimeout(toastTimer);
}
// Only when the document is really discarded (not on minimise or a bfcache hide).
window.addEventListener('pagehide', event => { if (!event.persisted) unmount(); }, { signal });

engine.setVolume(settings.volume / 100);
engine.setMuted(settings.muted);
applyMiniPlayerPosition(settings.miniPlayer);
state.route = parseRoute();
render();
onRouteChange();
void bootstrap();

window.Luna = Object.freeze({ queue, engine, unmount });

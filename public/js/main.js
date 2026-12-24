// Luna player for Telegram on computers and phones, Luna for Windows and Luna on televisions (tv/).
// One long-lived YouTube player + PlayerQueue sit outside the views, so moving
// between Home, Vibe, Search and playlists never interrupts playback. Views are
// re-rendered as HTML strings; all interaction goes through a handful of
// delegated listeners registered once with a shared AbortSignal.

import { PlayMeter } from './play-meter.js';
import { PlayerQueue } from './player-queue.js';
import { YouTubePlayer } from './youtube-player.js';
import { bindPlaybackShortcuts } from './keyboard.js';
import { bindMediaSession } from './media-keys.js';
import { createPlayLine } from './play-line.js';
import { bindReorder, bindSwipe } from './gestures.js';
import { initializeTelegramWebApp, applyTelegramTheme } from './telegram-bridge.js';
import { createApiClient, errorText, fetchHealth } from './api.js';
import { connectMiniPlayer, desktop, readPcLink } from './desktop-bridge.js';
import { tv } from './tv-bridge.js';
import { readLink, readSignature, readTvId, seal } from './tv-link.js';
import { announcePlayer, createRemote, playerId } from './remote.js';
import { cleanVibeSettings, renderVibe, updateVibe } from './vibe-view.js';
import { dress, trackLook } from './track-colours.js';
import { createTurns } from './turns.js';
import { escapeHtml as esc, formatDuration, formatTime, icon, paletteFor, parsePlaylistId, parseVideoId, safeThumbnail, titleText } from './format.js';

const SETTINGS_KEY = 'luna:settings-v1';
const CONTROLLED_KEY = 'luna:controlled';
/** So many tracks go to another player at once, and so many of its queue come back. */
const SENT_TRACKS = 50;
const TOLD_TRACKS = 15;
/** The Luna for Windows that was confirmed on this computer, see connectPc(). */
const PC_KEY = 'luna:pc';
const VIBE_STALE_MS = 15 * 60_000;
/** A television builds a long list in parts: all at once would take it seconds. */
const TV_ROWS = 60;

const telegram = desktop || tv ? null : window.Telegram?.WebApp;
const localApi = ['localhost', '127.0.0.1'].includes(location.hostname);
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
/** The layout with the menu at the bottom, see app.css: phones, and windows as narrow as one. A television opens its player and sheets the same way. */
const phone = window.matchMedia(tv ? 'all' : '(max-width: 760px), (max-height: 500px) and (hover: none)');
const hasMouse = window.matchMedia('(hover: hover)');
/** Phones and tablets control the others: Luna in Telegram there, or locally a page for fingers. */
const isHandheld = !desktop && !tv && (telegram?.initData ? ['android', 'android_x', 'ios'].includes(telegram.platform) || !hasMouse.matches : !hasMouse.matches);
const likesCalm = window.matchMedia('(prefers-reduced-motion: reduce)');
/** The language of the app. */
const lang = () => window.LunaI18n?.getLang?.() ?? 'ru';
/** A text of public/i18n.js in it. An error among `vars` is put into words, too. */
const tr = (key, vars = {}) => {
  let text = window.LunaI18n?.t?.(key) || key;
  for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, () => (value instanceof Error ? errorText(value, tr) : value));
  return text;
};
/**
 * What stays on the page is kept as `told` and put into words when it is drawn,
 * so that it follows a change of the language: an error, or [key, vars] for tr().
 */
const inWords = told => {
  if (!told) return '';
  if (told instanceof Error) return errorText(told, tr);
  const text = tr(...told);
  return text === told[0] ? '' : text; // A code of a server newer than this page.
};

// ---------- settings ----------
function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
    return {
      theme: ['light', 'dark', 'system'].includes(saved.theme) ? saved.theme : 'system',
      volume: Number.isFinite(saved.volume) ? Math.min(100, Math.max(0, saved.volume)) : 80,
      muted: Boolean(saved.muted),
      clip: Boolean(saved.clip), // Only on televisions: the video instead of the cover.
      vibe: cleanVibeSettings(saved.vibe),
    };
  } catch {
    return { theme: 'system', volume: 80, muted: false, clip: false, vibe: cleanVibeSettings() };
  }
}
const settings = loadSettings();
if (tv && settings.theme === 'system') settings.theme = 'dark'; // A television does not say which one it prefers.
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
  // start: { id, title } of the track the vibe is built around; next: ids loaded ahead of Play;
  // reasons: { id: why it plays }, see whyText(); note: see inWords().
  vibe: { settings: settings.vibe, start: null, next: [], reasons: {}, note: null, loading: false, starting: false, fetchedAt: 0, tuning: false, picking: false, artists: null },
  search: { query: '', status: 'idle', results: [], error: null },
  route: { name: 'home', id: null },
  connection: { status: 'loading', told: null },
  queueOpen: false,
  playerOpen: false, // Only on phones: over the whole screen.
  playback: { playing: false, loading: false, currentTime: 0, duration: 0 },
  look: null, // Of the playing track, see track-colours.js.
  rows: [],
};
const playlistDetails = new Map();
let health = null;
let healthPromise = null;
/** The time under the listener's finger or chosen with the keys, in seconds. */
let seekingTo = null;
const playLine = createPlayLine(() => $$('.play-fill, .play-slide'));
let lastRecorded = null;
// The play going on: { saved, meter, duration, halfway }, `saved` resolves to its id in the history.
let play = null;
let reported = Promise.resolve();
const vibeTurns = createTurns();
let vibeSettingsTimer = null;
let failedInARow = 0;
let toastTimer = null;

async function getHealth() {
  if (health) return health;
  healthPromise ||= fetchHealth().then(data => { health = data; return data; }).catch(() => { healthPromise = null; return null; });
  return healthPromise;
}

const api = createApiClient({
  telegram,
  localApi,
  getHealth,
  setConnection: error => setConnection('error', error),
});

const queue = new PlayerQueue();
// Playback goes through the official YouTube player; the server audio stream is not used.
const engine = new YouTubePlayer();

// ---------- helpers ----------
function rememberTrack(row) {
  const id = row?.videoId || row?.id;
  if (!id) return null;
  const previous = state.tracks[id] || {};
  const name = row.title || previous.name || 'YouTube video';
  state.tracks[id] = {
    id,
    name,
    get title() { return titleText(name, tr); },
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

/** `told`: see inWords(). */
function setConnection(status, told = null) {
  state.connection = { status, told };
  renderConnection();
}

function renderConnection() {
  const badge = $('#connection-banner');
  if (!badge) return;
  const { status, told } = state.connection;
  badge.hidden = status === 'ready';
  badge.dataset.status = status;
  badge.querySelector('span').textContent = inWords(told);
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
/** The bot writes in the language of the app, so the server has to know it. */
const introduce = async () => api(`/api/me?language=${lang()}&signedAt=${readSignature(await signedData()).signedAt}`);

/** What Telegram signed for this app. */
const signedData = async () => telegram?.initData || await (desktop ?? tv)?.getInitData() || '';

async function bootstrap() {
  setConnection('loading', ['connecting']);
  const ready = await getHealth();
  if (!ready) {
    setConnection('error', ['error_OFFLINE']);
    render();
    return;
  }
  if (!telegram?.initData && !desktop && !tv && !(localApi && health.devAuthEnabled)) {
    setConnection('error', ['error_NO_USER']);
    render();
    return;
  }
  try {
    const [me, playlists, history, favorites] = await Promise.all([
      introduce(),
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
    if (!tv) void renewTelevisions();
  } catch (error) {
    setConnection('error', ['libraryFailed', { message: error }]);
  }
  render();
  joinRemote();
  const deepLink = new URLSearchParams(location.search);
  if (deepLink.get('view') === 'vibe' && !location.hash) navigate('#/vibe');
  else if (state.route.name === 'vibe' && state.me) void preloadVibe();
  const playId = deepLink.get('play');
  if (playId) void playPlaylist(playId);
  $('#pc-app').hidden = Boolean(desktop || tv) || !navigator.userAgent.includes('Windows');
  const tvId = readTvId(location.search);
  if (tvId && telegram?.initData) void connectTvModal(tvId);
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

/**
 * Asks the server what My Vibe plays next. `session`: the ids already played in
 * this run. Null when a newer answer was there first or something else is wanted.
 */
async function fetchVibe(session = []) {
  const turn = vibeTurns.take();
  const { vibe } = state;
  vibe.loading = true;
  renderWave();
  try {
    const data = await api('/api/recommendations/my-vibe', {
      method: 'POST',
      body: JSON.stringify({ settings: vibe.settings, session: session.slice(-50), utcOffset: -new Date().getTimezoneOffset(), ...(vibe.start ? { trackId: vibe.start.id } : {}) }),
    });
    if (!vibeTurns.use(turn)) return null;
    for (const row of data.tracks) vibe.reasons[rememberTrack(row)] = row.why;
    vibe.note = data.note ? [`note_${data.note}`] : null;
    vibe.coldStart = data.coldStart;
    return data.tracks.map(row => row.videoId);
  } catch (error) {
    if (!vibeTurns.isLast(turn)) return null;
    vibe.note = ['vibeFailed', { message: error }];
    return [];
  } finally {
    if (vibeTurns.isLast(turn)) vibe.loading = false;
    renderWave();
  }
}

/** Loads the first tracks before Play is pressed, so it starts at once. False when replaced by a newer request. */
async function preloadVibe() {
  const ids = await fetchVibe();
  if (!ids) return false;
  state.vibe.next = ids;
  state.vibe.fetchedAt = Date.now();
  // Someone My Vibe knows nothing about is asked once per visit.
  if (state.vibe.coldStart && !state.vibe.artists) void openArtists();
  return true;
}

async function runSearch(query) {
  const text = query.trim();
  if (text.length < 2) {
    notify(tr('searchMinQuery'));
    return;
  }
  state.search = { query: text, status: 'loading', results: [], error: null };
  renderView();
  try {
    const data = await api(`/api/youtube/search?q=${encodeURIComponent(text)}`);
    const results = (data?.tracks || []).filter(row => row.videoId);
    for (const row of results) rememberTrack(row);
    state.search = { query: text, status: results.length ? 'results' : 'empty', results, error: null };
  } catch (error) {
    state.search = { query: text, status: 'error', results: [], error };
  }
  if (state.route.name === 'search') renderView();
}

// ---------- another player, controlled from here ----------
const remote = createRemote({
  list: watch => api(`/api/players${watch ? `?watch=${watch}` : ''}`, { quiet: true }),
  send: (player, name, value) => api(`/api/players/${player}/commands`, { method: 'POST', body: JSON.stringify({ name, value }), quiet: true }),
  isHidden: () => document.hidden,
  onList: onPlayers,
  onState: showRemote,
  onLost() {
    notify(tr('deviceLost', { device: deviceName(controlled) }));
    takeBack();
  },
  onFail: error => notify(error ? tr('commandFailed', { message: error }) : tr('deviceSilent', { device: deviceName(controlled) })),
});
/** The controlled player as it was last told, and what plays here when it is let go. */
let controlled = null;
let ownQueue = null;
let wasBlocked = false;
let reconnects = true;
/** The volume that the slider moves: of this Luna or of the controlled one. */
let sound = settings;

/** Two of a kind get numbers. */
function deviceName(player) {
  if (!player) return '';
  const same = remote.players.filter(({ kind }) => kind === player.kind);
  const name = tr(`device_${player.kind}`);
  return same.length > 1 ? `${name} ${same.findIndex(({ id }) => id === player.id) + 1}` : name;
}

function rememberControlled(id) {
  try {
    if (id) localStorage.setItem(CONTROLLED_KEY, id);
    else localStorage.removeItem(CONTROLLED_KEY);
  } catch { /* It has to be chosen again next time. */ }
}

function onPlayers() {
  if (reconnects) {
    // Opened again: whoever controlled the television goes on with it, unless something plays here.
    reconnects = false;
    let id = null;
    try { id = localStorage.getItem(CONTROLLED_KEY); } catch { /* Nothing was kept. */ }
    const player = remote.players.find(other => other.id === id);
    if (player && !queue.current) takeControl(player);
  }
  if (devicesShown) openDevices();
  renderPlaysElsewhere();
}

function takeControl(player) {
  if (!ownQueue) {
    engine.pause();
    finishPlay();
    ownQueue = queue.save();
  }
  controlled = player;
  sound = { volume: player.state.volume, muted: player.state.muted };
  wasBlocked = false;
  rememberControlled(player.id);
  remote.connect(player.id);
  showRemote(player);
  renderPlaysElsewhere();
}

/** The phone plays for itself again. */
function takeBack() {
  if (!ownQueue) return;
  remote.disconnect();
  rememberControlled(null);
  controlled = null;
  sound = settings;
  Object.assign(state.playback, { playing: engine.playing, loading: false, currentTime: engine.currentTime, duration: engine.duration });
  seekingTo = null;
  queue.restore(ownQueue);
  ownQueue = null;
  if (!queue.current) void openPlayer(false);
  renderNowPlaying();
  renderVolume();
  renderPlaysElsewhere();
}

/** Shows what the controlled player does, in the same places as what plays here. */
function showRemote(player) {
  controlled = player;
  const { state: told, age } = player;
  const ids = [told.track, ...told.next].filter(Boolean).map(track => rememberTrack({ ...track, title: track.name }));
  const [id] = ids;
  if (id) {
    if (told.track.why) state.vibe.reasons[id] = told.track.why;
    if (told.favorite !== state.favorites.includes(id)) state.favorites = told.favorite ? [id, ...state.favorites] : state.favorites.filter(other => other !== id);
  }
  queue.mirror({ items: ids, shuffle: told.shuffle, repeat: told.repeat, context: told.context });
  Object.assign(state.playback, {
    playing: told.playing, loading: told.loading, duration: told.duration,
    currentTime: told.playing ? Math.min(told.duration || Infinity, told.time + age / 1000) : told.time,
  });
  sound = { volume: told.volume, muted: told.muted };
  if (told.blocked && !wasBlocked) notify(tr('deviceTap', { device: deviceName(player) }));
  wasBlocked = told.blocked;
  renderNowPlaying();
  renderVolume();
}

/** For the start of music there: the tracks from this one on, with their names. */
const packTracks = ids => ids.map(id => state.tracks[id]).filter(Boolean).map(({ id, name, channel, thumbnail, duration }) => ({ id, name, channel, thumbnail, duration }));

/** The list of players is open and follows what comes and goes. */
let devicesShown = false;
function openDevices() {
  const lineOf = player => ({
    sign: icon(player.kind === 'tv' ? 'tv' : 'computer'), label: deviceName(player), chosen: remote.target === player.id,
    note: player.state.track ? titleText(player.state.track.name, tr) : tr('deviceIdle'), run: () => takeControl(player),
  });
  const lines = remote.players.length ? [{ sign: icon('phone'), label: tr('thisDevice'), chosen: !remote.target, run: takeBack }, ...remote.players.map(lineOf)] : [];
  openMenu({ title: tr('devices'), note: tr(lines.length ? 'devicesCopy' : 'devicesNone'), lines });
  devicesShown = true;
}

/** On the first page: something plays elsewhere, one tap takes it over. */
const playsElsewhere = () => (isHandheld && !remote.target ? remote.players.find(({ state: told }) => told.playing && told.track) : null);
function elsewhereBanner() {
  const player = playsElsewhere();
  if (!player) return '';
  const { track } = player.state;
  return `<button type="button" class="elsewhere" data-action="control" data-player="${esc(player.id)}">${cover(track.thumbnail, track.id, 'art-sm')}<span class="title-text"><small>${esc(tr('playsOn', { device: deviceName(player) }))}</small><b>${esc(titleText(track.name, tr))}</b></span><span class="elsewhere-go">${esc(tr('control'))}</span></button>`;
}
function renderPlaysElsewhere() {
  const box = $('#elsewhere');
  const html = elsewhereBanner();
  if (box && box.dataset.shown !== html) {
    box.dataset.shown = html;
    box.innerHTML = html;
  }
}

// ---------- this player, controlled from a phone ----------
let beacon = null;
const remoteCommands = {
  play: () => { if (!queue.current) void startVibe(); else if (!engine.playing) engine.play(); },
  pause: () => engine.pause(),
  next: () => { if (queue.current) step(1); },
  previous: () => { if (queue.current) step(-1); },
  seek: seconds => engine.seek(seconds),
  volume: percent => setVolume(Number(percent) || 0),
  mute: muted => { if (Boolean(muted) !== settings.muted) toggleMute(); },
  shuffle: on => { queue.setShuffle(on); renderNowPlaying(); },
  repeat: mode => { queue.setRepeat(mode); renderNowPlaying(); },
  async start({ context, startId, shuffle, tracks }) {
    if (typeof shuffle === 'boolean') queue.setShuffle(shuffle);
    if (tracks) playIds(tracks.map(rememberSent).filter(Boolean), startId, context);
    else {
      try {
        playIds((await loadPlaylist(context.id, { force: true })).ids, startId, context);
      } catch (error) {
        notify(tr('playlistFailed', { message: error }));
      }
    }
  },
  vibe({ settings: wished, start }) {
    clearTimeout(vibeSettingsTimer);
    Object.assign(state.vibe.settings, cleanVibeSettings(wished));
    Object.assign(state.vibe, { start: start && { id: start.id, title: start.title }, next: [] });
    vibeTurns.forget();
    saveSettings();
    void startVibe({ restart: true });
  },
  dislike: id => { if (queue.current === id) void dislikeCurrent(); },
  favorite: ({ id, liked }) => showFavorite(id, liked),
  add({ track, next }) {
    const id = rememberSent(track);
    const isFirst = !queue.current;
    if (next) queue.playNext(id);
    else queue.enqueue([id]);
    if (isFirst) startTrack(queue.current);
  },
  jump: id => { const index = queue.items.indexOf(id); if (index >= 0 && index !== queue.index) startTrack(queue.jumpTo(index)); },
  move({ id, to }) { const from = queue.items.indexOf(id); if (from > queue.index) queue.move(from, queue.index + Math.max(1, to)); },
  remove: id => { const index = queue.items.indexOf(id); if (index > queue.index) queue.remove(index); },
};
const rememberSent = track => (/^[\w-]{11}$/.test(track?.id) ? rememberTrack({ ...track, title: track.name }) : null);

function tellPhone() {
  const id = queue.current;
  const [track, ...next] = id ? packTracks(queue.items.slice(queue.index, queue.index + 1 + TOLD_TRACKS)) : [];
  return {
    track: track ? { ...track, why: state.vibe.reasons[id] ?? null } : null,
    next,
    playing: state.playback.playing, loading: state.playback.loading, blocked: engine.blocked,
    time: Math.round(engine.currentTime * 10) / 10, duration: Math.round(engine.duration * 10) / 10,
    volume: settings.volume, muted: settings.muted, shuffle: queue.shuffle, repeat: queue.repeat, context: queue.context,
    favorite: state.favorites.includes(id),
  };
}

/** Joins the remote control: a phone looks for players, everything else lets itself be controlled. */
function joinRemote() {
  if (!health?.serverless || !state.me) return;
  // A page that only signs the PC app in closes in a moment: it is no player.
  if (readPcLink(location.search, telegram?.initData, telegram?.initDataUnsafe?.start_param)) return;
  if (isHandheld) {
    $('#devices-button').hidden = false;
    renderDevice();
    void remote.look();
  } else if (beacon) beacon.resume();
  else {
    beacon = announcePlayer({
      report: input => api('/api/players', { method: 'POST', body: JSON.stringify(input), quiet: true }),
      player: playerId(localStorage), kind: tv ? 'tv' : desktop ? 'pc' : 'telegram', read: tellPhone,
      run: (name, value) => { if (Object.hasOwn(remoteCommands, name)) void remoteCommands[name](value); },
    });
  }
}

/** Says on the player which one it controls. */
function renderDevice() {
  const chip = $('#player-device');
  const name = deviceName(controlled);
  chip.hidden = !isHandheld || !state.me;
  chip.classList.toggle('is-active', Boolean(controlled));
  chip.querySelector('span').textContent = name || tr('devices');
  $('#devices-button').classList.toggle('is-active', Boolean(controlled));
  $('#player-bar').classList.toggle('is-remote', Boolean(controlled));
  $('#player-from-label').textContent = controlled ? tr('controls', { device: name }) : tr('playingFrom');
}

// ---------- playback ----------
function startTrack(id) {
  if (!id) return;
  finishPlay();
  lastRecorded = null;
  Object.assign(state.playback, { currentTime: 0, duration: 0 });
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
  if (remote.target) {
    // It knows the playlists itself; of other lists it gets a part.
    const from = Math.max(0, playable.indexOf(startId));
    const tracks = context?.type === 'playlist' ? null : packTracks([...playable.slice(from), ...playable.slice(0, from)].slice(0, SENT_TRACKS));
    remote.send('start', { context, startId, tracks });
    expect(playable[from], context);
    return;
  }
  // A copy, so that every choice has its own context: startVibe() tells by it that something else was chosen.
  const first = queue.load(playable, { startId: playable.includes(startId) ? startId : null, context: context && { ...context } });
  startTrack(first);
}

async function playPlaylist(id, { shuffle = false } = {}) {
  if (remote.send('start', { context: { type: 'playlist', id }, startId: null, shuffle })) {
    expect(null);
    return;
  }
  try {
    const detail = await loadPlaylist(id);
    if (shuffle) queue.setShuffle(true);
    playIds(detail.ids, null, { type: 'playlist', id });
  } catch (error) {
    notify(tr('playlistFailed', { message: error }));
  }
}

/** The controlled player was told to play this: shown as loading until it says what it does. */
function expect(id, context = queue.context) {
  const at = queue.items.indexOf(id);
  if (id) queue.mirror({ items: at < 0 ? [id] : queue.items.slice(at), shuffle: queue.shuffle, repeat: queue.repeat, context });
  Object.assign(state.playback, { playing: false, loading: true, currentTime: 0, duration: 0 });
  renderNowPlaying();
}

function seekTo(seconds) {
  if (!remote.send('seek', seconds)) {
    engine.seek(seconds);
    return;
  }
  state.playback.currentTime = seconds;
  renderProgress();
}

function step(direction, reason = 'manual') {
  if (remote.send(direction > 0 ? 'next' : 'previous')) {
    if (direction > 0 && queue.length > 1) expect(queue.items[1]);
    return;
  }
  if (direction < 0 && engine.currentTime > 3) {
    engine.seek(0);
    return;
  }
  finishPlay();
  const id = direction > 0 ? queue.next(reason) : queue.previous();
  if (id) startTrack(id);
  if (direction > 0 && isVibe()) {
    void rebuildVibe({ advance: !id });
    return;
  }
  if (id) return;
  if (reason === 'ended') notify(tr('queueFinished'));
  renderNowPlaying();
}

const isVibe = () => queue.context?.type === 'vibe';

/** Tells the server how long the current track was heard: My Vibe learns from it. */
function reportPlay() {
  const { saved, meter, duration } = play;
  if (!duration) return;
  const body = JSON.stringify({ heard: Math.round(meter.heard), duration: Math.round(duration) });
  reported = Promise.all([saved, reported])
    .then(([id]) => id && api(`/api/history/${encodeURIComponent(id)}`, { method: 'PATCH', body })).catch(() => {});
}

function measurePlay(currentTime, duration) {
  if (!play || !duration) return;
  play.meter.tick(currentTime);
  play.duration = duration;
  if (play.halfway || play.meter.heard < duration / 2) return;
  // Until now the next tracks were chosen for a skip. Half of the track heard
  // means "more like this", and it is stored even if the window gets closed.
  play.halfway = true;
  reportPlay();
  void rebuildVibe();
}

function finishPlay() {
  if (play) reportPlay();
  play = null;
}

// My Vibe is rebuilt after every track, like and dislike: what the server
// chooses now replaces everything that was waiting in the queue.
async function rebuildVibe({ advance = false } = {}) {
  if (remote.target) return; // The controlled player does it.
  const played = () => queue.snapshot().items.slice(0, queue.index + 1);
  const { index } = queue;
  await reported;
  if (!isVibe()) return;
  const ids = await fetchVibe(played());
  if (!isVibe()) return;
  // Someone who skips quickly was already further when the answer came.
  const heard = new Set(played());
  const upcoming = (ids ?? []).filter(id => !heard.has(id));
  if (upcoming.length) queue.replaceUpcoming(upcoming);
  if (!advance || queue.index !== index) return;
  const id = queue.next('manual');
  if (id) startTrack(id);
  else if (ids) notify(inWords(state.vibe.note) || tr('nothingToPlay'));
}

/** Play with nothing chosen starts My Vibe. */
function togglePlay() {
  if (!queue.current) {
    void startVibe();
    return;
  }
  const { playing } = state.playback;
  if (!remote.send(playing ? 'pause' : 'play')) {
    engine.toggle();
    return;
  }
  Object.assign(state.playback, { playing: !playing, loading: false });
  renderNowPlaying();
}

async function startVibe({ restart = false } = {}) {
  const { vibe } = state;
  if (isVibe() && queue.current && !restart) {
    togglePlay();
    return;
  }
  if (remote.send('vibe', { settings: vibe.settings, start: vibe.start })) {
    expect(null);
    return;
  }
  const { context } = queue;
  vibe.starting = true;
  renderNowPlaying();
  if (restart || !vibe.next.length || Date.now() - vibe.fetchedAt > VIBE_STALE_MS) {
    if (!await preloadVibe()) return; // New settings were chosen meanwhile: changeVibe() starts it.
  }
  vibe.starting = false;
  renderNowPlaying();
  if (queue.context !== context) return; // A playlist or a track was chosen while it loaded.
  const ids = vibe.next;
  vibe.next = [];
  if (!ids.length) {
    notify(inWords(vibe.note) || tr('nothingToPlay'));
    return;
  }
  queue.setShuffle(false);
  playIds(ids, null, { type: 'vibe' });
}

/** Applies new settings: at once while My Vibe plays, otherwise for the next Play. */
function changeVibe(settingsPatch, start = null) {
  const { vibe } = state;
  Object.assign(vibe.settings, settingsPatch);
  vibe.start = start;
  vibe.next = [];
  vibeTurns.forget(); // An answer for the old settings is of no use.
  saveSettings();
  renderWave();
  clearTimeout(vibeSettingsTimer);
  // Several chips are often chosen in a row; only the final choice is worth a search.
  vibeSettingsTimer = setTimeout(() => { void (vibe.starting || (isVibe() && state.playback.playing) ? startVibe({ restart: true }) : preloadVibe()); }, 900);
}

/** Shows the choice of favourite artists. */
async function openArtists() {
  const { vibe } = state;
  vibe.picking = true;
  try {
    const { groups, chosen, max } = await api('/api/recommendations/artists');
    vibe.artists = { groups, chosen: new Set(chosen), max, saving: false };
  } catch (error) {
    vibe.picking = false;
    notify(tr('vibeFailed', { message: error }));
  }
  renderWave();
}

function toggleArtist(name) {
  const { chosen, max } = state.vibe.artists;
  if (chosen.has(name)) chosen.delete(name);
  else if (chosen.size < max) chosen.add(name);
  renderWave();
}

async function saveArtists() {
  const { vibe } = state;
  vibe.artists.saving = true;
  renderWave();
  try {
    await api('/api/recommendations/artists', { method: 'PUT', body: JSON.stringify({ artists: [...vibe.artists.chosen] }) });
    vibe.picking = false;
    changeVibe({});
  } catch (error) {
    notify(tr('vibeFailed', { message: error }));
  }
  vibe.artists.saving = false;
  renderWave();
}

function startVibeFromTrack(id) {
  clearTimeout(vibeSettingsTimer);
  Object.assign(state.vibe.settings, cleanVibeSettings());
  saveSettings();
  state.vibe.start = { id, title: state.tracks[id]?.title || 'YouTube' };
  navigate('#/vibe');
  void startVibe({ restart: true });
}

async function dislikeCurrent() {
  const id = queue.current;
  if (!id) return;
  if (remote.send('dislike', id)) {
    notify(tr('disliked'));
    if (queue.length > 1) expect(queue.items[1]);
    return;
  }
  state.favorites = state.favorites.filter(item => item !== id);
  const saved = api(`/api/tracks/${encodeURIComponent(id)}/signal`, { method: 'POST', body: JSON.stringify({ signal: 'dislike' }) }).catch(() => {});
  notify(tr('disliked'));
  const next = queue.next('manual');
  if (next) startTrack(next);
  else if (!isVibe()) engine.pause();
  await saved;
  await rebuildVibe({ advance: !next });
}

function recordPlayback(id) {
  if (!id || lastRecorded === id) return;
  lastRecorded = id;
  if (!state.recent.includes(id)) state.recent.unshift(id);
  else state.recent = [id, ...state.recent.filter(item => item !== id)];
  const saved = api('/api/history', { method: 'POST', body: JSON.stringify({ videoId: id, ...(isVibe() ? { source: 'vibe' } : {}) }) })
    .then(row => row.id).catch(() => null);
  play = { saved, meter: new PlayMeter(), duration: 0, halfway: false };
}

function setVolume(percent) {
  const volume = Math.round(Math.min(100, Math.max(0, percent)));
  if (remote.send('volume', volume)) {
    sound = { volume, muted: volume === 0 && sound.muted };
    renderVolume();
    return;
  }
  settings.volume = volume;
  settings.muted = settings.volume === 0 ? settings.muted : false;
  engine.setVolume(settings.volume / 100);
  engine.setMuted(settings.muted);
  saveSettings();
}

/** A finger cannot hover: where the slider is hidden, the first tap on the speaker opens it and the next one mutes. */
function openVolume({ pointerType }) {
  const box = $('#volume-box');
  if (pointerType !== 'touch' || box.classList.contains('is-open') || !window.matchMedia('(max-width: 900px)').matches) return false;
  box.classList.add('is-open');
  return true;
}

function toggleMute() {
  if (remote.send('mute', !sound.muted)) {
    sound = { ...sound, muted: !sound.muted };
    renderVolume();
    return;
  }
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
    remote.send('favorite', { id, liked: !wasFavorite });
    showFavorite(id, !wasFavorite);
  } catch (error) {
    notify(tr('favoriteFailed', { message: error }));
  }
}

/** After a like was given or taken back, here or on the phone that controls this player. */
function showFavorite(id, liked) {
  const others = state.favorites.filter(item => item !== id);
  state.favorites = liked ? [id, ...others] : others;
  renderNowPlaying();
  // A list of a thousand rows is not built anew for one heart, unless the list itself changes.
  if (['favorites', 'playlists', 'vibe'].includes(state.route.name)) renderView();
  else renderHeart(id);
  if (isVibe() && id === queue.current) {
    if (liked) pulseWave();
    void rebuildVibe();
  }
}

/** Fills or empties the heart of a track in the list on the page. */
function renderHeart(id) {
  const liked = state.favorites.includes(id), label = tr(liked ? 'removeFavorite' : 'addFavorite');
  for (const row of $$('.track-row')) {
    if (row.dataset.id !== id) continue;
    const heart = row.querySelector('.heart');
    heart.classList.toggle('is-active', liked);
    heart.setAttribute('aria-pressed', String(liked));
    heart.setAttribute('aria-label', label);
    heart.title = label;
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
    notify(errorText(error, tr));
  }
}

// ---------- what lies over the page ----------
/** A phone has no room for rows of buttons: they wait here. `lines`: { sign, label, run, danger, note, chosen }. */
function openMenu({ art = '', title, note = '', lines }) {
  const sheet = $('#menu-sheet');
  devicesShown = false;
  const body = $('#menu-body');
  body.innerHTML = `<div class="sheet-head">${art}<span class="title-text"><b id="menu-title">${esc(title)}</b>${note ? `<small>${esc(note)}</small>` : ''}</span></div>${lines.map(({ sign, label, danger, note: about, chosen }, index) => `<button type="button" class="sheet-line${danger ? ' danger-text' : ''}${chosen ? ' is-chosen' : ''}"${chosen === undefined ? '' : ` aria-pressed="${chosen}"`} data-line="${index}">${sign}<span>${esc(label)}${about ? `<small>${esc(about)}</small>` : ''}</span></button>`).join('')}`;
  body.onclick = event => {
    const line = event.target.closest('[data-line]');
    if (!line) return;
    sheet.close();
    lines[Number(line.dataset.line)].run();
  };
  if (!sheet.open) sheet.showModal();
  syncBackButton();
}

/** Lines that press the buttons which stand there on a computer. */
const linesOf = buttons => buttons.map(button => ({
  sign: button.querySelector('.icon')?.outerHTML ?? '', label: button.title || button.textContent.trim(), danger: button.classList.contains('danger-text'), run: () => handleAction(button),
}));

function openRowMenu(row) {
  const { id } = row.dataset;
  const track = state.tracks[id] ?? { title: id };
  openMenu({ art: cover(track.thumbnail, id, 'art-sm'), title: track.title, note: track.channel, lines: linesOf([...row.querySelectorAll('.col-actions .icon-button:not(.row-menu)')]) });
}

function openTrackMenu(id) {
  const track = state.tracks[id];
  if (!track) return;
  openMenu({ art: cover(track.thumbnail, id, 'art-sm'), title: track.title, note: track.channel, lines: [
    { sign: icon('plus'), label: tr('addToPlaylist'), run: () => addToPlaylistModal(id) },
    { sign: icon('spark'), label: tr('vibeByTrack'), run: () => startVibeFromTrack(id) },
  ] });
}

/** On a phone the small player opens over the whole screen. */
async function openPlayer(open) {
  if (open === state.playerOpen) return;
  const bar = $('#player-bar');
  state.playerOpen = open;
  if (!open && !likesCalm.matches) await bar.animate([{ transform: bar.style.transform || 'none' }, { transform: 'translateY(100%)' }], { duration: 230, easing: 'ease-in' }).finished;
  bar.style.transform = '';
  bar.classList.toggle('is-open', state.playerOpen);
  for (const part of [$('#main'), $('#tabbar')]) part.inert = state.playerOpen;
  renderCover();
  syncBackButton();
}

const dialogs = $$('dialog');
const isTuning = () => phone.matches && state.route.name === 'vibe' && (state.vibe.tuning || state.vibe.picking);

/** Closes what lies on top of the page. False when nothing does. */
function uncover() {
  const dialog = dialogs.find(({ open }) => open);
  if (engine.blocked) engine.pause();
  else if (dialog) dialog.close();
  else if (phone.matches && state.queueOpen) { state.queueOpen = false; renderQueue(); }
  else if (state.playerOpen) void openPlayer(false);
  else if (isTuning()) { state.vibe.tuning = state.vibe.picking = false; renderWave(); }
  else return false;
  syncBackButton();
  return true;
}

/** Telegram's button in the header (on Android also the phone's own) leaves the page or what lies over it. */
function syncBackButton() {
  const back = telegram?.BackButton;
  if (!back) return;
  const isCovered = dialogs.some(({ open }) => open) || state.playerOpen || (phone.matches && state.queueOpen) || isTuning();
  if (state.route.name === 'home' && !isCovered) back.hide();
  else back.show();
}

// ---------- modals ----------
function openModal({ title, body, submit, onSubmit, danger = false }) {
  const dialog = $('#modal');
  $('#modal-content').innerHTML = `<h2 class="modal-title">${esc(title)}</h2>${body}<p id="modal-error" class="form-error" role="alert" hidden></p><div class="modal-actions"><button type="submit" value="cancel" class="button ghost" formnovalidate>${esc(tr('cancel'))}</button><button type="button" id="modal-submit" class="button ${danger ? 'danger' : 'primary'}">${esc(submit)}</button></div>`;
  dialog.showModal();
  syncBackButton();
  const submitButton = $('#modal-submit');
  submitButton.onclick = async () => {
    const error = $('#modal-error');
    error.hidden = true;
    submitButton.disabled = true;
    try {
      const result = await onSubmit({ setSubmitLabel: label => { submitButton.textContent = label; } });
      if (result !== false) dialog.close();
    } catch (failure) {
      error.textContent = errorText(failure, tr);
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
    body: `<p class="modal-copy">${esc(tr('importCopy'))}</p><label class="field-label" for="playlist-url">${esc(tr('playlistLink'))}</label><input class="field" id="playlist-url" placeholder="https://youtube.com/playlist?list=…"><p class="notice" id="import-preview"></p>${tv?.phoneHint() ?? ''}`,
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
    body: `<label class="field-label" for="video-url">${esc(tr('videoLink'))}</label><input class="field" id="video-url" placeholder="https://youtu.be/…"><label class="field-label" for="target-playlist">${esc(tr('playlist'))}</label><select class="field" id="target-playlist">${playlistOptions(playlistId)}</select>${tv?.phoneHint() ?? ''}`,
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
  if (tv) {
    openMenu({ title: tr('addToPlaylist'), note: state.tracks[videoId]?.title, lines: state.playlists.map(p => ({ sign: cover(playlistArt(p), p.id, 'art-sm'), label: p.name, run: () => addToPlaylist(p.id, videoId) })) });
    return;
  }
  openModal({
    title: tr('addToPlaylist'),
    body: `<p class="modal-copy">${esc(state.tracks[videoId]?.title || '')}</p><label class="field-label" for="target-playlist">${esc(tr('playlist'))}</label><select class="field" id="target-playlist">${playlistOptions()}</select>`,
    submit: tr('add'),
    onSubmit: async () => { await addToPlaylist($('#target-playlist').value, videoId); },
  });
}

/** Offers the Windows app; the button is there only on Windows and outside the app itself. */
function pcAppModal() {
  // Asked for at once: Telegram opens links only right after a click.
  const link = api('/api/pc-app');
  link.catch(() => {}); // Reported when the button is pressed.
  openModal({
    title: tr('pcApp'),
    body: `<p class="modal-copy">${esc(tr('pcAppCopy'))}</p><p class="notice">${esc(tr('pcAppWarning'))}</p>`,
    submit: tr('pcAppDownload'),
    onSubmit: async () => {
      const { url } = await link;
      if (telegram?.openLink) telegram.openLink(url);
      else window.open(url, '_blank', 'noopener');
    },
  });
}

/**
 * Luna for Windows asked Telegram to sign it in. A computer that was confirmed
 * here before gets its answer at once: it asks again about once a day, because
 * Telegram's server accepts the signed data only for so long.
 */
function connectPc(link) {
  let known = null;
  try { known = localStorage.getItem(PC_KEY); } catch { /* Telegram in a browser may keep nothing. */ }
  if (link.device && known === link.device && telegram.platform === 'tdesktop') answerPc(link);
  else connectPcModal(link);
}

/**
 * Telegram Desktop shows the page of the PC app in place of this one, and that
 * page comes back here as `?pc=done`. It refuses a fetch to the own computer.
 * Elsewhere a browser has to bring the answer.
 */
function answerPc({ url }) {
  if (telegram?.platform === 'tdesktop') location.replace(`${url}.back`);
  else if (telegram?.openLink) telegram.openLink(url);
  else window.open(url, '_blank', 'noopener');
}

/** Nothing leaves this page before the button is pressed. */
function connectPcModal(link) {
  const { code, device } = link;
  openModal({
    title: tr('pcConnectTitle'),
    body: `<p class="modal-copy">${esc(tr('pcConnectCopy'))}</p><button type="button" class="button ghost" id="pc-copy">${esc(tr('pcCopyCode'))}</button><p class="notice">${esc(tr('pcCodeWarning'))}</p>`,
    submit: tr('pcConnect'),
    onSubmit: async () => {
      try { if (device) localStorage.setItem(PC_KEY, device); } catch { /* It will ask again next time. */ }
      answerPc(link);
      return false; // The code stays at hand in case the browser does not open.
    },
  });
  $('#pc-copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(code);
      notify(tr('pcCodeCopied'));
    } catch {
      modalError(tr('pcCopyFailed'));
    }
  };
}

/** The signed data goes to a television encrypted, see tv-link.js. */
async function signInTv(link) {
  const initData = await signedData();
  const box = await seal(link, { initData, lang: lang() });
  await api('/api/tv', { method: 'POST', body: JSON.stringify({ topic: link.topic, box, id: link.id, signedAt: readSignature(initData).signedAt }) });
}

/** Telegram's data is good for a day, and a television cannot get newer data by itself. */
async function renewTelevisions() {
  try {
    for (const id of state.me.televisions?.due ?? []) await signInTv(await readLink(id));
  } catch (error) {
    console.warn('Television not renewed', error);
  }
}

function forgetTvsModal() {
  openModal({
    title: tr('tvForget'),
    body: `<p class="modal-copy">${esc(tr('tvForgetCopy'))}</p>`,
    submit: tr('signOutShort'),
    danger: true,
    onSubmit: async () => {
      await api('/api/tv', { method: 'DELETE' });
      state.me.televisions = null;
    },
  });
}

/** Opened from the bot to sign in Luna on a television. */
async function connectTvModal(id) {
  const link = await readLink(id);
  openModal({
    title: tr('tvConnectTitle'),
    body: `<p class="modal-copy">${esc(tr('tvConnectCopy'))}</p><p class="tv-code">${esc(link.code)}</p>`,
    submit: tr('pcConnect'),
    onSubmit: async () => {
      await signInTv(link);
      if (state.me) state.me.televisions = { count: 1, due: [] };
      notify(tr('tvConnected'));
    },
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
    notify(errorText(error, tr));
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
    notify(tr('syncFailed', { message: error }));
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
  void openPlayer(false);
  syncBackButton();
  if (state.route.name === 'playlist' && state.route.id) {
    // Always refetch: tracks added on YouTube arrive through the server sync.
    const hadCache = playlistDetails.has(state.route.id);
    const id = state.route.id;
    loadPlaylist(id, { force: true }).then(() => { if (state.route.id === id) { renderSidebar(); renderView(); } }).catch(error => {
      if (!hadCache && state.route.id === id) $('#view').innerHTML = emptyState(tr('playlistFailed', { message: error }));
    });
  }
  if (state.route.name === 'home' || state.route.name === 'playlists') void refreshPlaylists();
  if (state.route.name === 'vibe' && state.me && !isVibe() && !state.vibe.loading && Date.now() - state.vibe.fetchedAt > VIBE_STALE_MS) void preloadVibe();
  // On a phone the keyboard would cover half of the page before anybody asked for it.
  if (state.route.name === 'search' && hasMouse.matches && !tv) setTimeout(() => $('#search-input')?.focus(), 0);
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
    const active = link.dataset.nav === route.name || (link.dataset.nav === 'playlists' && route.name === 'playlist' && !route.id)
      || (link.dataset.nav === 'library' && ['playlists', 'playlist', 'favorites', 'recent'].includes(route.name));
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

/** A round button with a sign instead of words. */
function signButton(action, label, sign, { playlist = '', className = '' } = {}) {
  return `<button type="button" class="icon-button${className ? ` ${className}` : ''}" data-action="${action}"${playlist ? ` data-playlist="${esc(playlist)}"` : ''} aria-label="${esc(label)}" title="${esc(label)}">${sign}</button>`;
}

function trackTable(ids, { context, playlistId = null, showAdd = false } = {}) {
  state.rows = ids;
  state.rowsContext = context;
  if (!ids.length) return '';
  const current = queue.current;
  const rowOf = (id, index) => {
    const track = state.tracks[id] || { title: id, channel: 'YouTube' };
    const unavailable = track.availability === 'UNAVAILABLE' || queue.isUnavailable(id);
    const favorite = state.favorites.includes(id);
    return `<div class="track-row${id === current ? ' is-current' : ''}${unavailable ? ' is-unavailable' : ''}" role="row" data-row="${index}" data-id="${esc(id)}" tabindex="-1">
      <span class="col-index" role="cell"><span class="index-number">${index + 1}</span><span class="index-eq" aria-hidden="true"><i></i><i></i><i></i></span><button class="row-play" type="button" data-action="play-row" aria-label="${esc(`${tr('play')}: ${track.title}`)}">${icon('play')}</button></span>
      <span class="col-title" role="cell">${cover(track.thumbnail, id, 'art-row')}<span class="title-text"><b title="${esc(track.title)}">${esc(track.title)}</b><small>${esc(unavailable ? tr('unavailable') : track.channel || 'YouTube')}${track.duration ? `<span class="row-length"> · ${esc(formatDuration(track.duration))}</span>` : ''}</small></span></span>
      <span class="col-actions" role="cell">
        <button type="button" class="icon-button heart${favorite ? ' is-active' : ''}" data-action="favorite" aria-pressed="${favorite}" aria-label="${esc(tr(favorite ? 'removeFavorite' : 'addFavorite'))}" title="${esc(tr(favorite ? 'removeFavorite' : 'addFavorite'))}">${icon('heart')}</button>
        ${signButton('vibe-by-track', tr('vibeByTrack'), icon('spark'))}
        ${signButton('play-next', tr('playNext'), icon('play-next'))}
        ${signButton('enqueue', tr('addToQueue'), icon('enqueue'))}
        ${showAdd ? signButton('add-to-playlist', tr('addToPlaylist'), icon('plus')) : ''}
        ${playlistId ? signButton('remove-from-playlist', tr('removeFromPlaylist'), icon('close'), { playlist: playlistId }) : ''}
        ${signButton('row-menu', tr('actions'), icon('more'), { className: 'row-menu' })}
      </span>
      <span class="col-duration" role="cell">${esc(formatDuration(track.duration))}</span>
    </div>`;
  };
  state.rowOf = rowOf;
  const rows = (tv ? ids.slice(0, rowsShown.get(location.hash) ?? TV_ROWS) : ids).map(rowOf).join('');
  return `<div class="track-table" role="table" aria-label="${esc(tr('tracks'))}">
    <div class="track-head" role="row"><span role="columnheader">#</span><span role="columnheader">${esc(tr('title'))}</span><span role="columnheader" class="sr-only">${esc(tr('actions'))}</span><span role="columnheader" class="col-duration">${icon('clock')}</span></div>
    ${rows}
  </div>`;
}

/** How many rows of a page a television has built, by the address of the page. */
const rowsShown = new Map();

/** Builds the next rows of a long list on a television. */
function moreRows() {
  const table = $('.track-table');
  const shown = $$('.track-row').length;
  if (!table || shown >= state.rows.length) return;
  rowsShown.set(location.hash, shown + TV_ROWS);
  table.insertAdjacentHTML('beforeend', state.rows.slice(shown, shown + TV_ROWS).map((id, at) => state.rowOf(id, shown + at)).join(''));
}

function pageHeader({ eyebrow, title, meta = '', art = '', seed = title, actions = '', tone }) {
  const [a] = paletteFor(tone || seed);
  return `<header class="page-header" style="--header-tint:${a}">
    ${art}
    <div class="page-header-text"><span class="eyebrow">${esc(eyebrow)}</span><h1>${esc(title)}</h1>${meta ? `<p class="page-meta">${meta}</p>` : ''}</div>
  </header>${actions ? `<div class="action-bar">${actions}</div>` : ''}`;
}

function bigPlayButton(action, extra = '') {
  return `<button type="button" class="play-fab" data-action="${action}" ${extra} aria-label="${esc(tr('play'))}" title="${esc(tr('play'))}">${icon('play')}</button>`;
}

function renderView() {
  const view = $('#view');
  if (!view) return;
  const { name, id } = state.route;
  const crumb = $('#crumb');
  if (state.connection.status === 'error' && !state.playlists.length && name !== 'search') {
    view.innerHTML = pageHeader({ eyebrow: 'LUNA', title: tr('welcome') }) + emptyState(inWords(state.connection.told));
    if (crumb) crumb.textContent = tr('home');
    return;
  }
  let html = '';
  if (name === 'home') html = renderHome();
  else if (name === 'vibe') html = renderVibe({ tr });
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
  // The wave stays in the page: a re-render would restart its animation.
  if (name === 'vibe' && view.querySelector('#wave') && view.dataset.lang === document.documentElement.lang) {
    renderWave();
    return;
  }
  view.dataset.lang = document.documentElement.lang;
  view.innerHTML = html;
  if (name === 'vibe') renderWave();
}

function greeting() {
  const hour = new Date().getHours();
  return tr(hour < 5 ? 'goodNight' : hour < 12 ? 'goodMorning' : hour < 18 ? 'goodAfternoon' : 'goodEvening');
}

function renderHome() {
  const tiles = state.playlists.slice(0, 6).map(p => `<a class="quick-tile" href="#/playlist/${encodeURIComponent(p.id)}">${cover(playlistArt(p), p.id, 'art-tile')}<b>${esc(p.name)}</b><button type="button" class="tile-play" data-action="play-playlist" data-playlist="${esc(p.id)}" aria-label="${esc(tr('play'))}">${icon('play')}</button></a>`).join('');
  const recent = state.recent.slice(0, 10);
  return `<section class="home-hero"><h1>${esc(greeting())}</h1><p>${esc(tr('homeCopy'))}</p></section>
    <div id="elsewhere">${elsewhereBanner()}</div>
    ${tiles ? `<div class="quick-grid">${tiles}</div>` : `<div class="empty-state">${esc(tr('noPlaylistsYet'))} <button type="button" class="button primary" data-action="import">${esc(tr('importPlaylist'))}</button></div>`}
    <section class="shelf vibe-shelf"><div class="shelf-head"><h2>${esc(tr('myVibe'))}</h2><a href="#/vibe">${esc(tr('open'))}</a></div><a class="vibe-banner" href="#/vibe"><span class="vibe-orb" aria-hidden="true"></span><span><b>${esc(tr('vibe'))}</b><small>${esc(tr('vibeCopy'))}</small></span><button type="button" class="play-fab small" data-action="play-vibe" aria-label="${esc(tr('vibePlay'))}">${icon('play')}</button></a></section>
    <section class="shelf"><div class="shelf-head"><h2>${esc(tr('recentTracks'))}</h2>${recent.length ? `<a href="#/recent">${esc(tr('all'))}</a>` : ''}</div>${trackTable(recent, { context: { type: 'recent' }, showAdd: true }) || emptyState(tr('recentEmpty'))}</section>`;
}

function renderWave() {
  if (state.route.name !== 'vibe') return;
  const id = queue.current;
  updateVibe($('#view'), {
    vibe: state.vibe,
    note: inWords(state.vibe.note),
    track: id ? { ...state.tracks[id], id } : null,
    trackArt: id ? cover(state.tracks[id]?.thumbnail, id, 'art-now') : '',
    look: state.look,
    favorite: state.favorites.includes(id),
    active: isVibe(),
    playing: state.playback.playing,
    tr,
  });
}

/** A like makes the wave flash. */
function pulseWave() {
  $('#view .wave-art')?.animate?.([{ filter: 'brightness(1)' }, { filter: 'brightness(1.8)' }, { filter: 'brightness(1)' }], { duration: 900, easing: 'ease-out' });
}

function renderSearchResults() {
  const search = state.search;
  if (search.status === 'loading') return `<div class="skeleton" aria-label="${esc(tr('loading'))}">${'<i></i>'.repeat(6)}</div>`;
  if (search.status === 'error') return emptyState(errorText(search.error, tr));
  if (search.status === 'empty') return emptyState(tr('noResults'));
  if (search.status === 'idle') return emptyState(tr('searchHint'));
  return trackTable(search.results.map(row => row.videoId), { context: { type: 'search' }, showAdd: true });
}

function renderSearch() {
  return `<section class="search-page"><h1>${esc(tr('search'))}</h1>
    <form id="search-form" class="search-form" role="search"><input id="search-input" type="search" autocomplete="off" enterkeyhint="search" value="${esc(state.search.query)}" placeholder="${esc(tr('searchPlaceholder'))}" aria-label="${esc(tr('searchPlaceholder'))}"><button class="button primary" type="submit" aria-label="${esc(tr('search'))}">${icon('search')}<span>${esc(tr('search'))}</span></button></form>
    <div id="search-results">${renderSearchResults()}</div></section>`;
}

function renderPlaylists() {
  const cards = state.playlists.map(p => `<a class="card" href="#/playlist/${encodeURIComponent(p.id)}">${cover(playlistArt(p), p.id, 'art-card')}<button type="button" class="card-play" data-action="play-playlist" data-playlist="${esc(p.id)}" aria-label="${esc(tr('play'))}">${icon('play')}</button><b>${esc(p.name)}</b><small>${esc(trackCountLabel(p.trackCount))}</small></a>`).join('');
  // On a computer these two stand in the side bar.
  const own = [['favorites', icon('heart')], ['recent', icon('clock')]].map(([name, sign]) => `<a class="card only-phone" href="#/${name}"><span class="art art-card ${name}-art" aria-hidden="true">${sign}</span><b>${esc(tr(name))}</b><small>${esc(trackCountLabel(state[name].length))}</small></a>`).join('');
  return pageHeader({
    eyebrow: tr('library'),
    title: tr('playlists'),
    actions: `<button type="button" class="button primary" data-action="create-playlist">${icon('plus')}${esc(tr('newPlaylist'))}</button><button type="button" class="button ghost" data-action="import">${icon('import')}${esc(tr('importPlaylist'))}</button>`,
  }) + `<div class="card-grid">${own}${cards}</div>${cards ? '' : emptyState(tr('noPlaylistsYet'))}`;
}

function renderPlaylist(id) {
  const summary = state.playlists.find(p => p.id === id);
  const detail = playlistDetails.get(id);
  if (!summary && !detail) return emptyState(state.connection.status === 'loading' ? tr('loading') : tr('error_NOT_FOUND'));
  const name = detail?.name || summary?.name || '';
  const youtube = detail?.youtube || summary?.youtube;
  const count = detail ? detail.ids.length : summary.trackCount;
  const meta = [esc(trackCountLabel(count))];
  if (youtube?.lastSuccessAt) meta.push(esc(tr('lastSync', { date: new Date(youtube.lastSuccessAt).toLocaleString(lang()) })));
  const header = pageHeader({
    eyebrow: youtube ? tr('youtubePlaylist') : tr('playlist'),
    title: name,
    meta: meta.join(' · '),
    art: cover(summary ? playlistArt(summary) : '', id, 'art-header'),
    seed: id,
    actions: `${bigPlayButton('play-playlist', `data-playlist="${esc(id)}"`)}
      <button type="button" class="icon-button big${queue.shuffle ? ' is-active' : ''}" data-action="shuffle-playlist" data-playlist="${esc(id)}" aria-label="${esc(tr('shufflePlay'))}" title="${esc(tr('shufflePlay'))}">${icon('shuffle')}</button>
      <button type="button" class="button ghost" data-action="add-track" data-playlist="${esc(id)}">${icon('plus')}${esc(tr('addTrack'))}</button>
      ${youtube ? `<button type="button" class="button ghost" data-action="sync" data-playlist="${esc(id)}">${icon('sync')}${esc(tr('sync'))}</button>` : ''}
      <button type="button" class="button ghost" data-action="rename" data-playlist="${esc(id)}">${icon('edit')}${esc(tr('rename'))}</button>
      <button type="button" class="button ghost danger-text" data-action="delete-playlist" data-playlist="${esc(id)}">${icon('trash')}${esc(tr('delete'))}</button>
      ${signButton('playlist-menu', tr('actions'), icon('more'), { className: 'big only-phone' })}`,
  });
  if (!detail) return header + emptyState(tr('loading'));
  return header + (trackTable(detail.ids, { context: { type: 'playlist', id }, playlistId: id }) || emptyState(tr('playlistEmpty')));
}

function renderTrackPage(type, ids, title, emptyText) {
  return pageHeader({
    eyebrow: tr('library'),
    title,
    meta: esc(trackCountLabel(ids.length)),
    art: `<span class="art art-header ${type}-art" aria-hidden="true">${type === 'favorites' ? icon('heart') : icon('clock')}</span>`,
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

/** The page of the playlist, or of My Vibe, that plays now. */
function playingFrom() {
  const { type, id } = queue.context ?? {};
  return type === 'playlist' ? `#/playlist/${encodeURIComponent(id)}` : `#/${type ?? 'home'}`;
}

/** The big picture of the open player: the small one, until YouTube's big one is here. For some videos it has none and sends a tiny grey picture. */
function renderCover() {
  const box = $('#player-cover');
  const id = queue.current;
  if (!state.playerOpen || !id || box.dataset.id === id) return;
  box.dataset.id = id;
  box.innerHTML = cover(state.tracks[id]?.thumbnail, id, 'art-cover');
  const big = document.createElement('img');
  big.referrerPolicy = 'no-referrer';
  big.onload = () => { if (big.naturalWidth > 480 && box.dataset.id === id) box.querySelector('img')?.setAttribute('src', big.src); };
  big.src = `https://i.ytimg.com/vi/${encodeURIComponent(id)}/maxresdefault.jpg`;
}

/** Gives the player bar and the light of My Vibe the colours of the playing track. */
async function takeColours() {
  const id = queue.current;
  const look = id ? await trackLook({ id, title: state.tracks[id]?.title, mood: isVibe() ? state.vibe.settings.mood : null }) : null;
  // A track that cannot be played is skipped at once: its colours would only flash.
  await new Promise(resolve => { setTimeout(resolve, 400); });
  if (id !== queue.current || look === state.look) return;
  state.look = look;
  dress($('#player-bar'), look);
  renderWave();
}

function renderNowPlaying() {
  const id = queue.current;
  const track = id ? state.tracks[id] : null;
  const box = $('#now-playing');
  if (box) {
    const liked = state.favorites.includes(id), heart = tr(liked ? 'removeFavorite' : 'addFavorite');
    const html = track
      ? `<a class="now-link" href="${playingFrom()}" title="${esc(tr(phone.matches ? 'openPlayer' : 'openPlayingFrom'))}">${cover(track.thumbnail, id, 'art-now')}<span class="now-text"><b title="${esc(track.title)}">${esc(track.title)}</b><small>${controlled ? `<span class="on-device">${icon(controlled.kind === 'tv' ? 'tv' : 'computer')}${esc(deviceName(controlled))}</span>` : ''}${esc(track.channel || 'YouTube')}</small></span></a>
        <button type="button" class="icon-button heart${liked ? ' is-active' : ''}" data-action="favorite-current" aria-pressed="${liked}" aria-label="${esc(heart)}" title="${esc(heart)}">${icon('heart')}</button>
        <button type="button" class="icon-button dislike" data-action="dislike-current" aria-label="${esc(tr('dislike'))}" title="${esc(tr('dislike'))}">${icon('dislike')}</button>`
      : `<span class="art art-now" aria-hidden="true">♫</span><span class="now-text"><b>${esc(tr('nothingPlaying'))}</b><small>${esc(tr('pickTrack'))}</small></span>`;
    // Drawn again only when something is new, so the cover does not blink with every pause.
    if (box.dataset.shown !== html) {
      box.dataset.shown = html;
      box.innerHTML = html;
    }
  }
  renderCover();
  renderDevice();
  const from = $('#player-from');
  const { type, id: playlistId } = queue.context ?? {};
  from.href = playingFrom();
  from.querySelector('b').textContent = type === 'playlist' ? state.playlists.find(({ id: own }) => own === playlistId)?.name ?? tr('playlist') : type ? tr(type) : '';
  const { playing, loading } = state.playback;
  const toggle = $('#play-toggle');
  if (toggle) {
    toggle.classList.toggle('is-on', playing);
    toggle.setAttribute('aria-label', tr(playing ? 'pause' : 'play'));
    toggle.title = `${tr(playing ? 'pause' : 'play')} (Space)`;
    toggle.classList.toggle('is-loading', loading || (!id && state.vibe.starting));
  }
  $('#player-bar')?.classList.toggle('is-empty', !id);
  const shuffle = $('#shuffle-toggle');
  if (shuffle) {
    shuffle.classList.toggle('is-active', queue.shuffle);
    shuffle.setAttribute('aria-pressed', String(queue.shuffle));
  }
  const repeat = $('#repeat-toggle');
  if (repeat) {
    repeat.classList.toggle('is-active', queue.repeat !== 'off');
    repeat.dataset.mode = queue.repeat;
    $('#repeat-toggle use').setAttribute('href', `#icon-${queue.repeat === 'one' ? 'repeat-one' : 'repeat'}`);
    repeat.setAttribute('aria-label', tr(`repeat_${queue.repeat}`));
    repeat.title = tr(`repeat_${queue.repeat}`);
  }
  renderProgress();
  highlightRows();
  renderWave();
  syncMiniPlayer();
  void takeColours();
}

function renderProgress() {
  const { currentTime, duration, playing } = state.playback;
  $('#time-current').textContent = formatTime(seekingTo ?? currentTime);
  $('#time-total').textContent = formatTime(duration);
  const seek = $('#seek');
  if (!seek) return;
  seek.max = String(Math.max(1, Math.floor(duration)));
  seek.disabled = !duration;
  if (seekingTo === null) seek.value = String(Math.floor(currentTime));
  seek.setAttribute('aria-valuetext', `${formatTime(currentTime)} / ${formatTime(duration)}`);
  playLine.update({ time: currentTime, duration, playing });
}

function renderVolume() {
  const range = $('#volume');
  const mute = $('#mute-toggle');
  const level = sound.muted ? 0 : sound.volume;
  if (range) {
    range.value = String(level);
    range.style.setProperty('--fill', `${level}%`);
  }
  if (mute) {
    $('#mute-toggle use').setAttribute('href', `#icon-${level === 0 ? 'muted' : level < 50 ? 'volume-low' : 'volume'}`);
    mute.setAttribute('aria-label', tr(sound.muted ? 'unmute' : 'mute'));
    mute.setAttribute('aria-pressed', String(sound.muted));
  }
}

function renderQueue() {
  const pane = $('#queue-pane');
  const toggle = $('#queue-toggle');
  document.body.classList.toggle('queue-open', state.queueOpen);
  if (toggle) {
    toggle.classList.toggle('is-active', state.queueOpen);
    toggle.setAttribute('aria-expanded', String(state.queueOpen));
  }
  syncBackButton();
  if (!pane) return;
  pane.hidden = !state.queueOpen;
  if (!state.queueOpen) return;
  const snap = queue.snapshot();
  const item = (id, index, isCurrent) => {
    const track = state.tracks[id] || { title: id, channel: '' };
    return `<li class="queue-item${isCurrent ? ' is-current' : ''}${queue.isUnavailable(id) ? ' is-unavailable' : ''}" data-queue-index="${index}" draggable="${isCurrent ? 'false' : 'true'}">
      <span class="drag-handle" aria-hidden="true">${icon('grip')}</span>${cover(track.thumbnail, id, 'art-sm')}
      <button type="button" class="queue-title" data-action="queue-jump"><b>${esc(track.title)}</b><small>${esc(track.channel || '')}</small></button>
      ${isCurrent ? '' : `<span class="queue-tools">${signButton('queue-up', tr('moveUp'), icon('up'))}${signButton('queue-down', tr('moveDown'), icon('up'), { className: 'is-down' })}${signButton('queue-remove', tr('removeFromQueue'), icon('close'))}</span>`}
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
cleanups.push(() => { beacon?.stop(); remote.stop(); });
cleanups.push(engine.on('state', ({ playing, loading }) => {
  if (remote.target) return;
  state.playback.playing = playing;
  state.playback.loading = loading;
  renderNowPlaying();
  if (!playing) return;
  failedInARow = 0;
  recordPlayback(queue.current);
}));
cleanups.push(engine.on('time', ({ currentTime, duration }) => {
  if (remote.target) return;
  state.playback.currentTime = currentTime;
  state.playback.duration = duration;
  renderProgress();
  measurePlay(currentTime, duration);
}));
cleanups.push(engine.on('ended', () => { if (!remote.target) step(1, 'ended'); }));
cleanups.push(engine.on('volume', renderVolume));
cleanups.push(engine.on('error', ({ trackId }) => {
  if (remote.target) return;
  queue.markUnavailable(trackId);
  const track = state.tracks[trackId];
  notify(tr('trackFailed', { title: track?.title || trackId }));
  const next = queue.next('error');
  if (next) startTrack(next);
  else if (isVibe() && ++failedInARow < 5) void rebuildVibe({ advance: true });
  else renderNowPlaying();
}));
cleanups.push(queue.subscribe(() => renderQueue()));
for (const type of ['state', 'volume', 'blocked']) cleanups.push(engine.on(type, () => beacon?.touch()));
cleanups.push(queue.subscribe(() => beacon?.touch()));
// Some phones want a tap on the video itself before they let it sound.
cleanups.push(engine.on('blocked', ({ blocked }) => {
  const stage = document.getElementById(engine.hostId);
  stage.classList.toggle('is-needed', blocked);
  stage.dataset.hint = tr(tv ? 'tvPressOk' : 'tapVideo');
  stage.setAttribute('aria-hidden', String(!blocked));
}));

// ---------- DOM events (registered once) ----------
const domController = new AbortController();
const { signal } = domController;

function rowContextIds() {
  return [...state.rows];
}

/** Moves a line of the queue, never before the playing track. */
function moveInQueue(from, to) {
  const place = Math.max(queue.index + 1, to);
  remote.send('move', { id: queue.items[from], to: place - queue.index });
  queue.move(from, place);
}

/** Puts a track into the queue of the controlled player. */
const sendTrack = (id, next) => remote.send('add', { track: packTracks([id])[0], next });

function handleAction(button, event) {
  const action = button.dataset.action;
  const row = button.closest('.track-row');
  const rowId = row?.dataset.id;
  const queueItem = button.closest('.queue-item');
  const queueIndex = queueItem ? Number(queueItem.dataset.queueIndex) : -1;
  const playlistId = button.dataset.playlist;
  switch (action) {
    case 'play-row':
      if (rowId === queue.current) togglePlay();
      else playIds(rowContextIds(), rowId, state.rowsContext);
      break;
    case 'play-rows': playIds(rowContextIds(), null, state.rowsContext); break;
    case 'favorite': toggleFavorite(rowId); break;
    case 'favorite-current': toggleFavorite(queue.current); break;
    case 'play-next': if (!sendTrack(rowId, true)) queue.playNext(rowId); notify(tr('willPlayNext')); break;
    case 'enqueue': notify(sendTrack(rowId, false) || queue.enqueue([rowId]) ? tr('addedToQueue') : tr('alreadyQueued')); break;
    case 'add-to-playlist': addToPlaylistModal(rowId); break;
    case 'remove-from-playlist': removeFromPlaylist(playlistId, rowId); break;
    case 'play-playlist':
      event.preventDefault();
      if (queue.context?.type === 'playlist' && queue.context.id === playlistId && queue.current) togglePlay();
      else { if (!remote.target) queue.setShuffle(false); void playPlaylist(playlistId); }
      break;
    case 'shuffle-playlist': void playPlaylist(playlistId, { shuffle: true }); break;
    case 'play-vibe': event.preventDefault(); void startVibe(); break;
    case 'vibe-by-track': startVibeFromTrack(rowId); break;
    case 'vibe-tune': state.vibe.tuning = !state.vibe.tuning; renderWave(); break;
    case 'vibe-artists':
      if (state.vibe.picking) { state.vibe.picking = false; renderWave(); } else void openArtists();
      break;
    case 'vibe-artist': toggleArtist(button.dataset.artist); break;
    case 'vibe-artists-save': void saveArtists(); break;
    case 'vibe-reset': changeVibe(cleanVibeSettings()); break;
    case 'vibe-option': {
      const { group, option } = button.dataset;
      changeVibe({ [group]: state.vibe.settings[group] === option ? null : option });
      break;
    }
    case 'dislike-current': void dislikeCurrent(); break;
    case 'add-track': addTrackModal(playlistId); break;
    case 'sync': void syncPlaylist(playlistId); break;
    case 'rename': renamePlaylistModal(playlistId); break;
    case 'delete-playlist': deletePlaylistModal(playlistId); break;
    case 'create-playlist': createPlaylistModal(); break;
    case 'import': importModal(); break;
    case 'pc-app': pcAppModal(); break;
    case 'toggle': togglePlay(); break;
    case 'next': step(1); break;
    case 'previous': step(-1); break;
    case 'shuffle': queue.toggleShuffle(); remote.send('shuffle', queue.shuffle); renderNowPlaying(); break;
    case 'repeat': queue.cycleRepeat(); remote.send('repeat', queue.repeat); renderNowPlaying(); break;
    case 'mute': if (!openVolume(event)) toggleMute(); break;
    case 'queue': state.queueOpen = !state.queueOpen; renderQueue(); break;
    case 'queue-close': state.queueOpen = false; renderQueue(); break;
    case 'queue-jump':
      if (queueIndex < 0 || queueIndex === queue.index) break;
      if (remote.send('jump', queue.items[queueIndex])) expect(queue.items[queueIndex]);
      else startTrack(queue.jumpTo(queueIndex));
      break;
    case 'queue-up': moveInQueue(queueIndex, queueIndex - 1); break;
    case 'queue-down': moveInQueue(queueIndex, queueIndex + 1); break;
    case 'queue-remove': remote.send('remove', queue.items[queueIndex]); queue.remove(queueIndex); break;
    case 'devices': openDevices(); void remote.look(); break;
    case 'control': {
      const player = remote.players.find(({ id }) => id === button.dataset.player);
      if (!player) break;
      takeControl(player);
      if (phone.matches) void openPlayer(true);
      break;
    }
    case 'theme': chooseTheme(button.dataset.theme); break;
    case 'settings': $('#tv-forget').hidden = Boolean(tv) || !state.me?.televisions?.count; $('#settings-sheet').showModal(); syncBackButton(); break;
    case 'player-close': void openPlayer(false); break;
    case 'player-open': if (queue.current) void openPlayer(true); break;
    case 'clip': settings.clip = !settings.clip; saveSettings(); tv?.showClip(settings.clip); break;
    case 'sign-out':
      $('#settings-sheet').close();
      openModal({ title: tr('signOut'), body: `<p class="modal-copy">${esc(tr('signOutCopy'))}</p>`, submit: tr('signOut'), danger: true, onSubmit: () => tv.signOut(id => api('/api/tv', { method: 'DELETE', body: JSON.stringify({ id }) })) });
      break;
    case 'tv-forget':
      $('#settings-sheet').close();
      forgetTvsModal();
      break;
    case 'track-menu': openTrackMenu(queue.current); break;
    case 'row-menu': openRowMenu(row); break;
    case 'playlist-menu': openMenu({ title: state.playlists.find(({ id }) => id === state.route.id)?.name ?? tr('playlist'), lines: linesOf($$('.action-bar .button')) }); break;
    case 'reload': location.reload(); break;
    default: return;
  }
}

// A tap beside an open sheet closes it and does nothing else.
document.addEventListener('click', event => {
  const sheet = engine.blocked ? '.yt-player' : isTuning() ? '.wave-settings' : null;
  if (!sheet || event.target.closest(`${sheet}, dialog`)) return;
  event.preventDefault();
  event.stopPropagation();
  uncover();
}, { signal, capture: true });

document.addEventListener('click', event => {
  const { target } = event;
  if (target.matches('dialog.sheet')) {
    target.close();
    return;
  }
  const button = target.closest('[data-action]');
  if (button) {
    if (!button.disabled) handleAction(button, event);
    return;
  }
  if (!phone.matches || target.closest('button, .seek-box')) return;
  if (state.playerOpen) {
    if (target.closest('.now-link, .player-from')) void openPlayer(false);
  } else if (queue.current && target.closest('.player-bar, .has-track .wave-track')) {
    event.preventDefault();
    void openPlayer(true);
  }
}, { signal });
for (const dialog of dialogs) dialog.addEventListener('close', syncBackButton, { signal });
$('#menu-sheet').addEventListener('close', () => { devicesShown = false; }, { signal });
// A long press on a row does the same as its dots.
document.addEventListener('contextmenu', event => {
  const row = event.target.closest('.track-row');
  if (!row || hasMouse.matches) return;
  event.preventDefault();
  openRowMenu(row);
}, { signal });
// Only the parts that follow the layout: another width, another way to open things.
phone.addEventListener('change', () => {
  void openPlayer(false);
  render();
}, { signal });
$('#main-scroll').addEventListener('scroll', ({ target }) => $('.topbar').classList.toggle('is-scrolled', target.scrollTop > 90), { signal, passive: true });

// Swipes: up and down open and close the player, left and right change the track.
bindSwipe($('#player-bar'), {
  onMove({ dx, dy }) {
    if (!phone.matches) return;
    if (state.playerOpen) $('#player-bar').style.transform = dy > Math.abs(dx) ? `translateY(${dy}px)` : '';
    else $('.now-link')?.style.setProperty('transform', Math.abs(dx) > Math.abs(dy) ? `translateX(${dx / 3}px)` : 'none');
  },
  onEnd(way) {
    if (!phone.matches) return;
    $('.now-link')?.style.removeProperty('transform');
    if (queue.current && (way === 'left' || way === 'right')) step(way === 'left' ? 1 : -1);
    if (queue.current && way === (state.playerOpen ? 'down' : 'up')) void openPlayer(!state.playerOpen);
    else $('#player-bar').style.transform = '';
  },
}, { signal });
for (const grip of $$('.sheet-grip')) bindSwipe(grip, { onEnd(way) { if (way === 'down') uncover(); } }, { signal });
bindReorder($('#queue-body'), moveInQueue, { signal });

document.addEventListener('dblclick', event => {
  const row = event.target.closest('.track-row');
  if (!row || event.target.closest('button')) return;
  playIds(rowContextIds(), row.dataset.id, state.rowsContext);
}, { signal });

document.addEventListener('submit', event => {
  if (event.target.id === 'search-form') {
    event.preventDefault();
    void runSearch($('#search-input').value);
    if (!hasMouse.matches) $('#search-input').blur(); // The keyboard goes, the results get its place.
  } else if (event.target.id === 'wave-artist-form') {
    event.preventDefault();
    const input = event.target.querySelector('input');
    const name = input.value.trim();
    if (name.length >= 2 && !state.vibe.artists.chosen.has(name)) toggleArtist(name);
    input.value = '';
  }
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
  moveInQueue(dragIndex, to);
  dragIndex = -1;
}, { signal });
document.addEventListener('dragend', () => {
  dragIndex = -1;
  $$('.queue-item.is-dragging, .queue-item.drop-target').forEach(node => node.classList.remove('is-dragging', 'drop-target'));
}, { signal });

// Seek and volume sliders.
const seekInput = $('#seek');
const seekBox = $('#seek-box');
function aim(seconds) {
  seekingTo = seconds;
  $('#time-current').textContent = formatTime(seconds);
  playLine.hold(seconds / state.playback.duration);
}
function seekThere() {
  const seconds = seekingTo;
  seekingTo = null;
  seekBox.classList.remove('is-held');
  if (seconds === null) return;
  playLine.release();
  seekTo(seconds);
}
seekInput.addEventListener('input', () => aim(Number(seekInput.value)), { signal });
seekInput.addEventListener('change', seekThere, { signal });
// A finger or a mouse may start anywhere on the line: the range of some phones wants to be caught by its small knob.
function pointAt(event) {
  const { left, width } = seekBox.getBoundingClientRect();
  const share = Math.min(1, Math.max(0, (event.clientX - left) / width));
  const seconds = share * state.playback.duration;
  const tip = $('#seek-tip');
  tip.textContent = formatTime(seconds);
  tip.style.left = `${share * 100}%`;
  if (seekBox.classList.contains('is-held')) aim(seconds);
}
seekBox.addEventListener('pointerdown', event => {
  if (event.button || !state.playback.duration) return;
  seekBox.setPointerCapture(event.pointerId);
  seekBox.classList.add('is-held');
  pointAt(event);
}, { signal });
seekBox.addEventListener('pointermove', pointAt, { signal });
seekBox.addEventListener('pointerup', seekThere, { signal });
seekBox.addEventListener('pointercancel', seekThere, { signal });
$('#volume').addEventListener('input', event => setVolume(Number(event.target.value)), { signal });
$('#volume-box').addEventListener('wheel', event => {
  event.preventDefault();
  setVolume((sound.muted ? 0 : sound.volume) - Math.sign(event.deltaY) * 5);
}, { signal, passive: false });
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('#volume-box')) $('#volume-box').classList.remove('is-open');
}, { signal });

// Warm up the YouTube player API on the first interaction so the first Play is quick.
const warmUp = () => { void engine.ensurePlayer().catch(() => {}); };
document.addEventListener('pointerdown', warmUp, { signal, once: true, capture: true });

cleanups.push(bindPlaybackShortcuts(document, {
  toggle: () => togglePlay(),
  seek: ({ delta }) => seekTo(state.playback.currentTime + delta),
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

// The mini-player on the Windows taskbar.
const publishToMini = connectMiniPlayer(desktop, {
  toggle: () => togglePlay(),
  next: () => { if (queue.current) step(1); },
  previous: () => { if (queue.current) step(-1); },
  seek: seconds => engine.seek(seconds),
  volume: percent => setVolume(Number(percent)),
  volumeBy: delta => setVolume((settings.muted ? 0 : settings.volume) + Number(delta)),
  mute: () => toggleMute(),
  favorite: () => toggleFavorite(queue.current),
});
function syncMiniPlayer() {
  const id = queue.current;
  const track = id ? state.tracks[id] : null;
  publishToMini({
    track: track && { id, title: track.title, channel: track.channel || 'YouTube', thumbnail: safeThumbnail(track.thumbnail) || '' },
    playing: state.playback.playing,
    loading: state.playback.loading,
    currentTime: Math.floor(state.playback.currentTime),
    duration: Math.floor(state.playback.duration),
    level: settings.volume,
    muted: settings.muted,
    favorite: state.favorites.includes(id),
  });
}
if (desktop) {
  desktop.onSession(() => { void bootstrap(); });
  for (const type of ['state', 'time', 'volume']) cleanups.push(engine.on(type, syncMiniPlayer));
}

window.addEventListener('hashchange', onRouteChange, { signal });
// Coming back to the Telegram window (e.g. after adding tracks on YouTube): refresh the library.
window.addEventListener('focus', () => {
  void refreshPlaylists({ includeCurrent: true });
  if (isHandheld && state.me && health?.serverless) void remote.look();
}, { signal });
window.addEventListener('luna:lang', () => {
  render();
  renderConnection();
  if (state.me && state.me.language !== lang()) introduce().then(me => { state.me = me; }).catch(() => {});
}, { signal });

const backButtonHandler = () => {
  if (uncover()) return;
  const { hash } = location;
  history.back();
  // Someone who came straight to this page has nothing to go back to.
  setTimeout(() => { if (location.hash === hash) navigate('#/home'); }, 120);
};
try { telegram?.BackButton?.onClick?.(backButtonHandler); } catch { /* Optional API. */ }
cleanups.push(() => { try { telegram?.BackButton?.offClick?.(backButtonHandler); } catch { /* Optional API. */ } });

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
  finishPlay();
  domController.abort();
  for (const cleanup of cleanups.splice(0)) {
    try { cleanup(); } catch { /* Keep tearing down. */ }
  }
  engine.destroy();
  clearTimeout(toastTimer);
  clearTimeout(vibeSettingsTimer);
}
// Only when the document is really discarded (not on minimise or a bfcache hide).
window.addEventListener('pagehide', event => { if (!event.persisted) unmount(); }, { signal });

engine.setVolume(settings.volume / 100);
engine.setMuted(settings.muted);
state.route = parseRoute();
render();
onRouteChange();
void bootstrap();
if (new URLSearchParams(location.search).get('pc') === 'done') {
  telegram?.close();
} else {
  const pcLink = readPcLink(location.search, telegram?.initData, telegram?.initDataUnsafe?.start_param);
  if (pcLink) connectPc(pcLink);
}

window.Luna = Object.freeze({ queue, engine, unmount });

/** For the remote control of a television, see tv/src/. */
export const app = Object.freeze({ state, settings, queue, engine, tr, bootstrap, navigate, uncover, openPlayer, openModal, openRowMenu, togglePlay, step, aim, seekThere, moreRows });

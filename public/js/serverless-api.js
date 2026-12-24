// Telegram Serverless transport. The UI talks to a REST-style API; on
// Telegram's hosting each of those requests is a function in tgcloud/endpoints/.

import { desktop } from './desktop-bridge.js';
import { tv } from './tv-bridge.js';

/** The app around this page that keeps the signed Telegram data, when it is not Telegram itself. */
const host = desktop ?? tv;

const ROUTES = [
  ['GET', /^\/api\/me$/, 'getMe'],
  ['GET', /^\/api\/pc-app$/, 'getPcApp'],
  ['POST', /^\/api\/tv$/, 'connectTv'],
  ['DELETE', /^\/api\/tv$/, 'forgetTvs'],
  ['GET', /^\/api\/players$/, 'listPlayers'],
  ['POST', /^\/api\/players$/, 'reportPlayer'],
  ['POST', /^\/api\/players\/([^/]+)\/commands$/, 'sendCommand', ['player']],
  ['GET', /^\/api\/playlists$/, 'listPlaylists'],
  ['POST', /^\/api\/playlists$/, 'createPlaylist'],
  ['GET', /^\/api\/playlists\/([^/]+)$/, 'getPlaylist', ['playlistId']],
  ['PATCH', /^\/api\/playlists\/([^/]+)$/, 'renamePlaylist', ['playlistId']],
  ['DELETE', /^\/api\/playlists\/([^/]+)$/, 'deletePlaylist', ['playlistId']],
  ['POST', /^\/api\/playlists\/([^/]+)\/sync$/, 'syncPlaylist', ['playlistId']],
  ['POST', /^\/api\/playlists\/([^/]+)\/tracks$/, 'addTrack', ['playlistId']],
  ['DELETE', /^\/api\/playlists\/([^/]+)\/tracks\/([^/]+)$/, 'removeTrack', ['playlistId', 'itemId']],
  ['GET', /^\/api\/history$/, 'listHistory'],
  ['POST', /^\/api\/history$/, 'addHistory'],
  ['PATCH', /^\/api\/history\/([^/]+)$/, 'setPlayTime', ['id']],
  ['GET', /^\/api\/favorites$/, 'listFavorites'],
  ['POST', /^\/api\/favorites\/([^/]+)$/, 'setFavorite', ['videoId'], { liked: true }],
  ['DELETE', /^\/api\/favorites\/([^/]+)$/, 'setFavorite', ['videoId'], { liked: false }],
  ['POST', /^\/api\/recommendations\/my-vibe$/, 'getMyVibe'],
  ['GET', /^\/api\/recommendations\/artists$/, 'getVibeArtists'],
  ['PUT', /^\/api\/recommendations\/artists$/, 'setVibeArtists'],
  ['POST', /^\/api\/tracks\/([^/]+)\/signal$/, 'addSignal', ['videoId']],
  ['GET', /^\/api\/youtube\/search$/, 'searchTracks'],
  ['POST', /^\/api\/youtube\/preview$/, 'previewLink'],
  ['POST', /^\/api\/youtube\/import$/, 'importPlaylist'],
];

/** `{ name, input }` of the endpoint behind a REST request. */
export function resolveEndpoint(path, { method = 'GET', body } = {}) {
  const [pathname, search = ''] = path.split('?');
  for (const [routeMethod, pattern, name, params = [], extra = {}] of ROUTES) {
    const match = routeMethod === method && pattern.exec(pathname);
    if (!match) continue;
    const input = { ...Object.fromEntries(new URLSearchParams(search)), ...(body ? JSON.parse(body) : {}), ...extra };
    params.forEach((param, index) => { input[param] = decodeURIComponent(match[index + 1]); });
    if (name === 'searchTracks') {
      input.query = input.q;
      delete input.q;
    }
    return { name, input };
  }
  throw new Error(`No serverless endpoint for ${method} ${path}`);
}

/** Calls an endpoint through Telegram, or directly in the Windows app, on televisions and on the local dev server. */
async function call(telegram, name, input) {
  if (telegram?.initData) {
    if (!telegram.Serverless?.call) throw Object.assign(new Error('This Telegram is too old'), { type: 'OLD_TELEGRAM' });
    return new Promise((resolve, reject) => {
      telegram.Serverless.call(name, input, (error, result) => (error ? reject(error) : resolve(result)));
    });
  }
  const headers = { 'Content-Type': 'application/json' };
  // The same header telegram-web-app.js sends from inside Telegram.
  if (host) headers.Authorization = `TMA ${btoa(await host.getInitData())}`;
  const response = await fetch(`/api/${name}`, { method: 'POST', headers, body: JSON.stringify(input) });
  const data = await response.json();
  if (!data.ok) throw Object.assign(new Error(data.description), { type: data.error_type, parameters: data.parameters, status: response.status });
  return data.result;
}

/** `options.quiet`: for what goes on in the background. A failure then neither asks to sign in again nor shows on the page. */
export async function serverlessRequest(telegram, path, options, setConnection) {
  const { name, input } = resolveEndpoint(path, options);
  try {
    return await call(telegram, name, input);
  } catch (error) {
    // An ENDPOINT_ERROR is an answer (a duplicate, a bad link) and brings its code, see tgcloud/lib/errors.js; the rest are outages.
    const answered = error?.type === 'ENDPOINT_ERROR';
    const expired = host && error?.status === 401;
    if (expired && !options.quiet) host.requestLogin();
    const code = answered ? error.parameters?.code : expired ? 'PC_EXPIRED' : error?.type === 'OLD_TELEGRAM' ? 'OLD_TELEGRAM' : 'OFFLINE';
    const failure = Object.assign(new Error(error?.message || name, { cause: error }), { code });
    if (!answered && !options.quiet) setConnection?.(failure);
    throw failure;
  }
}

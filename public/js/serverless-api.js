// Telegram Serverless transport. The UI talks to a REST-style API; on
// Telegram's hosting each of those requests is a function in tgcloud/endpoints/.

const ROUTES = [
  ['GET', /^\/api\/me$/, 'getMe'],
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

/** Calls an endpoint through Telegram, or directly on the local dev server. */
function call(telegram, name, input) {
  if (telegram?.initData) {
    if (!telegram.Serverless?.call) return Promise.reject(new Error('Онови Telegram, щоб відкрити застосунок'));
    return new Promise((resolve, reject) => {
      telegram.Serverless.call(name, input, (error, result) => (error ? reject(error) : resolve(result)));
    });
  }
  return fetch(`/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
    .then(response => response.json())
    .then(data => {
      if (!data.ok) throw Object.assign(new Error(data.description), { type: data.error_type });
      return data.result;
    });
}

export async function serverlessRequest(telegram, path, options, setConnection) {
  const { name, input } = resolveEndpoint(path, options);
  try {
    return await call(telegram, name, input);
  } catch (error) {
    const message = error?.message || 'Сервер недоступний';
    // An ENDPOINT_ERROR is an answer (a duplicate, a bad link); the rest are outages.
    if (error?.type !== 'ENDPOINT_ERROR') setConnection?.(message, 'error');
    throw new Error(message, { cause: error });
  }
}

const SHELL_CACHE = 'luna-web-v4';
const AUDIO_CACHE = 'luna-audio-v1';
const SHELL = [
  '/',
  '/index.html',
  '/web.html',
  '/css/tokens.css',
  '/css/web-player.css',
  '/js/web-player.js?v=3',
  '/icon-192.png',
  '/icon-512.png',
  '/manifest.webmanifest',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL_CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== SHELL_CACHE && key !== AUDIO_CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

async function cachedAudioResponse(cached, range) {
  const total = Number(cached.headers.get('Content-Length')) || (await cached.clone().arrayBuffer()).byteLength;
  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!match) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
  let start = match[1] ? Number(match[1]) : 0;
  let end = match[2] ? Number(match[2]) : total - 1;
  if (!match[1] && match[2]) {
    start = Math.max(0, total - Number(match[2]));
    end = total - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= total) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
  }
  end = Math.min(end, total - 1);
  const bytes = (await cached.arrayBuffer()).slice(start, end + 1);
  return new Response(bytes, {
    status: 206,
    headers: {
      'Content-Type': cached.headers.get('Content-Type') || 'audio/mp4',
      'Accept-Ranges': 'bytes',
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(bytes.byteLength),
    },
  });
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/api/tracks/') && url.pathname.endsWith('/audio-stream')) {
    const key = url.pathname;
    event.respondWith((async () => {
      const cached = await caches.open(AUDIO_CACHE).then(cache => cache.match(key));
      if (cached && cached.ok) {
        const range = request.headers.get('range');
        return range ? cachedAudioResponse(cached, range) : cached;
      }
      const response = await fetch(request);
      if (response.ok && response.headers.get('X-Luna-Local-Audio') === '1' && !request.headers.has('range')) {
        const copy = response.clone();
        await caches.open(AUDIO_CACHE).then(cache => cache.put(key, copy));
      }
      return response;
    })());
    return;
  }

  if (url.pathname.startsWith('/api/')) return;

  event.respondWith(
    fetch(request).then(response => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(SHELL_CACHE).then(cache => cache.put(request, copy));
      }
      return response;
    }).catch(() => caches.match(request).then(cached => cached || caches.match('/web.html')))
  );
});

// Signing in, the way native apps do it (RFC 8252): Luna listens on a random
// loopback port, Telegram opens the Mini App with that port and a one-time
// key, and after the person confirms there, the browser brings the signed init
// data back to 127.0.0.1. It travels in the URL fragment, so it isn't sent
// anywhere on the way and is removed from the address bar at once. Telegram
// Desktop needs no browser: it shows this page in place of the Mini App, which
// adds `.back` to the fragment and gets its place back afterwards.
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { cleanInitData } from './session.js';

const MAX_BODY = 16_384;

function same(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Accepts `<key>.<base64 init data>`: from the browser, or pasted by hand. */
export function readCode(code, key) {
  const [sentKey, data = ''] = String(code ?? '').trim().split('.');
  if (!same(sentKey, key)) return null;
  return cleanInitData(Buffer.from(data, 'base64url').toString('latin1'));
}

const page = (nonce, say, origin) => `<!doctype html><html><meta charset="utf-8"><title>Luna</title>
<style>body{margin:0;height:100vh;display:grid;place-content:center;text-align:center;background:#0b0b10;color:#f4f3f8;font:18px "Segoe UI",sans-serif}p{color:#a3a1b3}</style>
<body><h1>☾ luna</h1><p id="text">${say('linkWait')}</p>
<script nonce="${nonce}">
const code = location.hash.slice(1);
history.replaceState(null, '', '/');
fetch('/connect', { method: 'POST', body: code }).then(r => {
  if (r.ok && code.endsWith('.back')) return location.replace(${JSON.stringify(`${origin}/?pc=done`)});
  document.getElementById('text').textContent = r.ok ? ${JSON.stringify(say('linkDone'))} : ${JSON.stringify(say('linkExpired'))};
});
</script>`;

/** Resolves to `{ port, key, close }`. `onInitData` is called once, with a valid answer. `say`: see ui/texts.js, `origin`: of the Mini App. */
export function startLinkServer(onInitData, say, origin) {
  const key = randomBytes(16).toString('hex');
  const server = createServer(async (request, response) => {
    const { port } = server.address();
    const send = (status, headers, body = '') => response.writeHead(status, {
      'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', Connection: 'close', ...headers,
    }).end(body);
    // Another site may point its own name at 127.0.0.1.
    if (request.headers.host !== `127.0.0.1:${port}`) return send(403, {});
    if (request.method === 'GET' && request.url === '/') {
      const nonce = randomBytes(12).toString('base64url');
      return send(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'`,
      }, page(nonce, say, origin));
    }
    if (request.method !== 'POST' || request.url !== '/connect') return send(404, {});
    let body = '';
    try {
      for await (const chunk of request) {
        body += chunk;
        if (body.length > MAX_BODY) return send(413, {});
      }
    } catch {
      return; // The browser went away.
    }
    const initData = readCode(body, key);
    if (!initData) return send(400, {});
    send(204, {});
    onInitData(initData);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, key, close: () => server.close() }));
  });
}

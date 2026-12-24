// `npm run tg:dev`: the Mini App and its endpoints on this computer, without a bot.
// In-memory database, fake YouTube metadata; everything resets when stopped.
import './local-tgcloud/register.js';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const { local, EndpointError, kv } = await import('./local-tgcloud/sdk.js');
const { createTables } = await import('./local-tgcloud/sdk-db.js');
const { createFakeYouTube } = await import('./local-tgcloud/fake-youtube.js');
createTables(await import('../tgcloud/schema.js'));
local.fetch = createFakeYouTube().fetch;
await kv.set('config:youtubeApiKey', 'local');

const port = Number(process.env.PORT ?? 8787);
const root = new URL('../public/', import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1');
const user = { id: 100000001, first_name: 'Local listener', username: 'local_demo', language_code: 'uk' };
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };

async function callEndpoint(name, request) {
  let body = '';
  for await (const chunk of request) body += chunk;
  const { default: endpoint } = await import(`../tgcloud/endpoints/${name}.js`);
  try {
    const result = await endpoint(body ? JSON.parse(body) : {}, { initData: { user } });
    return [200, { ok: true, result }];
  } catch (error) {
    if (error instanceof EndpointError) return [400, { ok: false, error_type: 'ENDPOINT_ERROR', description: error.message, parameters: error.parameters }];
    console.error(error);
    return [500, { ok: false, error_type: 'INTERNAL', description: 'Internal error' }];
  }
}

createServer(async (request, response) => {
  const { pathname } = new URL(request.url, 'http://localhost');
  const send = (status, type, body) => response.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(body);
  if (pathname === '/api/health') {
    return send(200, 'application/json', JSON.stringify({ ok: true, serverless: true, devAuthEnabled: true }));
  }
  const endpoint = /^\/api\/(\w+)$/.exec(pathname)?.[1];
  if (endpoint && request.method === 'POST') {
    const [status, body] = await callEndpoint(endpoint, request);
    return send(status, 'application/json', JSON.stringify(body));
  }
  try {
    const file = normalize(pathname === '/' ? '/index.html' : pathname);
    return send(200, types[extname(file)] ?? 'application/octet-stream', await readFile(join(root, file)));
  } catch {
    return send(404, 'text/plain', 'Not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`Luna is running at http://127.0.0.1:${port}`));

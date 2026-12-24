// Control for `REAL_YOUTUBE=1 smoke.mjs`: does YouTube play for an ordinary
// browser at this address? The video (Big Buck Bunny) may be embedded anywhere, so
// if even that fails, a failure there says nothing about the app.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright-core');
const html = `<!doctype html><div id="p"></div><script>
window.seen = [];
window.onYouTubeIframeAPIReady = () => new YT.Player('p', { videoId: 'aqz-KE-bpKQ', playerVars: { autoplay: 1 }, events: {
  onReady: event => event.target.playVideo(), onStateChange: event => seen.push('state ' + event.data), onError: event => seen.push('error ' + event.data) } });
</script><script src="https://www.youtube.com/iframe_api"></script>`;
const server = createServer((_request, response) => response.writeHead(200, { 'Content-Type': 'text/html' }).end(html)).listen(8792, '127.0.0.1');
const browser = await chromium.launch({ channel: 'msedge', args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.goto('http://127.0.0.1:8792/');
await page.waitForTimeout(15_000);
console.log('Edge:', await page.evaluate(() => window.seen.join(', ')), '|', (await page.frames()[1]?.evaluate(() => document.body.innerText).catch(() => ''))?.slice(0, 200));
await browser.close();
server.close();

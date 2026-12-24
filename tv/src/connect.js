// The first screen: a QR code that signs the television in, see
// public/js/tv-link.js for how the phone answers.

import { createSecret, deriveLink, unseal } from '../../public/js/tv-link.js';
import { saveSession } from './host.js';
import { BOT_LINK, qrSvg } from './qr.js';

/** A code left on the screen gets a new secret after this time. */
const RENEW_MS = 10 * 60_000;
const t = key => window.LunaI18n.t(key);

let waiting = null;

/** Waits for the answer to one secret. Returns `stop()`. */
function listen(link, { onData, onStatus }) {
  let retry = null;
  let stop = () => {};
  // Whatever came while the television was offline for a moment comes again.
  const source = new EventSource(`https://ntfy.sh/${link.topic}/sse?since=all`);
  source.onopen = () => onStatus(true);
  source.onerror = () => {
    onStatus(false);
    // A refusal closes it for good; the screen tries again with the next secret.
    if (source.readyState === EventSource.CLOSED) retry = setTimeout(() => { stop(); stop = listen(link, { onData, onStatus }); }, 15_000);
  };
  source.onmessage = async event => {
    const data = await unseal(link, JSON.parse(event.data).message);
    if (data && typeof data.initData === 'string' && data.initData.includes('hash=')) onData(data);
  };
  return () => { clearTimeout(retry); source.close(); stop(); };
}

/** Shows the code until a phone has confirmed. */
export function connect() {
  waiting = waiting || new Promise(resolve => {
    const screen = document.createElement('section');
    screen.id = 'connect';
    screen.className = 'connect';
    document.body.append(screen);
    let stop = () => {};
    let timer = null;
    const show = async () => {
      stop();
      const secret = createSecret();
      const link = await deriveLink(secret);
      screen.innerHTML = `<div class="connect-code">${qrSvg(`${BOT_LINK}?start=tv_${secret}`)}</div>
        <div class="connect-text"><p class="connect-brand"><svg class="icon" aria-hidden="true"><use href="#icon-moon"/></svg>luna</p><h1>${t('tvScan')}</h1><p>${t('tvScanCopy')}</p>
        <p class="connect-compare">${t('tvCompare')}<b>${link.code}</b></p><p class="connect-status" role="status">${t('tvWaiting')}</p></div>`;
      stop = listen(link, {
        onStatus: online => { screen.querySelector('.connect-status').textContent = t(online ? 'tvWaiting' : 'tvOffline'); },
        onData({ initData, lang }) {
          stop();
          clearInterval(timer);
          saveSession(initData);
          if (lang) window.LunaI18n.setLang(lang);
          screen.remove();
          waiting = null;
          resolve();
        },
      });
    };
    void show();
    timer = setInterval(show, RENEW_MS);
  });
  return waiting;
}

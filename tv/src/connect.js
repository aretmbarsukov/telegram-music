// Signs the television in and keeps it signed in, see public/js/tv-link.js.
// The first time a QR code is needed. After that every Luna that opens in
// Telegram or on the computer sends newer data to the same key.

import { createLink, readSignature, unseal } from '../../public/js/tv-link.js';
import { getSession, saveSession } from './host.js';
import { keepLink, loadLink } from './link-store.js';
import { BOT_LINK, qrSvg } from './qr.js';

/** A code left on the screen gets a new key after this time. */
const RENEW_MS = 10 * 60_000;
const t = key => window.LunaI18n.t(key);

let waiting = null;
let stopRenewing = () => {};

/** Takes every box for `link` with data newer than what the television has. Returns `stop()`. */
function listen(link, { onData, onStatus = () => {} }) {
  let retry = null;
  let stop = () => {};
  // Whatever came while the television was off or offline comes again.
  const source = new EventSource(`https://ntfy.sh/${link.topic}/sse?since=all`);
  source.onopen = () => onStatus(true);
  source.onerror = () => {
    onStatus(false);
    // A refusal closes it for good; the television tries again.
    if (source.readyState === EventSource.CLOSED) retry = setTimeout(() => { stop(); stop = listen(link, { onData, onStatus }); }, 15_000);
  };
  source.onmessage = async event => {
    const data = await unseal(link, JSON.parse(event.data).message);
    if (!data || typeof data.initData !== 'string' || !data.initData.includes('hash=')) return;
    if (readSignature(data.initData).signedAt > readSignature(getSession()).signedAt) onData(data);
  };
  return () => { clearTimeout(retry); source.close(); stop(); };
}

/** Takes newer data of the same person while Luna plays. */
export async function keepConnected() {
  stopRenewing();
  const link = await loadLink();
  if (!link || waiting) return;
  stopRenewing = listen(link, {
    onData({ initData }) {
      if (readSignature(initData).userId === readSignature(getSession()).userId) saveSession(initData);
    },
  });
}

/** Shows the code until there is new data. */
export function connect() {
  waiting = waiting || new Promise(resolve => {
    stopRenewing();
    const screen = document.createElement('section');
    screen.id = 'connect';
    screen.className = 'connect';
    document.body.append(screen);
    let stop = () => {};
    let timer = null;
    const show = async () => {
      stop();
      const kept = await loadLink();
      const link = kept || await createLink();
      if (kept) clearInterval(timer);
      screen.innerHTML = `<div class="connect-code">${qrSvg(`${BOT_LINK}?start=tv_${link.id}`)}</div>
        <div class="connect-text"><p class="connect-brand"><svg class="icon" aria-hidden="true"><use href="#icon-moon"/></svg>luna</p><h1>${t(kept ? 'tvOpenPhone' : 'tvScan')}</h1><p>${t(kept ? 'tvOpenPhoneCopy' : 'tvScanCopy')}</p>
        <p class="connect-compare">${t('tvCompare')}<b>${link.code}</b></p><p class="connect-status" role="status">${t('tvWaiting')}</p></div>`;
      let taken = false;
      stop = listen(link, {
        onStatus: online => { screen.querySelector('.connect-status').textContent = t(online ? 'tvWaiting' : 'tvOffline'); },
        async onData({ initData, lang }) {
          saveSession(initData);
          if (taken) return;
          taken = true;
          clearInterval(timer);
          await keepLink(link);
          stop();
          if (lang && !kept) window.LunaI18n.setLang(lang);
          screen.remove();
          waiting = null;
          void keepConnected();
          resolve();
        },
      });
    };
    timer = setInterval(show, RENEW_MS);
    void show();
  });
  return waiting;
}

// What the television gives to the player (public/js/tv-bridge.js), and what
// the app around the page can do: `lunaAndroid` is in tv/android/, webOS has a
// closing window.

import { dropLink, loadLink } from './link-store.js';

const SESSION_KEY = 'luna:tv-session';
const local = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
export const android = window.lunaAndroid || null;

function readSession() {
  try { return localStorage.getItem(SESSION_KEY) || ''; } catch { return ''; }
}

let initData = readSession();
let askToConnect = () => {};

export const isConnected = () => Boolean(initData) || (local && !location.search.includes('connect'));
export const getSession = () => initData;
export const onExpired = handler => { askToConnect = handler; };

export function saveSession(value) {
  initData = value;
  try { localStorage.setItem(SESSION_KEY, value); } catch { /* Connected until the app closes. */ }
}

export function exit() {
  if (android) android.exit();
  else window.close();
}

/** `phoneHint` is set by shell.js, which can draw QR codes. */
export const host = {
  getInitData: () => initData,
  requestLogin: () => askToConnect(),
  phoneHint: () => '',
  showClip: shown => document.documentElement.classList.toggle('has-clip', shown),
  /** `forget(id)` tells the server to send this television nothing more. */
  async signOut(forget) {
    const link = await loadLink();
    if (link) await forget(link.id).catch(error => console.warn('Television not forgotten', error));
    await dropLink();
    try { localStorage.removeItem(SESSION_KEY); } catch { /* Nothing was kept. */ }
    location.reload();
  },
};
window.lunaTv = host;

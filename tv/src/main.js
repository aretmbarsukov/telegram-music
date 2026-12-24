// Luna on a television: signs in, then starts the same player as everywhere
// (public/js/main.js) with a remote control instead of a mouse.

import './compat.js';
import { exit, host, isConnected, onExpired } from './host.js';
import '../../public/i18n.js';
import { connect, keepConnected } from './connect.js';
import { buildShell } from './shell.js';

const SPOKEN = { uk: 'uk', ru: 'ru', fr: 'fr' };

async function start() {
  buildShell();
  let language = null;
  try { language = localStorage.getItem('luna-lang'); } catch { /* Storage is optional. */ }
  const { LunaI18n } = window;
  // Without a choice the Mini App speaks Russian; a television knows its own language.
  if (!language) LunaI18n.setLang(SPOKEN[navigator.language.slice(0, 2)] || LunaI18n.getLang());

  // Before the player is there, the remote control can only leave.
  const leave = event => { if ([461, 27].includes(event.keyCode)) exit(); };
  window.addEventListener('keydown', leave);
  host.back = exit;
  if (isConnected()) void keepConnected();
  else await connect();
  window.removeEventListener('keydown', leave);

  const { app } = await import('../../public/js/main.js');
  const { bindRemote } = await import('./remote.js');
  host.showClip(app.settings.clip);
  bindRemote(app);
  onExpired(() => { void connect().then(() => app.bootstrap()); });
}

void start();

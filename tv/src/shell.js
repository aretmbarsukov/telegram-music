// Turns the page of the Mini App (tv.html is made from index.html) into the one
// of a television: the same parts in other places, and the few that only a
// television needs.

import { host } from './host.js';
import { BOT_LINK, qrSvg } from './qr.js';

const sign = name => `<svg class="icon" aria-hidden="true"><use href="#icon-${name}"/></svg>`;

export function buildShell() {
  const nav = document.querySelector('.nav-panel');
  const shortcuts = [...document.querySelectorAll('.library-shortcuts .shortcut')];
  nav.insertAdjacentHTML('beforeend', `
    <a class="nav-link" data-nav="playlists" href="#/playlists"><span class="nav-icon">${sign('library')}</span><span class="nav-label" data-i18n="playlists"></span></a>
    <a class="nav-link" data-nav="favorites" href="#/favorites"><span class="nav-icon">${sign('heart')}</span><span class="nav-label" data-i18n="favorites"></span></a>
    <a class="nav-link" data-nav="recent" href="#/recent"><span class="nav-icon">${sign('clock')}</span><span class="nav-label" data-i18n="recent"></span></a>
    <button type="button" class="nav-link" data-action="settings"><span class="nav-icon">${sign('settings')}</span><span class="nav-label" data-i18n="settings"></span></button>`);
  nav.querySelector('.brand').insertAdjacentHTML('afterend', `
    <button type="button" class="nav-link now-nav" id="now-nav" data-action="player-open"><span class="index-eq" aria-hidden="true"><i></i><i></i><i></i></span><span class="nav-label" data-i18n="nowPlaying"></span></button>`);
  // The logo only leads home, which stands right below it.
  const brand = nav.querySelector('.brand');
  brand.removeAttribute('href');
  brand.insertAdjacentHTML('beforeend', '<time class="clock" id="clock"></time>');
  for (const part of [...shortcuts, document.querySelector('.library-head'), document.querySelector('.library-panel .import-button')]) part.remove();
  document.querySelector('.topbar').hidden = true;
  document.querySelector('#tabbar').hidden = true;

  document.querySelector('#queue-toggle').insertAdjacentHTML('afterend', `<button type="button" id="clip-toggle" class="icon-button labelled" data-action="clip">${sign('computer')}<span data-i18n="tvClip"></span></button>`);
  document.querySelector('#settings-sheet .sheet-body').insertAdjacentHTML('beforeend', `
    <h3 data-i18n="tvSettings"></h3>
    <div class="sheet-lines">
      <button type="button" class="sheet-line danger-text" data-action="sign-out">${sign('close')}<span data-i18n="signOut"></span></button>
    </div>`);

  const clock = document.querySelector('#clock');
  const tick = () => { clock.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }); };
  tick();
  setInterval(tick, 10_000);

  const qr = qrSvg(BOT_LINK);
  host.phoneHint = () => `<div class="phone-hint">${qr}<p>${window.LunaI18n.t('tvPhoneHint')}</p></div>`;
}

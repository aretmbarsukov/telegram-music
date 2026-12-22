// The "My Vibe" screen. renderVibe() draws it once; updateVibe() changes only
// what is new, so the wave animation never restarts while tracks change.

import { escapeHtml as esc } from './format.js';

/** Same names as SETTINGS in tgcloud/lib/wave.js. */
export const VIBE_OPTIONS = {
  activity: ['wake', 'road', 'work', 'workout', 'sleep'],
  character: ['favorite', 'unfamiliar', 'popular'],
  mood: ['energetic', 'happy', 'calm', 'sad'],
  language: ['uk', 'ru', 'foreign', 'instrumental'],
};

export function cleanVibeSettings(saved) {
  return Object.fromEntries(Object.entries(VIBE_OPTIONS).map(([group, options]) => [group, options.includes(saved?.[group]) ? saved[group] : null]));
}

export function renderVibe({ tr }) {
  const groups = Object.entries(VIBE_OPTIONS).map(([group, options]) => `<fieldset class="wave-group"><legend>${esc(tr(`vibe_${group}`))}</legend>${options.map(option =>
    `<button type="button" class="chip" data-action="vibe-option" data-group="${group}" data-option="${option}" aria-pressed="false">${esc(tr(`vibe_${group}_${option}`))}</button>`).join('')}</fieldset>`).join('');
  return `<section class="wave" id="wave">
    <div class="wave-art" aria-hidden="true"><i></i><i></i><i></i></div>
    <div class="wave-body">
      <h1>${esc(tr('vibe'))}</h1>
      <button type="button" class="wave-play" id="wave-play" data-action="play-vibe"></button>
      <div class="wave-track" id="wave-track"></div>
      <p class="wave-notice" id="wave-notice" role="status"></p>
      <div class="wave-tools">
        <button type="button" class="button ghost" id="wave-tune" data-action="vibe-tune" aria-controls="wave-settings"></button>
        <button type="button" class="button ghost" id="wave-reset" data-action="vibe-reset">${esc(tr('vibeReset'))}</button>
      </div>
      <div class="wave-settings" id="wave-settings">${groups}</div>
    </div>
  </section>`;
}

/** What the listener chose, in words: "Спокійне · Українська". */
export function vibeSummary({ settings, start }, tr) {
  if (start) return tr('vibeByTrackName', { title: start.title });
  return Object.entries(settings).filter(([, option]) => option).map(([group, option]) => tr(`vibe_${group}_${option}`)).join(' · ');
}

export function updateVibe(root, { vibe, track, trackArt, favorite, active, playing, tr }) {
  const wave = root.querySelector('#wave');
  if (!wave) return;
  const find = selector => wave.querySelector(selector);
  wave.classList.toggle('is-playing', active && playing);
  wave.classList.toggle('is-loading', vibe.loading);
  wave.dataset.mood = vibe.settings.mood ?? '';
  const play = find('#wave-play');
  play.textContent = active && playing ? '❚❚' : '▶';
  play.setAttribute('aria-label', tr(active && playing ? 'pause' : 'vibePlay'));

  const box = find('#wave-track');
  const key = active && track ? `${track.id}:${favorite}:${tr('dislike')}` : '';
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    const heart = tr(favorite ? 'removeFavorite' : 'addFavorite');
    box.innerHTML = key ? `${trackArt}
      <span class="title-text"><b title="${esc(track.title)}">${esc(track.title)}</b><small>${esc(track.channel || 'YouTube')}</small>${vibe.reasons[track.id] ? `<small class="reason">${esc(vibe.reasons[track.id])}</small>` : ''}</span>
      <span class="wave-buttons">
        <button type="button" class="icon-button big dislike" data-action="dislike-current" aria-label="${esc(tr('dislike'))}" title="${esc(tr('dislike'))}">👎</button>
        <button type="button" class="icon-button big heart${favorite ? ' is-active' : ''}" data-action="favorite-current" aria-pressed="${favorite}" aria-label="${esc(heart)}" title="${esc(heart)}">${favorite ? '♥' : '♡'}</button>
        <button type="button" class="icon-button big" data-action="next" aria-label="${esc(tr('next'))}" title="${esc(tr('next'))}">⏭</button>
      </span>` : `<p>${esc(tr('vibeCopy'))}</p>`;
  }

  const summary = vibeSummary(vibe, tr);
  find('#wave-notice').textContent = vibe.notice;
  const tune = find('#wave-tune');
  tune.textContent = `⚙ ${summary || tr('vibeSettings')}`;
  tune.setAttribute('aria-expanded', String(vibe.tuning));
  find('#wave-reset').hidden = !summary;
  find('#wave-settings').hidden = !vibe.tuning;
  for (const chip of wave.querySelectorAll('.chip')) {
    chip.setAttribute('aria-pressed', String(vibe.settings[chip.dataset.group] === chip.dataset.option));
  }
}

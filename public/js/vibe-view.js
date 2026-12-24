// The "My Vibe" screen. renderVibe() draws it once; updateVibe() changes only
// what is new, so the wave animation never restarts while tracks change.

import { escapeHtml as esc, icon } from './format.js';
import { dress } from './track-colours.js';
import { lightUp } from './vibe-light.js';

/** Same names as SETTINGS in tgcloud/lib/wave.js. */
export const VIBE_OPTIONS = {
  activity: ['wake', 'road', 'work', 'workout', 'sleep'],
  character: ['favorite', 'unfamiliar', 'popular'],
  mood: ['energetic', 'happy', 'calm', 'sad'],
  language: ['uk', 'ru', 'es', 'foreign', 'instrumental'],
};

/** Both signs of a play button, the same as in index.html; the class is-on shows the pause. */
const PLAY_PAUSE = '<svg class="sign" viewBox="0 0 24 24" aria-hidden="true"><path class="sign-play" d="M8.4 5.9v12.2L18.6 12z"/><path class="sign-pause" d="M8.1 6.2v11.6M15.9 6.2v11.6"/></svg>';

export function cleanVibeSettings(saved) {
  return Object.fromEntries(Object.entries(VIBE_OPTIONS).map(([group, options]) => [group, options.includes(saved?.[group]) ? saved[group] : null]));
}

export function renderVibe({ tr }) {
  const groups = Object.entries(VIBE_OPTIONS).map(([group, options]) => `<fieldset class="wave-group"><legend>${esc(tr(`vibe_${group}`))}</legend>${options.map(option =>
    `<button type="button" class="chip" data-action="vibe-option" data-group="${group}" data-option="${option}" aria-pressed="false">${esc(tr(`vibe_${group}_${option}`))}</button>`).join('')}</fieldset>`).join('');
  // On a phone both panels open as sheets, with this on top.
  const head = (title, action) => `<div class="panel-head only-phone"><h2>${esc(title)}</h2><button type="button" class="icon-button" data-action="${action}" aria-label="${esc(tr('close'))}">${icon('close')}</button></div>`;
  return `<section class="wave" id="wave">
    <div class="wave-art" aria-hidden="true"><i></i><i></i><i></i></div>
    <div class="wave-body">
      <h1>${esc(tr('vibe'))}</h1>
      <div class="wave-stage">
        <button type="button" class="wave-side dislike" id="wave-dislike" data-action="dislike-current" aria-label="${esc(tr('dislike'))}" title="${esc(tr('dislike'))}">${icon('dislike')}</button>
        <button type="button" class="wave-play" id="wave-play" data-action="play-vibe">${PLAY_PAUSE}</button>
        <button type="button" class="wave-side heart" id="wave-heart" data-action="favorite-current">${icon('heart')}</button>
      </div>
      <div class="wave-track" id="wave-track"></div>
      <p class="wave-notice" id="wave-notice" role="status"></p>
      <div class="wave-tools">
        <button type="button" class="wave-tool" id="wave-artists-open" data-action="vibe-artists" aria-controls="wave-artists">${icon('artists')}<span>${esc(tr('vibeArtists'))}</span></button>
        <button type="button" class="wave-tool" id="wave-tune" data-action="vibe-tune" aria-controls="wave-settings">${icon('tune')}<span></span></button>
        <button type="button" class="wave-tool" id="wave-reset" data-action="vibe-reset" aria-label="${esc(tr('vibeReset'))}">${icon('close')}<span>${esc(tr('vibeReset'))}</span></button>
      </div>
      <div class="wave-settings" id="wave-settings">${head(tr('vibeSettings'), 'vibe-tune')}${groups}</div>
      <div class="wave-settings wave-artists" id="wave-artists" hidden>
        ${head(tr('vibeArtists'), 'vibe-artists')}
        <div class="wave-artists-head"><h2>${esc(tr('vibeArtistsTitle'))}</h2><p>${esc(tr('vibeArtistsCopy'))}</p></div>
        <div id="wave-artist-list"></div>
        <form class="search-form" id="wave-artist-form"><input id="wave-artist-input" maxlength="60" autocomplete="off" placeholder="${esc(tr('vibeArtistsOther'))}" aria-label="${esc(tr('vibeArtistsOther'))}"><button type="submit" class="button">${esc(tr('vibeArtistsAdd'))}</button></form>
        <button type="button" class="button primary" id="wave-artists-save" data-action="vibe-artists-save"></button>
      </div>
    </div>
  </section>`;
}

/** Why the server chose a track, in words; '' for a reason that this page does not know yet. See `why_…` in public/i18n.js. */
export function whyText(why, tr) {
  const key = `why_${why?.code}`, text = tr(key, why);
  return text === key ? '' : text;
}

/** What the listener chose, in words: "Спокійне · Українська". */
export function vibeSummary({ settings, start }, tr) {
  if (start) return tr('vibeByTrackName', { title: start.title });
  return Object.entries(settings).filter(([, option]) => option).map(([group, option]) => tr(`vibe_${group}_${option}`)).join(' · ');
}

/** The choice of artists. `artists`: { groups, chosen (a Set of names), max }, or null until it is loaded. */
function updateArtists(find, { artists, picking }, tr) {
  find('#wave-artists-open').setAttribute('aria-expanded', String(picking));
  find('#wave-artists').hidden = !picking || !artists;
  if (!artists) return;
  const offered = new Set(artists.groups.flatMap(group => group.names));
  const groups = [{ language: 'own', names: [...artists.chosen].filter(name => !offered.has(name)) }, ...artists.groups].filter(group => group.names.length);
  const list = find('#wave-artist-list');
  const key = JSON.stringify([tr('vibeArtists'), groups]);
  if (list.dataset.key !== key) {
    list.dataset.key = key;
    list.innerHTML = groups.map(({ language, names }) => `<fieldset class="wave-group"><legend>${esc(tr(`vibe_artists_${language}`))}</legend>${names.map(name =>
      `<button type="button" class="chip" data-action="vibe-artist" data-artist="${esc(name)}">${esc(name)}</button>`).join('')}</fieldset>`).join('');
  }
  const full = artists.chosen.size >= artists.max;
  for (const chip of list.querySelectorAll('.chip')) {
    const chosen = artists.chosen.has(chip.dataset.artist);
    chip.setAttribute('aria-pressed', String(chosen));
    chip.disabled = full && !chosen;
  }
  const save = find('#wave-artists-save');
  save.textContent = tr('vibeArtistsSave', { count: artists.chosen.size });
  save.disabled = artists.saving;
}

/** `note`: what My Vibe has to say about its tracks. */
export function updateVibe(root, { vibe, note, track, trackArt, look, favorite, active, playing, tr }) {
  const wave = root.querySelector('#wave');
  if (!wave) return;
  const find = selector => wave.querySelector(selector);
  wave.classList.toggle('is-playing', active && playing);
  wave.classList.toggle('is-loading', vibe.loading);
  wave.dataset.mood = vibe.settings.mood ?? '';
  dress(wave, active ? look : null);
  wave.dataset.light ??= lightUp(wave) ? 'live' : 'plain';
  const play = find('#wave-play');
  play.classList.toggle('is-on', active && playing);
  play.setAttribute('aria-label', tr(active && playing ? 'pause' : 'vibePlay'));

  const heart = find('#wave-heart');
  const like = tr(favorite ? 'removeFavorite' : 'addFavorite');
  wave.classList.toggle('has-track', Boolean(active && track));
  heart.classList.toggle('is-active', Boolean(favorite));
  heart.setAttribute('aria-pressed', String(Boolean(favorite)));
  heart.setAttribute('aria-label', like);
  heart.title = like;

  const box = find('#wave-track');
  const key = active && track ? track.id : '';
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    const why = whyText(vibe.reasons[track?.id], tr);
    box.innerHTML = key ? `<span class="wave-fill" aria-hidden="true"><i class="play-slide"></i></span>${why ? `<span class="wave-reason">${icon('spark')}<span>${esc(why)}</span></span>` : ''}${trackArt}
      <span class="title-text"><b title="${esc(track.title)}">${esc(track.title)}</b><small>${esc(track.channel || 'YouTube')}</small></span>
      <button type="button" class="wave-next" data-action="next" aria-label="${esc(tr('next'))}" title="${esc(tr('next'))}">${icon('next')}</button>` : `<p>${esc(tr('vibeCopy'))}</p>`;
  }

  const summary = vibeSummary(vibe, tr);
  find('#wave-notice').textContent = note;
  const tune = find('#wave-tune');
  tune.querySelector('span').textContent = summary || tr('vibeSettings');
  tune.setAttribute('aria-expanded', String(vibe.tuning));
  find('#wave-reset').hidden = !summary;
  find('#wave-settings').hidden = !vibe.tuning;
  for (const chip of find('#wave-settings').querySelectorAll('.chip')) {
    chip.setAttribute('aria-pressed', String(vibe.settings[chip.dataset.group] === chip.dataset.option));
  }
  updateArtists(find, vibe, tr);
}

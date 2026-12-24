// Shared by the strip on the taskbar (mini.html) and the large player (panel.html).
import { DEFAULT_LANGUAGE, textsIn, translate } from './texts.js';

const { mini } = window;
const $ = id => document.getElementById(id);
const root = $('root');
const seek = $('seek');
const volume = $('volume');
let dragging = null;
let say = textsIn(DEFAULT_LANGUAGE);
let shown = null;

const time = seconds => {
  const whole = Math.max(0, Math.floor(seconds || 0));
  const minutes = Math.floor(whole / 60);
  const rest = `${String(minutes % 60).padStart(minutes >= 60 ? 2 : 1, '0')}:${String(whole % 60).padStart(2, '0')}`;
  return minutes >= 60 ? `${Math.floor(minutes / 60)}:${rest}` : rest;
};
const fill = input => input.style.setProperty('--fill', `${(Number(input.value) / Number(input.max)) * 100}%`);

function render(state) {
  shown = state;
  const { track = null, playing = false, loading = false, currentTime = 0, duration = 0, level = 80, muted = false, favorite = false } = state ?? {};
  $('title').textContent = track?.title ?? 'Luna';
  $('channel').textContent = track ? track.channel : say('startVibe');
  $('art').style.backgroundImage = track?.thumbnail ? `url(${JSON.stringify(track.thumbnail)})` : '';
  $('toggle').setAttribute('aria-label', say(playing ? 'pause' : 'play'));
  root.classList.toggle('is-playing', playing);
  root.classList.toggle('is-loading', loading);
  root.classList.toggle('is-empty', !track);
  root.classList.toggle('is-favorite', favorite);
  root.classList.toggle('is-muted', muted || level === 0);
  root.style.setProperty('--progress', duration ? Math.min(1, currentTime / duration) : 0);
  if (!seek) return;
  seek.disabled = !duration;
  if (dragging !== seek) {
    seek.max = String(Math.max(1, Math.floor(duration)));
    seek.value = String(Math.floor(currentTime));
    fill(seek);
    $('now').textContent = time(currentTime);
  }
  $('total').textContent = time(duration);
  if (dragging !== volume) {
    volume.value = String(muted ? 0 : level);
    fill(volume);
  }
}

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (button?.dataset.command) mini.command(button.dataset.command);
  else if (button?.id === 'open' || event.target.closest('.art, .text')) mini.open();
});
document.addEventListener('contextmenu', event => { event.preventDefault(); mini.menu(); });
document.addEventListener('wheel', event => { if (event.deltaY) mini.command('volumeBy', event.deltaY < 0 ? 5 : -5); });

if (seek) {
  for (const input of [seek, volume]) {
    input.addEventListener('pointerdown', () => { dragging = input; });
    input.addEventListener('input', () => {
      fill(input);
      if (input === volume) mini.command('volume', Number(volume.value));
      else $('now').textContent = time(Number(seek.value));
    });
  }
  seek.addEventListener('change', () => mini.command('seek', Number(seek.value)));
  window.addEventListener('pointerup', () => { dragging = null; });
}

mini.onVisible(visible => root.classList.toggle('is-visible', visible));
mini.onState(render);
mini.onLanguage(language => {
  say = translate(language);
  render(shown);
});
mini.ready();

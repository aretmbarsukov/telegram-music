// The remote control: arrows move a visible focus, OK presses, a long OK opens
// the menu of a track, Back leaves what is on top. Also what follows from
// having no pointer: the focus survives when the player builds a part of the
// page anew, and the playing track fills the screen when nobody touches anything.

import { android, exit, host } from './host.js';
import { nearest } from './focus.js';

const ARROWS = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };
/** 461 is Back on webOS, 27 on a keyboard. The Android app calls lunaTv.back(). */
const BACK = [461, 27];
/** Keys with the signs of a player: codes of webOS and of browsers. */
const MEDIA = { 415: 'play', 19: 'pause', 179: 'toggle', 413: 'pause', 412: 'rewind', 417: 'forward', 176: 'next', 177: 'previous', 425: 'next', 424: 'previous' };
const FOCUSABLE = 'a[href], button, input, select';
const ZONES = ['.sidebar', '.main', '.player-bar'];
const LONG_PRESS_MS = 550;
const SEEK_STEP = 10;
/** Without a key for so long the playing track opens over the whole screen, */
const REST_MS = 60_000;
/** and there the buttons leave. */
const CALM_MS = 8_000;

const $ = selector => document.querySelector(selector);
const isText = element => element?.tagName === 'INPUT' && element.type !== 'range';
const isShown = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';

/** The button of a track lies under the whole row; the heart and the menu on it stand to its right. */
function rectOf(element) {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  const actions = element.classList.contains('row-play') && element.closest('.track-row').querySelector('.col-actions');
  return { left, right: actions ? actions.getBoundingClientRect().left : right, top, bottom };
}

/** Names an element so that its successor can be found after a part of the page was built anew. */
function nameOf(element) {
  const { action, nav, playlist, group, option, artist, line, setLang, theme } = element.dataset;
  const row = element.closest('.track-row');
  const item = element.closest('.queue-item');
  return {
    // The same playlist may stand in the side bar and on the page.
    key: JSON.stringify([ZONES.find(zone => element.closest(zone)), element.id, action, nav, playlist, group, option, artist, line, setLang, theme, element.getAttribute('href')]),
    id: row?.dataset.id,
    index: Number(row?.dataset.row ?? item?.dataset.queueIndex ?? -1),
  };
}

export function bindRemote(app) {
  const { state, queue, engine } = app;
  const root = document.documentElement;
  /** Where the focus was: by layer, by part of the page, by page. */
  const last = new Map();
  let lastInput = Date.now();
  let pressed = null; // { element, timer, long } while OK is held on a row.
  let editing = null;
  let entering = true; // A page was opened: the focus goes to it as soon as it has something.
  let wanted = null; // What had the focus on a page that opens again.
  let hash = location.hash;
  let seekTimer = null;
  let covered = null; // The layer that had the focus: its elements may also belong to the one below.

  // ---------- layers ----------
  /** What lies on top; the focus never leaves it. */
  function layer() {
    const dialog = [...document.querySelectorAll('dialog')].reverse().find(({ open }) => open);
    if (dialog) return dialog;
    const connect = $('#connect');
    if (connect) return connect;
    if (state.queueOpen) return $('#queue-pane');
    if (state.playerOpen) return $('#player-bar');
    if (state.route.name === 'vibe' && (state.vibe.tuning || state.vibe.picking)) return [...document.querySelectorAll('.wave-settings')].find(isShown) ?? $('#app');
    return $('#app');
  }

  const focusablesIn = box => [...box.querySelectorAll(FOCUSABLE)].filter(element => !element.disabled && element.getClientRects().length);

  function preferred(box) {
    if (box.id === 'app') {
      for (const selector of ['.wave-play', '#search-input', '.play-fab', '.quick-tile', '.card', '.row-play', '.button']) {
        const found = [...box.querySelectorAll(`.main ${selector}`)].find(element => !element.disabled && isShown(element));
        if (found) return found;
      }
      return null;
    }
    if (box.id === 'player-bar') return $('#play-toggle');
    if (box.id === 'queue-pane') return box.querySelector('.queue-item:not(.is-current) .queue-title') ?? focusablesIn(box)[0];
    if (box.id === 'modal') return box.querySelector('input, select, #modal-submit:not(.danger)') ?? focusablesIn(box)[0]; // Nothing is deleted by two quick presses.
    if (box.classList.contains('wave-settings')) return box.querySelector('.chip[aria-pressed="true"]:not(:disabled), .chip:not(:disabled)');
    return focusablesIn(box)[0] ?? null;
  }

  function find(name, box) {
    if (!name) return null;
    const same = focusablesIn(box).map(element => ({ element, name: nameOf(element) })).filter(other => other.name.key === name.key);
    const best = same.find(other => other.name.id === name.id && other.name.index === name.index)
      ?? (name.id && same.find(other => other.name.id === name.id))
      // The line is gone: the one that took its place, or the last one.
      ?? (name.index >= 0 ? same.filter(other => other.name.index <= name.index).pop() : null);
    return best?.element ?? null;
  }

  // ---------- focus ----------
  const layerKey = box => box.id || box.className;

  function reveal(element, smooth) {
    let box = element.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (!box) return;
    const target = (element.closest('.track-row, .queue-item') ?? element).getBoundingClientRect();
    const frame = box.getBoundingClientRect();
    const top = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, box.scrollTop + target.top - frame.top - (frame.height - target.height) / 2));
    if (Math.abs(top - box.scrollTop) > 2) box.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
  }

  function focus(element, { smooth = false, scroll = true } = {}) {
    if (!element) return false;
    if (isText(element) && element !== editing) element.readOnly = true;
    element.focus({ preventScroll: true });
    if (document.activeElement !== element) return false;
    if (scroll) reveal(element, smooth);
    remember(element);
    const row = element.closest('.track-row');
    if (row && Number(row.dataset.row) > document.querySelectorAll('.track-row').length - 12) app.moreRows();
    return true;
  }

  function remember(element) {
    const box = layer();
    if (!box.contains(element)) return;
    const name = nameOf(element);
    last.set(layerKey(box), name);
    const zone = ZONES.find(selector => element.closest(selector));
    if (box.id !== 'app' || !zone) return;
    last.set(zone, name);
    if (zone === '.main') last.set(`page ${location.hash}`, name);
  }

  /** Puts the focus where it belongs after anything changed. */
  function settle() {
    const box = layer();
    const now = document.activeElement;
    const lost = covered !== box || !now || now === document.body || !box.contains(now) || now.disabled || !isShown(now);
    if (box.id === 'app' && entering) {
      covered = box;
      const back = find(wanted, $('.main'));
      if (back) {
        entering = false;
        wanted = null;
        focus(back);
        return;
      }
      const first = preferred(box);
      if (first && first !== now) focus(first);
      // The list that had the focus may still be on its way.
      if (first && !wanted) entering = false;
      if (first) return;
    }
    if (!lost) return;
    covered = box;
    const name = last.get(layerKey(box));
    focus(find(name, box) ?? preferred(box) ?? focusablesIn(box)[0]);
  }

  function move(direction, repeat) {
    const box = layer();
    const from = document.activeElement;
    if (!box.contains(from)) {
      settle();
      return;
    }
    const items = focusablesIn(box).filter(element => element !== from).map(element => ({ element, rect: rectOf(element) }));
    const zone = box.id === 'app' ? ZONES.find(selector => from.closest(selector)) : null;
    const pick = list => {
      const left = [...list];
      for (let found; (found = nearest(rectOf(from), left, direction));) {
        if (getComputedStyle(found.element).visibility !== 'hidden') return found.element;
        left.splice(left.indexOf(found), 1);
      }
      return null;
    };
    const near = pick(zone ? items.filter(({ element }) => element.closest(zone)) : items);
    if (near) {
      focus(near, { smooth: !repeat });
      return;
    }
    if (!zone || repeat) return; // A held key stops at the edge.
    const next = neighbour(zone, direction);
    if (next) focus((next === '.player-bar' ? $('#play-toggle') : find(last.get(next), $(next))) ?? (next === '.main' ? preferred(box) : $('.sidebar .active')) ?? focusablesIn($(next))[0]);
    else if (zone === '.main' && direction === 'up') $('#main-scroll').scrollTo({ top: 0, behavior: 'smooth' });
  }

  function neighbour(zone, direction) {
    if (zone === '.sidebar') return { right: '.main', down: '.player-bar' }[direction];
    if (zone === '.main') return { left: '.sidebar', down: '.player-bar' }[direction];
    return direction === 'up' ? '.main' : null;
  }

  // ---------- what the keys do ----------
  function edit(input) {
    editing = input;
    input.readOnly = false;
    // The keyboard of webOS comes when a field takes the focus.
    input.blur();
    input.focus();
    const { length } = input.value;
    input.setSelectionRange?.(length, length);
    android?.showKeyboard();
  }

  function stopEditing() {
    if (!editing) return;
    editing.readOnly = true;
    editing = null;
    android?.hideKeyboard();
  }

  function press(element) {
    if (isText(element)) edit(element);
    else if (element.type === 'range') app.togglePlay();
    else if (element.tagName !== 'SELECT') {
      const name = nameOf(element);
      // The line moves away from under the focus, which goes with it.
      const shift = { 'queue-up': -1, 'queue-down': 1 }[element.dataset.action];
      if (shift) last.set('queue-pane', { ...name, index: Math.max(queue.index + 1, name.index + shift) });
      element.click();
      if (shift) focus(find(last.get('queue-pane'), $('#queue-pane')));
    }
  }

  function adjust(element, direction) {
    const sign = direction === 'left' ? -1 : 1;
    if (element.id === 'seek') {
      if (!state.playback.duration) return;
      // The value stays where the keys brought it until the player is there.
      const seconds = Math.min(Math.floor(state.playback.duration) - 1, Math.max(0, Number(element.value) + sign * SEEK_STEP));
      element.value = String(seconds);
      app.aim(seconds);
      clearTimeout(seekTimer);
      seekTimer = setTimeout(app.seekThere, 500);
    } else if (element.tagName === 'SELECT') {
      element.selectedIndex = Math.min(element.options.length - 1, Math.max(0, element.selectedIndex + sign));
    } else {
      element.value = String(Number(element.value) + sign * 5);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  function media(name) {
    if (name === 'toggle' || (name === 'play' && !engine.playing)) app.togglePlay();
    else if (name === 'pause') engine.pause();
    else if (!queue.current) return;
    else if (name === 'next') app.step(1);
    else if (name === 'previous') app.step(-1);
    else if (name === 'forward') engine.seekBy(SEEK_STEP);
    else if (name === 'rewind') engine.seekBy(-SEEK_STEP);
  }

  function back() {
    wake();
    if (editing) {
      stopEditing();
      return;
    }
    if ($('#connect')) {
      exit();
      return;
    }
    if (app.uncover()) return;
    const inPage = document.activeElement?.closest('.main, .player-bar');
    if (state.route.name !== 'home') {
      const before = location.hash;
      history.back();
      setTimeout(() => { if (location.hash === before) app.navigate('#/home'); }, 150);
    } else if (inPage) focus($('.sidebar .active') ?? $('.sidebar .nav-link'));
    else app.openModal({ title: app.tr('exitTitle'), body: `<p class="modal-copy">${app.tr('exitCopy')}</p>`, submit: app.tr('exit'), onSubmit: exit });
  }

  /** Notes that somebody is there. True when the screen was calm: that key only brings the buttons back. */
  function wake() {
    lastInput = Date.now();
    const calm = root.classList.contains('is-calm');
    root.classList.remove('is-calm');
    return calm;
  }

  function release() {
    if (!pressed) return;
    clearTimeout(pressed.timer);
    const { element, long } = pressed;
    pressed = null;
    if (!long && element.isConnected) press(element);
  }

  window.addEventListener('keydown', event => {
    const { keyCode, repeat } = event;
    const direction = ARROWS[keyCode];
    const isOk = keyCode === 13;
    if (BACK.includes(keyCode)) {
      event.preventDefault();
      event.stopPropagation();
      if (!repeat) back();
      return;
    }
    if (MEDIA[keyCode]) {
      event.preventDefault();
      event.stopPropagation();
      lastInput = Date.now();
      if (!repeat || /forward|rewind/.test(MEDIA[keyCode])) media(MEDIA[keyCode]);
      return;
    }
    if (editing) {
      wake();
      const leaves = direction === 'up' || direction === 'down';
      if (!leaves && !isOk) return; // Letters, and the arrows inside the text.
      const input = editing;
      if (isOk && !input.closest('dialog')) {
        // The form does the rest: a search, one more artist.
        stopEditing();
        entering = false;
        wanted = null;
        if (input.id === 'search-input') awaitResults();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      stopEditing();
      if (isOk) focus($('#modal-submit'));
      else move(direction, repeat);
      return;
    }
    if (!direction && !isOk) return;
    event.preventDefault();
    event.stopPropagation();
    if (wake()) return;
    entering = false;
    wanted = null;
    const element = document.activeElement;
    if (engine.blocked) {
      if (isOk) engine.play();
      return;
    }
    if (direction) {
      const slides = element?.type === 'range' || element?.tagName === 'SELECT';
      if (slides && (direction === 'left' || direction === 'right')) adjust(element, direction);
      else move(direction, repeat);
      return;
    }
    if (repeat || pressed) return;
    if (!layer().contains(element)) {
      settle();
      return;
    }
    const row = element.closest('.track-row');
    if (!row) {
      press(element);
      return;
    }
    pressed = { element, long: false };
    pressed.timer = setTimeout(() => {
      pressed.long = true;
      app.openRowMenu(row);
    }, LONG_PRESS_MS);
  }, true);

  window.addEventListener('keyup', event => {
    if (event.keyCode !== 13) return;
    // A button that got the focus while OK was held must not be pressed by letting it go.
    if (!editing) event.preventDefault();
    release();
  }, true);

  /** After a search the focus goes to the first track that was found. */
  function awaitResults() {
    const stop = Date.now() + 15_000;
    const input = document.activeElement;
    const timer = setInterval(() => {
      if (Date.now() > stop || document.activeElement !== input || state.route.name !== 'search') clearInterval(timer);
      else if (state.search.status !== 'loading') {
        clearInterval(timer);
        const first = $('#search-results .row-play');
        if (first) focus(first);
      }
    }, 100);
  }

  // The Magic Remote of LG is also a pointer: what it points at has the focus.
  let pointer = '';
  document.addEventListener('mousemove', event => {
    const place = `${event.clientX},${event.clientY}`;
    if (place === pointer) return; // The page moved, not the hand.
    pointer = place;
    wake();
    const target = event.target.closest?.('.track-row')?.contains(event.target) && !event.target.closest('button, a')
      ? event.target.closest('.track-row').querySelector('.row-play') : event.target.closest?.(FOCUSABLE);
    if (target && target !== document.activeElement && !target.disabled && !editing && layer().contains(target)) focus(target, { scroll: false });
  });
  document.addEventListener('click', event => {
    if (event.isTrusted && isText(event.target) && event.target.readOnly) edit(event.target);
  });
  document.addEventListener('focusout', event => { if (event.target === editing && !document.hasFocus()) stopEditing(); });

  window.addEventListener('hashchange', () => {
    const before = hash;
    hash = location.hash;
    if (before === hash) return;
    entering = true;
    // The same page again: back to where it was left.
    wanted = last.get(`page ${hash}`) ?? null;
    if (wanted) setTimeout(() => { wanted = null; }, 4_000);
    settle();
  });

  let planned = false;
  new MutationObserver(() => {
    // Before anything can focus them: only OK opens the keyboard.
    for (const input of document.querySelectorAll('input:not([type="range"])')) if (input !== editing && !input.readOnly) input.readOnly = true;
    if (planned) return;
    planned = true;
    requestAnimationFrame(() => {
      planned = false;
      root.classList.toggle('player-open', state.playerOpen);
      root.classList.toggle('is-tuning', state.route.name === 'vibe' && (state.vibe.tuning || state.vibe.picking));
      settle();
    });
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'open', 'hidden', 'disabled'] });

  // ---------- nobody touches anything ----------
  function rest() {
    const idle = Date.now() - lastInput;
    if (!state.playback.playing || editing || layer().tagName === 'DIALOG' || $('#connect') || state.queueOpen) {
      root.classList.remove('is-calm');
      return;
    }
    if (!state.playerOpen && idle > REST_MS) void app.openPlayer(true);
    if (state.playerOpen && idle > CALM_MS) root.classList.add('is-calm');
  }
  setInterval(rest, 1_000);

  const syncPlayback = () => {
    root.classList.toggle('has-track', Boolean(queue.current));
    root.classList.toggle('is-playing', state.playback.playing);
    android?.setPlaying(state.playback.playing || state.playback.loading);
  };
  engine.on('state', syncPlayback);
  queue.subscribe(syncPlayback);
  // Another app or the TV's own menu is on the screen: music without a picture is not for here.
  document.addEventListener('visibilitychange', () => { if (document.hidden) engine.pause(); });

  // For the Android app, which takes these keys before the page can.
  host.back = back;
  host.media = name => { lastInput = Date.now(); media(name); };
  settle();
}

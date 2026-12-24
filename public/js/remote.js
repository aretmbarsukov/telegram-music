// Luna on a phone controls Luna on a television or a computer. Both sides talk
// to the server (tgcloud/lib/remote.js): the player tells what it plays and
// gets the commands with the answer, the phone reads the one and sends the
// other. While no phone looks, a player asks rarely.

/** How often a player reports: while a phone looks at it, otherwise, and when nothing has played for a while. */
const WATCHED_MS = 1000;
const USUAL_MS = 5000;
const IDLE_MS = 10_000;
const IDLE_AFTER_MS = 10 * 60_000;
/** Lets a few changes that come together go in one report. */
const SOON_MS = 120;
/** How often the phone reads: the player it controls, and which ones there are. */
const FOLLOW_MS = 1000;
const LOOK_MS = 15_000;
/** A player that did not carry out a command for so long does not answer. */
const SILENT_MS = 15_000;
/** Of these only the last one counts when several wait to be sent. */
const LATEST_ONLY = ['volume', 'seek'];

const slower = failures => Math.min(60_000, USUAL_MS * 2 ** (failures - 1));

/** The id of this player, the same after a restart. */
export function playerId(storage) {
  const KEY = 'luna:player-id';
  try {
    const known = storage.getItem(KEY);
    if (/^[\da-f]{16}$/.test(known)) return known;
  } catch { /* A new one each time. */ }
  const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => byte.toString(16).padStart(2, '0')).join('');
  try { storage.setItem(KEY, id); } catch { /* See above. */ }
  return id;
}

/**
 * On a television or a computer. `report(input)` calls the server, `read()`
 * returns the state, `run(name, value)` carries a command out. Once Telegram's
 * signed data has expired nothing is sent until `resume()`.
 */
export function announcePlayer({ report, player, kind, read, run }) {
  let done = null;
  let watched = false;
  let busy = false;
  let changed = false;
  let failures = 0;
  let stopped = false;
  let expired = false;
  let timer = null;
  let playedAt = Date.now();

  const later = ms => {
    clearTimeout(timer);
    if (!stopped && !expired) timer = setTimeout(beat, ms);
  };

  async function beat() {
    busy = true;
    changed = false;
    const state = read();
    if (state.playing) playedAt = Date.now();
    try {
      const answer = await report({ player, kind, state, ...(done === null ? {} : { done }) });
      failures = 0;
      watched = answer.watched;
      done ??= answer.now;
      for (const { id, name, value } of answer.commands) {
        if (stopped || id <= done) continue;
        done = id;
        changed = true; // The phone waits to hear that it was done.
        try { run(name, value); } catch (error) { console.error('Remote command', name, error); }
      }
    } catch (error) {
      failures += 1;
      expired = error.code === 'PC_EXPIRED';
    }
    busy = false;
    if (failures) later(slower(failures));
    else if (watched) later(changed ? SOON_MS : WATCHED_MS);
    else later(Date.now() - playedAt > IDLE_AFTER_MS ? IDLE_MS : USUAL_MS);
  }

  void beat();
  return {
    /** Something else plays or was switched: a phone that looks learns it at once. */
    touch() {
      changed = true;
      if (watched && !busy && !failures) later(SOON_MS);
    },
    /** Signed in again. */
    resume() {
      expired = false;
      failures = 0;
      if (!busy) later(0);
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

/**
 * On the phone. `list(watch)` and `send(player, name, value)` call the server.
 * `onList()` tells that `players` may have changed, `onState(player)` what the
 * controlled one does, `onLost(error)` that it is gone, `onFail(error)` that a command
 * did not arrive (without an error: that nobody answered it). `isHidden()`: nobody sees the page.
 */
export function createRemote({ list, send, onList, onState, onLost, onFail, isHidden = () => false }) {
  let players = [];
  let target = null;
  let timer = null;
  let reading = false;
  let active = false;
  let failures = 0;
  const waiting = [];
  let sending = false;
  let last = null; // The last command that arrived at the server: { id, at }.

  const later = () => {
    clearTimeout(timer);
    if (active) timer = setTimeout(look, failures ? slower(failures) : target ? FOLLOW_MS : LOOK_MS);
  };

  /** What the player told before it got the last command would turn the buttons back for a moment. */
  function isOld({ done }) {
    if (sending || waiting.length) return true;
    if (!last || done >= last.id) { last = null; return false; }
    if (Date.now() - last.at < SILENT_MS) return true;
    last = null;
    onFail(null);
    return false;
  }

  async function look() {
    if (reading) return;
    if (isHidden()) { later(); return; }
    reading = true;
    const followed = target;
    try {
      players = await list(followed);
      failures = 0;
      onList();
      if (followed && followed === target) {
        const player = players.find(({ id }) => id === target);
        if (!player) { reset(); onLost(); } else if (!isOld(player)) onState(player);
      }
    } catch {
      failures += 1;
    }
    reading = false;
    later();
  }

  function reset() {
    target = null;
    last = null;
    waiting.length = 0;
  }

  async function pump() {
    if (sending) return;
    sending = true;
    while (waiting.length && target) {
      const player = target;
      const { name, value } = waiting.shift();
      try {
        const { id } = await send(player, name, value);
        if (player === target) last = { id, at: Date.now() };
      } catch (error) {
        if (player !== target) continue;
        waiting.length = 0;
        if (error.code === 'PLAYER_GONE') { reset(); onLost(); } else onFail(error);
      }
    }
    sending = false;
  }

  return {
    get players() { return players; },
    get target() { return target; },
    /** Starts looking for players, or looks now. */
    look() {
      active = true;
      return look();
    },
    connect(id) {
      reset();
      failures = 0;
      target = id;
      void look().then(later);
    },
    disconnect() {
      reset();
      later();
    },
    /** False when nothing is controlled, so that the caller does it here. */
    send(name, value = null) {
      if (!target) return false;
      const same = LATEST_ONLY.includes(name) && waiting.at(-1)?.name === name;
      if (same) waiting.at(-1).value = value;
      else waiting.push({ name, value });
      void pump();
      return true;
    },
    stop() {
      active = false;
      reset();
      clearTimeout(timer);
    },
  };
}

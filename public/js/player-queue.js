// Pure queue helpers plus a small stateful PlayerQueue used by the desktop
// player. Nothing here touches the DOM, so it is unit-tested under Node.

export function buildQueue(ids, startId = null, shouldShuffle = false, random = Math.random) {
  const queue = [...new Set(ids)];
  if (!queue.length) return { queue, currentIndex: -1 };
  const startIndex = startId == null ? 0 : Math.max(0, queue.indexOf(startId));
  const rotated = [...queue.slice(startIndex), ...queue.slice(0, startIndex)];
  if (!shouldShuffle) return { queue: rotated, currentIndex: 0 };
  const [current, ...upcoming] = rotated;
  return { queue: [current, ...shuffleList(upcoming, random)], currentIndex: 0 };
}

export function shuffleUpcoming(queue, currentIndex, random = Math.random) {
  if (currentIndex < 0 || currentIndex >= queue.length) return [...queue];
  return [...queue.slice(0, currentIndex + 1), ...shuffleList(queue.slice(currentIndex + 1), random)];
}

export function nextPlayableIndex(queue, currentIndex, unavailable = new Set(), repeatMode = 'off', reason = 'manual') {
  if (!queue.length) return null;
  const currentId = queue[currentIndex];
  if (reason === 'ended' && repeatMode === 'one' && currentId && !unavailable.has(currentId)) return currentIndex;
  for (let offset = 1; offset <= queue.length; offset++) {
    let index = currentIndex + offset;
    if (index >= queue.length) {
      if (repeatMode !== 'queue') return null;
      index %= queue.length;
    }
    if (!unavailable.has(queue[index])) return index;
  }
  return null;
}

export function previousPlayableIndex(queue, currentIndex, unavailable = new Set(), repeatMode = 'off') {
  if (!queue.length || currentIndex < 0) return null;
  for (let offset = 1; offset <= queue.length; offset++) {
    let index = currentIndex - offset;
    if (index < 0) {
      if (repeatMode !== 'queue') return null;
      index = (index % queue.length + queue.length) % queue.length;
    }
    if (!unavailable.has(queue[index])) return index;
  }
  return null;
}

export function firstPlayableIndex(queue, fromIndex, unavailable = new Set()) {
  for (let offset = 0; offset < queue.length; offset++) {
    const index = (fromIndex + offset) % queue.length;
    if (!unavailable.has(queue[index])) return index;
  }
  return null;
}

export function moveItem(list, from, to) {
  const copy = [...list];
  if (from < 0 || from >= copy.length) return copy;
  const target = Math.max(0, Math.min(copy.length - 1, to));
  const [item] = copy.splice(from, 1);
  copy.splice(target, 0, item);
  return copy;
}

export const REPEAT_MODES = Object.freeze(['off', 'queue', 'one']);

/**
 * Stateful play queue. `items` is the play order; when shuffle is on the
 * original order is remembered so turning it off restores it around the
 * current track. Listeners get a snapshot after every change.
 */
export class PlayerQueue {
  constructor({ random = Math.random } = {}) {
    this.random = random;
    this.items = [];
    this.original = [];
    this.index = -1;
    this.shuffle = false;
    this.repeat = 'off';
    this.unavailable = new Set();
    this.chosen = new Set(); // added by the listener, so replaceUpcoming() keeps them
    this.context = null;
    this.listeners = new Set();
  }

  get current() {
    return this.items[this.index] ?? null;
  }

  get length() {
    return this.items.length;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  snapshot() {
    return {
      items: [...this.items],
      index: this.index,
      current: this.current,
      shuffle: this.shuffle,
      repeat: this.repeat,
      context: this.context,
      upcoming: this.index < 0 ? [...this.items] : this.items.slice(this.index + 1),
    };
  }

  emit() {
    const snap = this.snapshot();
    for (const listener of this.listeners) listener(snap);
  }

  /** Replace the queue. Returns the first playable id or null. */
  load(ids, { startId = null, shuffle = this.shuffle, context = null } = {}) {
    const unique = [...new Set(ids.filter(Boolean))];
    this.original = unique;
    this.shuffle = Boolean(shuffle);
    this.context = context;
    this.chosen.clear();
    const built = buildQueue(unique, startId, this.shuffle, this.random);
    this.items = built.queue;
    this.index = built.queue.length ? firstPlayableIndex(built.queue, 0, this.unavailable) ?? -1 : -1;
    this.emit();
    return this.current;
  }

  jumpTo(index) {
    if (index < 0 || index >= this.items.length) return null;
    this.index = index;
    this.emit();
    return this.current;
  }

  /** Index the queue would move to, without moving. */
  peekNextIndex(reason = 'manual') {
    if (this.index < 0) return null;
    // My Vibe always has something new to come, so its queue never starts over.
    const repeat = this.repeat === 'queue' && this.context?.type === 'vibe' ? 'off' : this.repeat;
    return nextPlayableIndex(this.items, this.index, this.unavailable, repeat, reason);
  }

  /** Track worth preloading: what plays after the current one ends naturally. */
  peekNext() {
    const index = this.peekNextIndex('ended');
    if (index === null || index === this.index) return null;
    return this.items[index] ?? null;
  }

  next(reason = 'manual') {
    const index = this.peekNextIndex(reason);
    if (index === null) return null;
    this.index = index;
    this.emit();
    return this.current;
  }

  previous() {
    const index = previousPlayableIndex(this.items, this.index, this.unavailable, this.repeat);
    if (index === null) return null;
    this.index = index;
    this.emit();
    return this.current;
  }

  /** Move an item; the current track keeps playing and stays current. */
  move(from, to) {
    if (from === to || from < 0 || from >= this.items.length) return;
    const currentId = this.current;
    this.items = moveItem(this.items, from, to);
    if (!this.shuffle) this.original = [...this.items];
    this.index = currentId ? this.items.indexOf(currentId) : -1;
    this.emit();
  }

  remove(index) {
    if (index < 0 || index >= this.items.length) return;
    const [removed] = this.items.splice(index, 1);
    this.original = this.original.filter(id => id !== removed);
    if (index < this.index) this.index -= 1;
    else if (index === this.index) this.index = Math.min(this.index, this.items.length - 1);
    this.emit();
  }

  /** Append tracks that are not already queued. */
  enqueue(ids) {
    const fresh = ids.filter(id => id && !this.items.includes(id));
    if (!fresh.length) return 0;
    this.items.push(...fresh);
    this.original.push(...fresh);
    for (const id of fresh) this.chosen.add(id);
    if (this.index < 0) this.index = 0;
    this.emit();
    return fresh.length;
  }

  /** Swap what plays after the current track. Tracks the listener queued stay first. */
  replaceUpcoming(ids) {
    const played = this.items.slice(0, this.index + 1);
    const chosen = this.items.slice(this.index + 1).filter(id => this.chosen.has(id));
    const current = this.current;
    // A track may come round again: it moves from the past to its new place.
    const upcoming = [...new Set([...chosen, ...ids])].filter(id => id && id !== current);
    const past = played.filter(id => id === current || !upcoming.includes(id));
    this.items = [...past, ...upcoming];
    this.original = [...this.items];
    this.index = past.length - 1;
    this.emit();
  }

  /** Put a track right after the current one. */
  playNext(id) {
    if (!id) return;
    const existing = this.items.indexOf(id);
    if (existing === this.index && existing !== -1) return;
    if (existing !== -1) this.items.splice(existing, 1);
    if (existing !== -1 && existing < this.index) this.index -= 1;
    this.items.splice(this.index + 1, 0, id);
    this.chosen.add(id);
    if (!this.original.includes(id)) this.original.push(id);
    if (this.index < 0) this.index = 0;
    this.emit();
  }

  setShuffle(enabled) {
    const on = Boolean(enabled);
    if (on === this.shuffle) return;
    this.shuffle = on;
    const currentId = this.current;
    if (on) {
      this.original = [...this.items];
      this.items = shuffleUpcoming(this.items, this.index, this.random);
    } else {
      const restored = this.original.filter(id => this.items.includes(id));
      for (const id of this.items) if (!restored.includes(id)) restored.push(id);
      this.items = restored;
      this.index = currentId ? this.items.indexOf(currentId) : -1;
    }
    this.emit();
  }

  toggleShuffle() {
    this.setShuffle(!this.shuffle);
    return this.shuffle;
  }

  setRepeat(mode) {
    this.repeat = REPEAT_MODES.includes(mode) ? mode : 'off';
    this.emit();
  }

  cycleRepeat() {
    this.setRepeat(REPEAT_MODES[(REPEAT_MODES.indexOf(this.repeat) + 1) % REPEAT_MODES.length]);
    return this.repeat;
  }

  /** Shows the queue of another player, see remote.js. Listeners hear only of a change. */
  mirror({ items, shuffle, repeat, context }) {
    const next = { items, index: items.length ? 0 : -1, shuffle, repeat, context };
    const { items: own, index, shuffle: wasShuffled, repeat: repeated, context: from } = this;
    if (JSON.stringify(next) === JSON.stringify({ items: own, index, shuffle: wasShuffled, repeat: repeated, context: from })) return;
    Object.assign(this, next, { original: [...items] });
    this.emit();
  }

  /** What restore() needs to bring everything back. */
  save() {
    return { items: [...this.items], original: [...this.original], index: this.index, shuffle: this.shuffle, repeat: this.repeat, context: this.context, chosen: new Set(this.chosen) };
  }

  restore(saved) {
    Object.assign(this, saved);
    this.emit();
  }

  markUnavailable(id) {
    if (!id) return;
    this.unavailable.add(id);
    this.emit();
  }

  isUnavailable(id) {
    return this.unavailable.has(id);
  }

  clear() {
    this.items = [];
    this.original = [];
    this.index = -1;
    this.context = null;
    this.emit();
  }
}

function shuffleList(items, random) {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const target = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[target]] = [shuffled[target], shuffled[index]];
  }
  return shuffled;
}

// Desktop audio engine built on two plain HTML5 <audio> elements: one plays,
// the other preloads the next queued track so auto-advance starts at once.
// No background/lock-screen tricks: the page plays audio like any desktop
// web player. Every DOM listener is registered with an AbortSignal and is
// removed by destroy().

import { classifyMediaError } from './stream-resolver.js';

const RECOVERED_AFTER_SECONDS = 5;

function endsWithUrl(element, url) {
  if (!url) return false;
  const src = element.getAttribute?.('src') ?? element.src ?? '';
  return Boolean(src) && (src === url || src.endsWith(url));
}

function clearSource(element) {
  try { element.pause(); } catch { /* Element already idle. */ }
  element.removeAttribute('src');
  try { element.load(); } catch { /* Nothing to reset. */ }
}

export class AudioEngine {
  constructor({ resolver, createElement = () => new Audio(), AudioContextCtor = globalThis.AudioContext ?? globalThis.webkitAudioContext } = {}) {
    if (!resolver) throw new Error('AudioEngine needs a stream resolver');
    this.resolver = resolver;
    this.AudioContextCtor = AudioContextCtor;
    this.controller = new AbortController();
    this.handlers = new Map();
    this.active = this.prepare(createElement());
    this.standby = this.prepare(createElement());
    this.trackId = null;
    this.activeUrl = '';
    this.standbyId = null;
    this.standbyUrl = '';
    this.wantsPlay = false;
    this.pendingPlay = false;
    this.unlocked = false;
    this.audioContext = null;
    this.lastPosition = 0;
    this.resumeAt = 0;
    this.recoverFrom = null;
    this.volume = 1;
    this.muted = false;
    this.destroyed = false;
  }

  prepare(element) {
    element.preload = 'auto';
    const { signal } = this.controller;
    const listen = (type, fn) => element.addEventListener(type, event => fn(element, event), { signal });
    listen('playing', el => this.onActive(el, () => { this.pendingPlay = false; this.emitState(); }));
    listen('pause', el => this.onActive(el, () => this.emitState()));
    listen('waiting', el => this.onActive(el, () => this.emit('state', { playing: !el.paused, loading: true, trackId: this.trackId })));
    listen('canplay', el => this.onActive(el, () => this.emitState()));
    listen('loadedmetadata', el => this.onActive(el, () => {
      if (this.resumeAt > 0 && Number.isFinite(el.duration)) {
        el.currentTime = Math.min(this.resumeAt, Math.max(0, el.duration - 0.5));
      }
      this.resumeAt = 0;
      this.emitTime();
    }));
    listen('durationchange', el => this.onActive(el, () => this.emitTime()));
    listen('timeupdate', el => this.onActive(el, () => {
      this.lastPosition = el.currentTime;
      if (this.recoverFrom !== null && el.currentTime > this.recoverFrom + RECOVERED_AFTER_SECONDS) {
        this.resolver.reset(this.trackId);
        this.recoverFrom = null;
      }
      this.emitTime();
    }));
    listen('ended', el => this.onActive(el, () => {
      this.wantsPlay = false;
      this.resolver.reset(this.trackId);
      this.emit('ended', { trackId: this.trackId });
    }));
    listen('error', el => this.onError(el));
    return element;
  }

  onActive(element, fn) {
    if (element === this.active && !this.destroyed) fn();
  }

  on(type, handler) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(handler);
    return () => this.handlers.get(type)?.delete(handler);
  }

  emit(type, detail) {
    for (const handler of this.handlers.get(type) ?? []) handler(detail);
  }

  emitState() {
    this.emit('state', { playing: !this.active.paused, loading: this.wantsPlay && this.active.paused, trackId: this.trackId });
  }

  emitTime() {
    const el = this.active;
    this.emit('time', { currentTime: el.currentTime || 0, duration: Number.isFinite(el.duration) ? el.duration : 0, trackId: this.trackId });
  }

  get playing() {
    return !this.active.paused;
  }

  get currentTime() {
    return this.active.currentTime || 0;
  }

  get duration() {
    return Number.isFinite(this.active.duration) ? this.active.duration : 0;
  }

  /** Called from the first pointer/key gesture: satisfies autoplay policies. */
  unlock() {
    if (this.unlocked || this.destroyed) return;
    this.unlocked = true;
    if (this.AudioContextCtor && !this.audioContext) {
      try {
        this.audioContext = new this.AudioContextCtor();
        void this.audioContext.resume?.()?.catch?.(() => {});
      } catch { /* Audio still plays through the media element. */ }
    }
    if (this.pendingPlay) this.play();
  }

  load(trackId, { autoplay = true } = {}) {
    if (this.destroyed || !trackId) return;
    const same = trackId === this.trackId && this.activeUrl;
    this.wantsPlay = autoplay;
    if (same) {
      this.active.currentTime = 0;
      if (autoplay) this.play();
      return;
    }
    this.lastPosition = 0;
    this.resumeAt = 0;
    this.recoverFrom = null;
    this.resolver.reset(trackId);
    if (this.standbyId === trackId && this.standbyUrl) {
      const previous = this.active;
      this.active = this.standby;
      this.standby = previous;
      this.activeUrl = this.standbyUrl;
      this.standbyId = null;
      this.standbyUrl = '';
      clearSource(previous);
    } else {
      this.activeUrl = this.resolver.urlFor(trackId);
      this.active.src = this.activeUrl;
      this.active.load();
    }
    this.trackId = trackId;
    this.applyVolume();
    this.emit('track', { trackId });
    this.emitTime();
    if (autoplay) this.play();
    else this.emitState();
  }

  preload(trackId) {
    if (this.destroyed) return;
    if (!trackId || trackId === this.trackId) {
      if (this.standbyId) this.dropStandby();
      return;
    }
    if (trackId === this.standbyId) return;
    this.standbyId = trackId;
    this.standbyUrl = this.resolver.urlFor(trackId);
    this.standby.src = this.standbyUrl;
    this.standby.load();
  }

  dropStandby() {
    this.standbyId = null;
    this.standbyUrl = '';
    clearSource(this.standby);
  }

  play() {
    if (this.destroyed || !this.activeUrl) return Promise.resolve(false);
    this.wantsPlay = true;
    this.emitState();
    let request;
    try {
      request = this.active.play();
    } catch (error) {
      return Promise.resolve(this.onPlayRejected(error));
    }
    return Promise.resolve(request).then(() => true, error => this.onPlayRejected(error));
  }

  onPlayRejected(error) {
    if (error?.name === 'NotAllowedError') {
      this.pendingPlay = true;
      this.emit('blocked', { trackId: this.trackId });
    } else if (error?.name !== 'AbortError') {
      // Source errors arrive through the element's `error` event.
    }
    this.emitState();
    return false;
  }

  pause() {
    this.wantsPlay = false;
    this.pendingPlay = false;
    this.active.pause();
    this.emitState();
  }

  toggle() {
    if (!this.activeUrl) return;
    if (this.active.paused) this.play();
    else this.pause();
  }

  seek(seconds) {
    const duration = this.duration;
    if (!duration) return;
    this.active.currentTime = Math.max(0, Math.min(duration - 0.25, Number(seconds) || 0));
    this.lastPosition = this.active.currentTime;
    this.emitTime();
  }

  seekBy(delta) {
    this.seek(this.currentTime + delta);
  }

  setVolume(value) {
    this.volume = Math.max(0, Math.min(1, Number(value)));
    if (this.volume > 0 && this.muted) this.muted = false;
    this.applyVolume();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this.applyVolume();
  }

  applyVolume() {
    for (const el of [this.active, this.standby]) {
      el.volume = this.volume;
      el.muted = this.muted;
    }
    this.emit('volume', { volume: this.volume, muted: this.muted });
  }

  onError(element) {
    if (this.destroyed) return;
    const code = element.error?.code;
    if (element === this.standby) {
      if (endsWithUrl(element, this.standbyUrl)) {
        // A preload failed; the track gets a normal (fresh) load when its turn comes.
        this.standbyId = null;
        this.standbyUrl = '';
      }
      return;
    }
    if (element !== this.active || !endsWithUrl(element, this.activeUrl)) return;
    const kind = classifyMediaError(code);
    if (kind === 'aborted') return;
    const trackId = this.trackId;
    if (this.resolver.canRetry(trackId)) {
      const position = Math.max(this.lastPosition, element.currentTime || 0);
      const url = this.resolver.refresh(trackId);
      this.emit('retry', { trackId, attempt: this.resolver.attemptsFor(trackId), code, position });
      this.resumeAt = position;
      this.recoverFrom = position;
      this.activeUrl = url;
      element.src = url;
      element.load();
      if (this.wantsPlay) this.play();
      return;
    }
    this.wantsPlay = false;
    this.emit('fatal', { trackId, code, kind });
    this.emitState();
  }

  stop() {
    this.wantsPlay = false;
    this.trackId = null;
    this.activeUrl = '';
    clearSource(this.active);
    this.dropStandby();
    this.emitState();
  }

  destroy() {
    if (this.destroyed) return;
    this.stop();
    this.destroyed = true;
    this.controller.abort();
    this.handlers.clear();
    try { void this.audioContext?.close?.(); } catch { /* Already closed. */ }
    this.audioContext = null;
  }
}

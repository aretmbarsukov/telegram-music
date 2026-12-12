// Chooses the audio source for each track: the HTML5 stream engine first, the
// official YouTube IFrame fallback when the stream can't start. Once a stream
// fails before playing anything, the rest of the session goes straight to the
// fallback so tracks never "skip" because the server stream is unavailable.
// Exposes one event surface (state, time, ended, volume, retry, blocked,
// fatal, fallback) and forwards only the active source's events.

export class Playback {
  constructor({ engine, fallback, storage = null }) {
    this.engine = engine;
    this.fallback = fallback;
    this.storage = storage;
    this.handlers = new Map();
    this.mode = 'stream';
    this.trackId = null;
    this.started = false;
    this.preferFallback = storage?.getItem?.('luna:prefer-youtube') === '1';
    this.disposers = [];
    this.wire();
  }

  on(type, handler) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(handler);
    return () => this.handlers.get(type)?.delete(handler);
  }

  emit(type, detail) {
    for (const handler of this.handlers.get(type) ?? []) handler(detail);
  }

  wire() {
    const fromStream = (type, fn = detail => this.emit(type, detail)) => this.disposers.push(this.engine.on(type, detail => {
      if (this.mode === 'stream') fn(detail);
    }));
    const fromYouTube = (type, fn = detail => this.emit(type, detail)) => this.disposers.push(this.fallback.on(type, detail => {
      if (this.mode === 'youtube') fn(detail);
    }));
    fromStream('state', detail => {
      if (detail.playing) this.started = true;
      this.emit('state', detail);
    });
    fromStream('time');
    fromStream('ended');
    fromStream('blocked');
    fromStream('retry', detail => {
      // Nothing played yet: the stream is unavailable, not expired. Switch now.
      if (!this.started) this.switchToFallback(detail.trackId, 0);
      else this.emit('retry', detail);
    });
    fromStream('fatal', detail => this.switchToFallback(detail.trackId, this.engine.currentTime));
    fromYouTube('state');
    fromYouTube('time');
    fromYouTube('ended');
    fromYouTube('error', detail => this.emit('fatal', { trackId: detail.trackId, code: detail.code, kind: 'youtube' }));
    this.disposers.push(this.engine.on('volume', detail => this.emit('volume', detail)));
  }

  get active() {
    return this.mode === 'youtube' ? this.fallback : this.engine;
  }

  switchToFallback(trackId, startAt = 0) {
    if (!trackId) return;
    this.preferFallback = true;
    try { this.storage?.setItem?.('luna:prefer-youtube', '1'); } catch { /* Optional. */ }
    this.engine.stop();
    this.mode = 'youtube';
    this.emit('fallback', { trackId });
    this.fallback.load(trackId, { autoplay: true, startAt });
  }

  load(trackId, options = {}) {
    this.trackId = trackId;
    this.started = false;
    if (this.preferFallback) {
      if (this.mode === 'stream') this.engine.stop();
      this.mode = 'youtube';
      this.fallback.load(trackId, options);
    } else {
      this.mode = 'stream';
      this.engine.load(trackId, options);
    }
  }

  preload(trackId) {
    if (this.mode === 'stream') this.engine.preload(trackId);
  }

  get standbyId() {
    return this.mode === 'stream' ? this.engine.standbyId : null;
  }

  dropStandby() {
    this.engine.dropStandby();
  }

  get playing() { return this.active.playing; }
  get currentTime() { return this.active.currentTime; }
  get duration() { return this.active.duration; }
  play() { return this.active.play(); }
  pause() { this.active.pause(); }
  toggle() { this.active.toggle(); }
  seek(seconds) { this.active.seek(seconds); }
  seekBy(delta) { this.active.seekBy(delta); }
  unlock() { this.engine.unlock(); }

  setVolume(value) {
    this.engine.setVolume(value);
    this.fallback.setVolume(value);
  }

  setMuted(muted) {
    this.engine.setMuted(muted);
    this.fallback.setMuted(muted);
  }

  destroy() {
    for (const dispose of this.disposers.splice(0)) dispose();
    this.engine.destroy();
    this.fallback.destroy();
    this.handlers.clear();
  }
}

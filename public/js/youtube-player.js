// The Mini App's audio source: the official YouTube IFrame Player API, kept in
// a small off-screen stage and driven entirely by Luna's own player bar.
// Events: state, time, ended, error, volume, blocked. destroy() removes the player.
// Some phones start no sound before a tap on the video itself: `blocked` says
// so, and says false once the video plays or nobody wants it any more.

const API_SRC = 'https://www.youtube.com/iframe_api';
const STATE = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
/** A video that did nothing for so long waits for a tap, also where the browser does not tell. */
const STUCK_MS = 8000;

let apiPromise = null;
function loadApi(win, doc) {
  if (win.YT?.Player) return Promise.resolve(win.YT);
  apiPromise ||= new Promise((resolve, reject) => {
    const previous = win.onYouTubeIframeAPIReady;
    win.onYouTubeIframeAPIReady = () => { previous?.(); resolve(win.YT); };
    const script = doc.createElement('script');
    script.src = API_SRC;
    script.async = true;
    script.onerror = () => { apiPromise = null; reject(new Error('YouTube player could not be loaded')); };
    doc.head.append(script);
  });
  return apiPromise;
}

export class YouTubePlayer {
  constructor({ win = window, doc = document, hostId = 'yt-player' } = {}) {
    this.win = win;
    this.doc = doc;
    this.hostId = hostId;
    this.handlers = new Map();
    this.player = null;
    this.ready = null;
    this.trackId = null;
    this.state = -1;
    this.wantsPlay = false;
    this.startAt = 0;
    this.timer = null;
    this.stuck = null;
    this.blocked = false;
    this.volume = 1;
    this.muted = false;
    this.destroyed = false;
  }

  on(type, handler) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(handler);
    return () => this.handlers.get(type)?.delete(handler);
  }

  emit(type, detail) {
    for (const handler of this.handlers.get(type) ?? []) handler(detail);
  }

  ensurePlayer() {
    if (this.ready) return this.ready;
    this.ready = loadApi(this.win, this.doc).then(YT => new Promise(resolve => {
      let host = this.doc.getElementById(this.hostId);
      if (!host) {
        host = this.doc.createElement('div');
        host.id = this.hostId;
        host.className = 'yt-player';
        host.setAttribute('aria-hidden', 'true');
        host.append(this.doc.createElement('div'));
        this.doc.body.append(host);
      }
      this.player = new YT.Player(host.firstElementChild, {
        width: 200,
        height: 200,
        playerVars: { playsinline: 1, controls: 0, disablekb: 1, fs: 0, rel: 0, iv_load_policy: 3, modestbranding: 1, origin: this.win.location.origin },
        events: {
          onReady: () => { this.applyVolume(); resolve(this.player); },
          onStateChange: event => this.onState(event.data),
          onAutoplayBlocked: () => this.setBlocked(this.wantsPlay),
          onError: event => {
            this.wantsPlay = false;
            this.watch();
            this.emit('error', { trackId: this.trackId, code: Number(event.data) });
          },
        },
      });
    }));
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  onState(state) {
    if (this.destroyed) return;
    this.state = state;
    if (state === STATE.PLAYING && this.startAt > 0) {
      this.player.seekTo(this.startAt, true);
      this.startAt = 0;
    }
    if (state === STATE.ENDED) {
      this.stopTimer();
      this.wantsPlay = false;
      this.emit('ended', { trackId: this.trackId });
    } else if (state === STATE.PLAYING) {
      this.startTimer();
    } else if (state === STATE.PAUSED) {
      this.stopTimer();
    }
    this.watch();
    this.emitState();
    this.emitTime();
  }

  setBlocked(blocked) {
    if (this.blocked === blocked) return;
    this.blocked = blocked;
    this.emit('blocked', { blocked });
  }

  /** Waits for the video to begin, if anybody wants it to play. */
  watch() {
    this.win.clearTimeout(this.stuck);
    if (!this.wantsPlay || this.playing) this.setBlocked(false);
    else if (![STATE.BUFFERING, STATE.PAUSED].includes(this.state)) this.stuck = this.win.setTimeout(() => this.setBlocked(true), STUCK_MS);
  }

  emitState() {
    this.emit('state', { playing: this.playing, loading: this.wantsPlay && !this.playing, trackId: this.trackId });
  }

  emitTime() {
    this.emit('time', { currentTime: this.currentTime, duration: this.duration, trackId: this.trackId });
  }

  startTimer() {
    this.stopTimer();
    this.timer = this.win.setInterval(() => this.emitTime(), 500);
  }

  stopTimer() {
    if (this.timer) this.win.clearInterval(this.timer);
    this.timer = null;
  }

  get playing() {
    return this.state === STATE.PLAYING;
  }

  get currentTime() {
    try { return this.player?.getCurrentTime?.() || 0; } catch { return 0; }
  }

  get duration() {
    try { return this.player?.getDuration?.() || 0; } catch { return 0; }
  }

  async load(trackId, { autoplay = true, startAt = 0 } = {}) {
    if (this.destroyed || !trackId) return;
    this.trackId = trackId;
    this.wantsPlay = autoplay;
    this.startAt = startAt;
    this.emitState();
    try {
      const player = await this.ensurePlayer();
      if (this.trackId !== trackId || this.destroyed) return;
      if (autoplay) player.loadVideoById(trackId);
      else player.cueVideoById(trackId);
      this.watch();
      this.applyVolume();
    } catch (error) {
      this.emit('error', { trackId, code: -1, message: error.message });
    }
  }

  play() {
    this.wantsPlay = true;
    this.player?.playVideo?.();
    this.emitState();
  }

  pause() {
    this.wantsPlay = false;
    this.watch();
    this.player?.pauseVideo?.();
    this.emitState();
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(seconds) {
    const duration = this.duration;
    if (!duration) return;
    this.player?.seekTo?.(Math.max(0, Math.min(duration - 0.5, Number(seconds) || 0)), true);
    this.emitTime();
  }

  seekBy(delta) {
    this.seek(this.currentTime + delta);
  }

  setVolume(value) {
    this.volume = Math.max(0, Math.min(1, Number(value)));
    this.applyVolume();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this.applyVolume();
  }

  applyVolume() {
    this.emit('volume', { volume: this.volume, muted: this.muted });
    try {
      this.player?.setVolume?.(Math.round(this.volume * 100));
      if (this.muted) this.player?.mute?.();
      else this.player?.unMute?.();
    } catch { /* Player not ready yet. */ }
  }

  stop() {
    this.wantsPlay = false;
    this.trackId = null;
    this.watch();
    this.stopTimer();
    try { this.player?.stopVideo?.(); } catch { /* Not ready. */ }
    this.state = -1;
  }

  destroy() {
    if (this.destroyed) return;
    this.stop();
    this.destroyed = true;
    try { this.player?.destroy?.(); } catch { /* Already gone. */ }
    this.doc.getElementById(this.hostId)?.remove();
    this.handlers.clear();
  }
}

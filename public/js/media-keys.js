// Desktop media keys: headset buttons, keyboard media keys and the Windows
// media overlay (SMTC) talk to the page through the Media Session API.
// Playback runs inside the cross-origin YouTube iframe, which alone only
// exposes play/pause. Chromium routes media actions to the frame closest to
// the top that registered a session, so handlers set here take over and
// drive Luna's own queue (next/previous included).
// Returns { update, dispose }; dispose clears every handler it set.

const ACTIONS = ['play', 'pause', 'stop', 'nexttrack', 'previoustrack', 'seekbackward', 'seekforward', 'seekto'];

export function bindMediaSession(nav, handlers, { seekStep = 10, MediaMetadataCtor = globalThis.MediaMetadata } = {}) {
  const session = nav?.mediaSession;
  if (!session || typeof session.setActionHandler !== 'function') {
    return { update() {}, dispose() {} };
  }
  const registered = [];
  const set = (action, handler) => {
    try {
      session.setActionHandler(action, handler);
      if (handler) registered.push(action);
    } catch { /* Action not supported by this browser. */ }
  };
  set('play', () => handlers.play?.());
  set('pause', () => handlers.pause?.());
  set('stop', () => handlers.pause?.());
  set('nexttrack', () => handlers.next?.());
  set('previoustrack', () => handlers.previous?.());
  set('seekbackward', details => handlers.seekBy?.(-(details?.seekOffset || seekStep)));
  set('seekforward', details => handlers.seekBy?.(details?.seekOffset || seekStep));
  set('seekto', details => { if (Number.isFinite(details?.seekTime)) handlers.seekTo?.(details.seekTime); });

  let lastKey = '';
  function update({ track, playing, currentTime, duration } = {}) {
    const key = track ? `${track.id}|${track.title}|${track.channel}|${track.thumbnail}` : '';
    if (key !== lastKey) {
      lastKey = key;
      try {
        session.metadata = track && typeof MediaMetadataCtor === 'function'
          ? new MediaMetadataCtor({
            title: track.title || '',
            artist: track.channel || 'YouTube',
            album: 'Luna',
            artwork: track.thumbnail ? [{ src: track.thumbnail, sizes: '480x360', type: 'image/jpeg' }] : [],
          })
          : null;
      } catch { /* Metadata is cosmetic. */ }
    }
    try { session.playbackState = track ? (playing ? 'playing' : 'paused') : 'none'; } catch { /* Optional. */ }
    if (track && typeof session.setPositionState === 'function' && Number.isFinite(duration) && duration > 0) {
      try {
        session.setPositionState({ duration, playbackRate: 1, position: Math.min(Math.max(0, currentTime || 0), duration) });
      } catch { /* Position is cosmetic. */ }
    }
  }

  function dispose() {
    for (const action of registered.splice(0)) {
      try { session.setActionHandler(action, null); } catch { /* Ignore. */ }
    }
    try { session.metadata = null; session.playbackState = 'none'; } catch { /* Ignore. */ }
  }

  return { update, dispose, actions: ACTIONS };
}

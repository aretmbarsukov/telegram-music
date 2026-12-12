// Playback shortcuts for the Mini App webview. Space toggles playback,
// Left/Right seek (Shift for a larger jump), M mutes. Keys typed into form
// fields, buttons with their own Space behaviour, or with modifiers are left
// alone. Returns a disposer that removes the listener.

const TYPING_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

export function isTypingTarget(target) {
  if (!target) return false;
  if (TYPING_TAGS.has(target.tagName)) return true;
  if (target.isContentEditable) return true;
  return false;
}

export function shortcutFor(event, { seekStep = 5, bigSeekStep = 15 } = {}) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return null;
  if (isTypingTarget(event.target)) return null;
  const key = event.key;
  if (key === ' ' || key === 'Spacebar' || event.code === 'Space') {
    // A focused range slider (seek/volume) keeps arrows, but Space still plays.
    return { action: 'toggle' };
  }
  if (event.target?.getAttribute?.('role') === 'slider' || event.target?.type === 'range') return null;
  if (key === 'ArrowLeft') return { action: 'seek', delta: -(event.shiftKey ? bigSeekStep : seekStep) };
  if (key === 'ArrowRight') return { action: 'seek', delta: event.shiftKey ? bigSeekStep : seekStep };
  if (key === 'm' || key === 'M' || key === 'ь' || key === 'Ь') return { action: 'mute' };
  return null;
}

export function bindPlaybackShortcuts(target, handlers, options) {
  const controller = new AbortController();
  target.addEventListener('keydown', event => {
    const shortcut = shortcutFor(event, options);
    if (!shortcut) return;
    const handler = handlers[shortcut.action];
    if (!handler) return;
    event.preventDefault();
    if (event.repeat && shortcut.action !== 'seek') return;
    handler(shortcut);
  }, { signal: controller.signal });
  return () => controller.abort();
}

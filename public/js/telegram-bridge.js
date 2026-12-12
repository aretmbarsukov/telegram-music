// Telegram Mini App glue for the desktop player: expand the webview, keep the
// layout height in sync with Telegram's viewport, and follow its light/dark
// scheme. Every subscription returns a disposer.

export const MIN_DESKTOP_WIDTH = 1024;

export function initializeTelegramWebApp(webApp, doc = document) {
  const root = doc.documentElement;
  const cleanups = [];
  const syncViewport = () => {
    const height = Number(webApp?.viewportStableHeight || webApp?.viewportHeight || 0);
    if (height > 0) root.style.setProperty('--app-height', `${Math.round(height)}px`);
    else root.style.removeProperty('--app-height');
  };
  if (webApp) {
    try { webApp.ready?.(); } catch { /* Older clients. */ }
    try { webApp.expand?.(); } catch { /* Older clients. */ }
    // Telegram Desktop / Web: the player is a fixed-layout desktop app, so keep
    // the page from being dragged closed and keep the closing confirmation off.
    try { webApp.disableVerticalSwipes?.(); } catch { /* Mobile-only API. */ }
    root.dataset.platform = String(webApp.platform || 'unknown');
    try {
      webApp.onEvent?.('viewportChanged', syncViewport);
      cleanups.push(() => webApp.offEvent?.('viewportChanged', syncViewport));
    } catch { /* Optional API. */ }
  }
  syncViewport();
  return () => { for (const cleanup of cleanups) cleanup(); };
}

// Luna owns its palette; Telegram only picks light or dark when the theme is
// set to "system". Returns the sync function plus a disposer.
export function applyTelegramTheme(webApp, resolveScheme, win = window) {
  const root = win.document.documentElement;
  const media = win.matchMedia?.('(prefers-color-scheme: dark)');
  const paint = scheme => {
    const selected = scheme === 'light' ? 'light' : 'dark';
    const background = selected === 'dark' ? '#0b0b10' : '#f4f3f8';
    root.dataset.theme = selected;
    const meta = win.document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = background;
    try {
      webApp?.setHeaderColor?.(background);
      webApp?.setBackgroundColor?.(background);
    } catch { /* Older Telegram clients ignore these. */ }
  };
  const sync = () => {
    const preferred = resolveScheme?.();
    const scheme = preferred === 'light' || preferred === 'dark'
      ? preferred
      : webApp?.colorScheme ?? (media?.matches === false ? 'light' : 'dark');
    paint(scheme);
  };
  sync();
  try { webApp?.onEvent?.('themeChanged', sync); } catch { /* Optional API. */ }
  media?.addEventListener?.('change', sync);
  const dispose = () => {
    try { webApp?.offEvent?.('themeChanged', sync); } catch { /* Optional API. */ }
    media?.removeEventListener?.('change', sync);
  };
  return { sync, dispose };
}

export function haptic(webApp, kind = 'light') {
  try { webApp?.HapticFeedback?.impactOccurred?.(kind); } catch { /* Optional. */ }
}

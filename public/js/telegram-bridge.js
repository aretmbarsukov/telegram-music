export function initializeTelegramWebApp(webApp) {
  if (!webApp) return null;
  webApp.ready?.();
  webApp.expand?.();
  webApp.disableVerticalSwipes?.();
  return webApp;
}

// Luna owns its palette; Telegram is only used to pick light or dark and to
// paint the surrounding chrome, never to supply colours. The optional resolver
// lets the settings panel keep an explicit light/dark choice even when Telegram
// reports the opposite scheme.
export function applyTelegramTheme(webApp, resolveScheme) {
  const root = document.documentElement;
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  const paint = (scheme) => {
    const selected = scheme === "dark" ? "dark" : "light";
    const background = selected === "dark" ? "#000000" : "#f5f5f7";
    root.dataset.theme = selected;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = background;
    try {
      webApp?.setHeaderColor?.(background);
      webApp?.setBackgroundColor?.(background);
      webApp?.setBottomBarColor?.(background);
    } catch {
      /* Older Telegram clients ignore these. */
    }
  };
  const sync = () => {
    const preferred = resolveScheme?.();
    const scheme =
      preferred === "light" || preferred === "dark"
        ? preferred
        : webApp
          ? webApp.colorScheme
          : media?.matches
            ? "dark"
            : "light";
    paint(scheme);
  };
  sync();
  try {
    webApp?.onEvent?.("themeChanged", sync);
  } catch {
    /* Optional Telegram API. */
  }
  if (!webApp) media?.addEventListener?.("change", sync);
  return sync;
}

export function haptic(webApp, kind = "light") {
  try { webApp?.HapticFeedback?.impactOccurred?.(kind); } catch { /* Optional. */ }
}

export function updateBackButton(webApp, name, onBack) {
  const backButton = webApp?.BackButton;
  if (!backButton) return;
  if (name === "home") {
    backButton.hide();
    return;
  }
  backButton.offClick?.(onBack);
  backButton.onClick?.(onBack);
  backButton.show();
}

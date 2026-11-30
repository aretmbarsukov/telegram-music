export function initializeTelegramWebApp(webApp) {
  if (!webApp) return null;
  webApp.ready?.();
  webApp.expand?.();
  webApp.disableVerticalSwipes?.();
  return webApp;
}

// Keep the Mini App in the same light/dark mode as Telegram. Outside Telegram
// (for example the local demo) fall back to the OS preference.
export function applyTelegramTheme(webApp) {
  const root = document.documentElement;
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  const paint = (scheme) => {
    const selected = scheme === "dark" ? "dark" : "light";
    root.dataset.theme = selected;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = selected === "dark" ? "#000000" : "#f5f5f7";
  };
  const sync = () => paint(webApp ? webApp.colorScheme : media?.matches ? "dark" : "light");
  sync();
  try {
    webApp?.onEvent?.("themeChanged", sync);
  } catch {
    /* Optional Telegram API. */
  }
  if (!webApp) media?.addEventListener?.("change", sync);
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

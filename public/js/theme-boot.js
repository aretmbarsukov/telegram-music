// Runs before the stylesheets so the first paint already uses the saved theme.
// "system" follows Telegram's colour scheme (or the OS outside Telegram).
(function () {
  var STORAGE_KEY = 'luna:settings-v1';
  var prefs;
  try {
    prefs = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    prefs = {};
  }
  var choice = prefs.theme === 'light' || prefs.theme === 'dark' ? prefs.theme : 'system';
  var dark = true;
  if (choice === 'light') {
    dark = false;
  } else if (choice === 'system') {
    try {
      var tg = !window.lunaDesktop && window.Telegram && window.Telegram.WebApp;
      if (tg && tg.colorScheme) dark = tg.colorScheme !== 'light';
      else if (window.matchMedia) dark = !window.matchMedia('(prefers-color-scheme: light)').matches;
    } catch {
      dark = true;
    }
  }
  var root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.themeChoice = choice;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = dark ? '#0b0b10' : '#f4f3f8';
})();

// Runs before the stylesheets so the first paint already uses Luna's palette,
// the saved theme choice, glass intensity and interface scale.
// Telegram only chooses light/dark when the theme is set to "system".
(function () {
  var STORAGE_KEY = 'luna:settings-v1';
  var prefs;
  try {
    prefs = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    prefs = {};
  }
  var choice = prefs.theme === 'light' || prefs.theme === 'dark' ? prefs.theme : 'system';
  var dark = false;
  if (choice === 'dark') {
    dark = true;
  } else if (choice === 'system') {
    try {
      var tg = window.Telegram && window.Telegram.WebApp;
      if (tg && tg.colorScheme) dark = tg.colorScheme === 'dark';
      else if (window.matchMedia) dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      dark = false;
    }
  }
  var root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.themeChoice = choice;
  var glass = Number.isFinite(prefs.glass) ? Math.min(100, Math.max(0, prefs.glass)) : 55;
  root.style.setProperty('--glass-blur', (6 + glass * 0.26).toFixed(2) + 'px');
  root.style.setProperty('--glass-alpha', (55 + glass * 0.35).toFixed(2) + '%');
  root.style.setProperty('--glass-sat', (120 + glass * 0.8).toFixed(2) + '%');
  root.style.setProperty('--glass-shine', (0.05 + glass * 0.0022).toFixed(3));
  var scale = Number.isFinite(prefs.uiScale) ? Math.min(120, Math.max(85, prefs.uiScale)) : 100;
  root.style.setProperty('--ui-scale', (scale / 100).toFixed(2));
  root.dataset.reduceMotion = prefs.reduceMotion ? '1' : '0';
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = dark ? '#000000' : '#f5f5f7';
})();

// Runs before the stylesheets so the first paint already uses Luna's palette.
// Telegram only chooses light/dark; it never supplies the colours.
(function () {
  var dark = false;
  try {
    var tg = window.Telegram && window.Telegram.WebApp;
    if (tg && tg.colorScheme) dark = tg.colorScheme === 'dark';
    else if (window.matchMedia) dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    dark = false;
  }
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = dark ? '#000000' : '#f5f5f7';
})();

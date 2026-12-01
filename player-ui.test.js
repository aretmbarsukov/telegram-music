import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('player renderer only addresses elements present in the served HTML', async () => {
  const [source, telegramBridge, publicHtml] = await Promise.all([
    readFile('public/js/main.js', 'utf8'),
    readFile('public/js/telegram-bridge.js', 'utf8'),
    readFile('public/index.html', 'utf8'),
  ]);
  const playerIds = [
    'now-playing', 'player-track-title', 'player-track-channel', 'mini-player-title',
    'mini-player-channel', 'stage-favorite', 'shuffle', 'repeat', 'youtube-original',
    'youtube-music', 'playback-message', 'queue-list', 'youtube-player', 'player-stage',
    'view-player', 'player-toggle', 'current-time', 'duration', 'progress-fill',
  ];
  for (const id of playerIds) {
    if (source.includes("$('#" + id)) {
      assert.ok(publicHtml.includes('id="' + id + '"'), 'missing player element #' + id);
    }
    assert.ok(publicHtml.includes('id="native-audio-player"'));
    assert.ok(publicHtml.includes('playsinline'));
  }
  assert.match(source, /playerVars:\s*\{\s*playsinline:\s*1,\s*origin:\s*location\.origin,\s*controls:\s*0,\s*modestbranding:\s*1/);
  assert.match(source, /initializeTelegramWebApp/);
  assert.match(source, /AUDIO_STREAM_PROVIDER|directAudioMode|audio-stream/);
  assert.match(source, /directAudioMode = false/);
  assert.doesNotMatch(source, /apiHealth\.audioProviderConfigured === true/);
  assert.match(source, /const playRequest = nativeAudio\.play\(\)/);
  assert.match(source, /Promise\.resolve\(playRequest\)\.catch\(\(error\) =>/);
  assert.match(source, /nativeAudio\?\.error\?\.code/);
  assert.match(source, /nativeAudio\?\.networkState/);
  assert.match(source, /source\.searchParams\.delete\("initData"\)/);
  assert.match(source, /const streamUrl = `\/api\/tracks\/\$\{encodeURIComponent\(id\)\}\/audio-stream\?initData=\$\{encodeURIComponent\(initData\)\}`/);
  const streamUrlAssignment = source.match(/const streamUrl = `[^`]+`;/)?.[0];
  assert.ok(streamUrlAssignment);
  assert.doesNotMatch(streamUrlAssignment, /127\.0\.0\.1|AUDIO_STREAM_PROVIDER_URL/);
  assert.match(source, /if \(!telegram\?\.initData\?\.trim\(\)\)/);
  assert.match(source, /function fallbackNativeAudioToYouTube\(\)/);
  assert.match(source, /error\?\.name === "AbortError" && !nativeAudio\?\.error/);
  assert.match(source, /nativeAudio\.addEventListener\("canplay"/);
  assert.match(source, /nativeAudio\.networkState === 2/);
  assert.match(source, /sameStream = nativeAudio\.src === absoluteStreamUrl/);
  const hideHandler = source.match(/function pausePlaybackOnHidden\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(hideHandler, 'missing pausePlaybackOnHidden helper');
  assert.match(hideHandler, /nativeAudioPlayIntent = false/);
  assert.match(hideHandler, /nativeAudio\.pause\(\)/);
  assert.match(hideHandler, /ytPlayer\.pauseVideo\(\)/);
  assert.match(source, /document\.addEventListener\("visibilitychange", \(\) => \{\s*if \(document\.hidden\) pausePlaybackOnHidden\(\);/);
  assert.match(source, /window\.addEventListener\("pagehide", pausePlaybackOnHidden\)/);
  assert.match(source, /telegram\?\.onEvent\?\.\("deactivated", pausePlaybackOnHidden\)/);
  assert.match(source, /telegram\?\.isActive === false/);
  assert.match(source, /navigator\.serviceWorker\.register\("\/sw\.js"\)/);
  assert.match(source, /function card\(p, allowDelete = false\)/);
  assert.match(source, /class="playlist-delete" data-delete=/);
  assert.doesNotMatch(publicHtml, /playlist-actions-toggle/);
  assert.doesNotMatch(source, /data-download-playlist=/);
  assert.match(source, /if \(directAudioMode\) \{\s*ytPlayer\.cueVideoById\(currentId\)/);
  const audioTag = publicHtml.match(/<audio\b[^>]*id="native-audio-player"[^>]*>/)?.[0];
  assert.ok(audioTag);
  assert.match(audioTag, /preload="none"/);
  assert.match(audioTag, /playsinline/);
  assert.doesNotMatch(audioTag, /crossorigin/i);
  assert.match(publicHtml, /href="css\/tokens\.css\?v=11"/);
  assert.match(publicHtml, /href="css\/app\.css\?v=18"/);
  assert.match(publicHtml, /src="i18n\.js\?v=10"/);
  assert.match(publicHtml, /src="\/js\/main\.js\?v=21"/);
  assert.match(publicHtml, /src="\/js\/seek-bar\.js\?v=7"/);
  assert.match(publicHtml, /theme-boot\.js\?v=2/);
  assert.match(telegramBridge, /webApp\.ready/);
  assert.match(telegramBridge, /webApp\.expand/);
  assert.match(telegramBridge, /disableVerticalSwipes/);
  assert.match(telegramBridge, /applyTelegramTheme/);
  assert.match(telegramBridge, /colorScheme/);
  assert.match(telegramBridge, /setHeaderColor/);
  assert.match(publicHtml, /theme-boot\.js/);
  assert.match(source, /applyTelegramTheme\(telegram/);
  assert.match(source, /telegram\?\.BackButton|BackButton/);
  assert.match(telegramBridge, /impactOccurred/);
  assert.match(source, /navigator\.mediaSession/);
  assert.match(source, /setActionHandler/);
  assert.match(source, /playerStreamRetries/);
});

test('home view includes the translated YouTube music search and playlist-save UI', async () => {
  const [source, publicHtml, translations] = await Promise.all([
    readFile('public/js/main.js', 'utf8'),
    readFile('public/index.html', 'utf8'),
    readFile('public/i18n.js', 'utf8'),
  ]);
  for (const id of ['music-search-form', 'music-search-query', 'music-search-playlist', 'music-search-results']) {
    assert.ok(publicHtml.includes(`id="${id}"`), `missing search element #${id}`);
  }
  assert.match(source, /data-search-add/);
  assert.match(translations, /musicSearchSaved:/);
});

test('mobile player styles keep tappable controls and a scrollable page', async () => {
  const appCss = await readFile('public/css/app.css', 'utf8');
  const tokens = await readFile('public/css/tokens.css', 'utf8');
  assert.match(tokens, /--color-bg: #f5f5f7/);
  assert.doesNotMatch(tokens, /--tg-theme-/);
  assert.match(tokens, /:root\[data-theme="dark"\]/);
  assert.match(tokens, /--hero-bg:/);
  assert.match(appCss, /100dvh/);
  assert.match(tokens, /env\(safe-area-inset-bottom/);
  assert.match(tokens, /env\(safe-area-inset-top/);
  assert.match(appCss, /--tg-viewport-stable-height/);
  assert.match(appCss, /@keyframes shimmer/);
  assert.match(appCss, /backdrop-filter:\s*blur/);
  assert.doesNotMatch(appCss, /important/);
  // The queue button used to collapse to 12x2 px because of `font-size: 0`.
  assert.match(appCss, /\.queue-button\s*\{[^}]*min-height:\s*44px/s);
  // The dock is centered, capped, and symmetric so Play stays in the middle on wide screens.
  assert.match(appCss, /\.player-bar\s*\{[^}]*width:\s*calc\(100% - 32px\)/s);
  assert.match(appCss, /\.player-bar\s*\{[^}]*max-width:\s*760px/s);
  assert.match(appCss, /\.player-bar\s*\{[^}]*left:\s*50%[^}]*transform:\s*translateX\(-50%\)/s);
  assert.match(appCss, /\.player-bar\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+320px\s+minmax\(0,\s*1fr\)/s);
  assert.match(appCss, /\.now-playing\s*\{[^}]*min-width:\s*0/s);
  assert.match(appCss, /\.progress\s*\{[^}]*min-width:\s*0/s);
  assert.match(appCss, /\.progress\s*\{[^}]*max-width:\s*100%/s);
  assert.match(appCss, /\.player-page\s*\{[^}]*max-width:\s*800px/s);
  assert.match(appCss, /@media \(max-width: 700px\)[\s\S]*?\.player-bar\s*\{[^}]*width:\s*min\(calc\(100% - 32px\),\s*380px\)/s);
  assert.match(appCss, /@media \(max-width: 700px\)[\s\S]*?\.player-bar\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto/s);
  assert.match(appCss, /@media \(max-width: 700px\)[\s\S]*?\.player-controls\s*\{[^}]*max-width:\s*320px/s);
  assert.match(appCss, /@media \(max-width: 700px\)[\s\S]*?\.progress-row\s*\{[^}]*max-width:\s*240px/s);
  assert.match(appCss, /\.progress\s*\{[^}]*background:\s*transparent/s);
  assert.match(appCss, /\.progress::before[^{]*\{[^}]*height:\s*3px/s);
  assert.match(appCss, /\.progress i\s*\{[^}]*height:\s*3px/s);
  // The player view must scroll clear of the fixed bar, which sits above the mobile nav.
  assert.match(appCss, /body\.is-player-view \.shell\s*\{[^}]*padding-bottom:\s*calc\(240px/s);
});

test('vibe view can refresh and append more tracks', async () => {
  const [source, publicHtml, translations] = await Promise.all([
    readFile('public/js/main.js', 'utf8'),
    readFile('public/index.html', 'utf8'),
    readFile('public/i18n.js', 'utf8'),
  ]);
  assert.match(publicHtml, /data-vibe-more/);
  assert.match(source, /async function loadMoreVibe/);
  assert.match(source, /updateVibeData\(data, true\)/);
  assert.match(source, /VIBE_STALE_MS/);
  assert.equal((translations.match(/vibeMore:/g) || []).length, 3);
});

test('player chrome, volume, themes and the settings sheet are wired', async () => {
  const [source, publicHtml, appCss, tokens, themeBoot, bridge] = await Promise.all([
    readFile('public/js/main.js', 'utf8'),
    readFile('public/index.html', 'utf8'),
    readFile('public/css/app.css', 'utf8'),
    readFile('public/css/tokens.css', 'utf8'),
    readFile('public/js/theme-boot.js', 'utf8'),
    readFile('public/js/telegram-bridge.js', 'utf8'),
  ]);
  for (const id of [
    'volume-panel', 'volume-mute', 'volume-range', 'volume-value',
    'settings-dialog', 'settings-open', 'glass-range', 'speed-range',
    'brightness-range', 'contrast-range', 'ui-scale-range',
    'reduce-motion-toggle', 'settings-mute', 'player-shield', 'player-poster',
  ]) {
    assert.ok(publicHtml.includes(`id="${id}"`), `missing settings element #${id}`);
  }
  assert.match(publicHtml, /data-theme-choice="light"/);
  assert.match(publicHtml, /data-theme-choice="dark"/);
  assert.match(publicHtml, /data-theme-choice="system"/);
  assert.match(source, /const SETTINGS_KEY = "luna:settings-v1"/);
  assert.match(source, /function applyGlassSettings/);
  assert.match(source, /--glass-blur/);
  assert.match(source, /--ui-scale/);
  assert.match(source, /--video-brightness/);
  assert.match(source, /function scheduleMutedAutoplayFallback/);
  assert.match(source, /onAutoplayBlocked: \(\) => \{/);
  assert.match(source, /autoplayMuted = true/);
  assert.match(source, /setPlaybackRate\(rate\)/);
  assert.match(source, /dataset\.reduceMotion/);
  assert.match(themeBoot, /luna:settings-v1/);
  assert.match(themeBoot, /dataset\.theme/);
  assert.match(bridge, /resolveScheme/);
  assert.match(tokens, /--glass-blur/);
  assert.match(tokens, /--glass-alpha/);
  assert.match(tokens, /--video-brightness/);
  assert.match(appCss, /\.player-stage iframe\s*\{[^}]*pointer-events:\s*none/s);
  assert.match(appCss, /\.player-poster/);
  assert.match(appCss, /\.theme-switch/);
  assert.match(appCss, /\.settings-dialog/);
  assert.match(appCss, /\.volume-panel/);
  assert.match(appCss, /data-reduce-motion="1"/);
});

// Luna on a television (tv/) shows this same player. Its page sets
// `window.lunaTv` before main.js runs: signing in without Telegram's webview,
// and what only a television has.

export const tv = globalThis.lunaTv ?? null;

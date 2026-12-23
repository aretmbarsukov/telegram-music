// Luna for Windows (desktop/) shows this same page and exposes
// `window.lunaDesktop`: signing in without Telegram's webview, and the
// mini-player on the taskbar, which shows this page's state and sends commands.

export const desktop = globalThis.lunaDesktop ?? null;

/** Commands from the mini-player go to `commands[name](value)`. Returns `publish(state)`, which skips repeats. */
export function connectMiniPlayer(bridge, commands) {
  if (!bridge) return () => {};
  bridge.onCommand((name, value) => { if (Object.hasOwn(commands, name)) commands[name](value); });
  let last = '';
  return state => {
    const next = JSON.stringify(state);
    if (next === last) return;
    last = next;
    bridge.publish(state);
  };
}

/**
 * `?pc=<port>.<key>`: the Windows app asked the bot to sign it in. Returns the
 * address on this computer that takes the answer, and the code to paste by hand.
 */
export function readPcLink(search, initData) {
  const [, port, key] = /^(\d{4,5})\.([\da-f]{32})$/.exec(new URLSearchParams(search).get('pc') ?? '') ?? [];
  if (!port || !initData || Number(port) > 65_535) return null;
  const code = `${key}.${btoa(initData).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}`;
  return { url: `http://127.0.0.1:${port}/#${code}`, code };
}

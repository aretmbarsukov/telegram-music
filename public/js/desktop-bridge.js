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
 * The Windows app asked to be signed in: with `?pc=<port>.<key>` through a
 * button of the bot, or with the start parameter `pc_<port>_<key>_<device>`.
 * Returns the address on this computer that takes the answer, the code to paste
 * by hand, and the `device`, by which this page knows the app again.
 */
export function readPcLink(search, initData, startParam = '') {
  const [, port, key, device] = /^(\d{4,5})\.([\da-f]{32})$/.exec(new URLSearchParams(search).get('pc') ?? '')
    ?? /^pc_(\d{4,5})_([\da-f]{32})_([\w-]{22})$/.exec(startParam) ?? [];
  if (!port || !initData || Number(port) > 65_535) return null;
  const code = `${key}.${btoa(initData).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}`;
  return { url: `http://127.0.0.1:${port}/#${code}`, code, device };
}

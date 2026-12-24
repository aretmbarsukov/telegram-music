// The strip on the taskbar and the large player that opens above it on hover.
// Neither takes the focus, so they never interrupt typing or a game.
//
// A window that can't take the focus stops getting clicks in Electron after
// hide() and show() (electron/electron#56379), and the strip leaves the screen
// for every full-screen game. So once shown, the windows are never hidden: they
// move below the screen instead. `node test/mouse.mjs` checks it.
import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import { coversScreen, miniBounds, panelBounds } from './placement.js';

const TICK = 200;
const POINTER_TICK = 80;
const AWAY = 10_000;
const CLOSE_DELAY = 260;
const PANEL_FADE = 160;

export function createMiniPlayer({ taskbar, settings, uiDir, preload }) {
  let inside = false;
  let closeTimer = null;
  let hideTimer = null;
  let lastState = null;

  const create = file => {
    const win = new BrowserWindow({
      width: 10, height: 10, show: false, frame: false, transparent: true, resizable: false, movable: false,
      minimizable: false, maximizable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
      webPreferences: { preload, sandbox: true, contextIsolation: true },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.loadFile(join(uiDir, file));
    return win;
  };
  const strip = create('mini.html');
  const panel = create('panel.html');

  const toDip = rect => (process.platform === 'win32' ? screen.screenToDipRect(null, rect) : rect);

  const covers = (foreground, display) => Boolean(foreground) && coversScreen(toDip(foreground), display.bounds);

  /** Bounds of the strip now, or null when it should not be seen. */
  function place() {
    if (settings.get('mini') === 'off') return null;
    const found = taskbar?.read();
    if (!found) return null;
    const bar = toDip(found.taskbar);
    const display = screen.getDisplayMatching(bar);
    if (covers(found.foreground, display)) return null;
    const bounds = miniBounds({ taskbar: bar, tray: found.tray && toDip(found.tray), screen: display.bounds, workArea: display.workArea, side: settings.get('mini') });
    return bounds && { bounds, screen: display.bounds };
  }

  // With a fractional scale (Windows' "Text size" counts too) getBounds() is a
  // pixel or two off what was asked for: comparing with it exactly would move
  // the window on every tick.
  const asked = new WeakMap();
  function setBounds(win, bounds) {
    const actual = win.getBounds();
    const same = rect => Object.entries(bounds).every(([key, value]) => rect?.[key] === value);
    const near = Object.entries(bounds).every(([key, value]) => Math.abs(actual[key] - value) <= 3);
    if (near && same(asked.get(win))) return;
    asked.set(win, bounds);
    win.setBounds(bounds);
  }

  const away = new WeakSet();
  const isShown = win => win.isVisible() && !away.has(win);
  function show(win, bounds) {
    away.delete(win);
    setBounds(win, bounds);
    if (!win.isVisible()) win.showInactive();
  }
  function hide(win) {
    away.add(win);
    setBounds(win, { ...win.getBounds(), y: AWAY });
  }

  function update() {
    if (strip.isDestroyed()) return;
    const placed = place();
    if (!placed) {
      if (isShown(strip)) hide(strip);
      closePanel(true);
      return;
    }
    show(strip, placed.bounds);
    if (taskbar.isAbove && !taskbar.isAbove(strip.getNativeWindowHandle())) strip.moveTop();
  }

  function openPanel() {
    clearTimeout(hideTimer);
    const placed = place();
    if (!placed) return;
    show(panel, panelBounds(placed.bounds, placed.screen));
    panel.moveTop();
    panel.webContents.send('panel:visible', true);
  }

  function closePanel(now = false) {
    if (panel.isDestroyed() || !isShown(panel)) return;
    panel.webContents.send('panel:visible', false);
    clearTimeout(hideTimer);
    if (now) hide(panel);
    else hideTimer = setTimeout(() => { if (!panel.isDestroyed()) hide(panel); }, PANEL_FADE);
  }

  // Asks Windows what is under the mouse instead of waiting for events from the
  // pages. A slider may be dragged outside, so a pressed button keeps it open.
  function watchPointer() {
    if (!taskbar || strip.isDestroyed() || panel.isDestroyed()) return;
    const { window, pressed } = taskbar.pointer();
    const over = [strip, panel].some(win => isShown(win) && win.getNativeWindowHandle().readBigUInt64LE() === window);
    const now = over || (inside && pressed);
    if (now === inside) return;
    inside = now;
    clearTimeout(closeTimer);
    if (inside) openPanel();
    else closeTimer = setTimeout(closePanel, CLOSE_DELAY); // Time to cross the gap between the strip and the panel.
  }

  const timer = setInterval(update, TICK);
  const pointerTimer = setInterval(watchPointer, POINTER_TICK);

  return {
    owns: contents => contents === strip.webContents || contents === panel.webContents,
    setState(state) {
      lastState = state;
      for (const win of [strip, panel]) if (!win.isDestroyed()) win.webContents.send('player:state', state);
    },
    sendLanguage() {
      for (const win of [strip, panel]) if (!win.isDestroyed()) win.webContents.send('language', settings.get('language'));
    },
    sendStateTo(contents) {
      contents.send('language', settings.get('language'));
      if (lastState) contents.send('player:state', lastState);
    },
    /** Whether a full-screen program covers the screen that `win` is on. `win` itself must not have the focus. */
    isUnderGame: win => covers(taskbar?.read()?.foreground, screen.getDisplayMatching(win.getBounds())),
    update,
    windows: { strip, panel },
    destroy() {
      clearInterval(timer);
      clearInterval(pointerTimer);
      clearTimeout(closeTimer);
      clearTimeout(hideTimer);
      for (const win of [strip, panel]) if (!win.isDestroyed()) win.destroy();
    },
  };
}

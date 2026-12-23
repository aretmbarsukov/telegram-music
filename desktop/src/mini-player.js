// The strip on the taskbar and the large player that opens above it on hover.
// Neither takes the focus, so they never interrupt typing or a game.
import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import { coversScreen, miniBounds, panelBounds } from './placement.js';

const TICK = 200;
const CLOSE_DELAY = 260;
const PANEL_FADE = 160;
// TEMPORARY, for the comparison in GitHub Actions: t = throttling off, m = move away instead of hide.
const VARIANT = process.env.LUNA_VARIANT ?? '';

export function createMiniPlayer({ taskbar, settings, uiDir, preload }) {
  let hovered = false;
  let closeTimer = null;
  let hideTimer = null;
  let lastState = null;

  const create = file => {
    const win = new BrowserWindow({
      width: 10, height: 10, show: false, frame: false, transparent: true, resizable: false, movable: false,
      minimizable: false, maximizable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
      // Never `backgroundThrottling: false` here: with `focusable: false` the
      // window gets no mouse after hide() and show() (electron/electron#56379).
      webPreferences: { preload, sandbox: true, contextIsolation: true, ...(VARIANT.includes('t') ? { backgroundThrottling: false } : {}) },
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

  /** Bounds of the strip now, or null when it should not be seen. */
  function place() {
    if (settings.get('mini') === 'off') return null;
    const found = taskbar?.read();
    if (!found) return null;
    const bar = toDip(found.taskbar);
    const display = screen.getDisplayMatching(bar);
    if (found.foreground && coversScreen(toDip(found.foreground), display.bounds)) return null;
    const bounds = miniBounds({ taskbar: bar, tray: found.tray && toDip(found.tray), screen: display.bounds, workArea: display.workArea, side: settings.get('mini') });
    return bounds && { bounds, screen: display.bounds };
  }

  // With a fractional scale (Windows' "Text size" counts too) getBounds() is a
  // pixel or two off what was asked for. Comparing with it exactly would move
  // the window on every tick, and a window that keeps moving gets no clicks.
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
    if (!VARIANT.includes('m')) return win.hide();
    away.add(win);
    setBounds(win, { ...win.getBounds(), x: -20_000, y: -20_000 });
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
    panel.webContents.send('panel:visible', true);
  }

  function closePanel(now = false) {
    if (panel.isDestroyed() || !isShown(panel)) return;
    panel.webContents.send('panel:visible', false);
    clearTimeout(hideTimer);
    if (now) hide(panel);
    else hideTimer = setTimeout(() => { if (!panel.isDestroyed()) hide(panel); }, PANEL_FADE);
  }

  const timer = setInterval(update, TICK);

  return {
    owns: contents => contents === strip.webContents || contents === panel.webContents,
    hover(inside) {
      clearTimeout(closeTimer);
      if (inside === hovered && inside) return;
      if (inside) {
        hovered = true;
        openPanel();
      } else {
        // Time to cross the gap between the strip and the panel.
        closeTimer = setTimeout(() => { hovered = false; closePanel(); }, CLOSE_DELAY);
      }
    },
    setState(state) {
      lastState = state;
      for (const win of [strip, panel]) if (!win.isDestroyed()) win.webContents.send('player:state', state);
    },
    sendStateTo(contents) {
      if (lastState) contents.send('player:state', lastState);
    },
    update,
    windows: { strip, panel },
    destroy() {
      clearInterval(timer);
      clearTimeout(closeTimer);
      clearTimeout(hideTimer);
      for (const win of [strip, panel]) if (!win.isDestroyed()) win.destroy();
    },
  };
}

// Where the mini-player goes. Pure geometry in device-independent pixels.

export const MINI_WIDTH = 268;
// Without the title, so that a small screen keeps room for the app icons.
export const COMPACT_WIDTH = 142;
const COMPACT_BELOW = 1400;
export const PANEL = Object.freeze({ width: 356, height: 218 });
const GAP = 8;

const right = rect => rect.x + rect.width;
const bottom = rect => rect.y + rect.height;

/** Bounds of the strip on the taskbar, or null when the taskbar is out of sight (auto-hide). */
export function miniBounds({ taskbar, tray, screen, workArea, side = 'right' }) {
  const visible = Math.min(bottom(taskbar), bottom(screen)) - Math.max(taskbar.y, screen.y);
  const visibleX = Math.min(right(taskbar), right(screen)) - Math.max(taskbar.x, screen.x);
  if (visible < taskbar.height / 2 || visibleX < taskbar.width / 2) return null;
  if (taskbar.height > taskbar.width) {
    // A vertical taskbar (Windows 10) is too narrow: sit in the corner next to it.
    return { x: right(workArea) - MINI_WIDTH - GAP, y: bottom(workArea) - 40 - GAP, width: MINI_WIDTH, height: 40 };
  }
  const height = Math.min(44, taskbar.height - 4);
  const width = taskbar.width < COMPACT_BELOW ? COMPACT_WIDTH : MINI_WIDTH;
  const trayX = tray && tray.width > 0 && tray.x > taskbar.x + taskbar.width / 2 ? tray.x : right(taskbar) - 300;
  const x = side === 'left' ? taskbar.x + GAP : trayX - width - GAP;
  return {
    x: Math.round(Math.max(taskbar.x + GAP, x)),
    y: Math.round(taskbar.y + (taskbar.height - height) / 2),
    width,
    height: Math.round(height),
  };
}

/** Bounds of the large player that opens on hover: above the strip, or below it for a taskbar at the top. */
export function panelBounds(mini, screen) {
  const x = Math.min(Math.max(mini.x + (mini.width - PANEL.width) / 2, screen.x + GAP), right(screen) - PANEL.width - GAP);
  const above = mini.y - PANEL.height - 4;
  const y = above >= screen.y ? above : bottom(mini) + 4;
  return { x: Math.round(x), y: Math.round(y), ...PANEL };
}

/** True when a window covers the whole screen, taskbar included (a game, a film). */
export function coversScreen(rect, screen) {
  return rect.x <= screen.x && rect.y <= screen.y && right(rect) >= right(screen) && bottom(rect) >= bottom(screen);
}

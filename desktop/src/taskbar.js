// Reads the Windows taskbar through user32. Windows 11 has no API for putting
// a widget on the taskbar, so Luna keeps a small window exactly above it.
// All rectangles are physical pixels.
import koffi from 'koffi';

const GW_HWNDPREV = 3;
const GA_ROOT = 2;
const MOUSE_BUTTONS = [1, 2];
// The desktop itself also "covers the whole screen".
const SHELL_CLASSES = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'Windows.UI.Core.CoreWindow', 'XamlExplorerHostIslandWindow']);

export function createTaskbar() {
  const user32 = koffi.load('user32.dll');
  koffi.struct('RECT', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' });
  koffi.pointer('HWND', koffi.opaque());
  const FindWindow = user32.func('HWND __stdcall FindWindowExW(HWND parent, HWND after, const char16_t *cls, const char16_t *title)');
  const GetWindowRect = user32.func('bool __stdcall GetWindowRect(HWND hwnd, _Out_ RECT *rect)');
  const GetForegroundWindow = user32.func('HWND __stdcall GetForegroundWindow()');
  const GetClassName = user32.func('int __stdcall GetClassNameW(HWND hwnd, _Out_ uint16_t *name, int size)');
  koffi.struct('POINT', { x: 'int32_t', y: 'int32_t' });
  const GetCursorPos = user32.func('bool __stdcall GetCursorPos(_Out_ POINT *point)');
  const WindowFromPoint = user32.func('HWND __stdcall WindowFromPoint(POINT point)');
  const GetAncestor = user32.func('HWND __stdcall GetAncestor(HWND hwnd, uint32_t flags)');
  const GetAsyncKeyState = user32.func('int16_t __stdcall GetAsyncKeyState(int key)');
  const GetWindow = user32.func('HWND __stdcall GetWindow(HWND hwnd, uint32_t cmd)');

  const rectOf = hwnd => {
    const rect = {};
    if (!hwnd || !GetWindowRect(hwnd, rect)) return null;
    return { x: rect.left, y: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top };
  };
  const classOf = hwnd => {
    const name = Buffer.alloc(512);
    return name.toString('utf16le', 0, GetClassName(hwnd, name, 256) * 2);
  };

  return {
    /** `{ taskbar, tray, foreground }`; null while Explorer is restarting. */
    read() {
      const hwnd = FindWindow(null, null, 'Shell_TrayWnd', null);
      const taskbar = rectOf(hwnd);
      if (!taskbar) return null;
      const front = GetForegroundWindow();
      return {
        taskbar,
        tray: rectOf(FindWindow(hwnd, null, 'TrayNotifyWnd', null)),
        foreground: front && !SHELL_CLASSES.has(classOf(front)) ? rectOf(front) : null,
      };
    },
    /** The top-level window under the mouse, and whether a mouse button is down. */
    pointer() {
      const point = {};
      const child = GetCursorPos(point) ? WindowFromPoint(point) : null;
      return { window: child && GetAncestor(child, GA_ROOT), pressed: MOUSE_BUTTONS.some(key => GetAsyncKeyState(key) < 0) };
    },
    /** Clicking the taskbar raises it over the strip. `handle`: BrowserWindow.getNativeWindowHandle(). */
    isAbove(handle) {
      const taskbar = FindWindow(null, null, 'Shell_TrayWnd', null);
      let hwnd = handle.readBigUInt64LE();
      for (let step = 0; step < 200; step++) {
        hwnd = GetWindow(hwnd, GW_HWNDPREV);
        if (!hwnd) return true;
        if (hwnd === taskbar) return false;
      }
      return true;
    },
  };
}

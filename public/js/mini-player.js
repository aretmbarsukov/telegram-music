// Mini-player placement for the desktop Mini App.
// The player can sit in one of four places:
//   bottom-docked  - the full-width bar under the content (default, as before)
//   top-docked     - the same bar above the sidebar and the main view
//   nav-integrated - a compact card inside the left sidebar
//   floating       - a draggable pill that snaps to the left or right edge
// This module holds the pure geometry (bounds, snapping, persistence) plus the
// pointer-drag binding. Every binding returns a disposer.

export const MINI_PLAYER_POSITIONS = ['bottom-docked', 'top-docked', 'nav-integrated', 'floating'];
export const DEFAULT_MINI_PLAYER_POSITION = 'bottom-docked';
export const DRAG_THRESHOLD = 4;
export const EDGE_MARGIN = 12;

export function normalizePosition(value) {
  return MINI_PLAYER_POSITIONS.includes(value) ? value : DEFAULT_MINI_PLAYER_POSITION;
}

// Where the floating pill rests: a side and a vertical ratio (0 = top, 1 = bottom
// of the free range), so it keeps its place when the window is resized.
export function normalizeFloating(value) {
  const side = value?.side === 'left' ? 'left' : 'right';
  const ratio = Number(value?.y);
  return { side, y: Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 1 };
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// The area the pill may occupy: the viewport minus safe-area insets and a margin.
// A pill larger than the area is pinned to its top-left corner instead of going offscreen.
export function floatingBounds({ width, height }, viewport, insets = {}, margin = EDGE_MARGIN) {
  const left = (insets.left || 0) + margin;
  const top = (insets.top || 0) + margin;
  const right = Math.max(left, viewport.width - (insets.right || 0) - margin - width);
  const bottom = Math.max(top, viewport.height - (insets.bottom || 0) - margin - height);
  return { left, top, right, bottom };
}

export function clampToBounds({ x, y }, bounds) {
  return { x: clamp(x, bounds.left, bounds.right), y: clamp(y, bounds.top, bounds.bottom) };
}

// Snap to the nearest side (by the pill's centre) and keep the height.
export function snapFloating({ x, y }, size, viewport, insets, margin = EDGE_MARGIN) {
  const bounds = floatingBounds(size, viewport, insets, margin);
  const centre = x + size.width / 2;
  const side = centre < viewport.width / 2 ? 'left' : 'right';
  const top = clamp(y, bounds.top, bounds.bottom);
  const range = bounds.bottom - bounds.top;
  return {
    side,
    y: range > 0 ? (top - bounds.top) / range : 0,
    point: { x: side === 'left' ? bounds.left : bounds.right, y: top },
  };
}

// Turn a saved { side, y } back into pixels for the current viewport.
export function floatingPoint(floating, size, viewport, insets, margin = EDGE_MARGIN) {
  const { side, y } = normalizeFloating(floating);
  const bounds = floatingBounds(size, viewport, insets, margin);
  return { x: side === 'left' ? bounds.left : bounds.right, y: bounds.top + (bounds.bottom - bounds.top) * y };
}

// How much the scroll containers must leave free at the bottom so the last
// rows of a list can be scrolled out from under the floating pill.
export function floatingClearance(size, margin = EDGE_MARGIN) {
  return Math.ceil((size?.height || 0) + margin * 2);
}

// Pointer drag for the floating pill. Movement is written with a transform on
// the next animation frame; the element's size is read once per drag, so the
// drag never forces layout. A press that never moves past the threshold stays
// a normal click (open the full player, press a button). After a real drag the
// following click is swallowed so dropping does not trigger anything.
export function bindFloatingDrag(element, { isEnabled, getViewport, getInsets, onMove, onDrop }, win = window) {
  const controller = new AbortController();
  const { signal } = controller;
  let drag = null;
  let frame = 0;
  let suppressClick = false;

  const flush = () => {
    frame = 0;
    if (drag?.moved) onMove?.(drag.point);
  };

  // Moves are tracked on the window, so a fast drag that leaves the pill keeps going.
  let dragController = null;
  const finish = event => {
    if (!drag || (event && event.pointerId !== drag.id)) return;
    const done = drag;
    drag = null;
    dragController?.abort();
    dragController = null;
    if (frame) { win.cancelAnimationFrame(frame); frame = 0; }
    if (!done.moved) return;
    element.classList.remove('is-dragging');
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    onDrop?.(snapFloating(done.point, done.size, getViewport(), getInsets()));
  };
  const move = event => {
    if (!drag || event.pointerId !== drag.id) return;
    if (!drag.moved) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD) return;
      drag.moved = true;
      element.classList.add('is-dragging');
    }
    event.preventDefault?.();
    drag.point = clampToBounds({ x: event.clientX - drag.offsetX, y: event.clientY - drag.offsetY }, drag.bounds);
    if (!frame) frame = win.requestAnimationFrame(flush);
  };

  element.addEventListener('pointerdown', event => {
    if (!isEnabled() || event.button !== 0) return;
    const rect = element.getBoundingClientRect();
    drag = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      size: { width: rect.width, height: rect.height },
      bounds: floatingBounds({ width: rect.width, height: rect.height }, getViewport(), getInsets()),
      point: { x: rect.left, y: rect.top },
      moved: false,
    };
    dragController?.abort();
    dragController = new AbortController();
    const options = { signal: dragController.signal };
    win.addEventListener('pointermove', move, options);
    win.addEventListener('pointerup', finish, options);
    win.addEventListener('pointercancel', finish, options);
    win.addEventListener('blur', () => finish(), options);
  }, { signal });
  element.addEventListener('click', event => {
    if (!suppressClick) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, { signal, capture: true });

  return () => {
    controller.abort();
    dragController?.abort();
    if (frame) win.cancelAnimationFrame(frame);
  };
}

/** What a finger does on the player: swipes, and moving a line of a list to another place. */

/** From so many pixels on a quick flick counts, and from so many a slow pull. */
const FLICK = 24;
const PULL = 70;
/** Pixels per millisecond. */
const QUICK = 0.35;

/** The way of a finished movement: left, right, up or down, or null when it was no swipe. */
export function swipeOf({ dx, dy, ms }) {
  const [across, along] = [Math.abs(dx), Math.abs(dy)];
  const far = Math.max(across, along);
  if (far < FLICK || (far < PULL && far / Math.max(1, ms) < QUICK)) return null;
  if (across > along * 1.3) return dx < 0 ? 'left' : 'right';
  if (along > across * 1.3) return dy < 0 ? 'up' : 'down';
  return null;
}

/**
 * Follows a finger that starts on `element` beside its buttons. `onMove({ dx, dy })`
 * is called on the way and `onEnd(way)` once, see swipeOf. The element needs
 * `touch-action` for the directions it wants, or the browser scrolls instead.
 */
export function bindSwipe(element, { onMove, onEnd }, { signal }) {
  let start = null;
  const isMine = event => start?.pointerId === event.pointerId;
  const wayOf = event => ({ dx: event.clientX - start.clientX, dy: event.clientY - start.clientY });
  element.addEventListener('pointerdown', event => {
    if (start || event.pointerType === 'mouse' || event.target.closest('button, input, .seek-box')) return;
    const { pointerId, clientX, clientY, timeStamp } = event;
    start = { pointerId, clientX, clientY, timeStamp };
  }, { signal });
  element.addEventListener('pointermove', event => {
    if (isMine(event)) onMove?.(wayOf(event));
  }, { signal });
  const end = way => event => {
    if (!isMine(event)) return;
    const result = way(event);
    start = null;
    onEnd(result);
  };
  element.addEventListener('pointerup', end(event => swipeOf({ ...wayOf(event), ms: event.timeStamp - start.timeStamp })), { signal });
  element.addEventListener('pointercancel', end(() => null), { signal });
}

/**
 * Lets a finger drag the lines of a list by their `.drag-handle`: `onDrop(from, to)`
 * gets their `data-queue-index`. A mouse drags whole lines, see main.js.
 */
export function bindReorder(list, onDrop, { signal }) {
  let dragged = null;
  let target = null;
  const mark = line => {
    if (line === target) return;
    target?.classList.remove('drop-target');
    target = line;
    target?.classList.add('drop-target');
  };
  list.addEventListener('pointerdown', event => {
    const handle = event.pointerType !== 'mouse' && event.target.closest('.drag-handle');
    if (!handle || dragged) return;
    dragged = handle.closest('[data-queue-index]');
    dragged.classList.add('is-dragging');
    list.setPointerCapture(event.pointerId);
  }, { signal });
  list.addEventListener('pointermove', event => {
    if (!dragged) return;
    const { top, bottom } = list.getBoundingClientRect();
    if (event.clientY < top + 40) list.scrollBy(0, -12);
    else if (event.clientY > bottom - 40) list.scrollBy(0, 12);
    const line = list.ownerDocument.elementFromPoint(event.clientX, event.clientY)?.closest('[data-droppable] [data-queue-index]');
    mark(line && line !== dragged ? line : null);
  }, { signal });
  const finish = drops => () => {
    if (!dragged) return;
    const [from, to] = [dragged, target];
    dragged.classList.remove('is-dragging');
    mark(null);
    dragged = null;
    if (drops && to) onDrop(Number(from.dataset.queueIndex), Number(to.dataset.queueIndex));
  };
  list.addEventListener('pointerup', finish(true), { signal });
  list.addEventListener('pointercancel', finish(false), { signal });
}

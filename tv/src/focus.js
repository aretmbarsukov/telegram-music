// Which element the remote control goes to. Pure geometry, tested in tv/test/.

const span = (from, to, otherFrom, otherTo) => Math.max(0, otherFrom - to, from - otherTo);

/**
 * How far `to` lies from `from` in a direction, or null when it does not.
 * Something beside the way counts more than something further along it.
 */
export function distance(from, to, direction) {
  const vertical = direction === 'up' || direction === 'down';
  const [start, end, side, otherSide] = vertical ? ['top', 'bottom', 'left', 'right'] : ['left', 'right', 'top', 'bottom'];
  const forward = direction === 'down' || direction === 'right';
  const way = forward ? to[start] - from[end] : from[start] - to[end];
  // Neighbours may overlap a little, but the middle has to lie further on.
  const middles = (to[start] + to[end] - from[start] - from[end]) * (forward ? 1 : -1) / 2;
  const size = Math.min(to[end] - to[start], from[end] - from[start]);
  if (middles <= 1 || way < -size / 2) return null;
  const beside = span(from[side], from[otherSide], to[side], to[otherSide]);
  // To the left and right only what lies on the same line.
  if (!vertical && beside > 0) return null;
  const drift = Math.abs(to[side] + to[otherSide] - from[side] - from[otherSide]) / 2;
  return Math.max(0, way) + 2 * beside + drift * (vertical ? .1 : .3);
}

/** The nearest of `items` ({ rect }) in a direction, or null. */
export function nearest(from, items, direction) {
  let best = null;
  let least = Infinity;
  for (const item of items) {
    const far = distance(from, item.rect, direction);
    if (far !== null && far < least) [best, least] = [item, far];
  }
  return best;
}

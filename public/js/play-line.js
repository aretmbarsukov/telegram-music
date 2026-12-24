/**
 * The lines that show how much of the track was played. The player reports the
 * time twice a second, and a line that only moves then goes in jerks. So the
 * browser moves it: an animation as long as the track, put right only when the
 * player is somewhere else. It costs no script between two reports.
 */

/** One grows from the left, the other comes in from there as wide as it is, with whatever is drawn at its right end. */
const MOVES = {
  'play-fill': ['scaleX(0)', 'scaleX(1)'],
  'play-slide': ['translateX(-100%)', 'translateX(0)'],
};
/** The clock of YouTube's player is off by less than this; more is a jump. */
const JITTER_MS = 400;
/** After a jump the player tells the old time for a moment: it has arrived this close to the new one, or never after so many reports. */
const ARRIVED_S = 2;
const LATE_REPORTS = 4;

/** `findAll()` returns the elements to move, which may come and go; the class tells how each one moves. */
export function createPlayLine(findAll) {
  const lines = new Map();
  let shown = { time: 0, duration: 0, playing: false };
  /** The share of the track under the listener's finger, until the player is there. */
  let held = null;
  let reports = 0;

  function start(element, length) {
    const name = Object.keys(MOVES).find(move => element.classList.contains(move));
    const frames = MOVES[name].map(transform => ({ transform }));
    return { length, animation: element.animate(frames, { duration: Math.max(1, length), fill: 'both' }) };
  }

  function draw() {
    const elements = new Set(findAll());
    for (const [element, { animation }] of lines) {
      if (elements.has(element)) continue;
      animation.cancel();
      lines.delete(element);
    }
    const length = shown.duration * 1000;
    const at = Math.min(length, held === null ? shown.time * 1000 : held * length);
    const runs = shown.playing && held === null && at < length;
    for (const element of elements) {
      let line = lines.get(element);
      if (line?.length !== length) {
        line?.animation.cancel();
        line = start(element, length);
        lines.set(element, line);
      }
      const { animation } = line;
      const goesOn = runs && line.runs;
      line.runs = runs;
      if (!runs) animation.pause();
      else if (!goesOn) animation.play();
      if (!goesOn || Math.abs(Number(animation.currentTime) - at) > JITTER_MS) animation.currentTime = at;
    }
  }

  return {
    update(playback) {
      const isNext = playback.duration !== shown.duration;
      shown = playback;
      if (reports && (isNext || --reports === 0 || Math.abs(playback.time - held * playback.duration) < ARRIVED_S)) [held, reports] = [null, 0];
      draw();
    },
    hold(share) {
      [held, reports] = [share, 0];
      draw();
    },
    /** Called when the player was asked to go where the finger was. */
    release() {
      reports = LATE_REPORTS;
    },
  };
}

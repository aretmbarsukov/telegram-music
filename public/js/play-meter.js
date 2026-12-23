/** Counts how many seconds of a track were really heard. One meter per play. */
export class PlayMeter {
  constructor({ now = () => performance.now() } = {}) {
    this.now = now;
    this.heard = 0;
    this.position = null;
    this.time = 0;
  }

  /** Call it with the position of the player, in seconds, as often as it is known. */
  tick(position) {
    const time = this.now();
    const moved = this.position === null ? 0 : position - this.position;
    // More than the time that passed is a jump. The player is up to a second late.
    if (moved > 0 && moved <= (time - this.time) / 1000 + 1) this.heard += moved;
    this.position = position;
    this.time = time;
  }
}

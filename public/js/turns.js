/**
 * Numbers requests whose answers may overtake each other. An answer is still
 * good while a newer request is on its way, but not after a newer answer was
 * used, nor once something else is wanted (`forget`).
 */
export function createTurns() {
  let last = 0;
  let used = 0;
  return {
    take: () => ++last,
    isLast: turn => turn === last,
    use(turn) {
      if (turn <= used) return false;
      used = turn;
      return true;
    },
    forget() {
      used = ++last;
    },
  };
}

import { artistKeys, scriptOf, versionOf } from './songs.js';
import { DAY, HOUR } from './util.js';

/**
 * What the plays of a listener say about what fits now. Every play has an
 * outcome, and every track has features: its artists, genres, language and the
 * loved tracks YouTube plays it after. Three levels explain the outcomes by the
 * features, each one what the level before left open: what usually goes well,
 * what goes well at this hour of such a day in this season, and what goes well
 * in this run.
 *
 * Pure: lib/listener.js loads the plays, lib/wave.js picks the tracks.
 */

/** From -2 (disliked) and -1 (skipped at once) over 1 (heard) to 2 (liked); null when it is not known. */
export function outcomeOf({ liked, disliked, share }) {
  if (disliked) return -2;
  if (liked) return 2;
  if (share === null) return null;
  return share < 0.5 ? 2 * share - 1 : Math.min(1, (share - 0.5) / 0.3);
}

/** YouTube's counts of views in steps: hardly known songs and worldwide hits are a matter of taste too. */
const fameOf = views => (views ? Math.min(9, Math.max(5, Math.floor(Math.log10(views)))) : 'unknown');

/** Many Cyrillic titles have no letter that tells the language, so those that do count for both. */
function languagesOf(track) {
  const script = scriptOf(track);
  return script === 'uk' || script === 'ru' ? ['cyrillic', script] : [script];
}

/**
 * `[name, value]` of every feature of a track.
 * near: `[id of a loved track, closeness]` for every list of similar tracks it is in
 * own: whether the listener had it before, known: whether the listener loved
 *   something of the artist before; null when that should not count
 */
export function describeTrack(track, { near = [], own = null, known = null } = {}) {
  const genres = track.genres ?? [];
  return [
    ...artistKeys(track).map((key, index) => [`artist:${key}`, index ? 0.6 : 1]),
    ...near.map(([id, closeness]) => [`near:${id}`, closeness / Math.sqrt(near.length)]),
    ...genres.map(genre => [`genre:${genre}`, 1 / Math.sqrt(genres.length)]),
    ...languagesOf(track).map(language => [`language:${language}`, 1]),
    [`version:${versionOf(track.title) ?? 'original'}`, 1],
    [`fame:${fameOf(track.views)}`, 1],
    ...(own === null ? [] : [[`own:${own}`, 1]]),
    ...(known === null ? [] : [[`known:${known}`, 1]]),
  ];
}

/** How many plays it takes to believe half of what they say, by the type of the feature. */
const DOUBT = {
  usual: { artist: 2, near: 3, genre: 4, language: 4, version: 4, fame: 4, own: 3, known: 4 },
  moment: { artist: 12, near: 8, genre: 4, language: 4, version: 8, fame: 24, own: 8, known: 8 },
  current: { artist: 1.5, near: 1.5, genre: 2, language: 2, version: 2, fame: 4, own: 2, known: 2 },
};

/** Plays count half after this many days, and in the current run after this many tracks. */
const HALF_LIFE_DAYS = 60;
const HALF_LIFE_TRACKS = 5;
/** Plays this many hours away from now say 0.6 of what the same hour says. */
const HOUR_WIDTH = 2.5;
/** What a play at the weekend says about a workday, and the other way round. */
const OTHER_DAY = 0.5;
/** The same weeks a year ago tell what the season asks for: as much as plays from two months ago. */
export const YEAR = 365 * DAY;
export const SEASON = 21 * DAY;
const LAST_YEAR = 0.5;
/** A play with less weight than this is left out, which saves most of the time. */
const LEAST = 0.02;

/** Ridge regression, one feature after the other: what do the features explain of `left`? */
function explain(plays, left, weights, doubt, rounds = 6) {
  const columns = new Map();
  plays.forEach(({ features }, index) => {
    if (weights[index] < LEAST) return;
    for (const [name, value] of features) {
      const column = columns.get(name) ?? columns.set(name, { cells: [], effect: 0, weight: doubt[name.slice(0, name.indexOf(':'))] }).get(name);
      column.cells.push([index, value]);
      column.weight += weights[index] * value * value;
    }
  });
  left = [...left];
  const total = 1 + weights.reduce((sum, weight) => sum + weight, 0);
  for (let round = 0; round < rounds; round++) {
    const mean = left.reduce((sum, value, index) => sum + weights[index] * value, 0) / total;
    for (let index = 0; index < left.length; index++) left[index] -= mean;
    for (const column of columns.values()) {
      let sum = 0;
      for (const [index, value] of column.cells) sum += weights[index] * value * (left[index] + column.effect * value);
      const change = sum / column.weight - column.effect;
      for (const [index, value] of column.cells) left[index] -= change * value;
      column.effect += change;
    }
  }
  const effect = features => features.reduce((sum, [name, value]) => sum + value * (columns.get(name)?.effect ?? 0), 0);
  // What was left out here may count at the next level.
  plays.forEach(({ features }, index) => { if (weights[index] < LEAST) left[index] -= effect(features); });
  return { left, effect };
}

const isWeekend = time => [0, 6].includes(new Date(time).getUTCDay());

/**
 * plays: [{ at, outcome, features, current }], the oldest first; `at` and `now`
 *   are the listener's local time, `current` is true in the run going on
 * Returns `effect(features)`: how much better than usual such a track goes now,
 *   in the scale of the outcomes, by level.
 */
export function learn(plays, now) {
  plays = plays.filter(play => play.outcome !== null);
  const recency = plays.map(({ at }) => 2 ** (-(now - at) / DAY / HALF_LIFE_DAYS));
  const usual = explain(plays, plays.map(play => play.outcome), recency, DOUBT.usual);
  const moment = explain(plays, usual.left, plays.map(({ at }, index) => {
    const apart = Math.abs(at % DAY - now % DAY) / HOUR;
    const hours = Math.min(apart, 24 - apart);
    const lately = Math.abs(now - at - YEAR) <= SEASON ? LAST_YEAR : recency[index];
    return lately * Math.exp(-((hours / HOUR_WIDTH) ** 2) / 2) * (isWeekend(at) === isWeekend(now) ? 1 : OTHER_DAY);
  }), DOUBT.moment);
  let rank = plays.filter(play => play.current).length;
  const current = explain(plays, moment.left, plays.map(play => (play.current ? 2 ** (-(--rank) / HALF_LIFE_TRACKS) : 0)), DOUBT.current);
  return { effect: features => ({ usual: usual.effect(features), moment: moment.effect(features), current: current.effect(features) }) };
}

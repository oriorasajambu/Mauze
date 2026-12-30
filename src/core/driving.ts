import type { MoveLeg, SolveEvent } from './events';

/*
 * How fast a mouse drives: simple rules in the spirit of a Micromouse contest, not a simulated robot. The speeds are the
 * worked example at https://micromouseonline.com/2019/06/29/time-taken-to-run-a-straight/ and the top speed that the
 * winner of the APEC 2026 contest listed. The two pauses are our own.
 */

/** The cells of a contest maze are squares of 18 cm. */
const CELL_METERS = 0.18;
/** The speed in every turn, and so at both ends of a straight. In meters per second, like the top speed */
const TURN_SPEED = 1.8;
const TOP_SPEED = 5;
/** Meters per second squared, for speeding up and for braking */
const ACCELERATION = 18;
/** The extra time in a cell the mouse has never been in, where it has to look before it can go on */
export const NEW_CELL_SECONDS = 0.3;
/** The extra time to stop and turn round on the spot */
export const TURN_ROUND_SECONDS = 0.3;

/** The time for a straight of `cells` cells: speeding up for the first half and braking for the second. */
export function straightSeconds(cells: number): number {
  const meters = cells * CELL_METERS;
  const speedReached = Math.sqrt(TURN_SPEED ** 2 + ACCELERATION * meters);
  if (speedReached <= TOP_SPEED) return (2 * (speedReached - TURN_SPEED)) / ACCELERATION;
  const metersSpentOnSpeed = (TOP_SPEED ** 2 - TURN_SPEED ** 2) / ACCELERATION;
  return (2 * (TOP_SPEED - TURN_SPEED)) / ACCELERATION + (meters - metersSpentOnSpeed) / TOP_SPEED;
}

/** In seconds. Null for what a mouse doesn't do */
export interface DriveTimes {
  /** Everything before the fast run, or the whole walk of a mouse that makes a single one */
  search: number | null;
  /** From start to exit on a way the mouse knows by then */
  run: number | null;
}

export interface TimedRun extends DriveTimes {
  /** The part of the times that belongs to each event of the run */
  eventSeconds: Float64Array;
}

interface Step {
  from: number;
  to: number;
  leg?: MoveLeg;
}

/**
 * How long a recorded run would take in a real maze. The mouse turns in the middle of a cell, and starts at the speed of
 * a turn.
 *
 * A\* and BFS jump between branches, so their search is no walk that could be timed. Only the way they found is.
 */
export function timeRun({ events, finalPath }: { events: readonly SolveEvent[]; finalPath: readonly number[] }): TimedRun {
  const eventSeconds = new Float64Array(events.length);
  const moveAt: number[] = [];
  const moves: Step[] = [];
  events.forEach((event, i) => {
    if (event.type !== 'move') return;
    moveAt.push(i);
    moves.push(event);
  });

  if (moves.length === 0) {
    if (finalPath.length === 0) return { search: null, run: null, eventSeconds };
    const steps = finalPath.slice(1).map((to, i): Step => ({ from: finalPath[i], to, leg: 'run' }));
    const run = sum(timeSteps(steps));
    eventSeconds[events.length - 1] = run;
    return { search: null, run, eventSeconds };
  }

  let search = 0;
  let run: number | null = null;
  timeSteps(moves).forEach((seconds, i) => {
    eventSeconds[moveAt[i]] = seconds;
    if (moves[i].leg === 'run') run = (run ?? 0) + seconds;
    else search += seconds;
  });
  return { search, run, eventSeconds };
}

/** The time of every step of a walk. The steps of a straight share its time equally. */
function timeSteps(steps: readonly Step[]): number[] {
  const seconds = new Array<number>(steps.length).fill(0);
  const visited = new Set(steps.slice(0, 1).map(({ from }) => from));
  let straightFrom = 0;

  steps.forEach(({ from, to, leg }, i) => {
    const before = steps[i - 1];
    const heading = to - from;
    const isTurningRound = before !== undefined && heading === before.from - before.to;
    // The fast run is a start of its own, so the clock doesn't see the mouse turn round for it.
    if (isTurningRound && !(leg === 'run' && before.leg !== 'run')) seconds[i] += TURN_ROUND_SECONDS;

    const isNew = !visited.has(to) && leg !== 'run';
    visited.add(to);
    if (isNew) seconds[i] += NEW_CELL_SECONDS;

    const next = steps[i + 1];
    if (next && !isNew && next.to - next.from === heading && next.leg === leg) return;
    const length = i + 1 - straightFrom;
    for (let on = straightFrom; on <= i; on++) seconds[on] += straightSeconds(length) / length;
    straightFrom = i + 1;
  });
  return seconds;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

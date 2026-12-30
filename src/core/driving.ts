import { contractOf } from './ai/contract';
import type { MoveLeg } from './events';
import type { SolverRunOutput } from './solvers/registry';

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

/** The time for that many cells at top speed. A straight gets longer by at least this much for each cell added to it. */
export function secondsAtTopSpeed(cells: number): number {
  return (cells * CELL_METERS) / TOP_SPEED;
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

/**
 * How a mouse takes a corner. A `square` one turns in the middle of a cell. A `diagonal` one turns in the middles of the
 * openings on both sides of it, so it drives a staircase of cells as one straight.
 */
export type CornerStyle = 'square' | 'diagonal';

/** Only the mouse of a model that scores lookouts cuts corners. */
export function cornerStyleOf(recorded: Pick<SolverRunOutput, 'modelMeta'>): CornerStyle {
  return contractOf(recorded)?.scores === 'lookout' ? 'diagonal' : 'square';
}

interface Step {
  from: number;
  to: number;
  leg?: MoveLeg;
  looks?: boolean;
}

/** A part of a walk without a turn or a stop in it */
interface Stretch {
  /** The step it belongs to */
  step: number;
  /** The same number for the same direction. Only stretches that are both diagonal, or both not, compare. */
  heading: number;
  isDiagonal: boolean;
  cells: number;
  /** Whether the mouse stops before it, so that it can't be the rest of a longer straight */
  isNewStart: boolean;
}

/**
 * How long a recorded run would take in a real maze. Every leg starts in the middle of a cell, at the speed of a turn.
 *
 * A\* and BFS jump between branches, so their search is no walk that could be timed. Only the way they found is.
 */
export function timeRun(
  recorded: Pick<SolverRunOutput, 'events' | 'finalPath' | 'modelMeta'>,
  corners: CornerStyle = cornerStyleOf(recorded),
): TimedRun {
  const { events, finalPath } = recorded;
  const timeSteps = corners === 'square' ? timeSquareSteps : timeDiagonalSteps;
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

/** The time of every step of a walk that turns in the middles of cells */
function timeSquareSteps(steps: readonly Step[]): number[] {
  const seconds = new Array<number>(steps.length).fill(0);
  const visited = new Set(steps.slice(0, 1).map(({ from }) => from));
  let hasStopped = false;
  const stretches = steps.map(({ from, to, leg }, step): Stretch => {
    const before = steps[step - 1];
    const heading = to - from;
    // The fast run is a start of its own, so the clock doesn't see the mouse turn round for it.
    if (heading === before?.from - before?.to && !startsRun(steps, step)) seconds[step] += TURN_ROUND_SECONDS;

    const isNewStart = hasStopped || leg !== before?.leg;
    hasStopped = !visited.has(to) && leg !== 'run';
    visited.add(to);
    if (hasStopped) seconds[step] += NEW_CELL_SECONDS;
    return { step, heading, isDiagonal: false, cells: 1, isNewStart };
  });
  return addStraights(stretches, seconds);
}

/**
 * The time of every step of a walk that turns in the middles of openings. A step ends in the opening into its cell, which
 * is also where the mouse stops to look. Only the last step before the fast run, and the last of all, go on to the middle.
 */
function timeDiagonalSteps(steps: readonly Step[]): number[] {
  const seconds = new Array<number>(steps.length).fill(0);
  const stretches: Stretch[] = [];
  steps.forEach(({ from, to, leg, looks }, step) => {
    const before = steps[step - 1];
    const heading = to - from;
    const straight = (cells: number, isNewStart = false): Stretch => {
      return { step, heading, isDiagonal: false, cells, isNewStart };
    };

    if (!before || startsRun(steps, step)) {
      stretches.push(straight(0.5, true));
    } else {
      const headingBefore = before.to - before.from;
      const isNewStart = before.looks === true || leg !== before.leg;
      if (heading === headingBefore) {
        stretches.push(straight(1, isNewStart));
      } else if (heading === -headingBefore) {
        seconds[step] += TURN_ROUND_SECONDS;
        stretches.push({ ...straight(0.5, isNewStart), heading: headingBefore }, straight(0.5));
      } else {
        const diagonal = { heading: heading + headingBefore, isDiagonal: true, cells: Math.SQRT1_2 };
        stretches.push({ ...straight(1, isNewStart), ...diagonal });
      }
    }
    if (looks) seconds[step] += NEW_CELL_SECONDS;
    if (step === steps.length - 1 || startsRun(steps, step + 1)) stretches.push(straight(0.5, looks));
  });
  return addStraights(stretches, seconds);
}

function startsRun(steps: readonly Step[], step: number): boolean {
  return steps[step].leg === 'run' && steps[step - 1]?.leg !== 'run';
}

/** Add the time of each straight to the steps it belongs to, in equal shares per meter. */
function addStraights(stretches: readonly Stretch[], seconds: number[]): number[] {
  let straightFrom = 0;
  let cells = 0;
  stretches.forEach((stretch, i) => {
    cells += stretch.cells;
    const next = stretches[i + 1];
    const goesOn =
      next && !next.isNewStart && next.heading === stretch.heading && next.isDiagonal === stretch.isDiagonal;
    if (goesOn) return;
    const straight = straightSeconds(cells);
    for (const part of stretches.slice(straightFrom, i + 1)) seconds[part.step] += (straight * part.cells) / cells;
    straightFrom = i + 1;
    cells = 0;
  });
  return seconds;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

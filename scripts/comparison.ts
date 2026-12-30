/** The parts of `npm run compare` that its worker processes share, and the statistics it reports. */
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { compileMauzeAiModel } from '../src/core/ai/inference';
import { chooseCloseFirst } from '../src/core/ai/lookoutChoice';
import { chooseByFloodFill } from '../src/core/ai/openingChoice';
import { parseSafetensors } from '../src/core/ai/safetensors';
import { DriveSearch } from '../src/core/driveSearch';
import { timeRun } from '../src/core/driving';
import type { MazeSizeKey } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { ROUTE_COUNTS, type RouteCount } from '../src/core/routes';
import { createHuntSolverPlugin } from '../src/core/solvers/huntSolver';
import { createRaceSolverPlugin } from '../src/core/solvers/raceSolver';
import type { MazeSolverPlugin, SolverRunInput, SolverRunOutput } from '../src/core/solvers/registry';
import { type AiTerminationReason, createSafetensorsSolverPlugin } from '../src/core/solvers/safetensorsSolver';

const RESAMPLES = 10_000;

/** A run of consecutive mazes for one worker: `<prefix>-<size>-<from>` up to, not including, `to`. */
export interface CompareJob {
  prefix: string;
  size: MazeSizeKey;
  routes: RouteCount;
  from: number;
  to: number;
}

export interface MazeOutcome {
  reason: AiTerminationReason;
  steps: number;
  /** Shortest route divided by the steps taken, or 0 when the maze was not solved */
  ratio: number;
  /** Only for a mouse that searches first and then runs */
  search?: SearchOutcome;
}

export interface SearchOutcome {
  /** Before the fast run */
  steps: Leg;
  /** The same in seconds, if the mouse cuts corners */
  seconds: Leg;
  /** Whether the fast run is the shortest one, or the quickest one for a mouse that goes by time */
  isBest: boolean;
}

export interface Leg {
  explored: number;
  walkedBack: number;
}

export interface CompareResult {
  job: CompareJob;
  /** One list per model, in the order of the mazes */
  outcomes: MazeOutcome[][];
}

/** Reads the `--routes` option. */
export function routeCount(value: string): RouteCount {
  const count = ROUTE_COUNTS.find((known) => String(known) === value);
  if (!count) throw new Error(`--routes must be one of: ${ROUTE_COUNTS.join(', ')}.`);
  return count;
}

/** Stands in for a file name: the mouse that a `mauze-ai-v4` model has to beat. It is not in the app. */
export const FLOOD_FILL = 'flood-fill';

/** The same for `mauze-ai-v5` */
export const CLOSE_FIRST = 'close-first';

export async function loadModel(path: string): Promise<MazeSolverPlugin> {
  if (path === FLOOD_FILL) {
    return createHuntSolverPlugin({
      id: FLOOD_FILL,
      name: 'Flood fill',
      shortName: 'Flood fill',
      category: 'classic',
      description: 'Explores as if every unseen wall were open.',
      chooseOpening: chooseByFloodFill,
    });
  }
  if (path === CLOSE_FIRST) {
    return createRaceSolverPlugin({
      id: CLOSE_FIRST,
      name: 'Close first',
      shortName: 'Close first',
      category: 'classic',
      description: 'Looks where it can be soonest.',
      chooseLookout: chooseCloseFirst,
    });
  }
  const parsed = parseSafetensors(await readFile(path), basename(path));
  return createSafetensorsSolverPlugin(compileMauzeAiModel(parsed), { solverId: path });
}

/** Whether a mouse goes by time, so that its fast run is the quickest one and not always the shortest */
export function racesTheClock({ events }: SolverRunOutput): boolean {
  return events.some((event) => event.type === 'move' && event.looks !== undefined);
}

export function toOutcome(run: SolverRunOutput, input: SolverRunInput): MazeOutcome {
  const { stepsTaken, optimalPathRatio, legSteps } = run.metrics;
  return {
    reason: run.modelMeta?.terminationReason as AiTerminationReason,
    steps: stepsTaken,
    ratio: optimalPathRatio,
    ...(legSteps ? { search: toSearchOutcome(run, input) } : {}),
  };
}

function toSearchOutcome(run: SolverRunOutput, { maze, start, exit, shortestPathLength }: SolverRunInput): SearchOutcome {
  const legSteps = run.metrics.legSteps!;
  const isRacer = racesTheClock(run);
  // Every mouse drives alike here, so that only what it sees and where it goes make a difference. One that sees nothing
  // but its own cell stops in every cell it has not been in.
  const events = run.events.map((event) =>
    !isRacer && event.type === 'move' && event.leg === 'explore' ? { ...event, looks: !event.backtrack } : event,
  );
  const { run: runSeconds, eventSeconds } = timeRun({ ...run, events }, 'diagonal');
  const seconds: Leg = { explored: 0, walkedBack: 0 };
  events.forEach((event, i) => {
    if (event.type !== 'move') return;
    if (event.leg === 'explore') seconds.explored += eventSeconds[i];
    if (event.leg === 'return') seconds.walkedBack += eventSeconds[i];
  });

  let isBest = legSteps.run === shortestPathLength;
  if (isRacer) {
    const drives = new DriveSearch(maze.walls, maze.width);
    drives.startFrom({ cell: start, side: null }, { cell: exit });
    isBest = Math.abs(drives.reachTarget() - runSeconds!) < 1e-6;
  }
  return { steps: { explored: legSteps.explore, walkedBack: legSteps.return }, seconds, isBest };
}

export const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

export interface Interval {
  mean: number;
  low: number;
  high: number;
}

/** `measure` on the mazes themselves, with its 95% bootstrap interval. It gets the numbers of the mazes to include. */
function bootstrap(count: number, measure: (mazes: Int32Array) => number): Interval {
  const rng = createRng('bootstrap');
  const mazes = Int32Array.from({ length: count }, (_, i) => i);
  const result = measure(mazes);
  const resampled = Float64Array.from({ length: RESAMPLES }, () => {
    for (let i = 0; i < count; i++) mazes[i] = rng.nextInt(count);
    return measure(mazes);
  });
  resampled.sort();
  return {
    mean: result,
    low: resampled[Math.floor(RESAMPLES * 0.025)],
    high: resampled[Math.ceil(RESAMPLES * 0.975) - 1],
  };
}

/**
 * The mean of `differences` with its 95% bootstrap interval. Give it one difference per maze, so that both
 * models are always resampled on the same mazes.
 */
export function bootstrapInterval(differences: readonly number[]): Interval {
  return bootstrap(differences.length, (mazes) => {
    let sum = 0;
    for (const maze of mazes) sum += differences[maze];
    return sum / mazes.length;
  });
}

/** How far the total of `values` is from that of `baseline`, as a share of it. Both list the same mazes. */
export function bootstrapChange(values: readonly number[], baseline: readonly number[]): Interval {
  return bootstrap(values.length, (mazes) => {
    let sum = 0;
    let baselineSum = 0;
    for (const maze of mazes) {
      sum += values[maze];
      baselineSum += baseline[maze];
    }
    return sum / baselineSum - 1;
  });
}

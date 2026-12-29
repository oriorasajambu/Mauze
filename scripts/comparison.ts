/** The parts of `npm run compare` that its worker processes share, and the statistics it reports. */
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { compileMauzeAiModel } from '../src/core/ai/inference';
import { chooseByFloodFill } from '../src/core/ai/openingChoice';
import { parseSafetensors } from '../src/core/ai/safetensors';
import type { MazeSizeKey } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { ROUTE_COUNTS, type RouteCount } from '../src/core/routes';
import { createHuntSolverPlugin } from '../src/core/solvers/huntSolver';
import type { MazeSolverPlugin, SolverRunOutput } from '../src/core/solvers/registry';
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
  /** For a mouse that searches first and then runs: the steps before the fast run, and whether that was the shortest */
  search?: { explored: number; walkedBack: number; isShortest: boolean };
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
  const parsed = parseSafetensors(await readFile(path), basename(path));
  return createSafetensorsSolverPlugin(compileMauzeAiModel(parsed), { solverId: path });
}

export function toOutcome({ metrics, modelMeta }: SolverRunOutput): MazeOutcome {
  const { stepsTaken, optimalPathRatio, legSteps, shortestPathLength } = metrics;
  return {
    reason: modelMeta?.terminationReason as AiTerminationReason,
    steps: stepsTaken,
    ratio: optimalPathRatio,
    ...(legSteps
      ? {
          search: {
            explored: legSteps.explore,
            walkedBack: legSteps.return,
            isShortest: legSteps.run === shortestPathLength,
          },
        }
      : {}),
  };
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

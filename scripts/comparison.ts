/** The parts of `npm run compare` that its worker processes share, and the statistics it reports. */
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { compileMauzeAiModel } from '../src/core/ai/inference';
import { parseSafetensors } from '../src/core/ai/safetensors';
import type { MazeSizeKey } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { ROUTE_COUNTS, type RouteCount } from '../src/core/routes';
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

export async function loadModel(path: string): Promise<MazeSolverPlugin> {
  const parsed = parseSafetensors(await readFile(path), basename(path));
  return createSafetensorsSolverPlugin(compileMauzeAiModel(parsed), { solverId: path });
}

export function toOutcome({ metrics, modelMeta }: SolverRunOutput): MazeOutcome {
  return {
    reason: modelMeta?.terminationReason as AiTerminationReason,
    steps: metrics.stepsTaken,
    ratio: metrics.optimalPathRatio,
  };
}

export const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * The mean of `differences` with its 95% bootstrap interval. Give it one difference per maze, so that both
 * models are always resampled on the same mazes.
 */
export function bootstrapInterval(differences: readonly number[]): { mean: number; low: number; high: number } {
  const rng = createRng('bootstrap');
  const count = differences.length;
  const means = new Float64Array(RESAMPLES);
  for (let r = 0; r < RESAMPLES; r++) {
    let sum = 0;
    for (let i = 0; i < count; i++) sum += differences[rng.nextInt(count)];
    means[r] = sum / count;
  }
  means.sort();
  return {
    mean: mean(differences),
    low: means[Math.floor(RESAMPLES * 0.025)],
    high: means[Math.ceil(RESAMPLES * 0.975) - 1],
  };
}

import { createRng } from '../core/rng';
import type { SolverRunInput, SolverRunOutput } from '../core/solvers/astar';
import { type ModelSource, createModelSolver } from '../core/solvers/modelSolver';

/** One run of a model on one maze, as plain data that can be sent to a worker */
export interface SolveJob {
  readonly modelSource: ModelSource;
  readonly input: Omit<SolverRunInput, 'rng'>;
  /** Functions can't be sent, so the worker makes the random numbers again from their seed. */
  readonly rngSeed: string;
}

export function createSolveJob(modelSource: ModelSource, { rng, ...input }: SolverRunInput): SolveJob {
  return { modelSource, input, rngSeed: rng.seed };
}

export function runSolveJob({ modelSource, input, rngSeed }: SolveJob): SolverRunOutput {
  return createModelSolver(modelSource).solve({ ...input, rng: createRng(rngSeed) });
}

import { generatorRegistry } from '../src/core/generators/registry';
import { type MazeSizePreset, pickFarthestDeadEndExit, pickRandomStart } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import type { SolverRunInput } from '../src/core/solvers/registry';

/** The maze the app shows for `#seed=<seed>`, ready to hand to a solver. */
export function buildSeededMaze(seed: string, { width, height }: MazeSizePreset): SolverRunInput {
  const rng = createRng(seed);
  const { maze } = generatorRegistry
    .get('recursive-dfs')
    .generate({ width, height, rng: rng.fork('generator') });
  const placement = rng.fork('placement');
  const start = pickRandomStart(maze, placement);
  const { exitIndex, shortestPathLength } = pickFarthestDeadEndExit(maze, start, placement);
  return { maze, start, exit: exitIndex, shortestPathLength, rng };
}

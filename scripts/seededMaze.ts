import { DEFAULT_GENERATOR_ID, generatorRegistry } from '../src/core/generators/registry';
import type { MazeSizePreset } from '../src/core/maze';
import { buildMaze } from '../src/core/mazeBuilder';
import { createRng } from '../src/core/rng';
import type { AddedRoutes, RouteCount } from '../src/core/routes';
import type { SolverRunInput } from '../src/core/solvers/registry';

/** The maze with one route that the app shows for `#seed=<seed>&gen=<generatorId>`, ready to hand to a solver. */
export function buildSeededMaze(seed: string, preset: MazeSizePreset, generatorId = DEFAULT_GENERATOR_ID): SolverRunInput {
  const { maze, start, exit, shortestPathLength, rng } = buildSeededRoutes(seed, preset, 1, generatorId);
  return { maze, start, exit, shortestPathLength, rng };
}

/** The maze that the app shows for `#seed=<seed>&gen=<generatorId>&routes=<count>`. */
export function buildSeededRoutes(
  seed: string,
  preset: MazeSizePreset,
  count: RouteCount,
  generatorId = DEFAULT_GENERATOR_ID,
): SolverRunInput & Pick<AddedRoutes, 'routeLengths' | 'opened'> {
  const rng = createRng(seed);
  const { maze, start, exit, routeLengths, opened } = buildMaze(rng, generatorRegistry.get(generatorId), preset, count);
  return { maze, start, exit, shortestPathLength: routeLengths[0], rng, routeLengths, opened };
}

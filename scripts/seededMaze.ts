import { generatorRegistry } from '../src/core/generators/registry';
import { type MazeSizePreset, pickFarthestDeadEndExit, pickRandomStart } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { type AddedRoutes, type RouteCount, addRoutes } from '../src/core/routes';
import type { SolverRunInput } from '../src/core/solvers/registry';

/** The maze with one route that the app shows for `#seed=<seed>`, ready to hand to a solver. */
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

/** The maze that the app shows for `#seed=<seed>&routes=<count>`. */
export function buildSeededRoutes(
  seed: string,
  preset: MazeSizePreset,
  count: RouteCount,
): SolverRunInput & Pick<AddedRoutes, 'routeLengths' | 'opened'> {
  const oneRoute = buildSeededMaze(seed, preset);
  if (count === 1) return { ...oneRoute, routeLengths: [oneRoute.shortestPathLength], opened: [] };

  const { maze, start: firstStart, rng } = oneRoute;
  const { start, exit, routeLengths, opened } = addRoutes(maze, firstStart, count, rng.fork('routes'));
  return { maze, start, exit, shortestPathLength: routeLengths[0], rng, routeLengths, opened };
}

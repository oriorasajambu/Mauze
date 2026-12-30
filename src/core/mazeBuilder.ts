import type { CarveEvent } from './events';
import type { MazeGeneratorPlugin } from './generators/registry';
import { type MazeGrid, type MazeSizePreset, pickFarthestDeadEndExit, pickRandomStart } from './maze';
import type { Rng } from './rng';
import { type AddedRoutes, type RouteCount, addRoutes } from './routes';

export interface BuiltMaze extends AddedRoutes {
  maze: MazeGrid;
  /** The recording of the maze being carved, without the walls in `opened` */
  carveEvents: CarveEvent[];
}

/** Far above need: a second maze was enough for each of the few that had no room for the routes. */
const MAX_MAZES = 50;

/**
 * The maze behind a link: carved by `generator`, with a start, an exit and `count` routes between them. `rng` has to be
 * new from `createRng(seed)`.
 *
 * Fewer than 1 in 10,000 Small mazes by Hunt-and-Kill have no room for the routes, wherever the mice start. Another one is
 * carved then, from the next random numbers, so a seed still always gives the same maze.
 */
export function buildMaze(
  rng: Rng,
  generator: MazeGeneratorPlugin,
  { width, height }: Pick<MazeSizePreset, 'width' | 'height'>,
  count: RouteCount,
): BuiltMaze {
  for (let attempt = 0; attempt < MAX_MAZES; attempt++) {
    const { maze, events: carveEvents } = generator.generate({ width, height, rng: rng.fork('generator') });
    const placementRng = rng.fork('placement');
    const start = pickRandomStart(maze, placementRng);
    if (count === 1) {
      const { exitIndex, shortestPathLength } = pickFarthestDeadEndExit(maze, start, placementRng);
      return { maze, carveEvents, start, exit: exitIndex, routeLengths: [shortestPathLength], opened: [] };
    }
    const routes = addRoutes(maze, start, count, rng.fork('routes'));
    if (routes) return { maze, carveEvents, ...routes };
  }
  throw new Error(`No ${width}x${height} maze by ${generator.name} has room for ${count} routes.`);
}

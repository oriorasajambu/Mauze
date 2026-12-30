import type { CarveEvent } from '../events';
import {
  ALL_WALLS,
  DIRECTIONS,
  type MazeGrid,
  carveBetween,
  createMazeGrid,
  directionBetween,
  neighborIndex,
} from '../maze';
import { type GenerationOutput, type GeneratorContext, type MazeGeneratorPlugin, pickOrigin } from './generator';

/**
 * Hunt-and-Kill maze generator.
 *
 * It walks at random over cells that are not in the maze yet, carving as it goes, until none is next to it (the kill).
 * Then it looks row by row from the top for the first cell left out that touches the maze, joins it to a random
 * neighbor there, and walks on from it (the hunt).
 */
export const huntAndKillGenerator: MazeGeneratorPlugin = {
  id: 'hunt-and-kill',
  name: 'Hunt-and-Kill',
  description: 'Walks at random until it is stuck, then hunts row by row for a place to go on. Makes shorter routes.',

  generate(ctx: GeneratorContext): GenerationOutput {
    const { width, height, rng } = ctx;
    const t0 = performance.now();

    const maze = createMazeGrid(width, height, ALL_WALLS);
    const total = width * height;
    const inMaze = new Uint8Array(total);
    const events: CarveEvent[] = [];
    let carvedEdges = 0;

    const carve = (from: number, to: number) => {
      carveBetween(maze, from, to);
      inMaze[to] = 1;
      carvedEdges++;
      events.push({ type: 'carve', from, to, dir: directionBetween(width, from, to)! });
    };

    const walkFrom = (cell: number) => {
      let next = neighborsWhere(maze, cell, inMaze, 0);
      while (next.length > 0) {
        const to = rng.pick(next);
        carve(cell, to);
        cell = to;
        next = neighborsWhere(maze, cell, inMaze, 0);
      }
    };

    let firstLeft = 0; // Every cell before it is in the maze, so no hunt has to look there again.
    /** The first cell left out that touches the maze, or -1 once the maze has them all. */
    const hunt = (): number => {
      while (firstLeft < total && inMaze[firstLeft] === 1) firstLeft++;
      for (let cell = firstLeft; cell < total; cell++) {
        if (inMaze[cell] === 0 && neighborsWhere(maze, cell, inMaze, 1).length > 0) return cell;
      }
      return -1;
    };

    const origin = pickOrigin(ctx);
    inMaze[origin] = 1;
    events.push({ type: 'visit', cell: origin });
    walkFrom(origin);

    for (let cell = hunt(); cell !== -1; cell = hunt()) {
      const from = rng.pick(neighborsWhere(maze, cell, inMaze, 1));
      events.push({ type: 'visit', cell: from }); // The carving cursor jumps there when the maze is animated.
      carve(from, cell);
      walkFrom(cell);
    }

    events.push({ type: 'complete', carvedEdges });

    return {
      generatorId: huntAndKillGenerator.id,
      generatorName: huntAndKillGenerator.name,
      maze,
      events,
      generationTimeMs: performance.now() - t0,
    };
  },
};

/** The neighbors of a cell, walls or not, that are in the maze already (`state` 1) or not yet (0) */
function neighborsWhere(maze: MazeGrid, cell: number, inMaze: Uint8Array, state: 0 | 1): number[] {
  const found: number[] = [];
  for (const dir of DIRECTIONS) {
    const neighbor = neighborIndex(maze, cell, dir);
    if (neighbor !== -1 && inMaze[neighbor] === state) found.push(neighbor);
  }
  return found;
}

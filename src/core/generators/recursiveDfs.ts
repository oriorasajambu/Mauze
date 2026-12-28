import type { CarveEvent } from '../events';
import {
  ALL_WALLS,
  DIRECTIONS,
  type DirectionBit,
  type MazeGrid,
  carveWall,
  createMazeGrid,
  neighborIndex,
  toCoords,
} from '../maze';
import type { Rng } from '../rng';

export interface GeneratorContext {
  width: number;
  height: number;
  rng: Rng;
  startIndex?: number;
}

export interface GenerationOutput {
  generatorId: string;
  generatorName: string;
  maze: MazeGrid;
  events: CarveEvent[];
  generationTimeMs: number;
}

export interface MazeGeneratorPlugin {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  generate(ctx: GeneratorContext): GenerationOutput;
}

interface UnvisitedCandidate {
  dir: DirectionBit;
  neighbor: number;
}

/**
 * Iterative Recursive Backtracking (DFS) maze generator.
 * Uses an explicit Int32Array stack so Massive (121x121+) mazes never overflow the JS call stack.
 */
export const recursiveDfsGenerator: MazeGeneratorPlugin = {
  id: 'recursive-dfs',
  name: 'Recursive Backtracking (DFS)',
  description: 'Carves long, winding corridors using randomized depth-first search with backtracking.',

  generate(ctx: GeneratorContext): GenerationOutput {
    const { width, height, rng } = ctx;
    const t0 = performance.now();

    const maze = createMazeGrid(width, height, ALL_WALLS);
    const total = width * height;
    const visited = new Uint8Array(total);
    const stack = new Int32Array(total);
    const events: CarveEvent[] = [];

    const origin =
      ctx.startIndex !== undefined && ctx.startIndex >= 0 && ctx.startIndex < total
        ? ctx.startIndex
        : rng.nextInt(total);

    let top = 0;
    visited[origin] = 1;
    stack[top++] = origin;
    events.push({ type: 'visit', cell: origin });

    let carvedEdges = 0;
    const candidates: UnvisitedCandidate[] = [];

    while (top > 0) {
      const current = stack[top - 1];
      candidates.length = 0;

      for (let d = 0; d < DIRECTIONS.length; d++) {
        const dir = DIRECTIONS[d];
        const nb = neighborIndex(maze, current, dir);
        if (nb !== -1 && visited[nb] === 0) {
          candidates.push({ dir, neighbor: nb });
        }
      }

      if (candidates.length > 0) {
        const chosen = candidates.length === 1 ? candidates[0] : rng.pick(candidates);
        const { x, y } = toCoords(width, current);
        carveWall(maze, x, y, chosen.dir);
        visited[chosen.neighbor] = 1;
        stack[top++] = chosen.neighbor;
        carvedEdges++;
        events.push({
          type: 'carve',
          from: current,
          to: chosen.neighbor,
          dir: chosen.dir,
        });
      } else {
        top--;
        if (top > 0) {
          events.push({
            type: 'backtrack',
            from: current,
            to: stack[top - 1],
          });
        }
      }
    }

    events.push({ type: 'complete', carvedEdges });
    const generationTimeMs = performance.now() - t0;

    return {
      generatorId: recursiveDfsGenerator.id,
      generatorName: recursiveDfsGenerator.name,
      maze,
      events,
      generationTimeMs,
    };
  },
};

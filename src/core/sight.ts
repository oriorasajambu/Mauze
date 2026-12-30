import { contractOf } from './ai/contract';
import type { MousePlace } from './driveSearch';
import { lookAhead } from './frontSensor';
import { ALL_WALLS, DIRECTIONS, type MazeGrid, hasWallByIndex } from './maze';
import type { SolverRunOutput } from './solvers/registry';

/**
 * How many cells across is the square that the mouse of a recorded run sees around itself. A model sees the window of
 * its contract, through walls. Every other solver reads only the walls of the cell it is in, so its view is 1.
 */
export function viewSizeOf(run: Pick<SolverRunOutput, 'modelMeta'>): number {
  return contractOf(run)?.windowSize ?? 1;
}

/** Whether the mouse of a recorded run also sees ahead, along straights and diagonals, up to the first wall */
export function seesAhead(run: Pick<SolverRunOutput, 'modelMeta'>): boolean {
  return contractOf(run)?.scores === 'lookout';
}

/** Add the wall bits of all four sides to `seen` for every cell in the square around `cell`. */
export function markView(seen: Uint8Array, { width, height }: MazeGrid, cell: number, viewSize: number): void {
  const radius = (viewSize - 1) / 2;
  const x = cell % width;
  const y = (cell - x) / width;
  const left = Math.max(0, x - radius);
  const right = Math.min(width - 1, x + radius);
  const bottom = Math.min(height - 1, y + radius);
  for (let row = Math.max(0, y - radius); row <= bottom; row++) {
    seen.fill(ALL_WALLS, row * width + left, row * width + right + 1);
  }
}

/** Add to `seen` the bit of every side that a mouse which sees ahead sees from its place, be it a wall or open. */
export function markViewAhead(seen: Uint8Array, maze: MazeGrid, place: MousePlace): void {
  lookAhead(maze.width, place, (cell, side) => {
    seen[cell] |= DIRECTIONS[side];
    return !hasWallByIndex(maze, cell, DIRECTIONS[side]);
  });
}

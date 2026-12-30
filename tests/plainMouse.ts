/** What a racing mouse sees and knows, worked out plainly and slowly, to check its quick maps against */
import { DriveSearch, type MousePlace } from '../src/core/driveSearch';
import type { SolveEvent } from '../src/core/events';
import { SIGHT_CELLS } from '../src/core/frontSensor';
import {
  DIRECTIONS,
  type MazeGrid,
  createMazeGrid,
  hasWallByIndex,
  neighborIndex,
  oppositeDir,
} from '../src/core/maze';
import type { SolverRunInput, SolverRunOutput } from '../src/core/solvers/registry';

type Move = Extract<SolveEvent, { type: 'move' }>;
export const movesOf = ({ events }: SolverRunOutput) =>
  events.filter((event): event is Move => event.type === 'move');
export const movesOn = (run: SolverRunOutput, leg: Move['leg']) => movesOf(run).filter((move) => move.leg === leg);

/** For a mouse that knows every wall. `tests/driveSearch.test.ts` checks this search against another one. */
export function quickestSeconds({ maze, start, exit }: SolverRunInput): number {
  const search = new DriveSearch(maze.walls, maze.width);
  search.startFrom({ cell: start, side: null }, { cell: exit });
  return search.reachTarget();
}

/** The walls a mouse sees on its way into `cell`. Each is named by the side it is seen from. */
export function plainView(maze: MazeGrid, { cell, side }: MousePlace): { from: number; d: number }[] {
  const seen = [0, 1, 2, 3].map((d) => ({ from: cell, d }));
  if (side === null) return seen;
  const [left, right] = [(side + 3) % 4, (side + 1) % 4];
  const ahead = new Array<number>(SIGHT_CELLS + 1).fill(side);
  const along = (corner: number) => Array.from({ length: 2 * SIGHT_CELLS }, (_, i) => (i % 2 === 0 ? corner : side));
  for (const line of [ahead, along(left), along(right)]) {
    let from = cell;
    for (const d of line) {
      seen.push({ from, d });
      if (hasWallByIndex(maze, from, DIRECTIONS[d])) break;
      from = neighborIndex(maze, from, DIRECTIONS[d]);
    }
  }
  return seen;
}

/** A mouse that stands at `start` and has looked around there. `goTo` takes it one cell further. */
export function createPlainMouse(maze: MazeGrid, start: number) {
  const mouse: MousePlace = { cell: start, side: null };
  /** Only the openings it has seen */
  const known = createMazeGrid(maze.width, maze.height);
  /** Only the walls it has seen, and those around the maze */
  const hopeful = createMazeGrid(maze.width, maze.height, 0);
  for (let cell = 0; cell < maze.walls.length; cell++) {
    for (const dir of DIRECTIONS) if (neighborIndex(maze, cell, dir) === -1) hopeful.walls[cell] |= dir;
  }
  const look = () => {
    for (const { from, d } of plainView(maze, mouse)) {
      const beyond = neighborIndex(maze, from, DIRECTIONS[d]);
      if (beyond === -1) continue;
      if (hasWallByIndex(maze, from, DIRECTIONS[d])) {
        hopeful.walls[from] |= DIRECTIONS[d];
        hopeful.walls[beyond] |= oppositeDir(DIRECTIONS[d]);
      } else {
        known.walls[from] &= ~DIRECTIONS[d];
        known.walls[beyond] &= ~oppositeDir(DIRECTIONS[d]);
      }
    }
  };
  look();
  return {
    mouse,
    known,
    hopeful,
    goTo(next: number) {
      mouse.side = DIRECTIONS.findIndex((dir) => neighborIndex(maze, mouse.cell, dir) === next);
      mouse.cell = next;
      look();
    },
  };
}

/** The same maze with walls all around `cell` */
export function wallIn({ width, height, walls }: MazeGrid, cell: number): MazeGrid {
  const maze = { width, height, walls: walls.slice() };
  for (const dir of DIRECTIONS) {
    maze.walls[cell] |= dir;
    const beyond = neighborIndex(maze, cell, dir);
    if (beyond !== -1) maze.walls[beyond] |= oppositeDir(dir);
  }
  return maze;
}

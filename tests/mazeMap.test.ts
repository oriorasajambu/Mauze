import { describe, expect, it } from 'vitest';
import { buildSeededMaze, buildSeededRoutes } from '../scripts/seededMaze';
import { MazeMap } from '../src/core/ai/mazeMap';
import { generatorRegistry } from '../src/core/generators/registry';
import {
  DIRECTIONS,
  E,
  MAZE_SIZE_PRESETS,
  type MazeGrid,
  N,
  S,
  W,
  canMove,
  carveWall,
  computeBfsDistances,
  createMazeGrid,
  directionBetween,
  getAccessibleNeighbors,
  neighborIndex,
} from '../src/core/maze';
import { type Rng, createRng } from '../src/core/rng';

/** Marks the cells joined to `from` by steps that `mayStep` allows, `from` included. */
function reachable(maze: MazeGrid, from: number, mayStep: (cell: number, next: number) => boolean): Uint8Array {
  const marks = new Uint8Array(maze.width * maze.height);
  marks[from] = 1;
  const found = [from];
  for (const cell of found) {
    for (const dir of DIRECTIONS) {
      const next = neighborIndex(maze, cell, dir);
      if (next === -1 || marks[next] || !mayStep(cell, next)) continue;
      marks[next] = 1;
      found.push(next);
    }
  }
  return marks;
}

/** The map rule written as plainly as possible. It starts from nothing every time. */
function allowedByTheRule(maze: MazeGrid, start: number, exit: number, known: Uint8Array, cell: number): number {
  const isOpen = (from: number, to: number) => canMove(maze, from, directionBetween(maze.width, from, to)!);

  // 1. The tree: every known cell the mouse could walk to through known cells.
  const tree = reachable(maze, start, (from, to) => known[to] === 1 && isOpen(from, to));
  // 3. The flood from the exit stays outside the tree and stops only at walls the mouse has seen.
  const flooded = reachable(maze, exit, (from, to) => {
    const wallSeen = (known[from] === 1 || known[to] === 1) && !isOpen(from, to);
    return !tree[to] && !wallSeen;
  });
  // 2 and 4. A door leads from the tree to an unknown cell, and stays open while the flood reaches that cell.
  const hasOpenDoor = (from: number) =>
    getAccessibleNeighbors(maze, from).some((to) => !known[to] && flooded[to]);

  let allowed = 0;
  for (const next of getAccessibleNeighbors(maze, cell)) {
    // 5. The part of the tree that lies this way. The mouse sees every cell next to it, so `next` is always in the tree.
    const thisWay = reachable(maze, next, (from, to) => to !== cell && tree[to] === 1 && isOpen(from, to));
    // 6. Once the exit is in the tree, only the way to it counts.
    const leadsToExit = tree[exit] ? thisWay[exit] === 1 : thisWay.some((isHere, from) => isHere && hasOpenDoor(from));
    if (leadsToExit) allowed |= directionBetween(maze.width, cell, next)!;
  }
  return allowed;
}

/** The cells of the window around `cell`. */
function windowCells({ width, height }: MazeGrid, cell: number, windowSize: number): number[] {
  const radius = (windowSize - 1) / 2;
  const [x, y] = [cell % width, Math.floor(cell / width)];
  const cells: number[] = [];
  for (let wy = y - radius; wy <= y + radius; wy++) {
    for (let wx = x - radius; wx <= x + radius; wx++) {
      if (wx >= 0 && wx < width && wy >= 0 && wy < height) cells.push(wy * width + wx);
    }
  }
  return cells;
}

/** How a test mouse picks its next cell. `allowed` is what the map allows, as wall bits added together. */
type Walk = (choices: { cell: number; next: number[]; allowed: number; visits: Uint16Array; rng: Rng }) => number;

const leastVisited = (cells: number[], visits: Uint16Array) => {
  const fewest = Math.min(...cells.map((cell) => visits[cell]));
  return cells.filter((cell) => visits[cell] === fewest);
};

describe.each(Object.values(MAZE_SIZE_PRESETS))('The map on $label mazes', ({ key, width, height }) => {
  const isAllowed = (allowed: number, cell: number, next: number) =>
    (allowed & directionBetween(width, cell, next)!) !== 0;

  const walks: Record<string, Walk> = {
    'exploring everything': ({ next, visits, rng }) => rng.pick(leastVisited(next, visits)),
    'wandering at random': ({ next, rng }) => rng.pick(next),
    'following the map': ({ cell, next, allowed, visits, rng }) =>
      rng.pick(leastVisited(next.filter((to) => isAllowed(allowed, cell, to)), visits)),
    'preferring ways the map rules out': ({ cell, next, allowed, visits, rng }) => {
      const ruledOut = next.filter((to) => !isAllowed(allowed, cell, to) && visits[to] < 2);
      return rng.pick(ruledOut.length > 0 ? ruledOut : leastVisited(next, visits));
    },
  };
  const mazes = { small: 8, medium: 2, big: 1, massive: 1 }[key];
  const maxSteps = { small: 400, medium: 800, big: 500, massive: 400 }[key];

  it.each(Object.keys(walks))('agrees with the plain rule and keeps the true way open when %s', (name) => {
    const problems: string[] = [];
    for (let i = 0; i < mazes; i++) {
      const { maze, start, exit } = buildSeededMaze(`map-${key}-${i}`, MAZE_SIZE_PRESETS[key]);
      const { parents: towardsExit } = computeBfsDistances(maze, exit);
      const rng = createRng(`${name}-${i}`);

      // The map gets a maze whose unseen cells hold rubbish, so it would fail if it read one too early.
      const shown = { width, height, walls: Uint8Array.from(maze.walls, () => rng.nextInt(16)) };
      const map = new MazeMap(shown, start, exit, 11);
      const known = new Uint8Array(width * height);
      const visits = new Uint16Array(width * height);

      let cell = start;
      for (let step = 0; step < maxSteps && cell !== exit; step++) {
        visits[cell]++;
        for (const seen of windowCells(maze, cell, 11)) {
          known[seen] = 1;
          shown.walls[seen] = maze.walls[seen];
        }
        map.look(cell);
        const allowed = map.allowedDirections(cell);

        const expected = allowedByTheRule(maze, start, exit, known, cell);
        if (allowed !== expected) problems.push(`maze ${i}, step ${step}: allows ${allowed}, not ${expected}`);
        // This also means that at least one way is always left.
        if (!isAllowed(allowed, cell, towardsExit[cell])) problems.push(`maze ${i}, step ${step}: true way closed`);

        cell = walks[name]({ cell, next: getAccessibleNeighbors(maze, cell), allowed, visits, rng });
      }
    }
    expect(problems).toEqual([]);
  }, 60_000);
});

const everyKind = generatorRegistry
  .list()
  .flatMap(({ id, name }) => ([2, 3, 4, 5] as const).map((count) => ({ generatorId: id, name, count })));

describe.each(everyKind)('The map on $name mazes with $count routes', ({ generatorId, count }) => {
  it.each(Object.values(MAZE_SIZE_PRESETS))('never closes the last way to the exit on $label', (preset) => {
    const mazes = { small: 60, medium: 15, big: 3, massive: 1 }[preset.key];
    const problems: string[] = [];
    for (let i = 0; i < mazes; i++) {
      const { maze, start, exit } = buildSeededRoutes(`map-routes-${preset.key}-${i}`, preset, count, generatorId);
      const isOpen = (from: number, to: number) => canMove(maze, from, directionBetween(maze.width, from, to)!);
      const rng = createRng(`walk-${i}`);
      const map = new MazeMap(maze, start, exit, 11);
      const known = new Uint8Array(maze.walls.length);
      const visits = new Uint16Array(maze.walls.length);

      let cell = start;
      for (let step = 0; step < 1500 && cell !== exit; step++) {
        visits[cell]++;
        for (const seen of windowCells(maze, cell, 11)) known[seen] = 1;
        map.look(cell);
        const next = getAccessibleNeighbors(maze, cell);
        const allowed = map.allowedDirections(cell);
        const allowedNext = next.filter((to) => (allowed & directionBetween(maze.width, cell, to)!) !== 0);

        // The real maze decides here, not what the mouse knows: the cells that lead to the exit without entering the tree.
        const tree = reachable(maze, start, (from, to) => known[to] === 1 && isOpen(from, to));
        const beyond = reachable(maze, exit, (from, to) => !tree[to] && isOpen(from, to));
        const leadsOn = (from: number) =>
          tree[exit] ? from === exit : getAccessibleNeighbors(maze, from).some((to) => !tree[to] && beyond[to] === 1);
        const isRealWay = (way: number) =>
          reachable(maze, way, (from, to) => to !== cell && tree[to] === 1 && isOpen(from, to)).some(
            (isHere, from) => isHere === 1 && leadsOn(from),
          );
        if (!allowedNext.some(isRealWay)) problems.push(`maze ${i}, step ${step}: no way left`);

        // It strays from the map at first, which is when a wrongly closed door would do harm.
        const strays = step < 3 * maze.width || allowedNext.length === 0;
        cell = rng.pick(leastVisited(strays ? next : allowedNext, visits));
      }
    }
    expect(problems).toEqual([]);
  }, 60_000);
});

/**
 * Reads a drawing with a letter for every cell, `-` and `|` for the openings, and a space for a wall. The mouse
 * starts at `s` and the exit is `x`.
 */
function draw(...rows: string[]): { maze: MazeGrid; cells: Record<string, number> } {
  const maze = createMazeGrid((rows[0].length + 1) / 2, (rows.length + 1) / 2);
  const cells: Record<string, number> = {};
  for (let y = 0; y < maze.height; y++) {
    for (let x = 0; x < maze.width; x++) {
      cells[rows[2 * y][2 * x]] = y * maze.width + x;
      if (rows[2 * y][2 * x + 1] === '-') carveWall(maze, x, y, E);
      if (rows[2 * y + 1]?.[2 * x] === '|') carveWall(maze, x, y, S);
    }
  }
  return { maze, cells };
}

describe('The map on hand-made mazes, seeing one cell in every direction', () => {
  /** What the map allows on the last cell of a route such as `sbs`. */
  function allowedAfter({ maze, cells }: ReturnType<typeof draw>, route: string): number {
    const map = new MazeMap(maze, cells.s, cells.x, 3);
    for (const name of route) map.look(cells[name]);
    return map.allowedDirections(cells[route.at(-1)!]);
  }

  it('rules out a dead end in view', () => {
    const maze = draw(
      'a-b-c-d-e',
      '  |     |',
      'f-s-g h-x',
      '    |    ',
      'i-j-k-l-m',
    );
    expect(allowedAfter(maze, 's')).toBe(N | E);
  });

  it('remembers a dead end that has left the window', () => {
    const maze = draw(
      'a-b-s-c-d-e',
      '          |',
      'f-g-h-i-j-x',
    );
    expect(allowedAfter(maze, 'sc')).toBe(E | W);
    expect(allowedAfter(maze, 'sbsc')).toBe(E); // it saw from b that a is a dead end
  });

  it('rules out a branch it has not seen the end of, once walls cut it off from the exit', () => {
    const cutOff = draw(
      'a b-c-d-e',
      '|   |   |',
      'f-g-s h x',
      '|     | |',
      'i j-k-l-m',
    );
    expect(allowedAfter(cutOff, 's')).toBe(N);

    // The same view, except that j opens to the west, so the way round to f is possible.
    const notCutOff = draw(
      'a b-c-d-e',
      '|   |   |',
      'f-g-s h x',
      '      | |',
      'i-j-k-l-m',
    );
    expect(allowedAfter(notCutOff, 's')).toBe(N | W);
  });

  it('allows only the way to the exit once it knows that way', () => {
    const maze = draw(
      'a-b-c-d-e',
      '    |    ',
      'f-g-s-h i',
      '      | |',
      'j-k-l-x-m',
    );
    expect(allowedAfter(maze, 's')).toBe(E);
    expect(allowedAfter(maze, 'sc')).toBe(S);
    expect(allowedAfter(maze, 'sh')).toBe(S);
  });

  it('does not take an exit behind a wall for one it can walk to', () => {
    const maze = draw(
      'a-b-c-d-e',
      '    |   |',
      'f-g-s h i',
      '      | |',
      'j-k-l-x-m',
    );
    expect(allowedAfter(maze, 's')).toBe(N | W);
  });
});

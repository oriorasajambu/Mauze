import { describe, expect, it } from 'vitest';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { DriveSearch, type MousePlace } from '../src/core/driveSearch';
import { NEW_CELL_SECONDS, TURN_ROUND_SECONDS, straightSeconds, timeRun } from '../src/core/driving';
import type { MoveLeg, SolveEvent } from '../src/core/events';
import {
  DIRECTIONS,
  E,
  MAZE_SIZE_PRESETS,
  type MazeGrid,
  N,
  S,
  W,
  carveWall,
  createMazeGrid,
  hasWall,
  neighborIndex,
  oppositeDir,
} from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { ROUTE_COUNTS } from '../src/core/routes';

const CORNER = Math.SQRT1_2;

type Step = [to: number, leg?: MoveLeg, looks?: boolean];

function walk(start: number, steps: Step[]): SolveEvent[] {
  let from = start;
  return steps.map(([to, leg, looks]) => {
    const event: SolveEvent = { type: 'move', from, to, backtrack: false };
    from = to;
    return { ...event, ...(leg ? { leg } : {}), ...(looks ? { looks } : {}) };
  });
}

/** Of a mouse that cuts corners, as the only fast run of a recording */
function runSeconds(start: number, cells: readonly number[]): number {
  return timeRun({ events: walk(start, cells.map((cell) => [cell, 'run'])), finalPath: [] }, 'diagonal').run ?? 0;
}

/**
 * The quickest drive worked out in another way: on a grid of half cells, where the middles of cells have two odd
 * coordinates and those of openings one. It goes on half a cell at a time and tries every point again that got quicker.
 */
function plainQuickestSeconds(maze: MazeGrid, start: number, exit: number): number {
  const middleOf = (cell: number) => [2 * (cell % maze.width) + 1, 2 * Math.floor(cell / maze.width) + 1];
  const isOpening = (x: number, y: number) =>
    x % 2 === 0
      ? !hasWall(maze, x / 2, (y - 1) / 2, W) && x > 0
      : !hasWall(maze, (x - 1) / 2, y / 2, N) && y > 0;
  const [exitX, exitY] = middleOf(exit);
  const [startX, startY] = middleOf(start);
  if (start === exit) return 0;

  let quickest = Infinity;
  const best = new Map<string, number>();
  const queue: { x: number; y: number; isInto: (dx: number, dy: number) => boolean; seconds: number }[] = [
    { x: startX, y: startY, isInto: (dx, dy) => dx === 0 || dy === 0, seconds: 0 },
  ];
  for (const { x, y, isInto, seconds } of queue) {
    for (const dx of [-1, 0, 1]) {
      for (const dy of [-1, 0, 1]) {
        if ((dx === 0 && dy === 0) || !isInto(dx, dy)) continue;
        for (let halves = 1; ; halves++) {
          const [atX, atY] = [x + halves * dx, y + halves * dy];
          const at = seconds + straightSeconds((halves / 2) * Math.hypot(dx, dy));
          if (atX % 2 === 1 && atY % 2 === 1) {
            if (atX === exitX && atY === exitY) quickest = Math.min(quickest, at);
            continue;
          }
          if (!isOpening(atX, atY)) break;
          // It has to go on to the other side of the opening.
          const [into, name] = atX % 2 === 0 ? [dx, `${atX} ${atY} ${dx}`] : [dy, `${atX} ${atY} ${dy}`];
          if (at >= (best.get(name) ?? Infinity) - 1e-12) continue;
          best.set(name, at);
          queue.push({ x: atX, y: atY, isInto: (ex, ey) => (atX % 2 === 0 ? ex : ey) === into, seconds: at });
        }
      }
    }
  }
  return quickest;
}

describe('The time of a walk that cuts corners', () => {
  const WIDTH = 10;

  it('takes a staircase as one straight, between two halves of a cell', () => {
    const cells = [1, 11, 12, 22];
    expect(runSeconds(0, cells)).toBeCloseTo(2 * straightSeconds(0.5) + straightSeconds(3 * CORNER), 10);
  });

  it('breaks a straight at the corners only', () => {
    expect(runSeconds(0, [1, 2, 3])).toBeCloseTo(straightSeconds(3), 10);
    // 2.5 cells east, along one corner, 1.5 cells south
    const corner = straightSeconds(2.5) + straightSeconds(CORNER) + straightSeconds(1.5);
    expect(runSeconds(0, [1, 2, 3, 13, 23])).toBeCloseTo(corner, 10);
    // A U-turn round one wall is two corners at right angles to each other.
    const back = straightSeconds(0.5) + 2 * straightSeconds(CORNER) + straightSeconds(0.5);
    expect(runSeconds(0, [1, 1 + WIDTH, WIDTH])).toBeCloseTo(back, 10);
  });

  it('stops only where the mouse looks, and turns round in the middle of a cell', () => {
    const events = walk(0, [
      [1, 'explore', true],
      [2, 'explore'],
      [3, 'explore', true],
      [2, 'return'],
      [1, 'return'],
      [0, 'return'],
      [1, 'run'],
    ]);
    const { search, run, eventSeconds } = timeRun({ events, finalPath: [] }, 'diagonal');
    const out = straightSeconds(0.5) + straightSeconds(2) + 2 * NEW_CELL_SECONDS;
    const back = straightSeconds(0.5) + TURN_ROUND_SECONDS + straightSeconds(3);
    expect(search).toBeCloseTo(out + back, 10);
    expect(run).toBeCloseTo(straightSeconds(1), 10);
    expect(eventSeconds.reduce((sum, seconds) => sum + seconds)).toBeCloseTo(search! + run!, 10);
  });
});

describe('The search for the quickest drive', () => {
  it.each(ROUTE_COUNTS)('finds what a plain search on half cells finds, with %i route(s)', (routes) => {
    for (let i = 0; i < 25; i++) {
      const { maze, start, exit } = buildSeededRoutes(`drive-${i}`, MAZE_SIZE_PRESETS.small, routes);
      const search = new DriveSearch(maze.walls, maze.width);
      search.startFrom({ cell: start, side: null }, { cell: exit });
      const seconds = search.reachTarget();
      const cells = search.cellsTo(search.target);

      expect(seconds).toBeCloseTo(plainQuickestSeconds(maze, start, exit), 9);
      expect(cells.at(-1)).toBe(exit);
      expect(runSeconds(start, cells)).toBeCloseTo(seconds, 9);
    }
  });

  it('finds the same in the open, where straights and diagonals cross everywhere', () => {
    const maze = createMazeGrid(7, 5);
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 7; x++) for (const dir of [E, S] as const) carveWall(maze, x, y, dir);
    }
    for (let exit = 0; exit < 35; exit++) {
      const search = new DriveSearch(maze.walls, maze.width);
      search.startFrom({ cell: 8, side: null }, { cell: exit });
      expect(search.reachTarget()).toBeCloseTo(plainQuickestSeconds(maze, 8, exit), 9);
    }
  });

  it('lets a mouse on the move go straight on at once, but turn round only in the next cell', () => {
    const maze = createMazeGrid(4, 2);
    for (const x of [0, 1, 2]) carveWall(maze, x, 0, E);
    const search = new DriveSearch(maze.walls, maze.width);
    const EAST = 1;

    search.startFrom({ cell: 1, side: EAST }, { cell: 3 });
    expect(search.reachTarget()).toBeCloseTo(straightSeconds(2.5), 10);
    expect(search.cellsTo(search.target)).toEqual([2, 3]);
    search.startFrom({ cell: 1, side: EAST }, { cell: 0 });
    expect(search.reachTarget()).toBeCloseTo(straightSeconds(0.5) + TURN_ROUND_SECONDS + straightSeconds(1), 10);
    expect(search.cellsTo(search.target)).toEqual([0]);
    search.startFrom({ cell: 1, side: EAST }, { cell: 1 });
    expect(search.reachTarget()).toBeCloseTo(straightSeconds(0.5), 10);
    expect(search.cellsTo(search.target)).toEqual([]);
  });

  it('gets the same with times to go by, also when there are more walls by then', () => {
    const rng = createRng('go-by');
    for (let i = 0; i < 40; i++) {
      const { maze, start, exit } = buildSeededRoutes(`drive-${i}`, MAZE_SIZE_PRESETS.small, 5);
      const search = new DriveSearch(maze.walls, maze.width);
      const atLeast = search.leastSecondsTo(exit);
      for (let walls = 0; walls < 4; walls++) {
        search.startFrom({ cell: start, side: null }, { cell: exit });
        const seconds = search.reachTarget();
        search.startFrom({ cell: start, side: null }, { cell: exit, atLeast });
        expect(search.reachTarget()).toBeCloseTo(seconds, 9);
        search.startFrom({ cell: start, side: null }, { cell: exit, atLeast, limit: seconds + 1e-6 });
        expect(search.reachTarget()).toBeCloseTo(seconds, 9);
        search.startFrom({ cell: start, side: null }, { cell: exit, atLeast, limit: seconds - 1e-6 });
        expect(search.reachTarget()).toBe(Infinity);

        const [cell, dir] = [rng.nextInt(maze.walls.length), rng.pick(DIRECTIONS)];
        const beyond = neighborIndex(maze, cell, dir);
        if (beyond === -1) continue;
        maze.walls[cell] |= dir;
        maze.walls[beyond] |= oppositeDir(dir);
      }
    }
  });

  it('knows whether another drive is just as quick', () => {
    const closed = (maze: MazeGrid, from: number, to: number) => {
      const walls = maze.walls.slice();
      const dir = DIRECTIONS.find((d) => neighborIndex(maze, from, d) === to)!;
      walls[from] |= dir;
      walls[to] |= oppositeDir(dir);
      return new DriveSearch(walls, maze.width);
    };
    const answers = new Set<boolean>();
    for (let i = 0; i < 40; i++) {
      const { maze, start, exit } = buildSeededRoutes(`drive-${i}`, MAZE_SIZE_PRESETS.small, 5);
      // With a few walls less there are more drives to choose from.
      const rng = createRng(`equal-${i}`);
      for (let walls = 0; walls < 40; walls++) carveWall(maze, rng.nextInt(14), rng.nextInt(14), rng.pick([E, S]));
      const mouse = { cell: start, side: null };
      const search = new DriveSearch(maze.walls, maze.width);
      search.startFrom(mouse, { cell: exit });
      const seconds = search.reachTarget();
      const drive = [start, ...search.cellsTo(search.target)];
      const isOnly = search.isOnlyQuickest();
      answers.add(isOnly);

      // Any other drive leaves this one somewhere. So it is the only one if it gets slower wherever it is closed.
      const slower = drive.slice(1).map((to, step) => {
        const around = closed(maze, drive[step], to);
        around.startFrom(mouse, { cell: exit });
        return around.reachTarget() > seconds + 1e-9;
      });
      expect(isOnly).toBe(!slower.includes(false));
      expect([start, ...search.cellsTo(search.target)]).toEqual(drive);
    }
    expect(answers.size).toBe(2);
  });

  it('says so if there is no way', () => {
    const search = new DriveSearch(createMazeGrid(3, 3).walls, 3);
    search.startFrom({ cell: 0, side: null }, { cell: 8 });
    expect(search.reachTarget()).toBe(Infinity);
  });
});

describe('The nearest marked places', () => {
  /** What `nearestMarked` stands in for */
  function plainNearest(search: DriveSearch, mouse: MousePlace, marks: Uint8Array, most: number) {
    const marked = marks.slice();
    const places: number[] = [];
    search.startFrom(mouse);
    for (let place = search.next(); place !== -1 && places.length < most; place = search.next()) {
      if (marked[place >> 2] === 0) continue;
      marked[place >> 2] = 0;
      places.push(place);
    }
    return places.map((place) => ({ place, seconds: search.seconds[place], cells: search.cellsTo(place) }));
  }

  it.each([
    ...ROUTE_COUNTS.map((routes) => ({ name: `a maze with ${routes} route(s)`, routes, openWalls: 0 })),
    // Without most of its walls a maze is full of drives that take exactly as long.
    { name: 'a maze with half its walls gone', routes: 1 as const, openWalls: 0.5 },
    { name: 'an empty hall', routes: 1 as const, openWalls: 1 },
  ])('are those the search comes to first, in $name', ({ routes, openWalls }) => {
    const rng = createRng(`nearest ${routes} ${openWalls}`);
    for (let i = 0; i < 20; i++) {
      const { maze } = buildSeededRoutes(`nearest-${i}`, MAZE_SIZE_PRESETS.small, routes);
      for (let cell = 0; cell < maze.walls.length; cell++) {
        for (const dir of [E, S] as const) {
          if (neighborIndex(maze, cell, dir) === -1 || rng.next() >= openWalls) continue;
          carveWall(maze, cell % maze.width, Math.floor(cell / maze.width), dir);
        }
      }
      const search = new DriveSearch(maze.walls, maze.width);
      for (let ask = 0; ask < 20; ask++) {
        const marks = Uint8Array.from(maze.walls, () => (rng.nextInt(12) === 0 ? 1 : 0));
        const cell = rng.nextInt(maze.walls.length);
        const waysIn = [0, 1, 2, 3].filter((d) => (maze.walls[cell] & (1 << (d ^ 2))) === 0);
        const mouse: MousePlace = { cell, side: ask % 5 === 0 ? null : rng.pick(waysIn) };
        const most = 1 + rng.nextInt(16);
        const expected = plainNearest(search, mouse, marks, most);
        const places = search.nearestMarked(mouse, marks, most);
        expect(places.map((place) => ({ place, seconds: search.seconds[place], cells: search.cellsTo(place) }))).toEqual(expected);
      }
    }
  });
});

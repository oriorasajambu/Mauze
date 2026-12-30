import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { buildSeededMaze, buildSeededRoutes } from '../scripts/seededMaze';
import {
  MAZE_SIZE_PRESETS,
  type MazeGrid,
  type MazeSizeKey,
  carveBetween,
  computeBfsDistances,
  createMazeGrid,
  directionBetween,
  getAccessibleNeighbors,
  hasWallByIndex,
  openPassageCount,
} from '../src/core/maze';
import { recursiveDfsGenerator } from '../src/core/generators/recursiveDfs';
import { generatorRegistry } from '../src/core/generators/registry';
import {
  MAX_ROUTE_SPREAD,
  MIN_ROUTE_GAP,
  MIN_ROUTE_GAP_OF_MANY,
  ROUTE_COUNTS,
  findRoutes,
  routeTaken,
  withOpenings,
} from '../src/core/routes';
import { createRng } from '../src/core/rng';
import { solverRegistry } from '../src/core/solvers/registry';
import { Runner } from '../src/engine/runner';

/** The length of every way from `start` to `exit` that visits no cell twice, found by trying them all. */
function everyRouteLength(maze: MazeGrid, start: number, exit: number): number[] {
  const lengths: number[] = [];
  const isOnRoute = new Uint8Array(maze.walls.length);
  const walk = (cell: number, steps: number) => {
    if (cell === exit) {
      lengths.push(steps);
      return;
    }
    isOnRoute[cell] = 1;
    for (const next of getAccessibleNeighbors(maze, cell)) {
      if (!isOnRoute[next]) walk(next, steps + 1);
    }
    isOnRoute[cell] = 0;
  };
  walk(start, 0);
  return lengths.sort((a, b) => a - b);
}

const SEEDS: Record<MazeSizeKey, number> = { small: 200, medium: 60, big: 15, massive: 4 };
const everySize = Object.values(MAZE_SIZE_PRESETS);
const seedsOf = (size: MazeSizeKey) => Array.from({ length: SEEDS[size] }, (_, i) => `routes-${size}-${i}`);

describe('Mazes with one route', () => {
  // Recorded before mazes could have more. Every link shared until then depends on these.
  it.each<[MazeSizeKey, number, number, number, string]>([
    ['small', 17, 192, 55, '8ec3d2f6a1790b7f'],
    ['medium', 57, 855, 302, 'b226bd0854e00420'],
    ['big', 2438, 1145, 1197, '6fc794c2d472a2c1'],
    ['massive', 8155, 13156, 3421, '7ef32a08eb5e65d4'],
  ])('are the same as ever on %s', (size, start, exit, length, wallsHash) => {
    const built = buildSeededMaze(`one-route-${size}`, MAZE_SIZE_PRESETS[size]);
    const hash = createHash('sha256').update(built.maze.walls).digest('hex').slice(0, 16);
    expect([built.start, built.exit, built.shortestPathLength, hash]).toEqual([start, exit, length, wallsHash]);
  });
});

const everyKind = generatorRegistry
  .list()
  .flatMap(({ id, name }) => ([2, 3, 4, 5] as const).map((count) => ({ generatorId: id, name, count })));

describe.each(everyKind)('$name mazes with $count routes', ({ generatorId, count }) => {
  const minGap = count > 3 ? MIN_ROUTE_GAP_OF_MANY : MIN_ROUTE_GAP;

  // Trying every way takes too long on the larger mazes.
  it.each([MAZE_SIZE_PRESETS.small, MAZE_SIZE_PRESETS.medium])(
    'have exactly that many ways to the exit, of the lengths reported, on $label',
    (preset) => {
      for (const seed of seedsOf(preset.key)) {
        const { maze, start, exit, routeLengths } = buildSeededRoutes(seed, preset, count, generatorId);
        expect(routeLengths).toHaveLength(count);
        expect(everyRouteLength(maze, start, exit), seed).toEqual(routeLengths);
      }
    },
    60_000,
  );

  it.each(everySize)('have routes that differ enough, and report the shortest one, on $label', (preset) => {
    for (const seed of seedsOf(preset.key)) {
      const { maze, start, exit, routeLengths } = buildSeededRoutes(seed, preset, count, generatorId);
      expect(computeBfsDistances(maze, start).distances[exit], seed).toBe(routeLengths[0]);
      for (let i = 1; i < count; i++) {
        expect(routeLengths[i], seed).toBeGreaterThanOrEqual(routeLengths[i - 1] * minGap);
      }
      expect(routeLengths[count - 1], seed).toBeLessThanOrEqual(routeLengths[0] * MAX_ROUTE_SPREAD);
      expect(openPassageCount(maze, exit), seed).toBe(2);
    }
  });

  it.each(everySize)('are the maze with one route, less a wall for each route added, on $label', (preset) => {
    for (const seed of seedsOf(preset.key)) {
      const { maze, opened } = buildSeededRoutes(seed, preset, count, generatorId);
      const { maze: rebuilt } = buildSeededMaze(seed, preset, generatorId);
      expect(opened).toHaveLength(count - 1);
      for (const [from, to] of opened) {
        expect(rebuilt.walls[from] & directionBetween(preset.width, from, to)!, seed).not.toBe(0);
        carveBetween(rebuilt, from, to);
      }
      expect(rebuilt.walls, seed).toEqual(maze.walls);
    }
  });

  it.each(everySize)('come out the same every time on $label', (preset) => {
    const pick = ({ maze, start, exit, opened }: ReturnType<typeof buildSeededRoutes>) => [
      maze.walls,
      start,
      exit,
      opened,
    ];
    for (const seed of seedsOf(preset.key).slice(0, 10)) {
      expect(pick(buildSeededRoutes(seed, preset, count, generatorId))).toEqual(pick(buildSeededRoutes(seed, preset, count, generatorId)));
    }
  });
});

describe('Finding the routes to draw', () => {
  const everyCase = Object.values(MAZE_SIZE_PRESETS).flatMap((preset) =>
    ROUTE_COUNTS.map((count) => ({ preset, label: preset.label, count })),
  );

  it.each(everyCase)('finds every route of $label mazes with $count', ({ preset, count }) => {
    for (let i = 0; i < (preset.width > 100 ? 5 : 40); i++) {
      const { maze, start, exit, routeLengths } = buildSeededRoutes(`draw-${preset.key}-${i}`, preset, count);
      const wallsBefore = maze.walls.slice();
      const routes = findRoutes(maze, start, exit, routeLengths);
      expect(routes.map((route) => route.length - 1)).toEqual(routeLengths);
      for (const route of routes) {
        expect([route[0], route[route.length - 1]]).toEqual([start, exit]);
        expect(new Set(route).size).toBe(route.length);
        // All steps in one check, because thousands of them take longer than finding the routes
        const steps = route.slice(1).map((to, step) => ({ from: route[step], to }));
        const blocked = steps.filter(({ from, to }) => {
          const dir = directionBetween(maze.width, from, to);
          return dir === null || hasWallByIndex(maze, from, dir);
        });
        expect(blocked).toEqual([]);
      }
      expect(maze.walls).toEqual(wallsBefore);
    }
  });

  it('settles for the fastest route in a maze made by hand that has others', () => {
    const maze = createMazeGrid(30, 30);
    maze.walls.fill(0); // No walls at all, so countless routes
    for (const routeLengths of [[58], [58, 70], [58, 70, 82]]) {
      const routes = findRoutes(maze, 0, 899, routeLengths);
      expect(routes.map((route) => route.length - 1)).toEqual([58]);
    }
  });
});

it('tells which route a path is by its length', () => {
  const pathOf = (steps: number) => Array.from({ length: steps + 1 }, (_, i) => i);
  expect([40, 48, 59].map((steps) => routeTaken(pathOf(steps), [40, 48, 59]))).toEqual([1, 2, 3]);
  expect(routeTaken(pathOf(41), [40, 48, 59])).toBeNull();
  expect(routeTaken([], [40])).toBeNull(); // a mouse that never arrived
});

it('plays the openings as the last steps of the carving, and ends on the finished maze', () => {
  const preset = MAZE_SIZE_PRESETS.small;
  const { maze, start, exit, routeLengths, opened, rng } = buildSeededRoutes('carving', preset, 3);
  const { events } = recursiveDfsGenerator.generate({ ...preset, rng: createRng('carving').fork('generator') });
  const carveEvents = withOpenings(events, preset.width, opened);
  expect(carveEvents.slice(0, events.length - 1)).toEqual(events.slice(0, -1));
  expect(carveEvents.slice(events.length - 1, -1).map((event) => 'from' in event && [event.from, event.to])).toEqual(opened);
  expect(carveEvents.at(-1)).toEqual({ type: 'complete', carvedEdges: preset.width * preset.height - 1 + 2 });

  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const runner = new Runner();
  const solverA = solverRegistry.get('bfs').solve({ maze, start, exit, shortestPathLength: routeLengths[0], rng });
  runner.loadSession(
    {
      finalMaze: maze,
      carveEvents,
      startIndex: start,
      exitIndex: exit,
      shortestPathLength: routeLengths[0],
      distancesFromStart: computeBfsDistances(maze, start).distances,
      solverA,
      solverB: null,
    },
    { animateCarve: true },
  );
  while (runner.getSnapshot().phase === 'carving') runner.stepForward();
  expect(runner.getSnapshot().workingMaze.walls).toEqual(maze.walls);
  vi.unstubAllGlobals();
});

it('keeps the start, the exit and the first opening between two routes and three', () => {
  for (const preset of everySize) {
    for (const seed of seedsOf(preset.key)) {
      const two = buildSeededRoutes(seed, preset, 2);
      const three = buildSeededRoutes(seed, preset, 3);
      expect([three.start, three.exit, three.opened[0]], seed).toEqual([two.start, two.exit, two.opened[0]]);
      expect(three.routeLengths, seed).toEqual(expect.arrayContaining(two.routeLengths));
    }
  }
});

it('keeps the start, the exit and every opening but the last between four routes and five', () => {
  for (const preset of everySize) {
    for (const seed of seedsOf(preset.key)) {
      const four = buildSeededRoutes(seed, preset, 4);
      const five = buildSeededRoutes(seed, preset, 5);
      expect([five.start, five.exit, five.opened.slice(0, 3)], seed).toEqual([four.start, four.exit, four.opened]);
      expect(five.routeLengths, seed).toEqual(expect.arrayContaining(four.routeLengths));
    }
  }
});

it('builds four and five routes on top of the maze with three wherever they fit', () => {
  const preset = MAZE_SIZE_PRESETS.medium;
  const keepsMaze = seedsOf('medium').filter((seed) => {
    const { opened } = buildSeededRoutes(seed, preset, 3);
    return buildSeededRoutes(seed, preset, 5).opened.slice(0, 2).join() === opened.join();
  });
  expect(keepsMaze.length).toBeGreaterThan(SEEDS.medium * 0.9);
});

// Recorded once this shipped. A shared link with 2 or 3 routes depends on it.
it.each<[MazeSizeKey, number, number, number[]]>([
  ['small', 205, 165, [52, 60, 78]],
  ['medium', 21, 416, [133, 167, 199]],
  ['big', 2549, 2398, [649, 763, 913]],
  ['massive', 9946, 13738, [1018, 1188, 1426]],
])('builds the recorded three routes on %s', (size, start, exit, routeLengths) => {
  const built = buildSeededRoutes(`three-routes-${size}`, MAZE_SIZE_PRESETS[size], 3);
  expect([built.start, built.exit, built.routeLengths]).toEqual([start, exit, routeLengths]);
});

// The same for links with 4 or 5 routes
it.each<[MazeSizeKey, number, number, number[]]>([
  ['small', 15, 84, [21, 25, 27, 29, 31]],
  ['medium', 918, 264, [126, 134, 158, 176, 186]],
  ['big', 1312, 1992, [102, 114, 132, 142, 152]],
  ['massive', 1728, 13469, [1437, 1553, 1713, 2047, 2155]],
])('builds the recorded five routes on %s', (size, start, exit, routeLengths) => {
  const built = buildSeededRoutes(`five-routes-${size}`, MAZE_SIZE_PRESETS[size], 5);
  expect([built.start, built.exit, built.routeLengths]).toEqual([start, exit, routeLengths]);
});

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildSeededMaze, buildSeededRoutes } from '../scripts/seededMaze';
import {
  MAZE_SIZE_PRESETS,
  type MazeGrid,
  type MazeSizeKey,
  carveBetween,
  computeBfsDistances,
  directionBetween,
  getAccessibleNeighbors,
  openPassageCount,
} from '../src/core/maze';
import { MAX_ROUTE_SPREAD, MIN_ROUTE_GAP } from '../src/core/routes';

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

describe.each([2, 3] as const)('Mazes with %i routes', (count) => {
  // Trying every way takes too long on the larger mazes.
  it.each([MAZE_SIZE_PRESETS.small, MAZE_SIZE_PRESETS.medium])(
    'have exactly that many ways to the exit, of the lengths reported, on $label',
    (preset) => {
      for (const seed of seedsOf(preset.key)) {
        const { maze, start, exit, routeLengths } = buildSeededRoutes(seed, preset, count);
        expect(routeLengths).toHaveLength(count);
        expect(everyRouteLength(maze, start, exit), seed).toEqual(routeLengths);
      }
    },
    60_000,
  );

  it.each(everySize)('have routes that differ enough, and report the shortest one, on $label', (preset) => {
    for (const seed of seedsOf(preset.key)) {
      const { maze, start, exit, routeLengths } = buildSeededRoutes(seed, preset, count);
      expect(computeBfsDistances(maze, start).distances[exit], seed).toBe(routeLengths[0]);
      for (let i = 1; i < count; i++) {
        expect(routeLengths[i], seed).toBeGreaterThanOrEqual(routeLengths[i - 1] * MIN_ROUTE_GAP);
      }
      expect(routeLengths[count - 1], seed).toBeLessThanOrEqual(routeLengths[0] * MAX_ROUTE_SPREAD);
      expect(openPassageCount(maze, exit), seed).toBe(2);
    }
  });

  it.each(everySize)('are the maze with one route, less a wall for each route added, on $label', (preset) => {
    for (const seed of seedsOf(preset.key)) {
      const { maze, opened } = buildSeededRoutes(seed, preset, count);
      const { maze: rebuilt } = buildSeededMaze(seed, preset);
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
      expect(pick(buildSeededRoutes(seed, preset, count))).toEqual(pick(buildSeededRoutes(seed, preset, count)));
    }
  });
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

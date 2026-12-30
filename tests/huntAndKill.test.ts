import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadModel, toOutcome } from '../scripts/comparison';
import { buildSeededMaze, buildSeededRoutes } from '../scripts/seededMaze';
import { huntAndKillGenerator } from '../src/core/generators/huntAndKill';
import { DEFAULT_GENERATOR_ID, generatorRegistry } from '../src/core/generators/registry';
import {
  DIRECTIONS,
  MAZE_SIZE_PRESETS,
  type MazeGrid,
  type MazeSizeKey,
  carveBetween,
  computeBfsDistances,
  createMazeGrid,
  neighborIndex,
} from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { ROUTE_COUNTS } from '../src/core/routes';
import { BUILT_IN_MODELS } from '../src/core/solvers/builtInSolver';

const HUNT_AND_KILL = huntAndKillGenerator.id;
const everySize = Object.values(MAZE_SIZE_PRESETS);

const neighborsOf = (maze: MazeGrid, cell: number) =>
  DIRECTIONS.map((dir) => neighborIndex(maze, cell, dir)).filter((neighbor) => neighbor !== -1);

describe('Hunt-and-Kill', () => {
  it.each(everySize)('walks until it is stuck, then hunts row by row, and leaves no cell out on $label', ({ width, height }) => {
    for (let i = 0; i < 3; i++) {
      const { maze, events } = huntAndKillGenerator.generate({ width, height, rng: createRng(`hunt-and-kill-${i}`) });
      const replayed = createMazeGrid(width, height);
      const inMaze = new Uint8Array(width * height);
      const hasNeighbor = (cell: number, state: 0 | 1) => neighborsOf(maze, cell).some((neighbor) => inMaze[neighbor] === state);
      const problems: string[] = [];
      let at = -1;
      let isHunting = false;

      for (const event of events.slice(0, -1)) {
        if (event.type === 'visit') {
          isHunting = at !== -1;
          if (isHunting && hasNeighbor(at, 0)) problems.push(`left ${at} with a way on`);
          if (!isHunting) inMaze[event.cell] = 1; // The first cell of all
          at = event.cell;
        } else if (event.type === 'carve') {
          const { from, to } = event;
          if (from !== at || inMaze[from] === 0 || inMaze[to] === 1) problems.push(`carved from ${from} to ${to}`);
          if (isHunting && to !== inMaze.findIndex((isIn, cell) => !isIn && hasNeighbor(cell, 1))) problems.push(`${to} is not next`);
          carveBetween(replayed, from, to);
          inMaze[to] = 1;
          at = to;
          isHunting = false;
        }
      }
      expect(problems).toEqual([]);
      expect(events.at(-1)).toEqual({ type: 'complete', carvedEdges: width * height - 1 });
      expect(inMaze).not.toContain(0);
      expect(replayed.walls).toEqual(maze.walls);
    }
  });

  it('starts where it is asked to', () => {
    const { events } = huntAndKillGenerator.generate({ width: 5, height: 5, rng: createRng('corner'), startIndex: 24 });
    expect(events[0]).toEqual({ type: 'visit', cell: 24 });
  });

  it('is a choice of its own, and the default stays', () => {
    expect(generatorRegistry.list().map(({ id }) => id)).toEqual(['recursive-dfs', 'hunt-and-kill']);
    expect(generatorRegistry.resolveId('Hunt-and-Kill')).toBe(HUNT_AND_KILL);
    expect(DEFAULT_GENERATOR_ID).toBe('recursive-dfs');
    for (const id of [undefined, '', 'dfs', 'unknown']) expect(generatorRegistry.resolveId(id)).toBe('recursive-dfs');
  });

  it('makes much shorter routes than Recursive Backtracking', () => {
    const lengths = [HUNT_AND_KILL, DEFAULT_GENERATOR_ID].map((generator) =>
      Array.from({ length: 30 }, (_, i) => buildSeededMaze(`length-${i}`, MAZE_SIZE_PRESETS.big, generator).shortestPathLength)
        .reduce((sum, length) => sum + length),
    );
    expect(lengths[0]).toBeLessThan(lengths[1] * 0.5);
  });
});

// Recorded once this shipped. Every link shared with `gen=hunt-and-kill` depends on these.
it.each<[MazeSizeKey, 1 | 3 | 5, unknown[]]>([
  ['small', 1, [73, 199, [62], '739b5ebbba46ae7d']],
  ['small', 3, [73, 224, [51, 61, 71], '60032c20324b0666']],
  ['small', 5, [155, 164, [65, 71, 79, 85, 91], '28abf718906bde96']],
  ['medium', 1, [405, 928, [181], '1f7853053890d1a2']],
  ['medium', 3, [405, 789, [66, 84, 98], 'bc6d770227daefba']],
  ['medium', 5, [405, 789, [66, 70, 84, 92, 98], 'ac0fa24b0325c504']],
  ['big', 1, [1287, 2494, [367], 'a8c4db472946b819']],
  ['big', 3, [1287, 3319, [226, 262, 322], '1a2bccd8736572de']],
  ['big', 5, [1287, 3319, [226, 246, 262, 298, 322], 'fd81917113c3e9bc']],
  ['massive', 1, [983, 11107, [542], 'a94887b9fac41894']],
  ['massive', 3, [983, 14569, [466, 540, 622], '5449c1b4a35c92ae']],
  ['massive', 5, [983, 14569, [466, 508, 540, 578, 622], '66adeccedcc75ae0']],
])('builds the recorded maze on %s with %i routes', (size, count, expected) => {
  const { maze, start, exit, routeLengths } = buildSeededRoutes(`recorded-${size}`, MAZE_SIZE_PRESETS[size], count, HUNT_AND_KILL);
  const wallsHash = createHash('sha256').update(maze.walls).digest('hex').slice(0, 16);
  expect([start, exit, routeLengths, wallsHash]).toEqual(expected);
});

describe('A maze without room for the routes', () => {
  it.each([
    ['labfail-small-8453', 3],
    ['labfail-small-10934', 5],
  ] as const)('is carved again, the same way every time: %s with %i routes', (seed, count) => {
    const preset = MAZE_SIZE_PRESETS.small;
    const { maze, start, exit, routeLengths, opened } = buildSeededRoutes(seed, preset, count, HUNT_AND_KILL);
    expect(routeLengths).toHaveLength(count);
    expect(computeBfsDistances(maze, start).distances[exit]).toBe(routeLengths[0]);
    expect(buildSeededRoutes(seed, preset, count, HUNT_AND_KILL)).toMatchObject({ maze, start, exit, routeLengths, opened });

    // With one route the first maze is fine, so the second one differs from it by more than the openings.
    const { maze: first } = buildSeededMaze(seed, preset, HUNT_AND_KILL);
    for (const [from, to] of opened) carveBetween(first, from, to);
    expect(first.walls).not.toEqual(maze.walls);
  });
});

describe('The mice on Hunt-and-Kill mazes', () => {
  it.each(BUILT_IN_MODELS.slice(2))('$name solves them all, and a fast run is the best there is', async ({ filename }) => {
    const mouse = await loadModel(`public/models/${filename}`);
    for (const routes of ROUTE_COUNTS) {
      for (let i = 0; i < 10; i++) {
        const input = buildSeededRoutes(`hunt-and-kill-${i}`, MAZE_SIZE_PRESETS.medium, routes, HUNT_AND_KILL);
        const { reason, search } = toOutcome(mouse.solve(input), input);
        expect(reason).toBe('solved');
        expect(search?.isBest ?? true).toBe(true);
      }
    }
  }, 20_000);
});

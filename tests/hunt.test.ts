import { describe, expect, it } from 'vitest';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { ExploreMap, type Opening } from '../src/core/ai/exploreMap';
import { HopefulDistances, UNREACHABLE } from '../src/core/ai/hopefulDistances';
import { type OpeningChooser, chooseByFloodFill } from '../src/core/ai/openingChoice';
import type { SolveEvent } from '../src/core/events';
import {
  ALL_WALLS,
  DIRECTIONS,
  E,
  MAZE_SIZE_PRESETS,
  type MazeGrid,
  type MazeSizeKey,
  N,
  S,
  carveWall,
  computeBfsDistances,
  createMazeGrid,
  getAccessibleNeighbors,
  neighborIndex,
  oppositeDir,
} from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { ROUTE_COUNTS } from '../src/core/routes';
import type { SolverRunInput, SolverRunOutput } from '../src/core/solvers/registry';
import { createHuntSolverPlugin } from '../src/core/solvers/huntSolver';

function createHunter(chooseOpening: OpeningChooser) {
  return createHuntSolverPlugin({
    id: 'hunter',
    name: 'Hunter',
    shortName: 'Hunter',
    category: 'classic',
    description: 'For tests',
    chooseOpening,
  });
}

/** Any choice must lead to the same proof, so this one is as poor as it gets. */
function createRandomChooser(seed: string): OpeningChooser {
  const rng = createRng(seed);
  return (openings) => ({ opening: rng.pick(openings) });
}

type Move = Extract<SolveEvent, { type: 'move' }>;
const movesOf = ({ events }: SolverRunOutput) => events.filter((event): event is Move => event.type === 'move');
const movesOn = (run: SolverRunOutput, leg: Move['leg']) => movesOf(run).filter((move) => move.leg === leg);

const MAZES_PER_SIZE: Record<MazeSizeKey, number> = { small: 40, medium: 15, big: 3, massive: 1 };
const everyCase = (Object.keys(MAZES_PER_SIZE) as MazeSizeKey[]).flatMap((size) =>
  ROUTE_COUNTS.map((routes) => ({ size, routes })),
);

describe('A mouse that explores first and then runs', () => {
  it.each(everyCase)('always runs the shortest route on $size with $routes route(s)', ({ size, routes }) => {
    for (let i = 0; i < MAZES_PER_SIZE[size]; i++) {
      const input = buildSeededRoutes(`hunt-${size}-${i}`, MAZE_SIZE_PRESETS[size], routes);
      const run = createHunter(chooseByFloodFill).solve(input);

      expect(run.metrics.solved).toBe(true);
      expect(run.metrics.legSteps?.run).toBe(input.shortestPathLength);
      expect(run.finalPath).toHaveLength(input.shortestPathLength + 1);
    }
  });

  it.each(ROUTE_COUNTS)('proves the same route with random choices, on mazes with %i route(s)', (routes) => {
    for (let i = 0; i < 40; i++) {
      const input = buildSeededRoutes(`hunt-random-${i}`, MAZE_SIZE_PRESETS.small, routes);
      const run = createHunter(createRandomChooser(`${i}`)).solve(input);
      expect(run.metrics.legSteps?.run).toBe(input.shortestPathLength);
    }
  });

  it('walks every step: explores from the start, returns to it, and runs to the exit', () => {
    const input = buildSeededRoutes('hunt-walk', MAZE_SIZE_PRESETS.medium, 3);
    const { maze, start, exit } = input;
    const run = createHunter(chooseByFloodFill).solve(input);
    const moves = movesOf(run);

    let cell = start;
    for (const { from, to } of moves) {
      expect(from).toBe(cell);
      expect(getAccessibleNeighbors(maze, from)).toContain(to);
      cell = to;
    }
    const legs = moves.map(({ leg }) => leg);
    expect(legs).toEqual([...legs].sort()); // 'explore', then 'return', then 'run'
    expect(movesOn(run, 'return').at(-1)?.to).toBe(start);
    expect([start, ...movesOn(run, 'run').map(({ to }) => to)]).toEqual(run.finalPath);
    expect(run.finalPath.at(-1)).toBe(exit);
  });

  it('counts its steps by leg, and the cells it saw for the first time', () => {
    const input = buildSeededRoutes('hunt-metrics', MAZE_SIZE_PRESETS.medium, 2);
    const run = createHunter(chooseByFloodFill).solve(input);
    const { metrics } = run;
    const moves = movesOf(run);

    expect(metrics.legSteps).toEqual({
      explore: movesOn(run, 'explore').length,
      return: movesOn(run, 'return').length,
      run: movesOn(run, 'run').length,
    });
    expect(metrics.stepsTaken).toBe(moves.length);
    expect(metrics.backtrackCount).toBe(moves.filter(({ backtrack }) => backtrack).length);
    expect(metrics.cellsExplored).toBe(new Set([input.start, ...moves.map(({ to }) => to)]).size);
    expect(metrics.optimalPathRatio).toBeCloseTo(input.shortestPathLength / moves.length);
  });

  it.each(ROUTE_COUNTS)('never uses a wall it has not seen, on mazes with %i route(s)', (routes) => {
    const rng = createRng('scramble');
    for (let i = 0; i < 20; i++) {
      const input = buildSeededRoutes(`hunt-blind-${i}`, MAZE_SIZE_PRESETS.small, routes);
      const run = createHunter(chooseByFloodFill).solve(input);

      // It sees the walls of the cells it explores. Every other cell gets random ones.
      const seen = new Set([input.start, ...movesOn(run, 'explore').map(({ to }) => to)]);
      const walls = input.maze.walls.map((mask, cell) => (seen.has(cell) ? mask : rng.nextInt(ALL_WALLS + 1)));
      const scrambled = createHunter(chooseByFloodFill).solve({ ...input, maze: { ...input.maze, walls } });
      expect(movesOf(scrambled)).toEqual(movesOf(run));
    }
  });

  it('stops without a route if the exit is walled in', () => {
    const maze = createMazeGrid(4, 4);
    carveWall(maze, 0, 0, E);
    carveWall(maze, 1, 0, S);
    const input: SolverRunInput = { maze, start: 0, exit: 15, shortestPathLength: 0, rng: createRng('walled-in') };
    const run = createHunter(chooseByFloodFill).solve(input);

    expect(run.metrics).toMatchObject({ solved: false, optimalPathRatio: 0, stepsTaken: 2 });
    expect(run.finalPath).toEqual([]);
    expect(run.modelMeta?.terminationReason).toBe('trapped');
  });

  it('has nothing to do if it starts at the exit', () => {
    const { maze, start, rng } = buildSeededRoutes('hunt-at-exit', MAZE_SIZE_PRESETS.small, 1);
    const run = createHunter(chooseByFloodFill).solve({ maze, start, exit: start, shortestPathLength: 0, rng });
    expect(run.metrics).toMatchObject({ solved: true, stepsTaken: 0, optimalPathRatio: 1 });
    expect(run.finalPath).toEqual([start]);
  });
});

describe('Flood fill', () => {
  const opening = (details: Partial<Opening>): Opening => ({
    cell: 0,
    dir: N,
    beyond: 1,
    stepsFromMouse: 1,
    stepsFromStart: 1,
    hopefulStepsToExit: 10,
    possibleSaving: 0,
    ...details,
  });
  const mouse = { cell: 0, heading: E, steps: 0 };
  const pick = (openings: Opening[]) => chooseByFloodFill(openings, mouse, new ExploreMap(createMazeGrid(4, 4), 0, 15)).opening;

  it('takes the shortest hopeful way, then the nearest opening, then the one straight ahead', () => {
    const far = opening({ stepsFromMouse: 5, hopefulStepsToExit: 4 });
    const near = opening({ stepsFromMouse: 1, hopefulStepsToExit: 8 });
    const nearAhead = opening({ stepsFromMouse: 1, hopefulStepsToExit: 8, dir: E });
    const nearElsewhere = opening({ stepsFromMouse: 1, hopefulStepsToExit: 8, dir: E, cell: 7 });
    const worse = opening({ stepsFromMouse: 1, hopefulStepsToExit: 9 });

    expect(pick([worse, far])).toBe(far);
    expect(pick([far, near])).toBe(near);
    expect(pick([near, nearElsewhere, nearAhead])).toBe(nearAhead);
    expect(pick([near, nearElsewhere])).toBe(near);
  });
});

describe('The map of an exploring mouse', () => {
  /** Steps from `target` if only the walls of the visited cells stood */
  function plainHopefulSteps({ width, height, walls }: MazeGrid, visited: ReadonlySet<number>, target: number) {
    const known = createMazeGrid(width, height, 0);
    for (let cell = 0; cell < walls.length; cell++) {
      for (const dir of DIRECTIONS) {
        const beyond = neighborIndex(known, cell, dir);
        const isKnownWall = (walls[cell] & dir) !== 0 && (visited.has(cell) || visited.has(beyond));
        if (beyond === -1 || isKnownWall) known.walls[cell] |= dir;
      }
    }
    return computeBfsDistances(known, target).distances;
  }

  /** The openings that count, worked out from nothing: is there still a hopeful way to the exit through this one? */
  function plainOpenings(maze: MazeGrid, visited: ReadonlySet<number>, exit: number): string[] {
    const area = new Set([exit]);
    for (const cell of area) {
      for (const dir of DIRECTIONS) {
        const next = neighborIndex(maze, cell, dir);
        if (next !== -1 && !visited.has(next)) area.add(next);
      }
    }
    return [...visited].flatMap((cell) =>
      getAccessibleNeighbors(maze, cell)
        .filter((next) => area.has(next))
        .map((next) => `${cell} to ${next}`),
    );
  }

  it.each(ROUTE_COUNTS)('knows which openings the exit can be behind, and how far, with %i route(s)', (routes) => {
    for (let i = 0; i < 12; i++) {
      const { maze, start, exit } = buildSeededRoutes(`hunt-map-${i}`, MAZE_SIZE_PRESETS.small, routes);
      const map = new ExploreMap(maze, start, exit);
      const choose = createRandomChooser(`map-${i}`);
      const visited = new Set([start]);
      let cell = start;
      map.enter(cell, 0);

      while (!map.exitFound) {
        const openings = map.openingsWorthTrying(cell);
        const names = openings.map(({ cell: from, beyond }) => `${from} to ${beyond}`);
        expect(names.sort()).toEqual(plainOpenings(maze, visited, exit).sort());

        const toExit = plainHopefulSteps(maze, visited, exit);
        const { opening: chosen } = choose(openings, { cell, heading: null, steps: 0 }, map);
        const path = map.pathThrough(chosen);
        for (const opening of openings) expect(opening.hopefulStepsToExit).toBe(toExit[opening.beyond]);
        expect(path).toHaveLength(chosen.stepsFromMouse);

        cell = chosen.beyond;
        visited.add(cell);
        map.enter(cell, 0);
      }
    }
  });
});

describe('Hopeful distances', () => {
  it('match a full search after every new wall, also for cells that get shut in', () => {
    const rng = createRng('hopeful');
    const { width, height, walls } = createMazeGrid(9, 7, 0);
    const known: MazeGrid = { width, height, walls };
    for (let cell = 0; cell < walls.length; cell++) {
      for (const dir of DIRECTIONS) if (neighborIndex(known, cell, dir) === -1) walls[cell] |= dir;
    }
    const target = 30;
    const distances = new HopefulDistances(walls, width, target);

    const possibleWalls = Array.from(walls.keys()).flatMap((cell) =>
      ([E, S] as const).filter((dir) => neighborIndex(known, cell, dir) !== -1).map((dir) => ({ cell, dir })),
    );
    let shutIn = 0;
    while (possibleWalls.length > 0) {
      // Up to three at a time, as when a mouse enters a cell
      const changed: number[] = [];
      for (let n = rng.nextInt(3); n >= 0 && possibleWalls.length > 0; n--) {
        const [{ cell, dir }] = possibleWalls.splice(rng.nextInt(possibleWalls.length), 1);
        const beyond = neighborIndex(known, cell, dir);
        walls[cell] |= dir;
        walls[beyond] |= oppositeDir(dir);
        changed.push(cell, beyond);
      }
      distances.update(changed);

      const expected = Array.from(computeBfsDistances(known, target).distances, (steps) =>
        steps === -1 ? UNREACHABLE : steps,
      );
      expect(Array.from(distances.steps)).toEqual(expected);
      shutIn = expected.filter((steps) => steps === UNREACHABLE).length;
    }
    expect(shutIn).toBe(walls.length - 1);
  });

  it('match a full search where asked for, when the rest is put off', () => {
    const rng = createRng('put off');
    const { width, height, walls } = createMazeGrid(15, 11, 0);
    const known: MazeGrid = { width, height, walls };
    for (let cell = 0; cell < walls.length; cell++) {
      for (const dir of DIRECTIONS) if (neighborIndex(known, cell, dir) === -1) walls[cell] |= dir;
    }
    const target = 70;
    const distances = new HopefulDistances(walls, width, target);
    const possibleWalls = Array.from(walls.keys()).flatMap((cell) =>
      ([E, S] as const).filter((dir) => neighborIndex(known, cell, dir) !== -1).map((dir) => ({ cell, dir })),
    );
    let putOff = 0;
    while (possibleWalls.length > 0) {
      const [{ cell, dir }] = possibleWalls.splice(rng.nextInt(possibleWalls.length), 1);
      const beyond = neighborIndex(known, cell, dir);
      walls[cell] |= dir;
      walls[beyond] |= oppositeDir(dir);
      distances.updateLater([cell, beyond]);
      if (rng.nextInt(3) > 0) continue;

      const expected = Array.from(computeBfsDistances(known, target).distances, (steps) =>
        steps === -1 ? UNREACHABLE : steps,
      );
      const asked = [rng.nextInt(walls.length), rng.nextInt(walls.length)];
      distances.settle(asked);
      const reach = Math.max(...asked.map((one) => expected[one]));
      expected.forEach((steps, one) => {
        if (steps < reach || asked.includes(one)) expect(distances.steps[one]).toBe(steps);
        else if (distances.steps[one] !== steps) putOff++;
      });
      if (rng.nextInt(10) > 0) continue;
      distances.settleAll();
      expect(Array.from(distances.steps)).toEqual(expected);
    }
    expect(putOff).toBeGreaterThan(0);
  });
});

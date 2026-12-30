import { describe, expect, it } from 'vitest';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { type LookoutChooser, chooseCloseFirst } from '../src/core/ai/lookoutChoice';
import { type Lookout, MOST_LOOKOUTS, RaceMap } from '../src/core/ai/raceMap';
import { DriveSearch, type MousePlace } from '../src/core/driveSearch';
import { timeRun } from '../src/core/driving';
import type { SolveEvent } from '../src/core/events';
import { SIGHT_CELLS } from '../src/core/frontSensor';
import {
  DIRECTIONS,
  E,
  MAZE_SIZE_PRESETS,
  type MazeGrid,
  type MazeSizeKey,
  S,
  carveWall,
  computeBfsDistances,
  createMazeGrid,
  getAccessibleNeighbors,
  hasWallByIndex,
  neighborIndex,
  oppositeDir,
} from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { ROUTE_COUNTS } from '../src/core/routes';
import { createRaceSolverPlugin } from '../src/core/solvers/raceSolver';
import type { SolverRunInput, SolverRunOutput } from '../src/core/solvers/registry';

function createRacer(chooseLookout: LookoutChooser) {
  return createRaceSolverPlugin({
    id: 'racer',
    name: 'Racer',
    shortName: 'Racer',
    category: 'classic',
    description: 'For tests',
    chooseLookout,
  });
}

/** Any choice must lead to the same proof, so this one is as poor as it gets. */
function createRandomChooser(seed: string): LookoutChooser {
  const rng = createRng(seed);
  return (lookouts) => ({ lookout: rng.pick(lookouts) });
}

type Move = Extract<SolveEvent, { type: 'move' }>;
const movesOf = ({ events }: SolverRunOutput) => events.filter((event): event is Move => event.type === 'move');
const movesOn = (run: SolverRunOutput, leg: Move['leg']) => movesOf(run).filter((move) => move.leg === leg);

/** For a mouse that knows every wall. `tests/driveSearch.test.ts` checks this search against another one. */
function quickestSeconds({ maze, start, exit }: SolverRunInput): number {
  const search = new DriveSearch(maze.walls, maze.width);
  search.startFrom({ cell: start, side: null }, { cell: exit });
  return search.reachTarget();
}

/** The walls a mouse sees on its way into `cell`, worked out plainly. Each is named by the side it is seen from. */
function plainView(maze: MazeGrid, { cell, side }: MousePlace): { from: number; d: number }[] {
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

const nameWall = (maze: MazeGrid, from: number, d: number) =>
  [from, neighborIndex(maze, from, DIRECTIONS[d])].sort((a, b) => a - b).join(' ');

const MAZES_PER_SIZE: Record<MazeSizeKey, number> = { small: 60, medium: 15, big: 3, massive: 1 };
const everyCase = (Object.keys(MAZES_PER_SIZE) as MazeSizeKey[]).flatMap((size) =>
  ROUTE_COUNTS.map((routes) => ({ size, routes })),
);

describe('A mouse that races the clock', () => {
  it.each(everyCase)('always makes the quickest run on $size with $routes route(s)', ({ size, routes }) => {
    for (let i = 0; i < MAZES_PER_SIZE[size]; i++) {
      const input = buildSeededRoutes(`race-${size}-${i}`, MAZE_SIZE_PRESETS[size], routes);
      const run = createRacer(chooseCloseFirst).solve(input);

      expect(run.metrics.solved).toBe(true);
      expect(timeRun(run, 'diagonal').run).toBeCloseTo(quickestSeconds(input), 9);
    }
  });

  it.each(ROUTE_COUNTS)('proves the same run with random choices, on mazes with %i route(s)', (routes) => {
    for (let i = 0; i < 60; i++) {
      const input = buildSeededRoutes(`race-random-${i}`, MAZE_SIZE_PRESETS.small, routes);
      const run = createRacer(createRandomChooser(`${i}`)).solve(input);
      expect(timeRun(run, 'diagonal').run).toBeCloseTo(quickestSeconds(input), 9);
    }
  });

  // Rare: in 30 of the first 2,000 of these mazes. The check by steps alone would miss some of them.
  it.each([327, 336, 407, 554, 590, 643, 687, 708])('takes a longer route where that is quicker, in maze %i', (i) => {
    const input = buildSeededRoutes(`race-longer-${i}`, MAZE_SIZE_PRESETS.small, 5);
    const run = createRacer(chooseCloseFirst).solve(input);
    expect(run.metrics.legSteps!.run).toBeGreaterThan(input.shortestPathLength);
    expect(timeRun(run, 'diagonal').run).toBeCloseTo(quickestSeconds(input), 9);
  });

  it('walks every step: explores from the start, returns to it, and runs to the exit', () => {
    const input = buildSeededRoutes('race-walk', MAZE_SIZE_PRESETS.medium, 3);
    const { maze, start, exit } = input;
    const run = createRacer(chooseCloseFirst).solve(input);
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

    expect(run.metrics.legSteps).toEqual({
      explore: movesOn(run, 'explore').length,
      return: movesOn(run, 'return').length,
      run: movesOn(run, 'run').length,
    });
    expect(run.metrics.stepsTaken).toBe(moves.length);
    expect(run.metrics.backtrackCount).toBe(moves.filter(({ backtrack }) => backtrack).length);
    expect(run.metrics.cellsExplored).toBe(new Set([start, ...moves.map(({ to }) => to)]).size);
  });

  it.each(ROUTE_COUNTS)('stops to look exactly where it has not seen every wall, with %i route(s)', (routes) => {
    for (let i = 0; i < 10; i++) {
      const input = buildSeededRoutes(`race-looks-${i}`, MAZE_SIZE_PRESETS.small, routes);
      const { maze, start } = input;
      const seen = new Set(plainView(maze, { cell: start, side: null }).map(({ from, d }) => nameWall(maze, from, d)));
      for (const { from, to, leg, looks } of movesOf(createRacer(chooseCloseFirst).solve(input))) {
        const isSeen = [0, 1, 2, 3].every((d) => neighborIndex(maze, to, DIRECTIONS[d]) === -1 || seen.has(nameWall(maze, to, d)));
        expect(looks === true).toBe(leg === 'explore' && !isSeen);
        if (leg !== 'explore') continue;
        const side = DIRECTIONS.findIndex((dir) => neighborIndex(maze, from, dir) === to);
        for (const wall of plainView(maze, { cell: to, side })) seen.add(nameWall(maze, wall.from, wall.d));
      }
    }
  });

  it.each(ROUTE_COUNTS)('never uses a wall it has not seen, on mazes with %i route(s)', (routes) => {
    const rng = createRng('scramble');
    for (let i = 0; i < 30; i++) {
      const input = buildSeededRoutes(`race-blind-${i}`, MAZE_SIZE_PRESETS.small, routes);
      const { maze, start } = input;
      const run = createRacer(chooseCloseFirst).solve(input);

      const seen = new Set(plainView(maze, { cell: start, side: null }).map(({ from, d }) => nameWall(maze, from, d)));
      for (const { from, to } of movesOn(run, 'explore')) {
        const side = DIRECTIONS.findIndex((dir) => neighborIndex(maze, from, dir) === to);
        for (const wall of plainView(maze, { cell: to, side })) seen.add(nameWall(maze, wall.from, wall.d));
      }

      const scrambled = { ...maze, walls: maze.walls.slice() };
      let changed = 0;
      for (let cell = 0; cell < maze.walls.length; cell++) {
        for (const d of [1, 2]) {
          const beyond = neighborIndex(maze, cell, DIRECTIONS[d]);
          if (beyond === -1 || seen.has(nameWall(maze, cell, d)) || rng.nextInt(2) === 0) continue;
          scrambled.walls[cell] ^= DIRECTIONS[d];
          scrambled.walls[beyond] ^= oppositeDir(DIRECTIONS[d]);
          changed++;
        }
      }
      expect(changed).toBeGreaterThan(0);
      expect(movesOf(createRacer(chooseCloseFirst).solve({ ...input, maze: scrambled }))).toEqual(movesOf(run));
    }
  });

  it('stops without a route if the exit is walled in', () => {
    const maze = createMazeGrid(4, 4);
    carveWall(maze, 0, 0, E);
    carveWall(maze, 1, 0, S);
    const input: SolverRunInput = { maze, start: 0, exit: 15, shortestPathLength: 0, rng: createRng('walled-in') };
    const run = createRacer(chooseCloseFirst).solve(input);

    expect(run.metrics).toMatchObject({ solved: false, optimalPathRatio: 0 });
    expect(run.finalPath).toEqual([]);
    expect(run.modelMeta?.terminationReason).toBe('trapped');
  });

  it('has nothing to do if it starts at the exit', () => {
    const { maze, start, rng } = buildSeededRoutes('race-at-exit', MAZE_SIZE_PRESETS.small, 1);
    const run = createRacer(chooseCloseFirst).solve({ maze, start, exit: start, shortestPathLength: 0, rng });
    expect(run.metrics).toMatchObject({ solved: true, stepsTaken: 0, optimalPathRatio: 1 });
    expect(run.finalPath).toEqual([start]);
  });
});

describe('Close first', () => {
  const map = new RaceMap(createMazeGrid(4, 4), 0, 15);
  const lookout = (secondsFromMouse: number, hopefulStepsToExit: number): Lookout => ({
    cell: 0,
    place: 0,
    secondsFromMouse,
    hopefulStepsToExit,
  });
  const pick = (...lookouts: Lookout[]) => chooseCloseFirst(lookouts, map).lookout;

  it('takes the lookout it is at soonest, unless another is much nearer to the exit', () => {
    const near = lookout(0.2, 20);
    const far = lookout(0.8, 15);
    const farButPromising = lookout(0.8, 2);
    expect(pick(far, near)).toBe(near);
    expect(pick(near, farButPromising)).toBe(farButPromising);
    expect(pick(near, lookout(0.2, 20))).toBe(near);
  });
});

describe('The map of a racing mouse', () => {
  it.each(ROUTE_COUNTS)('knows where a look is still worth it, how far, and how soon, with %i route(s)', (routes) => {
    let choicesWithRoute = 0;
    for (let i = 0; i < 12; i++) {
      const { maze, start, exit } = buildSeededRoutes(`race-map-${i}`, MAZE_SIZE_PRESETS.small, routes);
      const map = new RaceMap(maze, start, exit);
      const choose = createRandomChooser(`map-${i}`);
      const hopeful = createMazeGrid(maze.width, maze.height, 0);
      const known = createMazeGrid(maze.width, maze.height);
      for (let cell = 0; cell < maze.walls.length; cell++) {
        for (const dir of DIRECTIONS) if (neighborIndex(maze, cell, dir) === -1) hopeful.walls[cell] |= dir;
      }
      const mouse: MousePlace = { cell: start, side: null };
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
        map.look(mouse);
      };

      look();
      for (let lookouts = map.lookoutsWorthTrying(mouse); lookouts.length > 0; lookouts = map.lookoutsWorthTrying(mouse)) {
        const { distances } = computeBfsDistances(known, start);
        const toExit = computeBfsDistances(hopeful, exit).distances;
        const best = distances[exit];
        if (toExit[start] === best) break; // From here on it goes by time.

        // Without a way to the exit: an unseen side with the exit behind it, without crossing a cell with a way to it.
        const area = new Set([exit]);
        for (const cell of area) {
          for (const next of getAccessibleNeighbors(hopeful, cell)) if (distances[next] === -1) area.add(next);
        }
        // With one: an unseen side that a route no longer than the best one leaves the known openings through, on its way
        // from the start, or from the exit if that has a single way in.
        const hasOneWayIn = getAccessibleNeighbors(known, exit).length === 1;
        const near = hasOneWayIn ? computeBfsDistances(known, exit).distances : distances;
        const far = hasOneWayIn ? computeBfsDistances(hopeful, start).distances : toExit;
        const isWorthIt = (cell: number, next: number) =>
          best === -1 ? area.has(next) : near[cell] + 1 + far[next] <= best && far[next] < far[cell];
        if (best !== -1) choicesWithRoute++;

        const search = new DriveSearch(known.walls, maze.width);
        search.startFrom(mouse);
        const seconds = new Map<number, number>();
        for (let place = search.next(); place !== -1; place = search.next()) {
          if (!seconds.has(place >> 2)) seconds.set(place >> 2, search.seconds[place]);
        }
        const expected = [...seconds]
          .filter(([cell]) => {
            const unseen = getAccessibleNeighbors(hopeful, cell).filter(
              (next) => !getAccessibleNeighbors(known, cell).includes(next),
            );
            return unseen.some((next) => isWorthIt(cell, next));
          })
          .slice(0, MOST_LOOKOUTS);
        expect(lookouts.map(({ secondsFromMouse }) => secondsFromMouse)).toEqual(expected.map(([, at]) => at));
        for (const { cell, hopefulStepsToExit } of lookouts) {
          expect(hopefulStepsToExit).toBe(toExit[cell]);
          if (best === -1) continue;
          const { leadsOn, possibleSaving } = map.unseenSidesOf(cell);
          expect({ leadsOn, possibleSaving }).toEqual({ leadsOn: true, possibleSaving: best - near[cell] - far[cell] });
          expect(map.isProvingFromExit).toBe(hasOneWayIn);
        }

        const { lookout } = choose(lookouts, map);
        for (const next of map.cellsTo(lookout)) {
          mouse.side = DIRECTIONS.findIndex((dir) => neighborIndex(maze, mouse.cell, dir) === next);
          mouse.cell = next;
          look();
        }
      }
    }
    expect(choicesWithRoute).toBeGreaterThan(0);
  });
});

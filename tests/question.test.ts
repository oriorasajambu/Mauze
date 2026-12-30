import { describe, expect, it } from 'vitest';
import { loadModel } from '../scripts/comparison';
import { buildFluxionModel } from '../scripts/fluxionModel';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { chooseCloseFirst } from '../src/core/ai/lookoutChoice';
import { QuestionMap } from '../src/core/ai/questionMap';
import { timeRun } from '../src/core/driving';
import {
  DIRECTIONS,
  E,
  MAZE_SIZE_PRESETS,
  S,
  carveBetween,
  carveWall,
  computeBfsDistances,
  createMazeGrid,
  getAccessibleNeighbors,
  neighborIndex,
  reconstructPath,
} from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { ROUTE_COUNTS } from '../src/core/routes';
import { createModelSolver } from '../src/core/solvers/modelSolver';
import { createRaceSolverPlugin } from '../src/core/solvers/raceSolver';
import type { MazeSolverPlugin, SolverRunInput } from '../src/core/solvers/registry';
import { createPlainMouse, movesOf, movesOn, quickestSeconds, wallIn } from './plainMouse';

const createMouse = (questionsItsRoute: boolean) =>
  createRaceSolverPlugin({
    id: 'mouse',
    name: 'Mouse',
    shortName: 'Mouse',
    category: 'classic',
    description: 'For tests',
    chooseLookout: chooseCloseFirst,
    questionsItsRoute,
  });
const questioner = createMouse(true);
const fluxion = createModelSolver({
  bytes: buildFluxionModel(),
  filename: 'fluxion.safetensors',
  options: { solverId: 'fluxion' },
});

const echelon = await loadModel('public/models/mauze-ai-echelon.safetensors');

const SEVERAL_ROUTES = ROUTE_COUNTS.filter((count) => count > 1);

/** For each way into the exit, by the cell before it, every length of its shortest known route, as the mouse found it */
function lengthsFound(solver: MazeSolverPlugin, input: SolverRunInput): Map<number, number[]> {
  const { maze, start, exit } = input;
  const { known, goTo } = createPlainMouse(maze, start);
  const found = new Map<number, number[]>();
  for (const { to } of movesOn(solver.solve(input), 'explore')) {
    goTo(to);
    const { distances } = computeBfsDistances(wallIn(known, exit), start);
    for (const before of getAccessibleNeighbors(known, exit)) {
      const lengths = found.get(before) ?? [];
      const length = distances[before] + 1;
      if (length > 0 && length !== lengths.at(-1)) found.set(before, [...lengths, length]);
    }
  }
  return found;
}

describe('The map of a mouse that questions its route', () => {
  it('goes back from the exit, then to the start, then along its first path', () => {
    const looks = { back: 0, toStart: 0, again: 0 };
    for (let i = 0; i < 160; i++) {
      const routes = SEVERAL_ROUTES[i % SEVERAL_ROUTES.length];
      const { maze, start, exit } = buildSeededRoutes(`question-map-${i}`, MAZE_SIZE_PRESETS.small, routes);
      const map = new QuestionMap(maze, start, exit);
      const rng = createRng(`question-map-${i}`);
      const plain = createPlainMouse(maze, start);
      const { mouse, known, hopeful } = plain;
      const seesAll = (cell: number) => known.walls[cell] === hopeful.walls[cell];
      const unseen = (cell: number) =>
        getAccessibleNeighbors(hopeful, cell).filter((next) => !getAccessibleNeighbors(known, cell).includes(next));
      let firstPath: number[] | null = null;
      let isBackAtStart = false;

      map.look(mouse);
      for (let lookouts = map.lookoutsWorthTrying(mouse); lookouts.length > 0; lookouts = map.lookoutsWorthTrying(mouse)) {
        const cells = lookouts.map(({ cell }) => cell).sort((a, b) => a - b);
        const { distances, parents } = computeBfsDistances(known, start);
        if (distances[exit] !== -1 && !seesAll(exit)) {
          expect(cells).toEqual([exit]);
        } else if (distances[exit] !== -1) {
          firstPath ??= reconstructPath(parents, start, exit);
          const best = distances[exit];
          const around = computeBfsDistances(wallIn(known, exit), start).distances;
          const home = computeBfsDistances(wallIn(hopeful, exit), start).distances;
          const all = [...distances.keys()].filter((cell) => distances[cell] !== -1);
          const back = all.filter((cell) => around[cell] === -1 && cell !== exit && unseen(cell).some((next) => home[next] < home[cell]));
          const toExit = computeBfsDistances(hopeful, exit).distances;
          const isShorter = toExit[start] < best;
          const shorter = all.filter((cell) => isShorter && distances[cell] + toExit[cell] <= best && unseen(cell).some((next) => toExit[next] < toExit[cell]));

          if (back.length > 0) {
            expect(cells).toEqual(back);
            expect(map.isProvingFromExit).toBe(true);
            for (const cell of cells) expect(map.unseenSidesOf(cell).leadsOn).toBe(true);
            looks.back++;
          } else if (shorter.length > 0) {
            isBackAtStart ||= mouse.cell === start;
            expect(map.isProvingFromExit).toBe(false);
            if (!isBackAtStart) {
              expect(cells).toEqual([start]);
              looks.toStart++;
            } else {
              // No other has its way leave the first path sooner.
              const leavesAt = (cell: number): number => {
                const way = reconstructPath(parents, start, cell);
                return Math.max(...way.map((passed) => firstPath!.indexOf(passed)));
              };
              const soonest = Math.min(...shorter.map(leavesAt));
              expect(cells).toEqual(shorter.filter((cell) => leavesAt(cell) === soonest));
              looks.again++;
            }
          } else {
            break; // From here on it goes by time.
          }
        }

        for (const next of map.cellsTo(rng.pick(lookouts))) {
          plain.goTo(next);
          map.look(mouse);
        }
      }
    }
    expect(Math.min(...Object.values(looks))).toBeGreaterThan(10);
  });
});

describe('A mouse that questions its route', () => {
  it('is the one that a mauze-ai-v6 model plays, and it cuts corners', () => {
    const input = buildSeededRoutes('question-model', MAZE_SIZE_PRESETS.medium, 3);
    const run = fluxion.solve(input);
    expect(run.modelMeta).toMatchObject({ contractVersion: 'mauze-ai-v6', terminationReason: 'solved' });
    expect(timeRun(run).run).toBeCloseTo(quickestSeconds(input), 9);
    expect(run.events).not.toEqual(echelon.solve(input).events);
  });

  it('finds a shorter path on its first one after the other way in turned out longer', () => {
    const input = buildSeededRoutes('labq-medium-23', MAZE_SIZE_PRESETS.medium, 5);
    expect([...lengthsFound(fluxion, input).values()]).toEqual([[102, 88], [108]]);
    expect(fluxion.solve(input).metrics.legSteps!.run).toBe(88);
  });

  it('keeps the second path if a shorter one along the first is still longer', () => {
    const input = buildSeededRoutes('labflux-small-427', MAZE_SIZE_PRESETS.small, 3);
    expect([...lengthsFound(fluxion, input).values()]).toEqual([[60, 48], [40]]);
    expect(fluxion.solve(input).metrics.legSteps!.run).toBe(40);
  });

  it.each(SEVERAL_ROUTES)('always learns how long both ways in are, with %i routes', (routes) => {
    for (let i = 0; i < 20; i++) {
      const input = buildSeededRoutes(`question-both-${i}`, MAZE_SIZE_PRESETS.small, routes);
      expect(lengthsFound(questioner, input).size).toBe(getAccessibleNeighbors(input.maze, input.exit).length);
    }
  });

  it('searches as long as one that does not, if the exit has a single way in', () => {
    const seconds = [false, true].map((questionsItsRoute) => {
      let search = 0;
      for (let i = 0; i < 30; i++) {
        const input = buildSeededRoutes(`question-one-${i}`, MAZE_SIZE_PRESETS.medium, 1);
        search += timeRun(createMouse(questionsItsRoute).solve(input), 'diagonal').search!;
      }
      return search;
    });
    expect(seconds[1] / seconds[0]).toBeCloseTo(1, 1);
  });

  it('still proves the quickest run where walls are missing all over the maze', () => {
    for (let i = 0; i < 60; i++) {
      const input = buildSeededRoutes(`question-loops-${i}`, MAZE_SIZE_PRESETS.small, 1);
      const { maze } = input;
      const rng = createRng(`question-loops-${i}`);
      // All around the exit, and 30 others. The exit has up to four ways in then.
      const openings = DIRECTIONS.map((dir) => [input.exit, neighborIndex(maze, input.exit, dir)]);
      for (let n = 0; n < 30; n++) {
        const cell = rng.nextInt(maze.walls.length);
        openings.push([cell, neighborIndex(maze, cell, rng.pick(DIRECTIONS))]);
      }
      for (const [cell, beyond] of openings) if (beyond !== -1) carveBetween(maze, cell, beyond);

      const run = questioner.solve(input);
      expect(timeRun(run, 'diagonal').run).toBeCloseTo(quickestSeconds(input), 9);
    }
  });

  it('gives up on a way into the exit that leads nowhere', () => {
    // Start at the top left, exit in the middle of the row. The way to the east ends after two cells.
    const maze = createMazeGrid(6, 3);
    for (const x of [0, 1, 2, 3]) carveWall(maze, x, 0, E);
    carveWall(maze, 4, 0, S);
    const input: SolverRunInput = { maze, start: 0, exit: 2, shortestPathLength: 2, rng: createRng('nowhere') };
    const run = questioner.solve(input);
    expect(run.finalPath).toEqual([0, 1, 2]);
    expect(movesOf(run).at(-1)?.to).toBe(2);
  });
});

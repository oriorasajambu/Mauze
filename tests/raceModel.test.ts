import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { LOOKOUT_DIM, MAUZE_AI_V5 } from '../src/core/ai/contract';
import { compileMauzeAiModel } from '../src/core/ai/inference';
import { chooseCloseFirst } from '../src/core/ai/lookoutChoice';
import { STEP_SECONDS, describeLookouts } from '../src/core/ai/lookoutFeatures';
import { MOST_LOOKOUTS } from '../src/core/ai/raceMap';
import { parseSafetensors, serializeSafetensors } from '../src/core/ai/safetensors';
import { DriveSearch } from '../src/core/driveSearch';
import { straightSeconds, timeRun } from '../src/core/driving';
import type { SolveEvent } from '../src/core/events';
import { E, MAZE_SIZE_PRESETS, S, carveWall, createMazeGrid } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { ROUTE_COUNTS } from '../src/core/routes';
import { createRaceSolverPlugin } from '../src/core/solvers/raceSolver';
import { createSafetensorsSolverPlugin } from '../src/core/solvers/safetensorsSolver';
import { createDebugRunExport, parseDebugRunJson, serializeDebugRun } from '../src/ui/exportRun';

/** One linear layer: the score is the sum of the inputs, each times its weight. */
function modelWith(weights: Record<number, number>) {
  const data = Float32Array.from({ length: LOOKOUT_DIM }, (_, i) => weights[i] ?? 0);
  const file = serializeSafetensors([{ name: 'score.weight', shape: [1, LOOKOUT_DIM], data }], {
    contract: MAUZE_AI_V5.version,
  });
  return createSafetensorsSolverPlugin(compileMauzeAiModel(parseSafetensors(file, 'linear.safetensors')), {
    solverId: 'linear',
  });
}

const cellsIn = (events: readonly SolveEvent[]) => events.flatMap((event) => (event.type === 'move' ? [event.to] : []));
const choicesIn = (events: readonly SolveEvent[]) =>
  events.flatMap((event) => (event.type === 'move' && event.choice ? [event.choice] : []));

describe('A mauze-ai-v5 model', () => {
  it.each(ROUTE_COUNTS)('ends with the quickest fast run however bad its scores are, with %i route(s)', (routes) => {
    for (let i = 0; i < 15; i++) {
      const input = buildSeededRoutes(`race-model-${i}`, MAZE_SIZE_PRESETS.small, routes);
      // It always wants the farthest lookout.
      const run = modelWith({ 0: -1 }).solve(input);
      const drives = new DriveSearch(input.maze.walls, 15);
      drives.startFrom({ cell: input.start, side: null }, { cell: input.exit });
      // The clock knows from the contract that this mouse cuts corners.
      expect(timeRun(run).run).toBeCloseTo(drives.reachTarget(), 9);
      expect(run.modelMeta).toMatchObject({ contractVersion: 'mauze-ai-v5', terminationReason: 'solved' });
    }
  });

  it('plays like the close-first rule when it scores by the same two numbers, and records what it chose from', () => {
    const input = buildSeededRoutes('race-model', MAZE_SIZE_PRESETS.medium, 3);
    const { events } = modelWith({ 0: 1, 1: 0.1 }).solve(input);
    const closeFirst = createRaceSolverPlugin({
      id: 'close-first',
      name: 'Close first',
      shortName: 'Close first',
      category: 'classic',
      description: '',
      chooseLookout: chooseCloseFirst,
    }).solve(input);
    expect(cellsIn(events)).toEqual(cellsIn(closeFirst.events));
    expect(choicesIn(closeFirst.events).every(({ score }) => score === undefined)).toBe(true);

    const choices = choicesIn(events);
    // With a single lookout there is nothing to ask the model.
    for (const { openings, score } of choices) expect(score === undefined).toBe(openings === 1);
    expect(Math.max(...choices.map(({ openings }) => openings))).toBeLessThanOrEqual(MOST_LOOKOUTS);
  });

  it('comes back from an exported run with the same times', () => {
    const input = buildSeededRoutes('race-export', MAZE_SIZE_PRESETS.small, 4);
    const run = modelWith({ 0: 1 }).solve(input);
    const exported = createDebugRunExport({
      seed: 'race-export',
      sizePreset: 'small',
      generatorId: 'recursive-dfs',
      generatorName: 'DFS',
      maze: input.maze,
      startIndex: input.start,
      exitIndex: input.exit,
      shortestPathLength: input.shortestPathLength,
      routeLengths: input.routeLengths,
      solverA: run,
      solverB: null,
    });
    const { solverA } = parseDebugRunJson(serializeDebugRun(exported));
    expect(solverA).toEqual(run);
    expect(timeRun(solverA)).toEqual(timeRun(run));
  });

  it('leaves the times of a run from before it as they were', () => {
    // Exported by the app before version 5, with a run of Dexis.
    const file = readFileSync('tests/fixtures/runVersion4.json', 'utf8');
    const { schemaVersion, solvers } = JSON.parse(file);
    expect(schemaVersion).toBe(4);
    const { search, run } = timeRun(parseDebugRunJson(file).solverA);
    expect({ search, run }).toEqual(solvers.solverA.times);
  });
});

it('describes each lookout with the documented numbers', () => {
  // 6 by 4, start at the top left and exit at the bottom right. From the second cell a way goes down and one straight on.
  const maze = createMazeGrid(6, 4);
  for (const x of [0, 1, 2]) carveWall(maze, x, 0, E);
  carveWall(maze, 1, 0, S);
  carveWall(maze, 1, 1, S);
  const seen: Array<Record<number, number[]>> = [];
  createRaceSolverPlugin({
    id: 'describe',
    name: 'Describe',
    shortName: 'Describe',
    category: 'classic',
    description: '',
    chooseLookout(lookouts, map) {
      const described: Record<number, number[]> = {};
      describeLookouts(lookouts, map, (values, { cell }) => {
        described[cell] = Array.from(values);
      });
      seen.push(described);
      return { lookout: lookouts[0] };
    },
  }).solve({ maze, start: 0, exit: 23, shortestPathLength: 8, rng: createRng('describe') });

  // It starts in the first cell and drives into the second, where it sees that both ways go on and where they end.
  expect(Object.keys(seen[0]).map(Number)).toEqual([2, 3, 7]);
  const length = 10;
  const drives = { 2: straightSeconds(1), 3: straightSeconds(2), 7: straightSeconds(Math.SQRT1_2) };
  const steps = (cell: keyof typeof drives) => drives[cell] / STEP_SECONDS;
  const best = steps(3) + 5;
  const sameForAll = [0, 0, 19 / 24, Math.log(3) / 5, Math.log(Math.sqrt(24) / 15) / 2, 1, 0];
  const expected = {
    // The next cell to the east: its south side is unseen, with 19 cells behind it
    2: [
      steps(2) / length, 6 / length, 2 / length, (steps(2) + 6 - best) / length, (steps(2) - steps(7)) / length, 1 / length,
      Math.log(drives[2] + 0.05) / 3, Math.log(7) / 5, 6 / length, Math.log(steps(2) + 6 - best + 1) / 5,
      1 / 3, 1 / 3, 1, 2 / 24, 19 / 24, 2 / 5, 1 / 10, ...sameForAll,
    ],
    // The cell below, with unseen sides to the east and the west
    7: [
      steps(7) / length, 6 / length, 2 / length, (steps(7) + 6 - best) / length, 0, 1 / length,
      Math.log(drives[7] + 0.05) / 3, Math.log(7) / 5, 6 / length, Math.log(steps(7) + 6 - best + 1) / 5,
      2 / 3, 2 / 3, 1, 2 / 20, 19 / 24, 2 / 5, 2 / 10, ...sameForAll,
    ],
  };
  for (const cell of [2, 7] as const) {
    expect(expected[cell]).toHaveLength(LOOKOUT_DIM);
    seen[0][cell].forEach((value, i) => expect(value, `input ${i} of cell ${cell}`).toBeCloseTo(expected[cell][i], 5));
  }
});

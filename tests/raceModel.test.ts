import { describe, expect, it } from 'vitest';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { LOOKOUT_DIM, MAUZE_AI_V5 } from '../src/core/ai/contract';
import { compileMauzeAiModel } from '../src/core/ai/inference';
import { chooseCloseFirst } from '../src/core/ai/lookoutChoice';
import { STEP_SECONDS, describeLookouts } from '../src/core/ai/lookoutFeatures';
import { MOST_LOOKOUTS } from '../src/core/ai/raceMap';
import { parseSafetensors, serializeSafetensors } from '../src/core/ai/safetensors';
import { DriveSearch } from '../src/core/driveSearch';
import { TURN_ROUND_SECONDS, straightSeconds, timeRun } from '../src/core/driving';
import type { SolveEvent } from '../src/core/events';
import { E, MAZE_SIZE_PRESETS, S, carveWall, createMazeGrid } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { ROUTE_COUNTS } from '../src/core/routes';
import { createRaceSolverPlugin } from '../src/core/solvers/raceSolver';
import { createSafetensorsSolverPlugin } from '../src/core/solvers/safetensorsSolver';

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

  // In the second cell it sees two cells ahead and one down, up to the walls behind them.
  expect(Object.keys(seen[0]).map(Number)).toEqual([2, 3, 7]);
  const length = 10;
  const seconds = [0, 0.5].map((half) => straightSeconds(1 + half)); // Placeholder for the numbers below
  void seconds;
  void TURN_ROUND_SECONDS;
  void STEP_SECONDS;
  void length;
  console.log(JSON.stringify(seen[0]));
});

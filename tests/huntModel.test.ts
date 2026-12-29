import { describe, expect, it } from 'vitest';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { MAUZE_AI_V4, OPENING_DIM } from '../src/core/ai/contract';
import { compileMauzeAiModel } from '../src/core/ai/inference';
import { chooseByFloodFill } from '../src/core/ai/openingChoice';
import { describeOpenings } from '../src/core/ai/openingFeatures';
import { parseSafetensors, serializeSafetensors } from '../src/core/ai/safetensors';
import type { SolveEvent } from '../src/core/events';
import { E, MAZE_SIZE_PRESETS, S, carveWall, createMazeGrid } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { ROUTE_COUNTS } from '../src/core/routes';
import { createHuntSolverPlugin } from '../src/core/solvers/huntSolver';
import { createSafetensorsSolverPlugin } from '../src/core/solvers/safetensorsSolver';

/** One linear layer: the score is the sum of the inputs, each times its weight. */
function modelWith(weights: Record<number, number>) {
  const data = Float32Array.from({ length: OPENING_DIM }, (_, i) => weights[i] ?? 0);
  const file = serializeSafetensors([{ name: 'score.weight', shape: [1, OPENING_DIM], data }], {
    contract: MAUZE_AI_V4.version,
  });
  return createSafetensorsSolverPlugin(compileMauzeAiModel(parseSafetensors(file, 'linear.safetensors')), {
    solverId: 'linear',
  });
}

const choicesIn = (events: readonly SolveEvent[]) =>
  events.flatMap((event) => (event.type === 'move' && event.choice ? [event.choice] : []));

describe('A mauze-ai-v4 model', () => {
  it.each(ROUTE_COUNTS)('ends with the shortest fast run however bad its scores are, with %i route(s)', (routes) => {
    for (let i = 0; i < 15; i++) {
      const input = buildSeededRoutes(`hunt-model-${i}`, MAZE_SIZE_PRESETS.small, routes);
      // It always wants the farthest opening.
      const { metrics, modelMeta } = modelWith({ 0: -1 }).solve(input);
      expect(metrics.legSteps?.run).toBe(input.shortestPathLength);
      expect(modelMeta).toMatchObject({ contractVersion: 'mauze-ai-v4', terminationReason: 'solved' });
    }
  });

  it('walks to the opening with the lowest score, and records what it chose from', () => {
    const input = buildSeededRoutes('hunt-model', MAZE_SIZE_PRESETS.medium, 2);
    // The score is the first input, steps / (width + height), so it says how far the mouse is about to walk.
    const { events } = modelWith({ 0: 1 }).solve(input);
    const moves = events.filter((event) => event.type === 'move');
    const starts = [...moves.keys()].filter((i) => moves[i].choice);
    const end = moves.findIndex(({ leg }) => leg !== 'explore');
    expect(starts[0]).toBe(0);
    expect(starts.at(-1)).toBeLessThan(end);

    const walked = starts.map((start, i) => (starts[i + 1] ?? end) - start);
    starts.forEach((start, i) => {
      const { openings, score } = moves[start].choice!;
      // With a single opening there is nothing to ask the model.
      expect(score === undefined).toBe(openings === 1);
      if (score !== undefined) expect(score * (31 + 31)).toBeCloseTo(walked[i], 1);
    });
    expect(Math.max(...walked)).toBeGreaterThan(5);
  });

  it('plays like flood fill when it scores by the steps alone', () => {
    const input = buildSeededRoutes('hunt-model-flood', MAZE_SIZE_PRESETS.medium, 3);
    // Hopeful steps, then a little for steps from the mouse, then a little off for straight ahead
    const { events } = modelWith({ 0: 1 + 1e-3, 1: 1, 7: -1e-6 }).solve(input);
    const floodFill = createHuntSolverPlugin({
      id: 'flood',
      name: 'Flood',
      shortName: 'Flood',
      category: 'classic',
      description: '',
      chooseOpening: chooseByFloodFill,
    }).solve(input);
    const cells = (list: readonly SolveEvent[]) => list.flatMap((event) => (event.type === 'move' ? [event.to] : []));
    expect(cells(events)).toEqual(cells(floodFill.events));
    expect(choicesIn(floodFill.events).every(({ score }) => score === undefined)).toBe(true);
  });
});

it('describes each opening with the documented numbers', () => {
  // 6 by 4, start at the top left and exit at the bottom right. The mouse walks two cells east to a crossing.
  const maze = createMazeGrid(6, 4);
  carveWall(maze, 0, 0, E);
  carveWall(maze, 0, 0, S);
  carveWall(maze, 1, 0, E);
  carveWall(maze, 2, 0, E);
  carveWall(maze, 2, 0, S);
  const seen: Array<Record<string, number[]>> = [];
  createHuntSolverPlugin({
    id: 'describe',
    name: 'Describe',
    shortName: 'Describe',
    category: 'classic',
    description: '',
    chooseOpening(openings, mouse, map) {
      const described: Record<string, number[]> = {};
      describeOpenings(openings, mouse, map, (values, { cell, beyond }) => {
        described[`${cell} to ${beyond}`] = Array.from(values);
      });
      seen.push(described);
      return { opening: openings.find(({ dir }) => dir === E) ?? openings[0] };
    },
  }).solve({ maze, start: 0, exit: 23, shortestPathLength: 8, rng: createRng('describe') });

  // At the start: east and south, both one step away and seven hopeful steps from the exit.
  expect(Object.keys(seen[0])).toEqual(['0 to 1', '0 to 6']);
  // At the crossing, two steps on: the opening at the start, straight on and down.
  const crossing = seen[2];
  expect(Object.keys(crossing)).toEqual(['0 to 6', '2 to 3', '2 to 8']);
  const length = 10;
  const back = [
    3 / length, 7 / length, 1 / length, 4 / length, 2 / length, 2 / length, 0, 0,
    Math.log(3) / 5, Math.log(8) / 5, 7 / length, 0, 3 / 3, 3 / 16, 0, 0,
    2 / Math.sqrt(29), Math.log(3) / 8, 21 / 24, Math.log(3) / 5, Math.log(Math.sqrt(24) / 15) / 2, Math.log(5) / 5,
  ];
  const ahead = [
    1 / length, 5 / length, 3 / length, 0, 0, 0, 1, 1,
    0, Math.log(6) / 5, 5 / length, 0, 3 / 3, 3 / 24, 0, 0,
    2 / Math.sqrt(13), 0, 21 / 24, Math.log(3) / 5, Math.log(Math.sqrt(24) / 15) / 2, 0,
  ];
  crossing['0 to 6'].forEach((value, i) => expect(value, `input ${i}`).toBeCloseTo(back[i], 5));
  crossing['2 to 3'].forEach((value, i) => expect(value, `input ${i}`).toBeCloseTo(ahead[i], 5));
});

// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { chooseByFloodFill } from '../src/core/ai/openingChoice';
import { NEW_CELL_SECONDS, TURN_ROUND_SECONDS, straightSeconds, timeRun } from '../src/core/driving';
import type { MoveLeg, SolveEvent } from '../src/core/events';
import { MAZE_SIZE_PRESETS } from '../src/core/maze';
import { createHuntSolverPlugin } from '../src/core/solvers/huntSolver';
import { type SolverRunOutput, solverRegistry } from '../src/core/solvers/registry';
import { Runner } from '../src/engine/runner';
import { Controls, type ControlsCallbacks } from '../src/ui/controls';
import { createDebugRunExport, parseDebugRunJson, serializeDebugRun } from '../src/ui/exportRun';

const WIDTH = 10;
const [EAST, SOUTH] = [1, WIDTH];

/** A walk of single steps, each with the leg it belongs to */
function walk(start: number, steps: [offset: number, leg?: MoveLeg][]): SolveEvent[] {
  let cell = start;
  return steps.map(([offset, leg]) => {
    const from = cell;
    cell += offset;
    return { type: 'move', from, to: cell, backtrack: false, ...(leg ? { leg } : {}) };
  });
}

describe('The time for a straight', () => {
  it('is what the rules give by hand', () => {
    // 0.2 × (√(cells + 1) − 1), the formula of the example the speeds come from
    expect(straightSeconds(1)).toBeCloseTo(0.0828, 4);
    expect(straightSeconds(3)).toBeCloseTo(0.2, 10);
    // 20 cells are 3.6 m. Reaching 5 m/s and braking again takes 2 × 3.2 / 18 = 0.3556 s and 21.76 / 18 = 1.2089 m.
    expect(straightSeconds(20)).toBeCloseTo(0.3556 + (3.6 - 1.2089) / 5, 4);
  });

  it('grows with its length, but less than two straights with a turn between them', () => {
    for (let cells = 1; cells < 60; cells++) {
      expect(straightSeconds(cells + 1)).toBeGreaterThan(straightSeconds(cells));
      expect(straightSeconds(cells + 1)).toBeLessThan(straightSeconds(cells) + straightSeconds(1));
    }
  });
});

describe('The time of a recorded run', () => {
  it('counts a stop to look in every new cell, a turn, and turning round', () => {
    // Two cells east and one south, all new, then straight back through cells it knows
    const events = walk(0, [[EAST], [EAST], [SOUTH], [-SOUTH], [-EAST], [-EAST]]);
    const { search, run } = timeRun({ events, finalPath: [] });
    const out = 3 * (straightSeconds(1) + NEW_CELL_SECONDS);
    const back = TURN_ROUND_SECONDS + straightSeconds(1) + straightSeconds(2);
    expect(search).toBeCloseTo(out + back, 10);
    expect(run).toBeNull();
  });

  it('times the fast run apart, as a start of its own', () => {
    const events = walk(0, [
      [EAST, 'explore'],
      [EAST, 'explore'],
      [-EAST, 'return'],
      [-EAST, 'return'],
      [EAST, 'run'],
      [EAST, 'run'],
    ]);
    const { search, run, eventSeconds } = timeRun({ events, finalPath: [0, 1, 2] });
    expect(search).toBeCloseTo(2 * (straightSeconds(1) + NEW_CELL_SECONDS) + TURN_ROUND_SECONDS + straightSeconds(2), 10);
    expect(run).toBeCloseTo(straightSeconds(2), 10);
    expect(eventSeconds[4]).toBeCloseTo(straightSeconds(2) / 2, 10);
  });

  it('gives a mouse that jumps between branches only the time of its route', () => {
    const events: SolveEvent[] = [
      { type: 'explore', cell: 0, parent: -1, branched: false, frontierAdded: [1] },
      { type: 'complete', solved: true, path: [0, 1, 2, 12] },
    ];
    const { search, run } = timeRun({ events, finalPath: [0, 1, 2, 12] });
    expect(search).toBeNull();
    expect(run).toBeCloseTo(straightSeconds(2) + straightSeconds(1), 10);
  });

  it('is empty for a run that has not arrived yet', () => {
    expect(timeRun({ events: [], finalPath: [] })).toMatchObject({ search: null, run: null });
  });
});

const input = buildSeededRoutes('driving', MAZE_SIZE_PRESETS.small, 2);
const hunt = createHuntSolverPlugin({
  id: 'hunter',
  name: 'Hunter',
  shortName: 'Hunter',
  category: 'classic',
  description: 'For tests',
  chooseOpening: chooseByFloodFill,
}).solve(input);
const astar = solverRegistry.get('astar').solve(input);

describe('The times in the panel', () => {
  const cell = (id: string) => document.querySelector(`#mz-m-${id}`)!;
  const text = (id: string) => cell(id).textContent;

  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
  });

  function show(solverA: SolverRunOutput, solverB: SolverRunOutput | null): Runner {
    const controls = new Controls(
      {
        container: document.querySelector<HTMLElement>('#app')!,
        generators: [],
        solvers: solverRegistry.list(),
        initialSeed: 'driving',
        initialSize: 'small',
        initialGen: 'recursive-dfs',
        initialSolverA: 'astar',
        initialSolverB: 'none',
        initialSpeedIndex: 0,
        initialAnimateCarve: false,
      },
      {} as ControlsCallbacks,
    );
    const runner = new Runner({ onUpdate: (snapshot) => controls.updateSnapshot(snapshot, null) });
    runner.loadSession({
      finalMaze: input.maze,
      carveEvents: [],
      startIndex: input.start,
      exitIndex: input.exit,
      shortestPathLength: input.shortestPathLength,
      distancesFromStart: new Int32Array(input.maze.walls.length),
      solverA,
      solverB,
    });
    return runner;
  }

  it('count up to the times of the whole run, and start over on Restart', () => {
    const runner = show(hunt, null);
    const { trackA } = runner.getSnapshot();
    const { search, run } = timeRun(hunt);
    for (let round = 0; round < 2; round++) {
      expect(trackA.liveTimes).toEqual({ search: 0, run: null });
      expect(text('run-time-a')).toBe('—');
      for (let i = 1; i < hunt.events.length; i++) runner.stepForward();
      expect(trackA.completed).toBe(false);
      expect(trackA.liveTimes.search).toBeCloseTo(search!, 8);
      expect(trackA.liveTimes.run).toBeCloseTo(run!, 8);
      runner.restart();
    }
    runner.skipToEnd();
    expect(trackA.liveTimes).toEqual({ search, run });
    expect(text('run-time-a')).toBe(`${run!.toFixed(2)} s`);
    expect(text('search-time-b')).toBe('—');
  });

  it('show a dash for what a mouse does not do, and no winner in that row', () => {
    const runner = show(hunt, astar);
    runner.skipToEnd();
    expect(text('search-time-b')).toBe('—');
    expect(text('run-time-b')).toBe(text('run-time-a')); // Both end up on the shortest route.
    for (const id of ['search-time-a', 'search-time-b', 'run-time-a', 'run-time-b']) {
      expect(cell(id).classList.contains('text-emerald-300')).toBe(false);
    }
  });

  it('switch to minutes and hours when they get long', () => {
    // A corridor walked to and fro, one cell each way
    const shown = (seconds: number) => {
      const trips = Math.round(seconds / (2 * (TURN_ROUND_SECONDS + straightSeconds(1))));
      const events = walk(0, Array.from({ length: 2 * trips }, (_, i) => [i % 2 ? -EAST : EAST]));
      const runner = show({ ...hunt, events, finalPath: [], metrics: { ...hunt.metrics, legSteps: undefined } }, null);
      runner.skipToEnd();
      return text('search-time-a');
    };
    expect(shown(59)).toMatch(/^5\d\.\d\d s$/);
    expect(shown(125)).toMatch(/^2 min 0\d s$/);
    expect(shown(3900)).toMatch(/^1 h 0\d min$/);
  });
});

describe('An exported run', () => {
  it('holds the times', () => {
    const exported = createDebugRunExport({
      seed: 'driving',
      sizePreset: 'small',
      generatorId: 'recursive-dfs',
      generatorName: 'DFS',
      maze: input.maze,
      startIndex: input.start,
      exitIndex: input.exit,
      shortestPathLength: input.shortestPathLength,
      routeLengths: input.routeLengths,
      solverA: hunt,
      solverB: astar,
    });
    const { search, run } = timeRun(hunt);
    expect(exported.solvers.solverA.times).toEqual({ search, run });
    expect(exported.solvers.solverB!.times!.search).toBeNull();
    expect(parseDebugRunJson(serializeDebugRun(exported)).solverA).toEqual(hunt);
  });

  it('from before there were times still opens, and its walk gives them', () => {
    // Exported by the app before version 4.
    const file = readFileSync('tests/fixtures/runVersion3.json', 'utf8');
    expect(JSON.parse(file).schemaVersion).toBe(3);
    const { solverA } = parseDebugRunJson(file);
    expect(solverA.metrics.legSteps).toEqual({ explore: 155, return: 19, run: 37 });
    const { search, run } = timeRun(solverA);
    expect(search).toBeGreaterThan(88 * NEW_CELL_SECONDS - NEW_CELL_SECONDS);
    expect(run).toBeLessThan(37 * straightSeconds(1));
  });
});

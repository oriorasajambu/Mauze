// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { MAUZE_AI_V4, OPENING_DIM } from '../src/core/ai/contract';
import { compileMauzeAiModel } from '../src/core/ai/inference';
import { chooseByFloodFill } from '../src/core/ai/openingChoice';
import { parseSafetensors, serializeSafetensors } from '../src/core/ai/safetensors';
import type { MoveLeg } from '../src/core/events';
import { MAZE_SIZE_PRESETS, computeBfsDistances, getAccessibleNeighbors } from '../src/core/maze';
import { createHuntSolverPlugin } from '../src/core/solvers/huntSolver';
import { createSafetensorsSolverPlugin } from '../src/core/solvers/safetensorsSolver';
import { type SolverRunOutput, solverRegistry } from '../src/core/solvers/registry';
import { Runner, type RunnerCallbacks } from '../src/engine/runner';
import { Controls, type ControlsCallbacks } from '../src/ui/controls';
import { createDebugRunExport, parseDebugRunJson, serializeDebugRun } from '../src/ui/exportRun';

const hunter = createHuntSolverPlugin({
  id: 'hunter',
  name: 'Hunter',
  shortName: 'Hunter',
  category: 'classic',
  description: 'For tests',
  chooseOpening: chooseByFloodFill,
});

// The mouse first reaches the exit of this maze by a longer way than the one it runs in the end.
const input = buildSeededRoutes('hunt-playback-3', MAZE_SIZE_PRESETS.medium, 3);
const hunt = hunter.solve(input);
const astar = solverRegistry.get('astar').solve(input);
/** The same kind of mouse with a model, whose score is simply the first input */
const modelHunt = createSafetensorsSolverPlugin(
  compileMauzeAiModel(
    parseSafetensors(
      serializeSafetensors(
        [
          {
            name: 'score.weight',
            shape: [1, OPENING_DIM],
            data: Float32Array.from({ length: OPENING_DIM }, (_, i) => Number(i === 0)),
          },
        ],
        { contract: MAUZE_AI_V4.version },
      ),
    ),
  ),
  { solverId: 'model' },
).solve(input);

function load(solverA: SolverRunOutput, solverB: SolverRunOutput | null = null, callbacks: RunnerCallbacks = {}): Runner {
  const runner = new Runner(callbacks);
  runner.loadSession({
    finalMaze: input.maze,
    carveEvents: [],
    startIndex: input.start,
    exitIndex: input.exit,
    shortestPathLength: input.shortestPathLength,
    distancesFromStart: computeBfsDistances(input.maze, input.start).distances,
    solverA,
    solverB,
  });
  return runner;
}

/** Steps on until the mouse has taken its first step of `leg`. */
function stepInto(runner: Runner, leg: MoveLeg): void {
  while (runner.getSnapshot().trackA.leg !== leg) runner.stepForward();
}

describe('Playing a mouse that explores first and then runs', () => {
  it('draws a trail without gaps from Start to the mouse, on every step of a maze with loops', () => {
    const runner = load(hunt);
    const { trackA } = runner.getSnapshot();
    const legs = new Set<MoveLeg | null>();
    const waysOn = Array.from(input.maze.walls, (_, cell) => getAccessibleNeighbors(input.maze, cell));
    let runSteps = 0;
    while (!trackA.completed) {
      runner.stepForward();
      legs.add(trackA.leg);
      const { activeTrail, currentCell, leg } = trackA;
      expect(activeTrail[0]).toBe(input.start);
      expect(activeTrail.at(-1)).toBe(currentCell);
      expect(activeTrail.findIndex((cell, i) => i > 0 && !waysOn[activeTrail[i - 1]].includes(cell))).toBe(-1);
      if (leg === 'run' && !trackA.completed) {
        runSteps++;
        expect(activeTrail).toEqual(hunt.finalPath.slice(0, runSteps + 1));
      }
    }
    expect([...legs]).toEqual(['explore', 'return', 'run']);
    expect(runSteps).toBe(input.shortestPathLength);
    expect(trackA.activeTrail).toEqual(hunt.finalPath);
  });

  it('counts up to the recorded metrics, and starts over on Restart', () => {
    const runner = load(hunt);
    const { trackA } = runner.getSnapshot();
    const { stepsTaken, cellsExplored, backtrackCount, legSteps } = hunt.metrics;
    for (let round = 0; round < 2; round++) {
      expect(trackA.leg).toBe('explore');
      expect(trackA.activeTrail).toEqual([input.start]);
      expect(trackA.liveMetrics).toMatchObject({ stepsTaken: 0, legSteps: { explore: 0, return: 0, run: 0 } });

      // One event before the end: every step is walked, and the final metrics are not copied in yet.
      for (let i = 1; i < hunt.events.length; i++) runner.stepForward();
      expect(trackA.completed).toBe(false);
      expect(trackA.liveMetrics).toMatchObject({ stepsTaken, cellsExplored, backtrackCount, legSteps });
      runner.restart();
    }
    expect(trackA.finalMetrics).toEqual(hunt.metrics);
  });

  it('ends the same with Skip to End, and leaves the recorded run alone', () => {
    const recorded = JSON.stringify(hunt);
    const runner = load(hunt);
    stepInto(runner, 'run');
    runner.skipToEnd();
    runner.restart();
    runner.skipToEnd();
    const { trackA } = runner.getSnapshot();
    expect(trackA.activeTrail).toEqual(hunt.finalPath);
    expect(trackA.liveMetrics).toEqual(hunt.metrics);
    expect(JSON.stringify(hunt)).toBe(recorded);
  });
});

describe('The stats of a mouse that explores first and then runs', () => {
  const text = (id: string) => document.querySelector(`#mz-m-${id}`)?.textContent;
  const isHidden = (id: string) => document.querySelector(`#mz-${id}`)!.classList.contains('hidden');
  const number = (value: number) => value.toLocaleString();
  const { explore, return: back, run } = hunt.metrics.legSteps!;

  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
  });

  function show(solverA: SolverRunOutput, solverB: SolverRunOutput | null): Runner {
    const controls = new Controls(
      {
        container: document.querySelector<HTMLElement>('#app')!,
        generators: [],
        solvers: solverRegistry.list(),
        initialSeed: 'hunt-playback',
        initialSize: 'medium',
        initialGen: 'recursive-dfs',
        initialSolverA: 'astar',
        initialSolverB: 'none',
        initialSpeedIndex: 0,
        initialAnimateCarve: false,
      },
      {} as ControlsCallbacks,
    );
    return load(solverA, solverB, { onUpdate: (snapshot) => controls.updateSnapshot(snapshot, null) });
  }

  it('name what it is doing and count the search and the fast run apart', () => {
    const runner = show(hunt, astar);
    expect(isHidden('search-row')).toBe(false);
    expect(isHidden('fast-run-row')).toBe(false);
    expect(text('status-a')).toBe('Ready');

    stepInto(runner, 'return');
    expect(text('status-a')).toBe('Walking back');
    expect(text('search-a')).toBe(number(explore + 1));
    expect(text('fast-run-a')).toBe('—');

    stepInto(runner, 'run');
    expect(text('status-a')).toBe('Fast run');
    expect(text('search-a')).toBe(number(explore + back));
    expect(text('fast-run-a')).toBe('1');

    runner.restart();
    runner.stepForward();
    expect(text('status-a')).toBe('Exploring');
    expect(text('fast-run-a')).toBe('—');
    // It has no model, so there is nothing to say about scores.
    runner.stepForward();
    expect(isHidden('logits-panel')).toBe(true);

    runner.skipToEnd();
    expect(text('status-a')).toBe('Solved');
    expect(text('steps-a')).toBe(number(explore + back + run));
    expect(text('search-a')).toBe(number(explore + back));
    expect(text('fast-run-a')).toBe(number(input.shortestPathLength));
  });

  it('show the steps of any other mouse as its search, with a dash for the fast run', () => {
    const runner = show(astar, hunt);
    runner.skipToEnd();
    expect(text('search-a')).toBe(text('steps-a'));
    expect(text('fast-run-a')).toBe('—');
    expect(text('fast-run-b')).toBe(number(run));
  });

  it('say what its model chose from while it explores, and stay quiet on the way back', () => {
    const runner = show(modelHunt, null);
    const { trackA } = runner.getSnapshot();
    const shown = new Set<string | null | undefined>();
    const panel = () => document.querySelector('#mz-logits-val-a')?.textContent;
    runner.stepForward();
    while (trackA.leg === 'explore') {
      runner.stepForward();
      if (trackA.leg !== 'explore') break;
      expect(isHidden('logits-panel')).toBe(false);
      const { openings, score } = trackA.lastChoice!;
      expect(panel()).toBe(openings === 1 ? 'Only one opening left' : `${openings} openings · lowest ${score!.toFixed(2)}`);
      shown.add(panel());
    }
    expect(shown.size).toBeGreaterThan(10);
    expect(document.querySelector('#mz-logits-title')?.textContent).toBe('AI Opening Scores');
    expect(isHidden('logits-panel')).toBe(true);
    runner.restart();
    expect(trackA.lastChoice).toBeNull();
  });

  it('are gone when no such mouse races', () => {
    const runner = show(hunt, null);
    expect(text('search-b')).toBe('—');
    runner.updateSolvers(astar, null);
    expect(isHidden('search-row')).toBe(true);
    expect(isHidden('fast-run-row')).toBe(true);
    runner.stepForward();
    expect(text('status-a')).toBe('Running');
  });
});

describe('An exported run of a mouse that explores first and then runs', () => {
  const exported = createDebugRunExport({
    seed: 'hunt-playback',
    sizePreset: 'medium',
    generatorId: 'recursive-dfs',
    generatorName: 'DFS',
    maze: input.maze,
    startIndex: input.start,
    exitIndex: input.exit,
    shortestPathLength: input.shortestPathLength,
    routeLengths: input.routeLengths,
    solverA: modelHunt,
    solverB: astar,
  });

  it('comes back the same, legs included', () => {
    expect(exported.schemaVersion).toBe(5);
    const { solverA, solverB } = parseDebugRunJson(serializeDebugRun(exported));
    expect(solverA).toEqual(modelHunt);
    expect(solverB).toEqual(astar);
  });

  it('is not made up for a file of version 2, which still opens with its routes', () => {
    // Exported by the app before version 3.
    const file = readFileSync('tests/fixtures/runVersion2.json', 'utf8');
    expect(JSON.parse(file).schemaVersion).toBe(2);
    const { routeLengths, solverA } = parseDebugRunJson(file);
    expect(routeLengths).toEqual([22, 26]);
    expect(solverA.metrics.solved).toBe(true);
    expect(solverA.metrics).not.toHaveProperty('legSteps');
  });
});

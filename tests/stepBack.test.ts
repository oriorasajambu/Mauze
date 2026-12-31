import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { buildSeededMaze, buildSeededRoutes } from '../scripts/seededMaze';
import { generatorRegistry } from '../src/core/generators/registry';
import { MAZE_SIZE_PRESETS, computeBfsDistances } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { BUILT_IN_MODELS } from '../src/core/solvers/builtInSolver';
import { createModelSolver } from '../src/core/solvers/modelSolver';
import { type SolverRunInput, type SolverRunOutput, solverRegistry } from '../src/core/solvers/registry';
import { type MouseTrackState, Runner, type RunnerSessionInput } from '../src/engine/runner';

const astar = solverRegistry.get('astar');
const bfs = solverRegistry.get('bfs');
const aiMice = BUILT_IN_MODELS.map(({ codename, filename, solverId }) => ({
  codename,
  mouse: createModelSolver({ bytes: readFileSync(`public/models/${filename}`), filename, options: { solverId } }),
}));

function load(
  { maze, start, exit, shortestPathLength }: SolverRunInput,
  solverA: SolverRunOutput,
  solverB: SolverRunOutput | null = null,
): Runner {
  const runner = new Runner();
  runner.loadSession({
    finalMaze: maze,
    carveEvents: [],
    startIndex: start,
    exitIndex: exit,
    shortestPathLength,
    distancesFromStart: computeBfsDistances(maze, start).distances,
    solverA,
    solverB,
  });
  return runner;
}

/** Everything about a mouse that changes while it is played, whatever that is, as one text to compare */
function describeTrack(track: MouseTrackState | null): string {
  if (!track) return 'none';
  const { events, timedRun, finalMetrics, modelMeta, ...progress } = track;
  return JSON.stringify(progress, (_, value) => (ArrayBuffer.isView(value) ? (value as Uint8Array).join('') : value));
}

function describeRun(runner: Runner): string {
  const { phase, isPlaying, solveStepCurrent, solveProgress, trackA, trackB } = runner.getSnapshot();
  return [phase, isPlaying, solveStepCurrent, solveProgress, describeTrack(trackA), describeTrack(trackB)].join('\n');
}

/** Play to the end one step at a time, and describe every step on the way. */
function playForward(runner: Runner): string[] {
  const steps = [describeRun(runner)];
  while (runner.getSnapshot().phase !== 'finished') {
    runner.stepForward();
    steps.push(describeRun(runner));
  }
  return steps;
}

describe('Stepping back through a run', () => {
  const input = buildSeededRoutes('step-back', MAZE_SIZE_PRESETS.medium, 3);

  it.each(aiMice)('goes through every step of $codename and A* again, down to the start', ({ mouse }) => {
    const runner = load(input, mouse.solve(input), astar.solve(input));
    const steps = playForward(runner);
    const { trackA, trackB } = runner.getSnapshot();
    expect(trackA.events.length).not.toBe(trackB!.events.length);

    for (let step = steps.length - 2; step >= 0; step--) {
      runner.stepBackward();
      if (describeRun(runner) !== steps[step]) expect(describeRun(runner), `step ${step}`).toBe(steps[step]);
    }
    const { phase, solveStepCurrent } = runner.getSnapshot();
    expect([phase, solveStepCurrent]).toEqual(['ready', 0]);
  });

  it('gives the same steps wherever it is used, and in any order with the other buttons', () => {
    const { mouse } = aiMice.find(({ codename }) => codename === 'Fluxion')!;
    const runner = load(input, mouse.solve(input), bfs.solve(input));
    const steps = playForward(runner);
    expect(steps.length).toBeGreaterThan(600); // So that no single checkpoint serves all of it
    const rng = createRng('any-order');
    for (let i = 0; i < 60; i++) {
      const jump = rng.next();
      if (jump < 0.1) runner.skipToEnd();
      else if (jump < 0.15) runner.restart();
      const isBack = rng.next() < 0.6;
      const count = Math.floor(rng.next() * (rng.next() < 0.2 ? 700 : 8));
      for (let k = 0; k < count; k++) isBack ? runner.stepBackward() : runner.stepForward();
      const { solveStepCurrent } = runner.getSnapshot();
      expect(describeRun(runner) === steps[solveStepCurrent], `after move ${i}, at step ${solveStepCurrent}`).toBe(true);
    }
  });

  it('pauses a run that is playing, and Play goes on from there', () => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const runner = load(input, astar.solve(input));
    for (let i = 0; i < 10; i++) runner.stepForward();
    runner.play();
    runner.stepBackward();
    expect(runner.getSnapshot()).toMatchObject({ phase: 'solving', isPlaying: false, solveStepCurrent: 9 });
    runner.play();
    expect(runner.getSnapshot()).toMatchObject({ phase: 'solving', isPlaying: true, solveStepCurrent: 9 });
    vi.unstubAllGlobals();
  });

  it('does nothing at the start, and starts afresh with other mice', () => {
    const runner = load(input, bfs.solve(input));
    const atStart = describeRun(runner);
    runner.stepBackward();
    expect(describeRun(runner)).toBe(atStart);

    runner.skipToEnd();
    runner.stepBackward();
    runner.updateSolvers(astar.solve(input), null);
    const steps = playForward(runner);
    runner.stepBackward();
    expect(describeRun(runner)).toBe(steps.at(-2));
  });
});

describe('Stepping back while the maze is carved', () => {
  const { width, height } = MAZE_SIZE_PRESETS.small;
  const { maze, start, exit, shortestPathLength } = buildSeededMaze('carve-back', MAZE_SIZE_PRESETS.small);
  const { events: carveEvents } = generatorRegistry
    .get('recursive-dfs')
    .generate({ width, height, rng: createRng('carve-back').fork('generator') });
  const session: RunnerSessionInput = {
    finalMaze: maze,
    carveEvents,
    startIndex: start,
    exitIndex: exit,
    shortestPathLength,
    distancesFromStart: computeBfsDistances(maze, start).distances,
    solverA: astar.solve({ maze, start, exit, shortestPathLength, rng: createRng('carve-back') }),
    solverB: null,
  };

  it('closes the walls again, one by one, and shows each maze', () => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    let drawn = '';
    const runner = new Runner({
      onMazeReset: ({ walls }) => (drawn = walls.join()),
      onMazeCarveBatch: ({ walls }) => (drawn = walls.join()),
    });
    const describeCarving = () => {
      const { phase, isPlaying, carveCursor, carveHeadCell, workingMaze } = runner.getSnapshot();
      expect(drawn).toBe(workingMaze.walls.join());
      return [phase, isPlaying, carveCursor, carveHeadCell, drawn].join('\n');
    };
    runner.loadSession(session, { animateCarve: true });
    runner.pause();

    const steps = [describeCarving()];
    for (let i = 0; i < 200; i++) {
      runner.stepForward();
      steps.push(describeCarving());
    }
    expect(new Set(steps.map((step) => step.split('\n')[4])).size).toBeGreaterThan(100);
    for (const step of steps.reverse().slice(1)) {
      runner.stepBackward();
      expect(describeCarving() === step).toBe(true);
    }
    runner.stepBackward();
    expect(describeCarving()).toBe(steps.at(-1));

    // Once the maze is there, the mice are at their first step, and nothing is before that.
    runner.skipToEnd();
    runner.stepBackward();
    expect(runner.getSnapshot()).toMatchObject({ phase: 'ready', carveCursor: carveEvents.length });
    vi.unstubAllGlobals();
  });
});

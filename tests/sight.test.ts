import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSeededMaze, buildSeededRoutes } from '../scripts/seededMaze';
import { compileMauzeAiModel } from '../src/core/ai/inference';
import { parseSafetensors } from '../src/core/ai/safetensors';
import { buildSampleSafetensorsBytes } from '../src/core/ai/sampleModel';
import { MAZE_SIZE_PRESETS, type MazeGrid, computeBfsDistances } from '../src/core/maze';
import { markView, viewSizeOf } from '../src/core/sight';
import { BUILT_IN_MODELS } from '../src/core/solvers/builtInSolver';
import { type SolverRunInput, type SolverRunOutput, solverRegistry } from '../src/core/solvers/registry';
import { createSafetensorsSolverPlugin } from '../src/core/solvers/safetensorsSolver';
import { Runner } from '../src/engine/runner';
import { createDebugRunExport, parseDebugRunJson, serializeDebugRun } from '../src/ui/exportRun';

const aiSolver = (solverId: string, file: Uint8Array) =>
  createSafetensorsSolverPlugin(compileMauzeAiModel(parseSafetensors(file)), { solverId });
const builtIns = BUILT_IN_MODELS.map(({ codename, filename }) => aiSolver(codename, readFileSync(`public/models/${filename}`)));
const [axion, , cypher] = builtIns;
const astar = solverRegistry.get('astar');
const solvers = [astar, solverRegistry.get('bfs'), ...builtIns, aiSolver('Demo model', buildSampleSafetensorsBytes())];

function sessionFor(input: SolverRunInput, solverA: SolverRunOutput, solverB: SolverRunOutput | null = null) {
  return {
    finalMaze: input.maze,
    carveEvents: [],
    startIndex: input.start,
    exitIndex: input.exit,
    shortestPathLength: input.shortestPathLength,
    distancesFromStart: computeBfsDistances(input.maze, input.start).distances,
    solverA,
    solverB,
  };
}

function load(input: SolverRunInput, solverA: SolverRunOutput, solverB: SolverRunOutput | null = null): Runner {
  const runner = new Runner();
  runner.loadSession(sessionFor(input, solverA, solverB));
  return runner;
}

/** The marked cells of both mice, copied, because the runner goes on writing in its own. */
function seenBy(runner: Runner): number[][] {
  const { trackA, trackB } = runner.getSnapshot();
  return [trackA, trackB].map((track) => (track ? cellsIn(track.seen) : []));
}

function cellsIn(marks: Uint8Array): number[] {
  return [...marks.keys()].filter((cell) => marks[cell] !== 0);
}

function viewFrom(maze: MazeGrid, cell: number, viewSize: number): number[] {
  const marks = new Uint8Array(maze.walls.length);
  markView(marks, maze, cell, viewSize);
  return cellsIn(marks);
}

/** The same maze, noting every cell whose walls are read */
function watchReads(maze: MazeGrid): { maze: MazeGrid; read: Set<number> } {
  const read = new Set<number>();
  const walls = new Proxy(maze.walls, {
    get(target, key) {
      const cell = typeof key === 'string' ? Number(key) : Number.NaN;
      if (Number.isInteger(cell)) read.add(cell);
      return Reflect.get(target, key, target);
    },
  });
  return { maze: { ...maze, walls }, read };
}

describe('What a mouse sees', () => {
  it('is cut off at the edge of the maze', () => {
    const { maze } = buildSeededMaze('edges', MAZE_SIZE_PRESETS.small);
    expect(viewFrom(maze, 0, 1)).toEqual([0]);
    expect(viewFrom(maze, 0, 3)).toEqual([0, 1, 15, 16]);
    expect(viewFrom(maze, 224, 3)).toEqual([208, 209, 223, 224]);
    expect(viewFrom(maze, 7 * 15 + 7, 7)).toHaveLength(49);
  });

  it.each(solvers.map((solver) => [solver.id, solver] as const))(
    'is every cell whose walls %s read, and no other',
    (_, solver) => {
      for (const preset of [MAZE_SIZE_PRESETS.small, MAZE_SIZE_PRESETS.medium]) {
        for (const routes of [1, 2, 3] as const) {
          const seed = `sight-${preset.key}`;
          const input = routes === 1 ? buildSeededMaze(seed, preset) : buildSeededRoutes(seed, preset, routes);
          const { maze, read } = watchReads(input.maze);
          const run = solver.solve({ ...input, maze });
          expect(run.metrics.solved).toBe(true);

          // The run is over once the mouse steps on the exit, so it never looks around there. POV shows that view too.
          const beforeExit = { ...run, events: run.events.slice(0, -2) };
          const runner = load(input, beforeExit);
          runner.skipToEnd();
          expect(seenBy(runner)[0]).toEqual([...read].sort((a, b) => a - b));
        }
      }
    },
  );
});

describe('What the runner marks as seen', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const input = buildSeededRoutes('sight-playback', MAZE_SIZE_PRESETS.medium, 2);
  const runA = astar.solve(input);
  const runB = cypher.solve(input);

  it('starts with the view from the start, for each mouse its own', () => {
    const runner = load(input, runA, runB);
    const atStart = [[input.start], viewFrom(input.maze, input.start, 11)];
    expect(seenBy(runner)).toEqual(atStart);

    runner.skipToEnd();
    expect(seenBy(runner)).not.toEqual(atStart);
    runner.restart();
    expect(seenBy(runner)).toEqual(atStart);

    runner.skipToEnd();
    runner.releaseMice(false);
    expect(seenBy(runner)).toEqual(atStart);

    runner.updateSolvers(runB, null);
    expect(seenBy(runner)).toEqual([atStart[1], []]);
  });

  it('grows with every step and ends the same however the run is played', () => {
    const skipped = load(input, runA, runB);
    skipped.skipToEnd();

    const stepped = load(input, runA, runB);
    let before = seenBy(stepped);
    while (stepped.getSnapshot().phase !== 'finished') {
      stepped.stepForward();
      const after = seenBy(stepped);
      after.forEach((cells, mouse) => expect(cells).toEqual(expect.arrayContaining(before[mouse])));
      before = after;
    }
    expect(before).toEqual(seenBy(skipped));

    // Play at 100x, frame by frame
    let nextFrame: FrameRequestCallback = () => {};
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      nextFrame = callback;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const played = load(input, runA, runB);
    played.setSpeedIndex(6);
    played.play();
    for (let now = performance.now(), frame = 0; frame < 1000 && played.getSnapshot().isPlaying; frame++) {
      nextFrame((now += 16));
    }
    expect(played.getSnapshot().phase).toBe('finished');
    expect(seenBy(played)).toEqual(seenBy(skipped));
  });

  it('is right for an imported run, and falls back to the cells the mouse was in', () => {
    const run = axion.solve(input);
    const direct = load(input, run);
    direct.skipToEnd();

    const exported = createDebugRunExport({
      seed: 'sight-playback',
      sizePreset: 'medium',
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
    const imported = parseDebugRunJson(serializeDebugRun(exported)).solverA;
    expect(viewSizeOf(imported)).toBe(7);
    const replayed = load(input, imported);
    replayed.skipToEnd();
    expect(seenBy(replayed)).toEqual(seenBy(direct));

    const { modelMeta: _, ...unnamed } = imported;
    const narrow = load(input, unnamed);
    narrow.skipToEnd();
    expect(seenBy(narrow)[0]).toEqual(cellsIn(narrow.getSnapshot().trackA.explored));
    expect(viewSizeOf({ modelMeta: { contractVersion: 'someone-elses-v9' } })).toBe(1);
  });
});

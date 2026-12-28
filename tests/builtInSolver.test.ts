import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { generatorRegistry } from '../src/core/generators/registry';
import { MAZE_SIZE_PRESETS, pickFarthestDeadEndExit, pickRandomStart } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import {
  BUILT_IN_MODEL_FILENAME,
  BUILT_IN_SOLVER_ID,
  createBuiltInSolver,
  isLazySolver,
} from '../src/core/solvers/builtInSolver';
import { solverRegistry } from '../src/core/solvers/registry';
import { createDebugRunExport, parseDebugRunJson, serializeDebugRun } from '../src/ui/exportRun';
import { parseHashString, serializeHashState } from '../src/ui/urlState';

const modelBytes = readFileSync(`public/models/${BUILT_IN_MODEL_FILENAME}`);

function buildMaze(seed: string, size: keyof typeof MAZE_SIZE_PRESETS) {
  const { width, height } = MAZE_SIZE_PRESETS[size];
  const rng = createRng(seed);
  const { maze } = generatorRegistry.get('recursive-dfs').generate({ width, height, rng });
  const start = pickRandomStart(maze, rng);
  const { exitIndex, shortestPathLength } = pickFarthestDeadEndExit(maze, start, rng);
  return { maze, start, exit: exitIndex, shortestPathLength, rng };
}

describe('Built-in Mauze AI', () => {
  it('is offered beside A* and BFS and survives a shared link', () => {
    expect(solverRegistry.list().map((solver) => solver.id)).toEqual(['astar', 'bfs', BUILT_IN_SOLVER_ID]);

    const state = parseHashString('#seed=abc&size=big&gen=recursive-dfs&solverA=mauze-ai&solverB=bfs');
    expect(state.solverA).toBe(BUILT_IN_SOLVER_ID);
    expect(parseHashString(serializeHashState(state))).toEqual(state);
  });

  it('downloads its model once, on first use', async () => {
    const fetchModel = vi.fn(async () => modelBytes);
    const solver = createBuiltInSolver(fetchModel);

    expect(isLazySolver(solver)).toBe(true);
    expect(solver.isReady).toBe(false);
    expect(fetchModel).not.toHaveBeenCalled();
    expect(() => solver.solve(buildMaze('early', 'small'))).toThrow(/before its model finished loading/);

    await Promise.all([solver.load(), solver.load()]);
    await solver.load();
    expect(solver.isReady).toBe(true);
    expect(fetchModel).toHaveBeenCalledTimes(1);
  });

  it('can be retried after a failed download', async () => {
    const fetchModel = vi.fn(async () => modelBytes);
    fetchModel.mockRejectedValueOnce(new Error('offline'));
    const solver = createBuiltInSolver(fetchModel);

    await expect(solver.load()).rejects.toThrow('offline');
    expect(solver.isReady).toBe(false);
    await solver.load();
    expect(solver.isReady).toBe(true);
  });

  it('stays under the 2 MB target and solves every size, and its run survives a JSON round trip', async () => {
    expect(modelBytes.byteLength).toBeLessThan(2 * 1024 * 1024);
    const solver = createBuiltInSolver(async () => modelBytes);
    await solver.load();

    for (const size of Object.keys(MAZE_SIZE_PRESETS) as Array<keyof typeof MAZE_SIZE_PRESETS>) {
      const input = buildMaze(`built-in-${size}`, size);
      const run = solver.solve(input);
      expect(run.metrics.solved, size).toBe(true);

      const bundle = createDebugRunExport({
        seed: `built-in-${size}`,
        sizePreset: size,
        generatorId: 'recursive-dfs',
        generatorName: 'DFS',
        maze: input.maze,
        startIndex: input.start,
        exitIndex: input.exit,
        shortestPathLength: input.shortestPathLength,
        solverA: run,
        solverAConfig: solver.config,
        solverB: null,
      });
      const restored = parseDebugRunJson(serializeDebugRun(bundle));
      expect(restored.solverA.solverId).toBe(BUILT_IN_SOLVER_ID);
      expect(restored.solverA.metrics).toEqual(run.metrics);
      expect(restored.solverA.events).toEqual(run.events);
      expect(restored.solverA.modelMeta?.filename).toBe(BUILT_IN_MODEL_FILENAME);
    }
  });
});

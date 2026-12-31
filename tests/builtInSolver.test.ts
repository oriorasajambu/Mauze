import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseSafetensors } from '../src/core/ai/safetensors';
import { generatorRegistry } from '../src/core/generators/registry';
import { MAZE_SIZE_PRESETS, pickFarthestDeadEndExit, pickRandomStart } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import {
  BUILT_IN_MODELS,
  createBuiltInSolver,
  isLazySolver,
} from '../src/core/solvers/builtInSolver';
import { solverRegistry } from '../src/core/solvers/registry';
import { createDebugRunExport, parseDebugRunJson, serializeDebugRun } from '../src/ui/exportRun';
import { parseHashString, serializeHashState } from '../src/ui/urlState';

const [AXION] = BUILT_IN_MODELS;
const readModel = (filename: string) => readFileSync(`public/models/${filename}`);
const modelBytes = readModel(AXION.filename);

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
    expect(solverRegistry.list().map(({ id, name }) => [id, name]).slice(2)).toEqual([
      ['mauze-ai', 'Mauze AI (Axion)'], // links from before Baryon say `mauze-ai` and mean Axion
      ['mauze-ai-baryon', 'Mauze AI (Baryon)'],
      ['mauze-ai-cypher', 'Mauze AI (Cypher)'],
      ['mauze-ai-dexis', 'Mauze AI (Dexis)'],
      ['mauze-ai-echelon', 'Mauze AI (Echelon)'],
      ['mauze-ai-fluxion', 'Mauze AI (Fluxion)'],
      ['mauze-ai-genos', 'Mauze AI (Genos)'],
    ]);

    const state = parseHashString('#seed=abc&size=big&gen=recursive-dfs&solverA=mauze-ai&solverB=mauze-ai-baryon');
    expect([state.solverA, state.solverB]).toEqual(['mauze-ai', 'mauze-ai-baryon']);
    expect(parseHashString(serializeHashState(state))).toEqual(state);
    expect(parseHashString('#solverA=mauze-ai-cypher').solverA).toBe('mauze-ai-cypher');
    expect(parseHashString('#solverA=mauze-ai-dexis').solverA).toBe('mauze-ai-dexis');
  });

  it('downloads its model once, on first use', async () => {
    const fetchModel = vi.fn(async () => modelBytes);
    const solver = createBuiltInSolver(AXION, fetchModel);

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
    const solver = createBuiltInSolver(AXION, fetchModel);

    await expect(solver.load()).rejects.toThrow('offline');
    expect(solver.isReady).toBe(false);
    await solver.load();
    expect(solver.isReady).toBe(true);
  });

  it.each(BUILT_IN_MODELS)('$codename is under 2 MB, solves every size, and its run survives JSON', async (model) => {
    const bytes = readModel(model.filename);
    expect(bytes.byteLength).toBeLessThan(2 * 1024 * 1024);
    expect(parseSafetensors(bytes, model.filename).metadata.codename).toBe(model.codename);
    const solver = createBuiltInSolver(model, async () => bytes);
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
        routeLengths: [input.shortestPathLength],
        solverA: run,
        solverAConfig: solver.config,
        solverB: null,
      });
      const restored = parseDebugRunJson(serializeDebugRun(bundle));
      expect(restored.solverA.solverId).toBe(model.solverId);
      expect(restored.solverA.metrics).toEqual(run.metrics);
      expect(restored.solverA.events).toEqual(run.events);
      expect(restored.solverA.modelMeta?.filename).toBe(model.filename);
    }
  }, 20_000);
});

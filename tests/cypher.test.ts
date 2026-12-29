import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildCypherModel } from '../scripts/cypherModel';
import { buildSeededMaze } from '../scripts/seededMaze';
import { MAUZE_AI_V3 } from '../src/core/ai/contract';
import { compileMauzeAiModel } from '../src/core/ai/inference';
import { parseSafetensors } from '../src/core/ai/safetensors';
import { MAZE_SIZE_PRESETS, type MazeSizeKey, computeBfsDistances } from '../src/core/maze';
import { createSafetensorsSolverPlugin } from '../src/core/solvers/safetensorsSolver';
import { Runner } from '../src/engine/runner';
import { createDebugRunExport, parseDebugRunJson, serializeDebugRun } from '../src/ui/exportRun';

const baryonFile = parseSafetensors(readFileSync('public/models/mauze-ai-baryon.safetensors'), 'baryon.safetensors');
const cypherFile = parseSafetensors(buildCypherModel(), 'cypher.safetensors');
const cypher = createSafetensorsSolverPlugin(compileMauzeAiModel(cypherFile), { solverId: 'cypher' });

describe('Cypher', () => {
  it("is Baryon's network, tensor for tensor, under its own name and contract", () => {
    // The file that ships is the one the script writes.
    expect(readFileSync('public/models/mauze-ai-cypher.safetensors').equals(buildCypherModel())).toBe(true);
    expect([...cypherFile.tensors]).toEqual([...baryonFile.tensors]);
    expect(cypherFile.metadata).toEqual({
      ...baryonFile.metadata,
      contract: MAUZE_AI_V3.version,
      codename: 'Cypher',
      description: expect.stringContaining("Baryon's network"),
    });
  });

  it.each<[MazeSizeKey, number[]]>([
    ['small', [137, 149, 119, 107, 138, 97, 97, 142, 125, 80]],
    ['medium', [440, 480, 428, 615, 280]],
    ['big', [890, 1871]],
    ['massive', [4380]],
  ])('takes the recorded number of steps on %s mazes', (size, steps) => {
    // The first mazes of a run whose totals two separate versions of the map rule agree on.
    const runs = steps.map((_, i) => cypher.solve(buildSeededMaze(`cypher-final-${size}-${i}`, MAZE_SIZE_PRESETS[size])));
    expect(runs.map(({ metrics }) => metrics.solved)).toEqual(steps.map(() => true));
    expect(runs.map(({ metrics }) => metrics.stepsTaken)).toEqual(steps);
  });

  it('records scores only where it asked the model, and an exported run replays the difference', () => {
    const { maze, start, exit, shortestPathLength, rng } = buildSeededMaze('cypher-replay', MAZE_SIZE_PRESETS.small);
    const run = cypher.solve({ maze, start, exit, shortestPathLength, rng });
    const moves = run.events.filter((event) => event.type === 'move');
    expect(moves.some(({ logits }) => logits)).toBe(true);
    expect(moves.some((move) => !('logits' in move))).toBe(true);

    const restored = parseDebugRunJson(
      serializeDebugRun(
        createDebugRunExport({
          seed: 'cypher-replay',
          sizePreset: 'small',
          generatorId: 'recursive-dfs',
          generatorName: 'DFS',
          maze,
          startIndex: start,
          exitIndex: exit,
          shortestPathLength,
          routeLengths: [shortestPathLength],
          solverA: run,
          solverAConfig: cypher.config,
          solverB: null,
        }),
      ),
    );
    expect(restored.solverA.events).toEqual(run.events);

    const runner = new Runner();
    runner.loadSession({
      finalMaze: restored.maze,
      carveEvents: [],
      startIndex: start,
      exitIndex: exit,
      shortestPathLength,
      distancesFromStart: computeBfsDistances(maze, start).distances,
      solverA: restored.solverA,
      solverB: null,
    });
    const { trackA } = runner.getSnapshot();
    runner.stepForward(); // the start
    expect([trackA.lastLogits, trackA.onlyWayLeft]).toEqual([null, false]);
    for (const { logits } of moves) {
      runner.stepForward();
      expect([trackA.lastLogits, trackA.onlyWayLeft]).toEqual([logits ?? null, !logits]);
    }
    runner.restart();
    expect([trackA.lastLogits, trackA.onlyWayLeft]).toEqual([null, false]);
  });
});

/**
 * Fingerprints of runs by the two `mauze-ai-v1` models that ship with the app. The v1 contract is frozen, so
 * these must never change. `tests/v1Runs.test.ts` checks them against `tests/fixtures/v1Runs.json`.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { compileMauzeAiModel } from '../src/core/ai/inference';
import { parseSafetensors } from '../src/core/ai/safetensors';
import { buildSampleSafetensorsBytes } from '../src/core/ai/sampleModel';
import { MAZE_SIZE_PRESETS } from '../src/core/maze';
import { createSafetensorsSolverPlugin } from '../src/core/solvers/safetensorsSolver';
import { buildSeededMaze } from './seededMaze';

export function recordV1Runs() {
  const files = {
    axion: readFileSync('public/models/mauze-ai-axion.safetensors'),
    demo: buildSampleSafetensorsBytes(),
  };
  return Object.entries(files).flatMap(([model, bytes]) => {
    const solver = createSafetensorsSolverPlugin(compileMauzeAiModel(parseSafetensors(bytes)), { solverId: model });
    return Object.values(MAZE_SIZE_PRESETS).map((preset) => {
      const { events, metrics } = solver.solve(buildSeededMaze(`v1-${preset.key}`, preset));
      // Every move and its rounded scores
      const eventsSha256 = createHash('sha256').update(JSON.stringify(events)).digest('hex');
      return { model, size: preset.key, solved: metrics.solved, steps: metrics.stepsTaken, eventsSha256 };
    });
  });
}

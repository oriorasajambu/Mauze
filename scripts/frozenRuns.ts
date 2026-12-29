/**
 * Fingerprints of runs by the models that ship with the app, one set per frozen contract. They must never change.
 * `tests/frozenRuns.test.ts` checks them against `tests/fixtures/v1Runs.json` and `v2Runs.json`.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { compileMauzeAiModel } from '../src/core/ai/inference';
import { parseSafetensors } from '../src/core/ai/safetensors';
import { buildSampleSafetensorsBytes } from '../src/core/ai/sampleModel';
import { MAZE_SIZE_PRESETS } from '../src/core/maze';
import { createSafetensorsSolverPlugin } from '../src/core/solvers/safetensorsSolver';
import { buildSeededMaze } from './seededMaze';

function recordRuns(seedPrefix: string, files: Record<string, Uint8Array>) {
  return Object.entries(files).flatMap(([model, bytes]) => {
    const solver = createSafetensorsSolverPlugin(compileMauzeAiModel(parseSafetensors(bytes)), { solverId: model });
    return Object.values(MAZE_SIZE_PRESETS).map((preset) => {
      const { events, metrics } = solver.solve(buildSeededMaze(`${seedPrefix}-${preset.key}`, preset));
      // Every move and its rounded scores
      const eventsSha256 = createHash('sha256').update(JSON.stringify(events)).digest('hex');
      return { model, size: preset.key, solved: metrics.solved, steps: metrics.stepsTaken, eventsSha256 };
    });
  });
}

export function recordV1Runs() {
  return recordRuns('v1', {
    axion: readFileSync('public/models/mauze-ai-axion.safetensors'),
    demo: buildSampleSafetensorsBytes(),
  });
}

export function recordV2Runs() {
  return recordRuns('v2', { baryon: readFileSync('public/models/mauze-ai-baryon.safetensors') });
}

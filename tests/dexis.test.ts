import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FLOOD_FILL, loadModel } from '../scripts/comparison';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { MAUZE_AI_V4 } from '../src/core/ai/contract';
import { parseSafetensors } from '../src/core/ai/safetensors';
import { MAZE_SIZE_PRESETS } from '../src/core/maze';
import { ROUTE_COUNTS } from '../src/core/routes';

const FILE = 'public/models/mauze-ai-dexis.safetensors';
const dexis = await loadModel(FILE);
const floodFill = await loadModel(FLOOD_FILL);

describe('Dexis', () => {
  it('is a small network of its own contract', () => {
    const bytes = readFileSync(FILE);
    expect(bytes.byteLength).toBeLessThan(100_000);
    const { metadata, tensors } = parseSafetensors(bytes, FILE);
    expect(metadata).toMatchObject({ contract: MAUZE_AI_V4.version, codename: 'Dexis' });
    expect([...tensors.values()].reduce((sum, { shape }) => sum + shape.reduce((a, b) => a * b), 0)).toBe(5851);
  });

  it('searches less than flood fill, and its fast run takes the fastest route', () => {
    const searchSteps = { dexis: 0, floodFill: 0 };
    for (const routes of ROUTE_COUNTS) {
      for (let i = 0; i < 15; i++) {
        const input = buildSeededRoutes(`dexis-${i}`, MAZE_SIZE_PRESETS.medium, routes);
        for (const [name, solver] of [['dexis', dexis], ['floodFill', floodFill]] as const) {
          const { metrics, finalPath } = solver.solve(input);
          const { explore, return: walkedBack } = metrics.legSteps!;
          searchSteps[name] += explore + walkedBack;
          expect(finalPath.length - 1).toBe(input.shortestPathLength);
        }
      }
    }
    // The final comparison in training/NOTES.md has 11% fewer on Medium, over thousands of mazes.
    expect(searchSteps.dexis).toBeLessThan(searchSteps.floodFill * 0.95);
  }, 20_000);
});

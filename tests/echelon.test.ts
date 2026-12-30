import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadModel, toOutcome } from '../scripts/comparison';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { MAUZE_AI_V5 } from '../src/core/ai/contract';
import { parseSafetensors } from '../src/core/ai/safetensors';
import { MAZE_SIZE_PRESETS } from '../src/core/maze';
import { ROUTE_COUNTS } from '../src/core/routes';

const FILE = 'public/models/mauze-ai-echelon.safetensors';
const echelon = await loadModel(FILE);
const dexis = await loadModel('public/models/mauze-ai-dexis.safetensors');

describe('Echelon', () => {
  it('is a small network of its own contract', () => {
    const bytes = readFileSync(FILE);
    expect(bytes.byteLength).toBeLessThan(100_000);
    expect(parseSafetensors(bytes, FILE).metadata).toMatchObject({ contract: MAUZE_AI_V5.version, codename: 'Echelon' });
  });

  it('searches quicker than Dexis, and its fast run is the quickest there is', () => {
    const seconds = { echelon: 0, dexis: 0 };
    for (const routes of ROUTE_COUNTS) {
      for (let i = 0; i < 15; i++) {
        const input = buildSeededRoutes(`echelon-${i}`, MAZE_SIZE_PRESETS.medium, routes);
        for (const [name, solver] of [['echelon', echelon], ['dexis', dexis]] as const) {
          const search = toOutcome(solver.solve(input), input).search!;
          seconds[name] += search.seconds.explored + search.seconds.walkedBack;
          expect(search.isBest).toBe(true);
        }
      }
    }
    expect(seconds.echelon).toBeLessThan(seconds.dexis * 0.95);
  }, 20_000);
});

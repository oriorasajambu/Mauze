import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadModel, toOutcome } from '../scripts/comparison';
import { buildFluxionModel } from '../scripts/fluxionModel';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { MAUZE_AI_V6 } from '../src/core/ai/contract';
import { parseSafetensors } from '../src/core/ai/safetensors';
import { MAZE_SIZE_PRESETS } from '../src/core/maze';
import { ROUTE_COUNTS } from '../src/core/routes';

const FILE = 'public/models/mauze-ai-fluxion.safetensors';
const ECHELON_FILE = 'public/models/mauze-ai-echelon.safetensors';
const fluxion = await loadModel(FILE);
const echelon = await loadModel(ECHELON_FILE);

describe('Fluxion', () => {
  it("is Echelon's network, tensor for tensor, under its own name and contract", () => {
    // The file that ships is the one the script writes.
    expect(readFileSync(FILE).equals(buildFluxionModel())).toBe(true);
    const own = parseSafetensors(readFileSync(FILE), FILE);
    const others = parseSafetensors(readFileSync(ECHELON_FILE), ECHELON_FILE);
    expect([...own.tensors]).toEqual([...others.tensors]);
    expect(own.metadata).toEqual({
      ...others.metadata,
      contract: MAUZE_AI_V6.version,
      codename: 'Fluxion',
      description: expect.stringContaining("Echelon's network"),
    });
  });

  it('searches about as long as Echelon, and its fast run is the quickest there is', () => {
    const seconds = { fluxion: 0, echelon: 0 };
    for (const routes of ROUTE_COUNTS) {
      for (let i = 0; i < 15; i++) {
        const input = buildSeededRoutes(`fluxion-${i}`, MAZE_SIZE_PRESETS.medium, routes);
        for (const [name, solver] of [['fluxion', fluxion], ['echelon', echelon]] as const) {
          const search = toOutcome(solver.solve(input), input).search!;
          seconds[name] += search.seconds.explored + search.seconds.walkedBack;
          expect(search.isBest).toBe(true);
        }
      }
    }
    expect(seconds.fluxion).toBeLessThan(seconds.echelon * 1.15);
  }, 20_000);
});

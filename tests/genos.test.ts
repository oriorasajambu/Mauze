import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadModel, toOutcome } from '../scripts/comparison';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { MAUZE_AI_V5 } from '../src/core/ai/contract';
import { parseSafetensors } from '../src/core/ai/safetensors';
import { MAZE_SIZE_PRESETS } from '../src/core/maze';
import { ROUTE_COUNTS } from '../src/core/routes';

const FILE = 'public/models/mauze-ai-genos.safetensors';
const genos = await loadModel(FILE);
const echelon = await loadModel('public/models/mauze-ai-echelon.safetensors');

describe('Genos', () => {
  it("is a small network of Echelon's contract", () => {
    const bytes = readFileSync(FILE);
    expect(bytes.byteLength).toBeLessThan(100_000);
    expect(parseSafetensors(bytes, FILE).metadata).toMatchObject({ contract: MAUZE_AI_V5.version, codename: 'Genos' });
  });

  it('plays exactly like Echelon on larger mazes', () => {
    for (const routes of ROUTE_COUNTS) {
      const input = buildSeededRoutes('genos-big', MAZE_SIZE_PRESETS.big, routes);
      const [walk, others] = [genos, echelon].map((solver) =>
        solver.solve(input).events.map((event) => (event.type === 'move' ? event.to : event.type)),
      );
      expect(walk).toEqual(others);
    }
  }, 20_000);

  it.each([
    { size: 'small', mazes: 150 },
    { size: 'medium', mazes: 60 },
  ] as const)('searches quicker than Echelon on $size mazes, and its fast run is the quickest there is', ({ size, mazes }) => {
    const seconds = { genos: 0, echelon: 0 };
    for (const routes of ROUTE_COUNTS) {
      for (let i = 0; i < mazes; i++) {
        const input = buildSeededRoutes(`genos-${i}`, MAZE_SIZE_PRESETS[size], routes);
        for (const [name, solver] of [['genos', genos], ['echelon', echelon]] as const) {
          const search = toOutcome(solver.solve(input), input).search!;
          seconds[name] += search.seconds.explored + search.seconds.walkedBack;
          expect(search.isBest).toBe(true);
        }
      }
    }
    expect(seconds.genos).toBeLessThan(seconds.echelon);
  }, 60_000);
});

/**
 * Mazes and observations recorded from the app's own engine, so `training/test_parity.py` can prove
 * that the Python copy used for training sees exactly the same thing. `npm run fixtures`
 * writes them, and `tests/parity.test.ts` fails if they fall behind the engine.
 */
import { WINDOW_CONTRACTS, encodeMauzeObservation } from '../src/core/ai/contract';
import { MAZE_SIZE_PRESETS, getAccessibleNeighbors } from '../src/core/maze';
import { uint8ArrayToBase64 } from '../src/ui/exportRun';
import { buildSeededMaze } from './seededMaze';

export const PARITY_FIXTURE_FILE = 'training/fixtures/parity.json';

const WALK_STEPS = 400;
const RECORD_EVERY = 40;

export function buildParityFixture() {
  return Object.values(MAZE_SIZE_PRESETS).map((preset) => {
    const { key, width, height } = preset;
    const seed = `parity-${key} é`;
    const { maze, start, exit, shortestPathLength, rng } = buildSeededMaze(seed, preset);

    // A random walk that revisits cells, so visit counts and the way back both vary.
    const visitCounts = new Uint16Array(width * height);
    const walk = [start];
    visitCounts[start] = 1;
    const observations: Array<{ contract: string; step: number; values: number[] }> = [];
    for (let step = 0; step < WALK_STEPS; step++) {
      const currentCell = walk[step];
      if (step % RECORD_EVERY === 0) {
        const prevCell = step === 0 ? -1 : walk[step - 1];
        const state = { maze, currentCell, prevCell, exitCell: exit, visitCounts };
        for (const contract of WINDOW_CONTRACTS) {
          const values = Array.from(encodeMauzeObservation(state, contract));
          observations.push({ contract: contract.version, step, values });
        }
      }
      const next = rng.pick(getAccessibleNeighbors(maze, currentCell));
      visitCounts[next]++;
      walk.push(next);
    }

    return {
      seed,
      width,
      wallsBase64: uint8ArrayToBase64(maze.walls),
      start,
      exit,
      shortestPathLength,
      walk,
      observations,
    };
  });
}

/**
 * Mazes and observations recorded from the app's own engine, so `training/test_parity.py` can prove
 * that the Python copy used for training sees exactly the same thing. `npm run fixtures`
 * writes them, and `tests/parity.test.ts` fails if they fall behind the engine.
 */
import { encodeMauzeObservation } from '../src/core/ai/contract';
import { generatorRegistry } from '../src/core/generators/registry';
import {
  MAZE_SIZE_PRESETS,
  getAccessibleNeighbors,
  pickFarthestDeadEndExit,
  pickRandomStart,
} from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { uint8ArrayToBase64 } from '../src/ui/exportRun';

export const PARITY_FIXTURE_FILE = 'training/fixtures/parity.json';

const WALK_STEPS = 400;
const RECORD_EVERY = 40;

export function buildParityFixture() {
  return Object.values(MAZE_SIZE_PRESETS).map(({ key, width, height }) => {
    const seed = `parity-${key} é`;
    const root = createRng(seed);
    const { maze } = generatorRegistry
      .get('recursive-dfs')
      .generate({ width, height, rng: root.fork('generator') });
    const placement = root.fork('placement');
    const start = pickRandomStart(maze, placement);
    const { exitIndex, shortestPathLength } = pickFarthestDeadEndExit(maze, start, placement);

    // A random walk that revisits cells, so visit counts and the way back both vary.
    const visitCounts = new Uint16Array(width * height);
    const walk = [start];
    visitCounts[start] = 1;
    const observations: Array<{ step: number; values: number[] }> = [];
    for (let step = 0; step < WALK_STEPS; step++) {
      const currentCell = walk[step];
      if (step % RECORD_EVERY === 0) {
        const prevCell = step === 0 ? -1 : walk[step - 1];
        const values = encodeMauzeObservation({ maze, currentCell, prevCell, exitCell: exitIndex, visitCounts });
        observations.push({ step, values: Array.from(values) });
      }
      const next = root.pick(getAccessibleNeighbors(maze, currentCell));
      visitCounts[next]++;
      walk.push(next);
    }

    return {
      seed,
      width,
      wallsBase64: uint8ArrayToBase64(maze.walls),
      start,
      exit: exitIndex,
      shortestPathLength,
      walk,
      observations,
    };
  });
}

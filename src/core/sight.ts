import { MODEL_CONTRACTS } from './ai/contract';
import type { MazeGrid } from './maze';
import type { SolverRunOutput } from './solvers/registry';

/**
 * How many cells across is the square that the mouse of a recorded run sees around itself. A model sees the window of
 * its contract, through walls. Every other solver reads only the walls of the cell it is in, so its view is 1.
 */
export function viewSizeOf({ modelMeta }: Pick<SolverRunOutput, 'modelMeta'>): number {
  return MODEL_CONTRACTS.find(({ version }) => version === modelMeta?.contractVersion)?.windowSize ?? 1;
}

/** Set `seen` to 1 for every cell a mouse sees from `cell`. */
export function markView(seen: Uint8Array, { width, height }: MazeGrid, cell: number, viewSize: number): void {
  const radius = (viewSize - 1) / 2;
  const x = cell % width;
  const y = (cell - x) / width;
  const left = Math.max(0, x - radius);
  const right = Math.min(width - 1, x + radius);
  const bottom = Math.min(height - 1, y + radius);
  for (let row = Math.max(0, y - radius); row <= bottom; row++) {
    seen.fill(1, row * width + left, row * width + right + 1);
  }
}

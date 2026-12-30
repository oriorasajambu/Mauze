import type { MousePlace } from './driveSearch';

/** How far a front sensor reaches: so many cells straight on, and so many rows and columns along each diagonal */
export const SIGHT_CELLS = 7;

/** The sides to look through for each side the mouse faces, in turn: straight on, and along the corners to both sides */
const LINES_OF_SIGHT = [0, 1, 2, 3].map((ahead) => [
  { first: ahead, second: ahead, walls: SIGHT_CELLS + 1 },
  { first: (ahead + 1) % 4, second: ahead, walls: 2 * SIGHT_CELLS },
  { first: (ahead + 3) % 4, second: ahead, walls: 2 * SIGHT_CELLS },
]);

/**
 * Every side that a mouse with a front sensor sees on its way into a cell: the four of that cell, and then those ahead,
 * straight on and along both diagonals. `see` gets a cell and one of its sides, and returns whether that side is open. A
 * line of sight ends at the first wall. A mouse that stands still, without a side, sees only its own cell.
 */
export function lookAhead(
  width: number,
  { cell, side }: MousePlace,
  see: (cell: number, side: number) => boolean,
): void {
  for (let d = 0; d < 4; d++) see(cell, d);
  if (side === null) return;
  const offsets = [-width, 1, width, -1];
  for (const { first, second, walls } of LINES_OF_SIGHT[side]) {
    let at = cell;
    for (let i = 0; i < walls; i++) {
      const d = i % 2 === 0 ? first : second;
      if (!see(at, d)) break;
      at += offsets[d];
    }
  }
}

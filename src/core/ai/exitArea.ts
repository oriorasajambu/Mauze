import { E, type MazeGrid, N, S, W, neighborIndex } from '../maze';

/**
 * The cells an exit could still be reached through without crossing a cell the mouse can walk to.
 *
 * `knownWalls` holds the wall bits the mouse knows of, on both sides of each. It must know no wall between two cells that
 * have not been removed. So this area is one solid patch of the grid, and it needs a new search only if a removed cell
 * may have cut it in two.
 */
export class ExitArea {
  /** How many cells are left */
  size: number;
  private readonly inArea: Uint8Array;
  private readonly offsets: Int32Array;
  private readonly queue: Int32Array;

  constructor(
    private readonly maze: MazeGrid,
    private readonly knownWalls: Uint8Array,
    private readonly exit: number,
  ) {
    this.size = knownWalls.length;
    this.inArea = new Uint8Array(this.size).fill(1);
    this.offsets = Int32Array.of(-maze.width, 1, maze.width, -1);
    this.queue = new Int32Array(this.size);
  }

  has(cell: number): boolean {
    return this.inArea[cell] === 1;
  }

  /** Take out a cell the mouse can walk to now, and all that this cuts off from the exit. */
  remove(cell: number): void {
    if (!this.has(cell)) return;
    this.inArea[cell] = 0;
    this.size--;
    if (cell !== this.exit && this.mayHaveCut(cell)) this.keepConnected();
  }

  private keepConnected(): void {
    const { inArea, knownWalls, offsets, queue, exit } = this;
    const REACHED = 2;
    inArea[exit] = REACHED;
    queue[0] = exit;
    let tail = 1;
    for (let head = 0; head < tail; head++) {
      const from = queue[head];
      for (let d = 0; d < 4; d++) {
        if ((knownWalls[from] & (1 << d)) !== 0) continue;
        const next = from + offsets[d];
        if (inArea[next] !== 1) continue;
        inArea[next] = REACHED;
        queue[tail++] = next;
      }
    }
    for (let cell = 0; cell < inArea.length; cell++) inArea[cell] = inArea[cell] === REACHED ? 1 : 0;
    this.size = tail;
  }

  /** Whether the neighbours of `cell` in the area are not all joined by way of its corners. */
  private mayHaveCut(cell: number): boolean {
    const { maze } = this;
    const isInArea = (other: number) => other !== -1 && this.has(other);
    const clockwise = [[N, E], [E, S], [S, W], [W, N]] as const;
    let sides = 0;
    let joinedPairs = 0;
    for (const [dir, nextDir] of clockwise) {
      const side = neighborIndex(maze, cell, dir);
      if (!isInArea(side)) continue;
      sides++;
      const corner = neighborIndex(maze, side, nextDir);
      if (isInArea(corner) && isInArea(neighborIndex(maze, cell, nextDir))) joinedPairs++;
    }
    return sides - joinedPairs > 1;
  }
}

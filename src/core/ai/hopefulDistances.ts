/** More than any real distance. A cell that known walls shut off from the target has it. */
export const UNREACHABLE = 0x3fffffff;

/**
 * Steps from every cell to one target if every wall that nobody has seen yet were open.
 *
 * `knownWalls` holds the wall bits known so far, on both sides of each wall and all around the edge of the maze. The
 * owner adds to it and then calls `update`. Walls are only ever added, so a distance can only grow, and only the cells
 * whose every shortest way used a new wall need a new one. On large mazes that is a fraction of a full search.
 */
export class HopefulDistances {
  readonly steps: Int32Array;

  /** To the neighbour behind each wall bit: 1 << 0 is north, then east, south and west */
  private readonly offsets: Int32Array;
  /** Cells waiting for a check, linked in one list per distance. -1 ends a list. */
  private readonly firstWaiting: Int32Array;
  private readonly nextWaiting: Int32Array;
  private readonly isWaiting: Uint8Array;

  constructor(
    private readonly knownWalls: Uint8Array,
    width: number,
    target: number,
  ) {
    const totalCells = knownWalls.length;
    this.offsets = Int32Array.of(-width, 1, width, -1);
    this.steps = new Int32Array(totalCells).fill(UNREACHABLE);
    this.firstWaiting = new Int32Array(totalCells + 1).fill(-1);
    this.nextWaiting = new Int32Array(totalCells);
    this.isWaiting = new Uint8Array(totalCells);
    this.searchFrom(target);
  }

  /** Call it after adding walls, with the cells on both sides of them. */
  update(cellsWithNewWalls: readonly number[]): void {
    const { steps, knownWalls, offsets, firstWaiting, nextWaiting, isWaiting } = this;
    const maxDistance = steps.length - 1;
    let nearest = maxDistance;
    let farthest = 0;
    for (const cell of cellsWithNewWalls) {
      // The target keeps its distance of 0 whatever happens.
      if (steps[cell] === 0 || steps[cell] === UNREACHABLE || isWaiting[cell]) continue;
      this.wait(cell, steps[cell]);
      nearest = Math.min(nearest, steps[cell]);
      farthest = Math.max(farthest, steps[cell]);
    }

    // Nearest first: when a distance has its turn, all the shorter ones are final.
    for (let distance = nearest; distance <= farthest; distance++) {
      for (let cell = firstWaiting[distance]; cell !== -1; cell = firstWaiting[distance]) {
        firstWaiting[distance] = nextWaiting[cell];
        isWaiting[cell] = 0;
        const walls = knownWalls[cell];

        let keepsDistance = false;
        for (let d = 0; d < 4 && !keepsDistance; d++) {
          keepsDistance = (walls & (1 << d)) === 0 && steps[cell + offsets[d]] === distance - 1;
        }
        if (keepsDistance) continue;

        // The way through this cell got longer, so the cells behind it need a check as well.
        for (let d = 0; d < 4; d++) {
          const next = cell + offsets[d];
          if ((walls & (1 << d)) !== 0 || steps[next] !== distance + 1 || isWaiting[next]) continue;
          this.wait(next, distance + 1);
          farthest = Math.max(farthest, distance + 1);
        }
        // In a grid the next possible distance is two steps more. The cell is checked again when that has its turn.
        if (distance + 2 > maxDistance) {
          steps[cell] = UNREACHABLE;
        } else {
          this.wait(cell, distance + 2);
          farthest = Math.max(farthest, distance + 2);
        }
      }
    }
  }

  private wait(cell: number, distance: number): void {
    this.steps[cell] = distance;
    this.isWaiting[cell] = 1;
    this.nextWaiting[cell] = this.firstWaiting[distance];
    this.firstWaiting[distance] = cell;
  }

  private searchFrom(target: number): void {
    const { steps, knownWalls, offsets } = this;
    const queue = new Int32Array(steps.length);
    let tail = 1;
    queue[0] = target;
    steps[target] = 0;
    for (let head = 0; head < tail; head++) {
      const cell = queue[head];
      for (let d = 0; d < 4; d++) {
        if ((knownWalls[cell] & (1 << d)) !== 0) continue;
        const next = cell + offsets[d];
        if (steps[next] !== UNREACHABLE) continue;
        steps[next] = steps[cell] + 1;
        queue[tail++] = next;
      }
    }
  }
}

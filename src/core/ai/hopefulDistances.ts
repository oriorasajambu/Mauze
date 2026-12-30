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
  /** Cells waiting for their turn, linked in one list per distance. -1 ends a list. */
  private readonly firstWaiting: Int32Array;
  private readonly nextWaiting: Int32Array;
  private readonly isWaiting: Uint8Array;
  private readonly queue: Int32Array;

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
    this.queue = new Int32Array(totalCells);
    this.searchFrom(target);
  }

  /** Call it after adding walls, with the cells on both sides of them. */
  update(cellsWithNewWalls: readonly number[]): void {
    const lost = this.dropLostDistances(cellsWithNewWalls);
    if (lost > 0) this.findNewDistances(lost);
  }

  /**
   * Make every cell unreachable that has no neighbour one step nearer to the target any more. Returns how many those are,
   * and leaves them in the queue.
   */
  private dropLostDistances(cellsWithNewWalls: readonly number[]): number {
    const { steps, knownWalls, offsets, queue } = this;
    let nearest = steps.length;
    let farthest = 0;
    for (const cell of cellsWithNewWalls) {
      // The target keeps its distance of 0 whatever happens.
      if (steps[cell] === 0 || steps[cell] === UNREACHABLE || this.isWaiting[cell]) continue;
      this.wait(cell, steps[cell]);
      nearest = Math.min(nearest, steps[cell]);
      farthest = Math.max(farthest, steps[cell]);
    }

    let lost = 0;
    // Nearest first: when a cell has its turn, all the nearer ones have had theirs.
    for (let distance = nearest; distance <= farthest; distance++) {
      for (let cell = this.takeWaiting(distance); cell !== -1; cell = this.takeWaiting(distance)) {
        const walls = knownWalls[cell];
        let keepsDistance = false;
        for (let d = 0; d < 4 && !keepsDistance; d++) {
          keepsDistance = (walls & (1 << d)) === 0 && steps[cell + offsets[d]] === distance - 1;
        }
        if (keepsDistance) continue;

        steps[cell] = UNREACHABLE;
        queue[lost++] = cell;
        for (let d = 0; d < 4; d++) {
          const next = cell + offsets[d];
          if ((walls & (1 << d)) !== 0 || steps[next] !== distance + 1 || this.isWaiting[next]) continue;
          this.wait(next, distance + 1);
          farthest = Math.max(farthest, distance + 1);
        }
      }
    }
    return lost;
  }

  /** Search the first `lost` cells of the queue again, from all the cells around them at once. */
  private findNewDistances(lost: number): void {
    const { steps, knownWalls, offsets, queue } = this;
    let nearest = steps.length;
    let farthest = 0;
    for (let i = 0; i < lost; i++) {
      const cell = queue[i];
      let distance = UNREACHABLE;
      for (let d = 0; d < 4; d++) {
        if ((knownWalls[cell] & (1 << d)) === 0) distance = Math.min(distance, steps[cell + offsets[d]] + 1);
      }
      if (distance >= UNREACHABLE) continue;
      this.wait(cell, distance);
      nearest = Math.min(nearest, distance);
      farthest = Math.max(farthest, distance);
    }

    // From here on the queue holds the cells with a new distance, in the order of that distance.
    let head = 0;
    let tail = 0;
    for (let distance = nearest; distance <= farthest || head < tail; distance++) {
      for (let cell = this.takeWaiting(distance); cell !== -1; cell = this.takeWaiting(distance)) {
        if (steps[cell] !== UNREACHABLE) continue; // Reached from another cell before
        steps[cell] = distance;
        queue[tail++] = cell;
      }
      for (const end = tail; head < end; head++) {
        const cell = queue[head];
        for (let d = 0; d < 4; d++) {
          const next = cell + offsets[d];
          if ((knownWalls[cell] & (1 << d)) !== 0 || steps[next] !== UNREACHABLE) continue;
          steps[next] = distance + 1;
          queue[tail++] = next;
        }
      }
    }
  }

  private wait(cell: number, distance: number): void {
    this.isWaiting[cell] = 1;
    this.nextWaiting[cell] = this.firstWaiting[distance];
    this.firstWaiting[distance] = cell;
  }

  /** The next cell waiting at that distance, or -1 */
  private takeWaiting(distance: number): number {
    const cell = this.firstWaiting[distance];
    if (cell === -1) return -1;
    this.firstWaiting[distance] = this.nextWaiting[cell];
    this.isWaiting[cell] = 0;
    return cell;
  }

  private searchFrom(target: number): void {
    const { steps, knownWalls, offsets, queue } = this;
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

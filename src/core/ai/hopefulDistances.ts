/** More than any real distance. A cell that known walls shut off from the target has it. */
export const UNREACHABLE = 0x3fffffff;

/**
 * Steps from every cell to one target if every wall that nobody has seen yet were open.
 *
 * `knownWalls` holds the wall bits known so far, on both sides of each wall and all around the edge of the maze. The
 * owner adds to it and then calls `update`. Walls are only ever added, so a distance can only grow, and only the cells
 * whose every shortest way used a new wall need a new one. On large mazes that is a fraction of a full search.
 *
 * An owner that reads only a few of the distances calls `updateLater` instead, and `settle` for those cells before it reads
 * them. Then the cells farther from the target wait until someone asks, or for good.
 */
export class HopefulDistances {
  readonly steps: Int32Array;

  /** To the neighbour behind each wall bit: 1 << 0 is north, then east, south and west */
  private readonly offsets: Int32Array;
  /** Cells waiting for a new distance, linked in one list per distance. -1 ends a list. */
  private readonly firstWaiting: Int32Array;
  private readonly nextWaiting: Int32Array;
  /** The cells that lost their distance, and those to check for it. A cell can be to check once for each neighbour. */
  private readonly lost: Int32Array;
  private readonly toCheck: Int32Array;
  /**
   * After `updateLater`, the cells whose distance may not fit their neighbours', by the lower of the two. A cell can be in
   * there more than once, and also when it is long settled.
   */
  private readonly unsettled: number[][] = [];
  /** No list of `unsettled` before this one has cells in it. It is `unsettled.length` once all of them are empty. */
  private lowestUnsettled = 0;

  constructor(
    private readonly knownWalls: Uint8Array,
    width: number,
    private readonly target: number,
  ) {
    const totalCells = knownWalls.length;
    this.offsets = Int32Array.of(-width, 1, width, -1);
    this.steps = new Int32Array(totalCells).fill(UNREACHABLE);
    this.firstWaiting = new Int32Array(totalCells + 1).fill(-1);
    this.nextWaiting = new Int32Array(totalCells);
    this.lost = new Int32Array(totalCells);
    this.toCheck = new Int32Array(4 * totalCells);
    this.searchFrom(target);
  }

  /** Call it after adding walls, with the cells on both sides of them. */
  update(cellsWithNewWalls: readonly number[]): void {
    this.settleAll();
    const lost = this.dropLostDistances(cellsWithNewWalls);
    if (lost > 0) this.findNewDistances(lost);
  }

  /** As `update`, but only `settle` makes distances right again. */
  updateLater(cellsWithNewWalls: readonly number[]): void {
    for (const cell of cellsWithNewWalls) this.checkLater(cell);
  }

  /** After `updateLater`, make the distances of these cells right, and all that are shorter than one of them. */
  settle(cells: Iterable<number>): void {
    const { steps, unsettled } = this;
    for (const cell of cells) {
      // A cell can fit its neighbours for a moment because they are all unreachable for now, so ask for both every time.
      while (
        this.lowestUnsettled < unsettled.length &&
        (this.lowestUnsettled < steps[cell] || this.stepsByNeighbours(cell) !== steps[cell])
      ) {
        this.settleNext();
      }
    }
  }

  settleAll(): void {
    while (this.lowestUnsettled < this.unsettled.length) this.settleNext();
  }

  /**
   * One step of Lifelong Planning A*, without a heuristic: https://doi.org/10.1016/j.artint.2003.12.001. A distance that is
   * too short is given up first, and the cell gets its new one when its turn comes again. Nearest first, so that whatever
   * is nearer than the lowest list is right.
   */
  private settleNext(): void {
    const { steps, unsettled, offsets } = this;
    const distance = this.lowestUnsettled;
    const cell = unsettled[distance]?.pop();
    if (cell === undefined) {
      this.lowestUnsettled++;
      return;
    }
    const byNeighbours = this.stepsByNeighbours(cell);
    if (byNeighbours === steps[cell] || Math.min(byNeighbours, steps[cell]) !== distance) return;
    if (byNeighbours < steps[cell]) {
      steps[cell] = byNeighbours;
    } else {
      steps[cell] = UNREACHABLE;
      this.checkLater(cell);
    }
    for (let d = 0; d < 4; d++) {
      if ((this.knownWalls[cell] & (1 << d)) === 0) this.checkLater(cell + offsets[d]);
    }
  }

  private checkLater(cell: number): void {
    const { steps, unsettled } = this;
    const byNeighbours = this.stepsByNeighbours(cell);
    if (byNeighbours === steps[cell]) return;
    const distance = Math.min(byNeighbours, steps[cell]);
    while (unsettled.length <= distance) unsettled.push([]);
    unsettled[distance].push(cell);
    if (distance < this.lowestUnsettled) this.lowestUnsettled = distance;
  }

  /** What the distance of `cell` has to be if those around it are right */
  private stepsByNeighbours(cell: number): number {
    if (cell === this.target) return 0;
    const { steps, knownWalls, offsets } = this;
    let nearest = UNREACHABLE;
    for (let d = 0; d < 4; d++) {
      if ((knownWalls[cell] & (1 << d)) !== 0) continue;
      const beyond = steps[cell + offsets[d]];
      if (beyond < nearest) nearest = beyond;
    }
    return nearest === UNREACHABLE ? UNREACHABLE : nearest + 1;
  }

  /**
   * Make every cell unreachable that has no neighbour one step nearer to the target any more. Returns how many those are,
   * and leaves them in `lost`.
   */
  private dropLostDistances(cellsWithNewWalls: readonly number[]): number {
    const { steps, knownWalls, toCheck, lost } = this;
    const [north, east, south, west] = this.offsets;
    // The target keeps its distance of 0 whatever happens.
    const beside = cellsWithNewWalls.filter((cell) => steps[cell] !== 0 && steps[cell] !== UNREACHABLE);
    beside.sort((a, b) => steps[a] - steps[b]);

    let lostCount = 0;
    let head = 0;
    let tail = 0;
    let nextBeside = 0;
    let distance = 0;
    // Nearest first: when a cell has its turn, all the nearer ones have had theirs.
    while (head < tail || nextBeside < beside.length) {
      if (head === tail) distance = steps[beside[nextBeside]];
      while (nextBeside < beside.length && steps[beside[nextBeside]] <= distance) toCheck[tail++] = beside[nextBeside++];
      for (const end = tail; head < end; head++) {
        const cell = toCheck[head];
        if (steps[cell] !== distance) continue; // Lost already
        const walls = knownWalls[cell];
        const nearer = distance - 1;
        if ((walls & 1) === 0 && steps[cell + north] === nearer) continue;
        if ((walls & 2) === 0 && steps[cell + east] === nearer) continue;
        if ((walls & 4) === 0 && steps[cell + south] === nearer) continue;
        if ((walls & 8) === 0 && steps[cell + west] === nearer) continue;

        steps[cell] = UNREACHABLE;
        lost[lostCount++] = cell;
        const farther = distance + 1;
        if ((walls & 1) === 0 && steps[cell + north] === farther) toCheck[tail++] = cell + north;
        if ((walls & 2) === 0 && steps[cell + east] === farther) toCheck[tail++] = cell + east;
        if ((walls & 4) === 0 && steps[cell + south] === farther) toCheck[tail++] = cell + south;
        if ((walls & 8) === 0 && steps[cell + west] === farther) toCheck[tail++] = cell + west;
      }
      distance++;
    }
    return lostCount;
  }

  /** Search the first `lostCount` lost cells again, from all the cells around them at once. */
  private findNewDistances(lostCount: number): void {
    const { steps, knownWalls, lost, firstWaiting, nextWaiting } = this;
    const [north, east, south, west] = this.offsets;
    let nearest = steps.length;
    let farthest = 0;
    for (let i = 0; i < lostCount; i++) {
      const cell = lost[i];
      const walls = knownWalls[cell];
      let around = UNREACHABLE;
      if ((walls & 1) === 0 && steps[cell + north] < around) around = steps[cell + north];
      if ((walls & 2) === 0 && steps[cell + east] < around) around = steps[cell + east];
      if ((walls & 4) === 0 && steps[cell + south] < around) around = steps[cell + south];
      if ((walls & 8) === 0 && steps[cell + west] < around) around = steps[cell + west];
      if (around === UNREACHABLE) continue;
      const distance = around + 1;
      nextWaiting[cell] = firstWaiting[distance];
      firstWaiting[distance] = cell;
      if (distance < nearest) nearest = distance;
      if (distance > farthest) farthest = distance;
    }

    // From here on `lost` holds the cells with a new distance, in the order of that distance. No cell in there is still to
    // be read, because all that were have been put in the lists.
    const found = lost;
    let head = 0;
    let tail = 0;
    for (let distance = nearest; distance <= farthest || head < tail; distance++) {
      if (distance <= farthest) {
        for (let cell = firstWaiting[distance]; cell !== -1; cell = nextWaiting[cell]) {
          if (steps[cell] !== UNREACHABLE) continue; // Reached from another cell before
          steps[cell] = distance;
          found[tail++] = cell;
        }
        firstWaiting[distance] = -1;
      }
      const farther = distance + 1;
      for (const end = tail; head < end; head++) {
        const cell = found[head];
        const walls = knownWalls[cell];
        for (let d = 0; d < 4; d++) {
          if ((walls & (1 << d)) !== 0) continue;
          const next = cell + (d === 0 ? north : d === 1 ? east : d === 2 ? south : west);
          if (steps[next] !== UNREACHABLE) continue;
          steps[next] = farther;
          found[tail++] = next;
        }
      }
    }
  }

  private searchFrom(target: number): void {
    const { steps, knownWalls, offsets, lost: queue } = this;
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

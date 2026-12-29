import {
  DIRECTIONS,
  type DirectionBit,
  type MazeGrid,
  canMove,
  hasWallByIndex,
  neighborIndex,
  oppositeDir,
} from '../maze';

/** An opening from a cell in the tree to a cell nobody has seen */
interface Door {
  readonly cell: number;
  readonly beyond: number;
  isOpen: boolean;
}

/**
 * Everything the mouse has seen so far, and which ways can still lead to the exit.
 *
 * The known cells it could walk to form a tree rooted at the start. A door leads out of that tree into the
 * unknown. It closes for good once the exit cannot be behind it, whatever the unseen cells look like.
 * A way is worth taking only while an open door lies that way, or the exit itself once it is in the tree.
 *
 * With loops, when several routes lead to the exit, a way to the exit still always stays open. Take any route to it and
 * look at the last point where that route leaves the tree: the flood reaches the door there. But a door may then close on
 * a shortcut that comes back into the tree, so the mouse can miss the fastest route.
 *
 * It reads the walls of a cell only after that cell has been in the window.
 */
export class MazeMap {
  private readonly radius: number;
  /** 1 for every cell that has been in the window */
  private readonly known: Uint8Array;
  /** The walls the mouse knows of, on both sides of each. A wall nobody has seen counts as open. */
  private readonly knownWalls: Uint8Array;
  /** 1 for every known cell with a known route to it */
  private readonly inTree: Uint8Array;
  private readonly parents: Int32Array;
  /** Per cell of the tree, the leads in it and below it. A lead is an open door, or the exit once found. */
  private readonly leads: Int32Array;
  /** Per unknown cell, the open doors that lead to it */
  private readonly doorsInto: Uint8Array;
  private doors: Door[] = [];
  private exitFound = false;

  /** 1 for every cell in the tree or behind the last flood. An open door leads into the flood. */
  private readonly reached: Uint8Array;
  private readonly queue: Int32Array;

  /** `windowSize` is the width of the square the mouse sees around itself, an odd number of at least 3. */
  constructor(
    private readonly maze: MazeGrid,
    private readonly start: number,
    private readonly exit: number,
    windowSize: number,
  ) {
    const totalCells = maze.width * maze.height;
    this.radius = (windowSize - 1) / 2;
    this.known = new Uint8Array(totalCells);
    this.knownWalls = new Uint8Array(totalCells);
    this.inTree = new Uint8Array(totalCells);
    this.parents = new Int32Array(totalCells).fill(-1);
    this.leads = new Int32Array(totalCells);
    this.doorsInto = new Uint8Array(totalCells);
    this.reached = new Uint8Array(totalCells);
    this.queue = new Int32Array(totalCells);

    // The mouse knows how large the maze is.
    for (let cell = 0; cell < totalCells; cell++) {
      for (const dir of DIRECTIONS) {
        if (neighborIndex(maze, cell, dir) === -1) this.knownWalls[cell] |= dir;
      }
    }
  }

  /** Add what the mouse sees from `cell`. Call it on every cell it stands on, the start first. */
  look(cell: number): void {
    if (!this.markWindow(cell)) return;

    if (!this.inTree[this.start]) this.growTree(this.start, -1);
    this.growThroughSeenDoors();

    if (!this.exitFound) this.floodFromExit();
    for (const door of this.doors) {
      if (door.isOpen && (this.exitFound || this.reached[door.beyond] === 0)) this.close(door);
    }
  }

  /**
   * The directions out of `cell` that can still lead to the exit, as wall bits added together. `cell` must be one
   * the mouse has looked from.
   */
  allowedDirections(cell: number): number {
    let allowed = 0;
    for (const dir of DIRECTIONS) {
      if (canMove(this.maze, cell, dir) && this.leadsTowards(cell, dir) > 0) allowed |= dir;
    }
    return allowed;
  }

  private leadsTowards(cell: number, dir: DirectionBit): number {
    const next = neighborIndex(this.maze, cell, dir);
    if (next === this.parents[cell]) return this.leads[this.start] - this.leads[cell];
    return this.inTree[next] ? this.leads[next] : this.doorsInto[next];
  }

  /** Returns whether any cell in the window was new. */
  private markWindow(cell: number): boolean {
    const { width, height } = this.maze;
    const x = cell % width;
    const y = (cell - x) / width;
    let foundNew = false;
    for (let wy = Math.max(0, y - this.radius); wy <= Math.min(height - 1, y + this.radius); wy++) {
      for (let wx = Math.max(0, x - this.radius); wx <= Math.min(width - 1, x + this.radius); wx++) {
        const seen = wy * width + wx;
        if (!this.known[seen]) {
          this.known[seen] = 1;
          this.learnWalls(seen);
          foundNew = true;
        }
      }
    }
    return foundNew;
  }

  private learnWalls(cell: number): void {
    for (const dir of DIRECTIONS) {
      if (!hasWallByIndex(this.maze, cell, dir)) continue;
      this.knownWalls[cell] |= dir;
      const beyond = neighborIndex(this.maze, cell, dir);
      if (beyond !== -1) this.knownWalls[beyond] |= oppositeDir(dir);
    }
  }

  /** Add `root` and every known cell behind it to the tree, with a door wherever it opens into the unknown. */
  private growTree(root: number, parent: number): void {
    this.inTree[root] = 1;
    this.parents[root] = parent;
    const stack = [root];
    while (stack.length > 0) {
      const cell = stack.pop()!;
      if (cell === this.exit) {
        this.exitFound = true;
        this.addLeads(cell, 1);
      }
      for (const dir of DIRECTIONS) {
        if (!canMove(this.maze, cell, dir)) continue;
        const next = neighborIndex(this.maze, cell, dir);
        if (this.inTree[next]) continue;
        if (this.known[next]) {
          this.inTree[next] = 1;
          this.parents[next] = cell;
          stack.push(next);
        } else {
          this.doors.push({ cell, beyond: next, isOpen: true });
          this.doorsInto[next]++;
          this.addLeads(cell, 1);
        }
      }
    }
  }

  /** Once the cell behind a door has been seen, open or closed, the tree grows through it. */
  private growThroughSeenDoors(): void {
    const doors = this.doors;
    this.doors = [];
    for (const door of doors) {
      if (!this.known[door.beyond]) {
        this.doors.push(door);
        continue;
      }
      if (door.isOpen) this.close(door);
      if (!this.inTree[door.beyond]) this.growTree(door.beyond, door.cell);
    }
  }

  private close(door: Door): void {
    door.isOpen = false;
    this.doorsInto[door.beyond]--;
    this.addLeads(door.cell, -1);
  }

  private addLeads(cell: number, change: number): void {
    for (let at = cell; at !== -1; at = this.parents[at]) this.leads[at] += change;
  }

  /**
   * Find every cell that could be joined to the exit without crossing the tree. It stops early once it has been
   * behind every open door. On large mazes this visits thousands of cells a step, hence the plain arrays.
   */
  private floodFromExit(): void {
    const { knownWalls, reached, queue, doorsInto, exit } = this;
    const directions = Uint8Array.from(DIRECTIONS);
    const steps = Int32Array.of(-this.maze.width, 1, this.maze.width, -1); // N, E, S, W

    reached.set(this.inTree);
    reached[exit] = 1;
    queue[0] = exit;
    let tail = 1;
    let doorsLeft = this.leads[this.start] - doorsInto[exit];
    for (let head = 0; head < tail && doorsLeft > 0; head++) {
      const cell = queue[head];
      const walls = knownWalls[cell];
      for (let d = 0; d < 4; d++) {
        if ((walls & directions[d]) !== 0) continue;
        const next = cell + steps[d];
        if (reached[next] !== 0) continue;
        reached[next] = 1;
        queue[tail++] = next;
        doorsLeft -= doorsInto[next];
      }
    }
  }
}

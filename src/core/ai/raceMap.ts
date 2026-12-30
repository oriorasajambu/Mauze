import { DriveSearch, type MousePlace } from '../driveSearch';
import { DIRECTIONS, type MazeGrid, hasWallByIndex, neighborIndex, toCoords } from '../maze';
import { ExitArea } from './exitArea';
import { HopefulDistances } from './hopefulDistances';

/** How far the mouse sees: so many cells straight on, and so many rows and columns along each diagonal */
export const SIGHT_CELLS = 7;
/** The mouse chooses from the lookouts it can be at soonest. More would hardly change its choice, but take longer. */
export const MOST_LOOKOUTS = 16;

/** A cell the mouse can drive to that has a wall it has not seen and that is still worth a look */
export interface Lookout {
  cell: number;
  /** The place of the `DriveSearch` from the mouse where it comes into the cell */
  place: number;
  secondsFromMouse: number;
  /** Steps from here to the exit if every wall the mouse has not seen were open */
  hopefulStepsToExit: number;
}

/** What a cell has where the mouse has not looked */
export interface UnseenSides {
  /** How many sides the mouse has not seen */
  unseen: number;
  /** How many of those have a cell behind them that it knows no way to */
  intoUnknown: number;
  /** Whether the hopeful way to the exit gets shorter through one of them */
  leadsOn: boolean;
  /** How much shorter than the best known route one through here could be, or 0 until the mouse knows one */
  possibleSaving: number;
}

const NO_KNOWN_WAY = 0x3fffffff;
/** `seenShareNear` looks at the cells at most this many rows and columns away. */
const NEARBY_RADIUS = 3;
/** Two drives that differ by less take the same time. Only the order of their sums is different. */
const SAME_TIME = 1e-9;

/** The sides to look through for each side the mouse faces, in turn: straight on, and along the corners to both sides */
const LINES_OF_SIGHT = [0, 1, 2, 3].map((ahead) => [
  { first: ahead, second: ahead, walls: SIGHT_CELLS + 1 },
  { first: (ahead + 1) % 4, second: ahead, walls: 2 * SIGHT_CELLS },
  { first: (ahead + 3) % 4, second: ahead, walls: 2 * SIGHT_CELLS },
]);

/**
 * What a mouse knows that sees the walls of the cell it comes into, and those ahead: straight on and along both
 * diagonals, up to the first wall that is in the way. It also knows how large the maze is and where the exit is.
 *
 * It answers where a look is still worth it. As long as no way to the exit is known, that is where the exit could be
 * behind. After that, it is where a shorter route could still lead through, and at last where a quicker one could. Once
 * nothing is left, the quickest drive the mouse knows is the quickest of all: even if every unseen wall were open, no
 * other would beat it.
 *
 * The check by steps comes first because it is cheap and leaves little to do for the one by time.
 *
 * It reads the walls of the maze only in `see`.
 */
export class RaceMap {
  /** The walls the mouse knows of, on both sides of each. A wall nobody has seen counts as open. */
  private readonly knownWalls: Uint8Array;
  /** The same, but a wall nobody has seen counts as one */
  private readonly notKnownOpen: Uint8Array;
  /**
   * As `notKnownOpen`, but also without the ways into cells that lead nowhere any more except back. The mouse can still
   * leave those.
   */
  private readonly notWorthDriving: Uint8Array;
  private readonly offsets: Int32Array;

  /** Steps from the start along openings the mouse knows of. More openings can only make them fewer. */
  private readonly knownFromStart: Int32Array;
  private readonly hopefulToExit: HopefulDistances;
  /** Only needed to tell whether a shorter route is possible, so it is made when the mouse knows one. */
  private hopefulFromStart: HopefulDistances | null = null;
  private readonly exitArea: ExitArea;

  /** The cells the mouse knows a way to but not all the walls of, except those a shorter route can't lead through */
  private unseenCells: number[] = [];
  private readonly isLookout: Uint8Array;
  /** How many cells were worth a look when the mouse last asked, also those it did not get */
  lookoutCount = 0;

  private readonly knownDrives: DriveSearch;
  /** Only to lookouts, along the ways worth driving. On large mazes that skips most of what the mouse knows. */
  private readonly lookoutDrives: DriveSearch;
  private readonly hopefulDrives: DriveSearch;
  /** From when the mouse first looked for a quicker drive. The walls it has seen since only make the times longer. */
  private leastSecondsToExit: Float64Array | null = null;

  constructor(
    private readonly maze: MazeGrid,
    private readonly start: number,
    readonly exit: number,
  ) {
    const totalCells = maze.width * maze.height;
    this.knownWalls = new Uint8Array(totalCells);
    for (let cell = 0; cell < totalCells; cell++) {
      for (const dir of DIRECTIONS) {
        if (neighborIndex(maze, cell, dir) === -1) this.knownWalls[cell] |= dir;
      }
    }
    this.notKnownOpen = new Uint8Array(totalCells).fill(15);
    this.notWorthDriving = new Uint8Array(totalCells).fill(15);
    this.offsets = Int32Array.of(-maze.width, 1, maze.width, -1);
    this.knownFromStart = new Int32Array(totalCells).fill(NO_KNOWN_WAY);
    this.hopefulToExit = new HopefulDistances(this.knownWalls, maze.width, exit);
    this.exitArea = new ExitArea(maze, this.knownWalls, exit);
    this.isLookout = new Uint8Array(totalCells);
    this.knownDrives = new DriveSearch(this.notKnownOpen, maze.width);
    this.lookoutDrives = new DriveSearch(this.notWorthDriving, maze.width);
    this.hopefulDrives = new DriveSearch(this.knownWalls, maze.width);
    this.findWayTo(start, 0);
  }

  /** Whether the mouse knows a way to the exit. It may have seen it from afar. */
  get exitFound(): boolean {
    return this.knownFromStart[this.exit] !== NO_KNOWN_WAY;
  }

  get width(): number {
    return this.maze.width;
  }

  get height(): number {
    return this.maze.height;
  }

  /** The share of the maze that the exit could still be reached through, or 0 once the mouse knows a way to it */
  get exitAreaShare(): number {
    return this.exitFound ? 0 : this.exitArea.size / this.knownWalls.length;
  }

  /** By the shortest way the mouse knows */
  stepsFromStart(cell: number): number {
    return this.knownFromStart[cell];
  }

  hasSeenAllWalls(cell: number): boolean {
    // A side that is not known to be open must be known to be a wall.
    return this.notKnownOpen[cell] === this.knownWalls[cell];
  }

  /** The mouse comes into `cell` and looks. Returns whether it saw anything new. */
  look({ cell, side }: MousePlace): boolean {
    const besideNewWalls: number[] = [];
    let sawOpening = false;
    /** Returns whether the mouse can see on through that side of `from`. */
    const see = (from: number, d: number): boolean => {
      const isWall = hasWallByIndex(this.maze, from, DIRECTIONS[d]);
      const beyond = from + this.offsets[d];
      const known = isWall ? this.knownWalls : this.notKnownOpen;
      if ((known[from] & (1 << d)) === (isWall ? 1 << d : 0)) return !isWall;
      if (isWall) {
        known[from] |= 1 << d;
        known[beyond] |= 1 << (d ^ 2);
        besideNewWalls.push(from, beyond);
      } else {
        known[from] &= ~(1 << d);
        known[beyond] &= ~(1 << (d ^ 2));
        this.notWorthDriving[from] &= ~(1 << d);
        this.notWorthDriving[beyond] &= ~(1 << (d ^ 2));
        sawOpening = true;
        this.findWayTo(beyond, this.knownFromStart[from] + 1);
        this.findWayTo(from, this.knownFromStart[beyond] + 1);
      }
      return !isWall;
    };

    for (let d = 0; d < 4; d++) see(cell, d);
    if (side !== null) {
      for (const { first, second, walls } of LINES_OF_SIGHT[side]) {
        let at = cell;
        for (let i = 0; i < walls; i++) {
          const d = i % 2 === 0 ? first : second;
          if (!see(at, d)) break;
          at += this.offsets[d];
        }
      }
    }

    if (besideNewWalls.length > 0) {
      this.hopefulToExit.update(besideNewWalls);
      this.hopefulFromStart?.update(besideNewWalls);
    }
    if (this.exitFound) {
      this.hopefulFromStart ??= new HopefulDistances(this.knownWalls, this.maze.width, this.start);
    }
    return sawOpening || besideNewWalls.length > 0;
  }

  /**
   * The lookouts for a mouse in that place, the one it can be at soonest first, and at most `MOST_LOOKOUTS`. None are
   * left once the quickest drive is proven, or if the exit can't be reached at all.
   */
  lookoutsWorthTrying(mouse: MousePlace): Lookout[] {
    const { isLookout, lookoutDrives } = this;
    let cells = this.exitFound ? this.whereShorterCouldBe() : this.whereExitCouldBe();
    if (cells.length === 0 && this.exitFound) cells = this.whereQuickerCouldBe();

    this.lookoutCount = cells.length;
    for (const cell of cells) isLookout[cell] = 1;
    const lookouts: Lookout[] = [];
    const wanted = Math.min(cells.length, MOST_LOOKOUTS);
    if (wanted > 0) lookoutDrives.startFrom(mouse);
    while (lookouts.length < wanted) {
      const place = lookoutDrives.next();
      const cell = place >> 2;
      if (!isLookout[cell]) continue;
      isLookout[cell] = 0;
      lookouts.push({
        cell,
        place,
        secondsFromMouse: lookoutDrives.seconds[place],
        hopefulStepsToExit: this.hopefulToExit.steps[cell],
      });
    }
    for (const cell of cells) isLookout[cell] = 0;
    return lookouts;
  }

  unseenSidesOf(cell: number): UnseenSides {
    const toExit = this.hopefulToExit.steps;
    const sides: UnseenSides = { unseen: 0, intoUnknown: 0, leadsOn: false, possibleSaving: 0 };
    let shortest = Infinity;
    for (let d = 0; d < 4; d++) {
      if (!this.isUnseen(cell, d)) continue;
      const beyond = cell + this.offsets[d];
      sides.unseen++;
      if (this.knownFromStart[beyond] === NO_KNOWN_WAY) sides.intoUnknown++;
      if (toExit[beyond] < toExit[cell]) sides.leadsOn = true;
      if (this.exitFound) shortest = Math.min(shortest, this.shortestThrough(cell, beyond));
    }
    if (this.exitFound) sides.possibleSaving = this.knownFromStart[this.exit] - shortest;
    return sides;
  }

  /** The share of cells with all walls seen, out of those at most 3 rows and 3 columns away from `cell` */
  seenShareNear(cell: number): number {
    const { width, height } = this.maze;
    const { x, y } = toCoords(width, cell);
    let cells = 0;
    let seen = 0;
    for (let row = Math.max(0, y - NEARBY_RADIUS); row <= Math.min(height - 1, y + NEARBY_RADIUS); row++) {
      for (let column = Math.max(0, x - NEARBY_RADIUS); column <= Math.min(width - 1, x + NEARBY_RADIUS); column++) {
        cells++;
        if (this.hasSeenAllWalls(row * width + column)) seen++;
      }
    }
    return seen / cells;
  }

  /**
   * How many cells that the mouse knows no way to are joined to the unseen sides of `cell`, if every unseen wall were
   * open. It stops counting at `most`, because only small pockets are worth telling apart.
   */
  hiddenCellsBehind(cell: number, most: number): number {
    const found = [cell];
    for (const from of found) {
      if (found.length > most) break;
      for (let d = 0; d < 4; d++) {
        const next = from + this.offsets[d];
        const isHidden = (this.knownWalls[from] & (1 << d)) === 0 && this.knownFromStart[next] === NO_KNOWN_WAY;
        if (isHidden && !found.includes(next)) found.push(next);
      }
    }
    return Math.min(found.length - 1, most);
  }

  /** The cells to drive into from where the mouse last asked for lookouts, on the quickest way to one of them */
  cellsTo({ place }: Lookout): number[] {
    return this.lookoutDrives.cellsTo(place);
  }

  /** The cells to drive into from `mouse`, on the quickest way it knows to the middle of `cell` */
  quickestKnownDrive(mouse: MousePlace, cell: number): number[] {
    this.knownDrives.startFrom(mouse, { cell });
    if (this.knownDrives.reachTarget() === Infinity) throw new Error(`The mouse knows no way to cell ${cell}.`);
    return this.knownDrives.cellsTo(this.knownDrives.target);
  }

  /** A way of so many steps from the start to `cell` came to light. Pass on what it makes shorter. */
  private findWayTo(cell: number, steps: number): void {
    const { knownFromStart, notKnownOpen, offsets } = this;
    if (steps >= knownFromStart[cell]) return;
    const queue = [cell];
    this.setKnownSteps(cell, steps);
    for (const from of queue) {
      for (let d = 0; d < 4; d++) {
        const next = from + offsets[d];
        if ((notKnownOpen[from] & (1 << d)) !== 0 || knownFromStart[next] <= knownFromStart[from] + 1) continue;
        this.setKnownSteps(next, knownFromStart[from] + 1);
        queue.push(next);
      }
    }
  }

  private setKnownSteps(cell: number, steps: number): void {
    if (this.knownFromStart[cell] === NO_KNOWN_WAY) {
      this.unseenCells.push(cell);
      this.exitArea.remove(cell);
    }
    this.knownFromStart[cell] = steps;
  }

  private whereExitCouldBe(): number[] {
    this.keepUnseenCells((cell) => !this.hasSeenAllWalls(cell));
    return this.unseenCells.filter((cell) => this.hasUnseenSide(cell, (beyond) => this.exitArea.has(beyond)));
  }

  private whereShorterCouldBe(): number[] {
    const best = this.knownFromStart[this.exit];
    // A hopeful route can only get longer and the best one only shorter, so a cell that fails once is out for good.
    this.keepUnseenCells((cell) => this.hasUnseenSide(cell, (beyond) => this.shortestThrough(cell, beyond) < best));
    return this.unseenCells;
  }

  /** The cells on the quickest hopeful drive where it crosses a wall nobody has seen, if it beats the best known one */
  private whereQuickerCouldBe(): number[] {
    const { start, exit, knownDrives, hopefulDrives, offsets } = this;
    this.leastSecondsToExit ??= hopefulDrives.leastSecondsTo(exit);
    const atLeast = this.leastSecondsToExit;
    const fromStart: MousePlace = { cell: start, side: null };
    knownDrives.startFrom(fromStart, { cell: exit, atLeast });
    const limit = knownDrives.reachTarget() - SAME_TIME;
    hopefulDrives.startFrom(fromStart, { cell: exit, atLeast, limit });
    if (hopefulDrives.reachTarget() === Infinity) return [];

    const cells = new Set<number>();
    let from = start;
    for (const to of hopefulDrives.cellsTo(hopefulDrives.target)) {
      const d = offsets.indexOf(to - from);
      if ((this.notKnownOpen[from] & (1 << d)) !== 0) {
        for (const cell of [from, to]) if (this.knownFromStart[cell] !== NO_KNOWN_WAY) cells.add(cell);
      }
      from = to;
    }
    return [...cells];
  }

  private keepUnseenCells(isKept: (cell: number) => boolean): void {
    this.unseenCells = this.unseenCells.filter((cell) => {
      if (isKept(cell)) return true;
      this.closeIfUsedUp(cell);
      return false;
    });
  }

  /** Close the way into `cell` if it is the only one and all the walls are seen, and then the same for the cell before it. */
  private closeIfUsedUp(cell: number): void {
    const { notWorthDriving, offsets } = this;
    for (let at = cell; this.hasSeenAllWalls(at); ) {
      const ways = [0, 1, 2, 3].filter((d) => (notWorthDriving[at] & (1 << d)) === 0);
      if (ways.length !== 1) return;
      const before = at + offsets[ways[0]];
      const wayIn = 1 << (ways[0] ^ 2);
      if ((notWorthDriving[before] & wayIn) !== 0) return;
      notWorthDriving[before] |= wayIn;
      at = before;
    }
  }

  /** Steps of the shortest hopeful route that goes through the wall between two cells. Needs a known way to the exit */
  private shortestThrough(cell: number, beyond: number): number {
    const toExit = this.hopefulToExit.steps;
    const fromStart = this.hopefulFromStart!.steps;
    return Math.min(fromStart[cell] + toExit[beyond], fromStart[beyond] + toExit[cell]) + 1;
  }

  private hasUnseenSide(cell: number, isWorthSeeing: (beyond: number) => boolean): boolean {
    for (let d = 0; d < 4; d++) {
      if (this.isUnseen(cell, d) && isWorthSeeing(cell + this.offsets[d])) return true;
    }
    return false;
  }

  /** A side that is not known to be open and not known to be a wall */
  private isUnseen(cell: number, d: number): boolean {
    return (this.notKnownOpen[cell] & ~this.knownWalls[cell] & (1 << d)) !== 0;
  }
}

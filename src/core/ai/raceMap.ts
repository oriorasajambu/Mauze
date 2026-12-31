import { DriveSearch, type MousePlace, SAME_TIME } from '../driveSearch';
import type { Thought } from '../events';
import { lookAhead } from '../frontSensor';
import { DIRECTIONS, type MazeGrid, hasWallByIndex, neighborIndex, toCoords } from '../maze';
import { ExitArea } from './exitArea';
import { HopefulDistances } from './hopefulDistances';
import { KnownSteps } from './knownSteps';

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
  /** Whether the hopeful way to the far end gets shorter through one of them */
  leadsOn: boolean;
  /**
   * How much shorter than the best known route one could be that comes here along known openings and goes on by the
   * hopeful way, or 0 until the mouse knows a route
   */
  possibleSaving: number;
}

/** `seenShareNear` looks at the cells at most this many rows and columns away. */
const NEARBY_RADIUS = 3;
/**
 * After so many checks for a quicker drive, the mouse works out the times to the exit anew. The older they are, the longer
 * each check takes, and new ones take about as long as 16 checks that have them.
 */
const CHECKS_PER_UPDATE = 16;

/**
 * What a mouse knows that sees the walls of the cell it comes into, and those ahead: straight on and along both
 * diagonals, up to the first wall that is in the way. It also knows how large the maze is and where the exit is.
 *
 * It answers where a look is still worth it. As long as no way to the exit is known, that is where the exit could be
 * behind. After that, it is where a shorter route could still leave the known openings, and at last where a quicker drive
 * could. Once nothing is left, the quickest drive the mouse knows is the quickest of all: even if every unseen wall were
 * open, no other would beat it.
 *
 * A shorter route can be ruled out from either end. If the exit has a single way in, the walls around it settle that soon,
 * so the mouse starts there. If it has more, all of them would have to be followed back, and the start is the better end.
 * The other end is the "far" one then. Until the mouse knows a route, that is the exit.
 *
 * The check by steps comes first because it is cheap and leaves little to do for the one by time.
 *
 * It reads the walls of the maze only in `look`.
 */
export class RaceMap {
  /** The walls the mouse knows of, on both sides of each. A wall nobody has seen counts as open. */
  protected readonly knownWalls: Uint8Array;
  /** The same, but a wall nobody has seen counts as one */
  protected readonly notKnownOpen: Uint8Array;
  /**
   * As `notKnownOpen`, but also without the ways into cells that lead nowhere any more except back. The mouse can still
   * leave those.
   */
  private readonly notWorthDriving: Uint8Array;
  protected readonly offsets: Int32Array;

  protected readonly knownFromStart: KnownSteps;
  private readonly hopefulToExit: HopefulDistances;
  /** Both only while the mouse rules out shorter routes from the exit */
  private knownFromExit: KnownSteps | null = null;
  private hopefulToStart: HopefulDistances | null = null;
  private readonly exitArea: ExitArea;

  /** The cells the mouse knows a way to, except those it was found to have seen all the walls of */
  protected unseenCells: number[] = [];
  private readonly isLookout: Uint8Array;
  /** For `hiddenCellsBehind`: the number of the count that found each cell last */
  private readonly foundInCount: Int32Array;
  private hiddenCounts = 0;
  /** How many cells were worth a look when the mouse last asked, also those it did not get */
  lookoutCount = 0;

  private readonly knownDrives: DriveSearch;
  /** Only to lookouts, along the ways worth driving. On large mazes that skips most of what the mouse knows. */
  private readonly lookoutDrives: DriveSearch;
  private readonly hopefulDrives: DriveSearch;
  /** From when the mouse first looked for a quicker drive. The walls it has seen since only make the times longer. */
  private firstSecondsToExit: Float64Array | null = null;
  /** The same from at most `CHECKS_PER_UPDATE` checks ago, so nearer to the truth */
  private leastSecondsToExit: Float64Array | null = null;
  private checksForQuicker = 0;

  constructor(
    protected readonly maze: MazeGrid,
    protected readonly start: number,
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
    this.hopefulToExit = new HopefulDistances(this.knownWalls, maze.width, exit);
    this.exitArea = new ExitArea(maze, this.knownWalls, exit);
    this.isLookout = new Uint8Array(totalCells);
    this.foundInCount = new Int32Array(totalCells);
    this.knownDrives = new DriveSearch(this.notKnownOpen, maze.width);
    this.lookoutDrives = new DriveSearch(this.notWorthDriving, maze.width);
    this.hopefulDrives = new DriveSearch(this.knownWalls, maze.width);
    this.knownFromStart = new KnownSteps(this.notKnownOpen, maze.width, start, (cell) => {
      this.unseenCells.push(cell);
      this.exitArea.remove(cell);
    });
  }

  /** Whether the mouse knows a way to the exit. It may have seen it from afar. */
  get exitFound(): boolean {
    return this.knownFromStart.has(this.exit);
  }

  /** Whether the mouse rules out shorter routes from the exit, and not from the start */
  get isProvingFromExit(): boolean {
    return this.knownFromExit !== null;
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
    return this.knownFromStart.steps[cell];
  }

  /** What the mouse has thought since this was last asked. Most mice only drive. */
  takeThoughts(): Thought[] {
    return [];
  }

  hasSeenAllWalls(cell: number): boolean {
    // A side that is not known to be open must be known to be a wall.
    return this.notKnownOpen[cell] === this.knownWalls[cell];
  }

  /** The mouse comes into `cell` and looks. Returns whether it saw anything new. */
  look(mouse: MousePlace): boolean {
    const besideNewWalls: number[] = [];
    let sawOpening = false;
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
        this.connect(from, beyond);
      }
      return !isWall;
    };

    lookAhead(this.maze.width, mouse, see);

    if (besideNewWalls.length > 0) this.updateHopes(besideNewWalls);
    if (this.exitFound) {
      this.hopefulToExit.settleAll();
      this.pickEnd();
    }
    return sawOpening || besideNewWalls.length > 0;
  }

  /**
   * The lookouts for a mouse in that place, the one it can be at soonest first, and at most `MOST_LOOKOUTS`. None are
   * left once the quickest drive is proven, or if the exit can't be reached at all.
   */
  lookoutsWorthTrying(mouse: MousePlace): Lookout[] {
    const { isLookout, lookoutDrives } = this;
    this.dropSeenCells();
    const cells = this.exitFound ? this.whereBetterCouldBe(mouse) : this.whereExitCouldBe();

    this.lookoutCount = cells.length;
    for (const cell of cells) isLookout[cell] = 1;
    const wanted = Math.min(cells.length, MOST_LOOKOUTS);
    const places = wanted > 0 ? lookoutDrives.nearestMarked(mouse, isLookout, wanted) : [];
    for (const cell of cells) isLookout[cell] = 0;
    this.hopefulToExit.settle(places.map((place) => place >> 2));
    return places.map((place) => ({
      cell: place >> 2,
      place,
      secondsFromMouse: lookoutDrives.seconds[place],
      hopefulStepsToExit: this.hopefulToExit.steps[place >> 2],
    }));
  }

  unseenSidesOf(cell: number): UnseenSides {
    const { near, far } = this;
    const sides: UnseenSides = { unseen: 0, intoUnknown: 0, leadsOn: false, possibleSaving: 0 };
    for (let d = 0; d < 4; d++) {
      if (!this.isUnseen(cell, d)) continue;
      const beyond = cell + this.offsets[d];
      sides.unseen++;
      if (!this.knownFromStart.has(beyond)) sides.intoUnknown++;
      if (far[beyond] < far[cell]) sides.leadsOn = true;
    }
    if (this.exitFound) sides.possibleSaving = this.stepsFromStart(this.exit) - near[cell] - far[cell];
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
    const { foundInCount, offsets, knownWalls, knownFromStart } = this;
    const count = ++this.hiddenCounts;
    const found = [cell];
    foundInCount[cell] = count;
    for (let i = 0; i < found.length && found.length <= most; i++) {
      const from = found[i];
      for (let d = 0; d < 4; d++) {
        if ((knownWalls[from] & (1 << d)) !== 0) continue;
        const next = from + offsets[d];
        if (foundInCount[next] === count || knownFromStart.has(next)) continue;
        foundInCount[next] = count;
        found.push(next);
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

  /** The mouse saw an opening between two cells. */
  protected connect(cell: number, beyond: number): void {
    this.knownFromStart.connect(cell, beyond);
    this.knownFromExit?.connect(cell, beyond);
  }

  /** The mouse saw walls, with these cells on both sides of them. */
  protected updateHopes(besideNewWalls: readonly number[]): void {
    // Until a way to the exit is known, only the distances of the lookouts are read, a small part of all.
    if (this.exitFound) this.hopefulToExit.update(besideNewWalls);
    else this.hopefulToExit.updateLater(besideNewWalls);
    this.hopefulToStart?.update(besideNewWalls);
  }

  /** Steps from the end that the mouse rules out shorter routes from, along openings it knows of */
  protected get near(): Int32Array {
    return (this.knownFromExit ?? this.knownFromStart).steps;
  }

  /** Hopeful steps to the other end */
  protected get far(): Int32Array {
    return (this.hopefulToStart ?? this.hopefulToExit).steps;
  }

  /** How many sides of the exit the mouse knows to be open */
  protected get waysIn(): number {
    return [0, 1, 2, 3].filter((d) => (this.notKnownOpen[this.exit] & (1 << d)) === 0).length;
  }

  private pickEnd(): void {
    if (this.waysIn > 1) {
      this.knownFromExit = null;
      this.hopefulToStart = null;
    } else {
      this.knownFromExit ??= new KnownSteps(this.notKnownOpen, this.maze.width, this.exit);
      this.hopefulToStart ??= new HopefulDistances(this.knownWalls, this.maze.width, this.start);
    }
  }

  private whereExitCouldBe(): number[] {
    return this.unseenCells.filter((cell) => this.hasUnseenSide(cell, (beyond) => this.exitArea.has(beyond)));
  }

  /** Where to look once the mouse knows a way to the exit. None are left when the quickest drive is proven. */
  protected whereBetterCouldBe(_mouse: MousePlace): number[] {
    const cells = this.whereShorterCouldBe();
    return cells.length > 0 ? cells : this.whereQuickerCouldBe();
  }

  /**
   * Where a route could leave the known openings that is shorter than the best known one, or as long: that one may be
   * quicker. Without a chance of a shorter one there are none, because only the check by time can tell then.
   */
  protected whereShorterCouldBe(): number[] {
    const { near, far } = this;
    const best = this.stepsFromStart(this.exit);
    if (this.hopefulToExit.steps[this.start] === best) return [];
    return this.unseenCells.filter(
      (cell) => near[cell] + far[cell] <= best && this.hasUnseenSide(cell, (beyond) => far[beyond] < far[cell]),
    );
  }

  /** The cells on the quickest hopeful drive where it crosses a wall nobody has seen, if it beats the best known one */
  protected whereQuickerCouldBe(): number[] {
    const { start, hopefulDrives, offsets } = this;
    if (!this.findQuickerDrive()) return [];

    const cells = new Set<number>();
    let from = start;
    for (const to of hopefulDrives.cellsTo(hopefulDrives.target)) {
      const d = offsets.indexOf(to - from);
      if ((this.notKnownOpen[from] & (1 << d)) !== 0) {
        for (const cell of [from, to]) if (this.knownFromStart.has(cell)) cells.add(cell);
      }
      from = to;
    }
    return [...cells];
  }

  /**
   * Let `hopefulDrives` find the quickest hopeful drive from start to exit. Returns whether it beats the best known one.
   *
   * The latest times to the exit make that a short search. But where drives are equally quick, the times it goes by decide
   * which one it finds, and so where the mouse looks. It always takes the one that the first times lead to.
   */
  private findQuickerDrive(): boolean {
    const { exit, knownDrives, hopefulDrives } = this;
    const fromStart: MousePlace = { cell: this.start, side: null };
    if (this.checksForQuicker++ % CHECKS_PER_UPDATE === 0) {
      this.leastSecondsToExit = hopefulDrives.leastSecondsTo(exit);
      this.firstSecondsToExit ??= this.leastSecondsToExit;
    }
    const atLeast = this.leastSecondsToExit!;
    knownDrives.startFrom(fromStart, { cell: exit, atLeast });
    const limit = knownDrives.reachTarget() - SAME_TIME;
    hopefulDrives.startFrom(fromStart, { cell: exit, atLeast, limit });
    if (hopefulDrives.reachTarget() === Infinity) return false;
    if (!hopefulDrives.isOnlyQuickest()) {
      hopefulDrives.startFrom(fromStart, { cell: exit, atLeast: this.firstSecondsToExit!, limit });
      hopefulDrives.reachTarget();
    }
    return true;
  }

  private dropSeenCells(): void {
    this.unseenCells = this.unseenCells.filter((cell) => {
      if (!this.hasSeenAllWalls(cell)) return true;
      this.closeIfUsedUp(cell);
      return false;
    });
  }

  /**
   * Close the way into `cell` if it is the only one and all the walls are seen, and then the same for the cell before it.
   * The way to the start stays open, for a mouse that wants to go back there before it is done.
   */
  private closeIfUsedUp(cell: number): void {
    const { notWorthDriving, offsets } = this;
    for (let at = cell; at !== this.start && this.hasSeenAllWalls(at); ) {
      const ways = [0, 1, 2, 3].filter((d) => (notWorthDriving[at] & (1 << d)) === 0);
      if (ways.length !== 1) return;
      const before = at + offsets[ways[0]];
      const wayIn = 1 << (ways[0] ^ 2);
      if ((notWorthDriving[before] & wayIn) !== 0) return;
      notWorthDriving[before] |= wayIn;
      at = before;
    }
  }

  protected hasUnseenSide(cell: number, isWorthSeeing: (beyond: number) => boolean): boolean {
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

import {
  DIRECTIONS,
  type DirectionBit,
  E,
  type MazeGrid,
  N,
  S,
  W,
  hasWallByIndex,
  neighborIndex,
  oppositeDir,
} from '../maze';
import { HopefulDistances } from './hopefulDistances';

/** A way out of the cells the mouse has been in, to a cell it has not */
export interface Opening {
  readonly cell: number;
  readonly dir: DirectionBit;
  /** The cell on the other side */
  readonly beyond: number;
  /** Steps to `beyond` from the mouse, through cells it has been in */
  stepsFromMouse: number;
  /** Steps to `beyond` from the start, by the shortest way the mouse knows */
  stepsFromStart: number;
  /** Steps from `beyond` to the exit if every wall the mouse has not seen were open */
  hopefulStepsToExit: number;
  /** How much shorter than the best known route one through here could be. 0 until the mouse has found the exit */
  possibleSaving: number;
}

/** `visitedShareNear` looks at the cells at most this many rows and columns away. */
const NEARBY_RADIUS = 3;
const NOT_REACHED = -1;
const NO_KNOWN_WAY = 0x3fffffff;

/**
 * What a mouse knows that sees only the walls of the cell it stands in, like a robot in a Micromouse contest. It also
 * knows how large the maze is and where the exit is.
 *
 * It answers which openings are still worth a visit. As long as the exit is not found, those are the ones it could be
 * behind. After that, they are the ones a shorter route could still lead through. Once there are none, the shortest
 * known route is the shortest of all: even if every unseen wall were open, no other would beat it.
 *
 * Loops are no problem here. It reads the walls of a cell only when the mouse enters it.
 */
export class ExploreMap {
  private readonly visited: Uint8Array;
  /** The step on which the mouse first stood in a cell */
  private readonly enteredAt: Int32Array;
  private readonly visitedNearby: Uint8Array;
  /** The walls the mouse knows of, on both sides of each. A wall nobody has seen counts as open. */
  private readonly knownWalls: Uint8Array;
  /** To the neighbour behind each wall bit: 1 << 0 is north, then east, south and west */
  private readonly offsets: Int32Array;

  /** Steps from the start along openings the mouse knows of. More openings can only make them fewer. */
  private readonly knownFromStart: Int32Array;
  private readonly hopefulToExit: HopefulDistances;
  /** Only needed to tell whether a shorter route is possible, so it is made when the mouse has found one. */
  private hopefulFromStart: HopefulDistances | null = null;

  /** 1 for every unvisited cell that the exit could be reached through without crossing a visited one */
  private readonly inExitArea: Uint8Array;
  private exitAreaCells: number;

  private openings: Opening[] = [];
  private readonly openingsAt: Uint8Array;
  /**
   * 1 for every visited cell that leads to no opening any more except back the way it is left, by `wayBack`. The mouse
   * never crosses one, so the searches for its next opening skip them. On large mazes that is most of the cells.
   */
  private readonly isUsedUp: Uint8Array;
  private readonly wayBack: Int32Array;

  /** Steps from where the mouse last looked for openings, through cells it has been in */
  private readonly fromMouse: Int32Array;
  private readonly queue: Int32Array;

  constructor(
    private readonly maze: MazeGrid,
    private readonly start: number,
    readonly exit: number,
  ) {
    const totalCells = maze.width * maze.height;
    this.visited = new Uint8Array(totalCells);
    this.enteredAt = new Int32Array(totalCells);
    this.visitedNearby = new Uint8Array(totalCells);
    this.knownWalls = new Uint8Array(totalCells);
    for (let cell = 0; cell < totalCells; cell++) {
      for (const dir of DIRECTIONS) {
        if (neighborIndex(maze, cell, dir) === -1) this.knownWalls[cell] |= dir;
      }
    }
    this.offsets = Int32Array.of(-maze.width, 1, maze.width, -1);
    this.knownFromStart = new Int32Array(totalCells).fill(NO_KNOWN_WAY);
    this.knownFromStart[start] = 0;
    this.hopefulToExit = new HopefulDistances(this.knownWalls, maze.width, exit);
    this.inExitArea = new Uint8Array(totalCells).fill(1);
    this.exitAreaCells = totalCells;
    this.openingsAt = new Uint8Array(totalCells);
    this.isUsedUp = new Uint8Array(totalCells);
    this.wayBack = new Int32Array(totalCells).fill(-1);
    this.fromMouse = new Int32Array(totalCells);
    this.queue = new Int32Array(totalCells);
  }

  get exitFound(): boolean {
    return this.visited[this.exit] === 1;
  }

  get width(): number {
    return this.maze.width;
  }

  get height(): number {
    return this.maze.height;
  }

  /** The share of the maze that the exit could still be reached through, or 0 once it is found */
  get exitAreaShare(): number {
    return this.exitAreaCells / this.visited.length;
  }

  /** The step on which the mouse first stood in a cell it has been in */
  stepEntered(cell: number): number {
    return this.enteredAt[cell];
  }

  /** How many of the four sides of `cell` are not known to be walls */
  openSides(cell: number): number {
    const walls = this.knownWalls[cell];
    return DIRECTIONS.filter((dir) => (walls & dir) === 0).length;
  }

  /** The share of cells the mouse has been in, out of those at most 3 rows and 3 columns away from `cell` */
  visitedShareNear(cell: number): number {
    const { left, right, top, bottom } = this.nearby(cell);
    return this.visitedNearby[cell] / ((right - left + 1) * (bottom - top + 1));
  }

  /** The mouse stands in `cell` after `step` steps and sees its walls. Entering a cell again changes nothing. */
  enter(cell: number, step: number): void {
    if (this.visited[cell]) return;
    this.visited[cell] = 1;
    this.enteredAt[cell] = step;
    const { left, right, top, bottom } = this.nearby(cell);
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) this.visitedNearby[y * this.maze.width + x]++;
    }

    this.learnWalls(cell);
    this.shortenKnownWays(cell);
    if (this.exitFound) {
      this.hopefulFromStart ??= new HopefulDistances(this.knownWalls, this.maze.width, this.start);
      this.exitAreaCells = 0;
    } else {
      this.updateExitArea(cell);
    }

    for (const dir of DIRECTIONS) {
      if ((this.knownWalls[cell] & dir) !== 0) continue;
      const beyond = neighborIndex(this.maze, cell, dir);
      if (this.visited[beyond]) continue;
      this.openings.push({
        cell,
        dir,
        beyond,
        stepsFromMouse: 0,
        stepsFromStart: 0,
        hopefulStepsToExit: 0,
        possibleSaving: 0,
      });
      this.openingsAt[cell]++;
    }
    this.keepOpenings(({ beyond }) => beyond !== cell);
    this.retireIfUsedUp(cell);
  }

  /**
   * The openings worth a visit for a mouse in `cell`, in the order it came across them. None are left once the shortest
   * route is proven, or if the exit cannot be reached at all. The next call reuses the same objects.
   */
  openingsWorthTrying(cell: number): Opening[] {
    const toExit = this.hopefulToExit.steps;
    let worthTrying: Opening[];
    if (this.hopefulFromStart) {
      const fromStart = this.hopefulFromStart.steps;
      const best = this.knownFromStart[this.exit];
      if (fromStart[this.exit] === best) return [];
      // A hopeful route can only get longer, so an opening that no shorter one leads through is out for good.
      this.keepOpenings(({ beyond }) => fromStart[beyond] + toExit[beyond] < best);
      // The shortest hopeful route leaves the visited cells through one of these, and never turns back in it.
      worthTrying = this.openings.filter(({ cell: from, beyond }) => toExit[beyond] < toExit[from]);
    } else {
      worthTrying = this.openings.filter(({ beyond }) => this.inExitArea[beyond] === 1);
    }

    this.searchFromMouse(cell);
    for (const opening of worthTrying) {
      opening.stepsFromMouse = this.fromMouse[opening.cell] + 1;
      opening.stepsFromStart = this.knownFromStart[opening.cell] + 1;
      opening.hopefulStepsToExit = toExit[opening.beyond];
      if (this.hopefulFromStart) {
        const hopefulRoute = this.hopefulFromStart.steps[opening.beyond] + toExit[opening.beyond];
        opening.possibleSaving = this.knownFromStart[this.exit] - hopefulRoute;
      }
    }
    return worthTrying;
  }

  /**
   * The cells to walk from where the mouse last looked for openings through `opening`, without the first one. All but
   * the last have been visited.
   */
  pathThrough(opening: Opening): number[] {
    const { visited } = this;
    const back = this.descend(opening.cell, this.fromMouse, (_, next) => visited[next] === 1);
    return [...back.reverse().slice(1), opening.beyond];
  }

  /**
   * The shortest known way from `cell` back to the start, both included. It may cross a cell the mouse has not been in,
   * if it knows an opening on both sides of it.
   */
  knownPathToStart(cell: number): number[] {
    const { visited } = this;
    return this.descend(cell, this.knownFromStart, (from, next) => visited[from] === 1 || visited[next] === 1);
  }

  private nearby(cell: number): { left: number; right: number; top: number; bottom: number } {
    const { width, height } = this.maze;
    const x = cell % width;
    const y = (cell - x) / width;
    return {
      left: Math.max(0, x - NEARBY_RADIUS),
      right: Math.min(width - 1, x + NEARBY_RADIUS),
      top: Math.max(0, y - NEARBY_RADIUS),
      bottom: Math.min(height - 1, y + NEARBY_RADIUS),
    };
  }

  private learnWalls(cell: number): void {
    const cellsWithNewWalls = [cell];
    for (const dir of DIRECTIONS) {
      if (!hasWallByIndex(this.maze, cell, dir) || (this.knownWalls[cell] & dir) !== 0) continue;
      const beyond = neighborIndex(this.maze, cell, dir);
      this.knownWalls[cell] |= dir;
      this.knownWalls[beyond] |= oppositeDir(dir);
      cellsWithNewWalls.push(beyond);
    }
    if (cellsWithNewWalls.length === 1) return;
    this.hopefulToExit.update(cellsWithNewWalls);
    this.hopefulFromStart?.update(cellsWithNewWalls);
  }

  /** Pass on what the openings of a newly visited cell make shorter. */
  private shortenKnownWays(cell: number): void {
    const { knownWalls, visited, offsets, knownFromStart, queue } = this;
    for (let d = 0; d < 4; d++) {
      if ((knownWalls[cell] & (1 << d)) !== 0) continue;
      knownFromStart[cell] = Math.min(knownFromStart[cell], knownFromStart[cell + offsets[d]] + 1);
    }
    queue[0] = cell;
    let tail = 1;
    for (let head = 0; head < tail; head++) {
      const from = queue[head];
      for (let d = 0; d < 4; d++) {
        if ((knownWalls[from] & (1 << d)) !== 0) continue;
        const next = from + offsets[d];
        if (!visited[from] && !visited[next]) continue;
        if (knownFromStart[next] <= knownFromStart[from] + 1) continue;
        knownFromStart[next] = knownFromStart[from] + 1;
        queue[tail++] = next;
      }
    }
  }

  /**
   * Take a newly visited cell out of the area around the exit. The mouse knows no wall between two unvisited cells, so
   * this area is one solid patch of the grid, and it needs a new search only if this cell may have cut it in two.
   */
  private updateExitArea(cell: number): void {
    const { inExitArea, knownWalls, visited, queue, offsets, exit } = this;
    if (!inExitArea[cell]) return;
    inExitArea[cell] = 0;
    this.exitAreaCells--;
    if (!this.mayCutExitArea(cell)) return;

    inExitArea.fill(0);
    inExitArea[exit] = 1;
    queue[0] = exit;
    let tail = 1;
    for (let head = 0; head < tail; head++) {
      const from = queue[head];
      for (let d = 0; d < 4; d++) {
        if ((knownWalls[from] & (1 << d)) !== 0) continue;
        const next = from + offsets[d];
        if (visited[next] || inExitArea[next]) continue;
        inExitArea[next] = 1;
        queue[tail++] = next;
      }
    }
    this.exitAreaCells = tail;
  }

  /** Whether the neighbours of `cell` in the area around the exit are not all joined by way of its corners. */
  private mayCutExitArea(cell: number): boolean {
    const isInArea = (other: number) => other !== -1 && this.inExitArea[other] === 1;
    const clockwise = [[N, E], [E, S], [S, W], [W, N]] as const;
    let sides = 0;
    let joinedPairs = 0;
    for (const [dir, nextDir] of clockwise) {
      const side = neighborIndex(this.maze, cell, dir);
      if (!isInArea(side)) continue;
      sides++;
      const corner = neighborIndex(this.maze, side, nextDir);
      if (isInArea(corner) && isInArea(neighborIndex(this.maze, cell, nextDir))) joinedPairs++;
    }
    return sides - joinedPairs > 1;
  }

  private keepOpenings(isKept: (opening: Opening) => boolean): void {
    const dropped: Opening[] = [];
    this.openings = this.openings.filter((opening) => isKept(opening) || (dropped.push(opening), false));
    for (const { cell } of dropped) {
      this.openingsAt[cell]--;
      this.retireIfUsedUp(cell);
    }
  }

  /** Mark `cell` if at most one way on is left from it, and then each cell along that way that this leaves the same. */
  private retireIfUsedUp(cell: number): void {
    const { visited, isUsedUp, openingsAt, wayBack } = this;
    let at = cell;
    while (at !== -1 && !isUsedUp[at] && openingsAt[at] === 0) {
      const from = at;
      const waysOn = DIRECTIONS.map((dir, d) => ((this.knownWalls[from] & dir) === 0 ? from + this.offsets[d] : -1))
        .filter((next) => next !== -1 && visited[next] === 1 && !isUsedUp[next]);
      if (waysOn.length > 1) return;
      isUsedUp[from] = 1;
      wayBack[from] = waysOn[0] ?? -1;
      at = wayBack[from];
    }
  }

  /** Fills `fromMouse` for every cell the mouse could cross on its way to an opening. */
  private searchFromMouse(cell: number): void {
    const { knownWalls, visited, isUsedUp, wayBack, offsets, fromMouse, queue } = this;
    fromMouse.fill(NOT_REACHED);
    fromMouse[cell] = 0;
    let origin = cell;
    while (isUsedUp[origin] && wayBack[origin] !== -1) {
      fromMouse[wayBack[origin]] = fromMouse[origin] + 1;
      origin = wayBack[origin];
    }

    queue[0] = origin;
    let tail = 1;
    for (let head = 0; head < tail; head++) {
      const from = queue[head];
      const walls = knownWalls[from];
      for (let d = 0; d < 4; d++) {
        if ((walls & (1 << d)) !== 0) continue;
        const next = from + offsets[d];
        if (visited[next] === 0 || isUsedUp[next] === 1 || fromMouse[next] !== NOT_REACHED) continue;
        fromMouse[next] = fromMouse[from] + 1;
        queue[tail++] = next;
      }
    }
  }

  /** The cells from `cell` down to the one where `steps` is 0, both included, along openings that `isWay` accepts. */
  private descend(cell: number, steps: Int32Array, isWay: (from: number, next: number) => boolean): number[] {
    const path = [cell];
    for (let at = cell; steps[at] > 0; ) {
      const from = at;
      const d = DIRECTIONS.findIndex((dir, i) => {
        const next = from + this.offsets[i];
        return (this.knownWalls[from] & dir) === 0 && steps[next] === steps[from] - 1 && isWay(from, next);
      });
      if (d === -1) throw new Error(`The map has no way on from cell ${from}.`);
      at = from + this.offsets[d];
      path.push(at);
    }
    return path;
  }
}

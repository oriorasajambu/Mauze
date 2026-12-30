import { TURN_ROUND_SECONDS, straightSeconds } from './driving';

/** A mouse on the move is in the middle of an opening, on its way into `cell`. Without a `side` it stands in `cell`. */
export interface MousePlace {
  cell: number;
  /** The direction it goes in, as an index of `DIRECTIONS`, or null */
  side: number | null;
}

/** Where a search should lead. The rest only makes it faster. */
export interface DriveGoal {
  cell: number;
  /** For each place, a time that no drive from there to the middle of `cell` can beat, from `leastSecondsTo` */
  atLeast?: Float64Array;
  /** Leave out all drives that take this long or longer */
  limit?: number;
}

/** Two drives that differ by less take the same time. Only the order of their sums is different. */
export const SAME_TIME = 1e-9;

const NO_STEP = -1;
const NOT_WAITING = -1;
const FINAL = -2;

/**
 * Finds the quickest drives of a mouse that cuts corners, by the rules in `driving.ts`.
 *
 * Such a mouse turns in the middle of an opening, by 45 or 90 degrees, not in the middle of a cell. So a staircase of
 * cells is one diagonal straight, and only a drive from or to the middle of a cell, or one that turns round there, has
 * half a cell more. Every straight starts and ends at the same speed. That makes the direction the mouse arrives in
 * irrelevant for the time from there on, and an opening with the cell it leads into is all there is to a place.
 *
 * This is Dijkstra's algorithm, or A* if the goal has times to go by. Call `startFrom`, then `next` until it returns the
 * place you look for.
 */
export class DriveSearch {
  /** For each place, `cell * 4 + side`, the seconds to it. The last one is the middle of the target cell. */
  readonly seconds: Float64Array;
  readonly target: number;

  private readonly offsets: Int32Array;
  private readonly alongCells: Float64Array;
  private readonly alongCorners: Float64Array;
  private readonly fromMiddle: Float64Array;

  /** The place where the straight to a place starts, or `NO_STEP` for the mouse */
  private readonly cameFrom: Int32Array;
  /** The two sides that this straight crosses in turn, as `first * 4 + second`, or `NO_STEP` for the mouse itself */
  private readonly crossed: Int8Array;
  /** 1 for a place that another straight ends at just as soon */
  private readonly hasEqual: Uint8Array;
  private origin = 0;
  private targetCell = -1;
  private atLeast: Float64Array | null = null;
  private limit = Infinity;

  /** A binary heap of the places to go on from, the one with the lowest `total` first, and where in it each place is */
  private readonly heap: Int32Array;
  private readonly heapIndex: Int32Array;
  private waiting = 0;
  /** For each place, its seconds and those it takes at least from there */
  private readonly total: Float64Array;

  /** `closed` has the bits of the sides of each cell that the mouse can't cross. A search reads it as it is by then. */
  constructor(
    private readonly closed: Uint8Array,
    width: number,
  ) {
    const places = closed.length * 4 + 1;
    const longest = 2 * Math.max(width, closed.length / width) + 1;
    this.target = places - 1;
    this.offsets = Int32Array.of(-width, 1, width, -1);
    this.alongCells = Float64Array.from({ length: longest }, (_, cells) => straightSeconds(cells));
    this.alongCorners = Float64Array.from({ length: longest }, (_, corners) => straightSeconds(corners * Math.SQRT1_2));
    this.fromMiddle = Float64Array.from({ length: longest }, (_, cells) => straightSeconds(Math.max(0, cells - 0.5)));
    this.seconds = new Float64Array(places);
    this.cameFrom = new Int32Array(places);
    this.crossed = new Int8Array(places);
    this.hasEqual = new Uint8Array(places);
    this.heap = new Int32Array(places);
    this.heapIndex = new Int32Array(places);
    this.total = new Float64Array(places);
  }

  /** Search from the mouse, and let `target` be the middle of the goal's cell if there is one. */
  startFrom({ cell, side }: MousePlace, goal?: DriveGoal): void {
    this.seconds.fill(Infinity);
    this.heapIndex.fill(NOT_WAITING);
    this.waiting = 0;
    this.origin = cell;
    this.targetCell = goal?.cell ?? -1;
    this.atLeast = goal?.atLeast ?? null;
    this.limit = goal?.limit ?? Infinity;
    if (side === null) {
      if (cell === this.targetCell) this.reach(this.target, 0, NO_STEP, NO_STEP);
      for (let d = 0; d < 4; d++) this.driveOut(cell, d, 0);
      return;
    }
    this.reach(cell * 4 + side, 0, NO_STEP, NO_STEP);
    this.driveOut(cell, (side + 2) % 4, this.fromMiddle[1] + TURN_ROUND_SECONDS);
  }

  /** The next place, nearest first, or -1 if there are no more */
  next(): number {
    if (this.waiting === 0) return -1;
    const place = this.takeQuickest();
    if (place !== this.target) this.driveOn(place);
    return place;
  }

  /** Search until the middle of the target cell. Returns the seconds to it, or Infinity if there is no such drive. */
  reachTarget(): number {
    for (let place = this.next(); place !== -1; place = this.next()) {
      if (place === this.target) return this.seconds[place];
    }
    return Infinity;
  }

  /**
   * After `reachTarget` found a drive: whether every other one takes longer. If one doesn't, which of them a search finds
   * depends on the order it goes in, and so on `DriveGoal.atLeast`.
   */
  isOnlyQuickest(): boolean {
    const { heap, total, target } = this;
    // An equal drive may still wait for its turn.
    while (this.waiting > 0 && total[heap[0]] < total[target] + SAME_TIME) this.next();
    for (let at = target; at !== NO_STEP; at = this.cameFrom[at]) {
      if (this.hasEqual[at] === 1) return false;
    }
    return true;
  }

  /**
   * For each place, the seconds from there to the middle of `cell`. More walls can only make that longer, so these times
   * stay good for `DriveGoal.atLeast`.
   */
  leastSecondsTo(cell: number): Float64Array {
    this.startFrom({ cell, side: null });
    while (this.next() !== -1);
    // A drive takes as long in the other direction. There, the mouse comes through an opening from the other side.
    const least = new Float64Array(this.seconds.length).fill(Infinity);
    least[this.target] = 0;
    for (let place = 0; place < this.target; place++) {
      if (this.seconds[place] === Infinity) continue;
      const beyond = (place >> 2) - this.offsets[place & 3];
      least[beyond * 4 + ((place & 3) ^ 2)] = this.seconds[place];
    }
    return least;
  }

  /** The cells that the quickest drive to `place` enters, in order */
  cellsTo(place: number): number[] {
    const straights: number[] = [];
    for (let at = place; at !== NO_STEP && this.crossed[at] !== NO_STEP; at = this.cameFrom[at]) straights.push(at);
    const cells: number[] = [];
    let cell = this.origin;
    for (const end of straights.reverse()) {
      const sides = [this.crossed[end] >> 2, this.crossed[end] & 3];
      for (let i = 0; !this.isAt(end, cell, sides[(i + 1) % 2], i); i++) {
        cell += this.offsets[sides[i % 2]];
        cells.push(cell);
      }
    }
    return cells;
  }

  /** Whether a straight that came into `cell` through `side`, after `crossings` openings, has got to its end */
  private isAt(end: number, cell: number, side: number, crossings: number): boolean {
    if (end === this.target) return cell === this.targetCell;
    return crossings > 0 && end === cell * 4 + side;
  }

  /** From the middle of an opening: straight on, or along the corners to either side */
  private driveOn(place: number): void {
    const cell = place >> 2;
    const ahead = place & 3;
    const seconds = this.seconds[place];
    if (cell === this.targetCell) this.reach(this.target, seconds + this.fromMiddle[1], place, ahead * 5);
    // To drive on as it came is no new straight. The one that led here has been there already, and sooner.
    const crossed = this.crossed[place];
    const cameThrough = crossed === NO_STEP ? NO_STEP : (crossed >> 2) + (crossed & 3) - ahead;
    for (const first of [ahead, (ahead + 1) % 4, (ahead + 3) % 4]) {
      if (first === cameThrough) continue;
      this.driveAlong(cell, first, ahead, seconds, first === ahead ? this.alongCells : this.alongCorners, place);
    }
  }

  /** From the middle of a cell */
  private driveOut(cell: number, side: number, seconds: number): void {
    this.driveAlong(cell, side, side, seconds, this.fromMiddle, NO_STEP);
  }

  /** One straight: out of `cell` through `first`, then `second`, then `first` again, for as long as they are open */
  private driveAlong(
    cell: number,
    first: number,
    second: number,
    before: number,
    straight: Float64Array,
    from: number,
  ): void {
    const { closed, offsets } = this;
    const crossed = first * 4 + second;
    let at = cell;
    let side = first;
    for (let openings = 1; (closed[at] & (1 << side)) === 0; openings++) {
      at += offsets[side];
      this.reach(at * 4 + side, before + straight[openings], from, crossed);
      // On into the middle of the target, without a new start for the last half cell
      if (at === this.targetCell && first === second) {
        const whole = from === NO_STEP ? this.alongCells[openings] : this.fromMiddle[openings + 1];
        this.reach(this.target, before + whole, from, crossed);
      }
      side = first + second - side;
    }
  }

  private reach(place: number, seconds: number, from: number, crossed: number): void {
    const saved = this.seconds[place] - seconds;
    if (saved > -SAME_TIME) this.hasEqual[place] = saved < SAME_TIME ? 1 : 0;
    if (saved <= 0 || this.heapIndex[place] === FINAL) return;
    const total = this.atLeast ? seconds + this.atLeast[place] : seconds;
    if (total >= this.limit) return;
    this.total[place] = total;
    this.seconds[place] = seconds;
    this.cameFrom[place] = from;
    this.crossed[place] = crossed;
    if (this.heapIndex[place] === NOT_WAITING) this.heapIndex[place] = this.waiting++;
    this.moveUp(place, this.heapIndex[place]);
  }

  private takeQuickest(): number {
    const { heap, heapIndex } = this;
    const quickest = heap[0];
    const last = heap[--this.waiting];
    if (this.waiting > 0) this.moveDown(last);
    heapIndex[quickest] = FINAL;
    return quickest;
  }

  private moveUp(place: number, from: number): void {
    const { heap, heapIndex, total } = this;
    let index = from;
    while (index > 0) {
      const above = (index - 1) >> 1;
      if (total[heap[above]] <= total[place]) break;
      heap[index] = heap[above];
      heapIndex[heap[index]] = index;
      index = above;
    }
    heap[index] = place;
    heapIndex[place] = index;
  }

  private moveDown(place: number): void {
    const { heap, heapIndex, total, waiting } = this;
    let index = 0;
    for (let below = 1; below < waiting; below = 2 * index + 1) {
      if (below + 1 < waiting && total[heap[below + 1]] < total[heap[below]]) below++;
      if (total[place] <= total[heap[below]]) break;
      heap[index] = heap[below];
      heapIndex[heap[index]] = index;
      index = below;
    }
    heap[index] = place;
    heapIndex[place] = index;
  }
}

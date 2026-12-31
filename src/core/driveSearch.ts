import { TURN_ROUND_SECONDS, secondsAtTopSpeed, straightSeconds } from './driving';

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

/**
 * Two drives that differ by less take the same time. It is far more than the rounding of a sum of seconds, and far less than
 * any two drives differ by that don't take the same.
 */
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
  /** For a straight of so many cells, or corners, the most that a mouse loses that starts a new one at its end */
  private readonly restartAlongCells: Float64Array;
  private readonly restartAlongCorners: Float64Array;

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
  /** For each place in the heap, in the same order, its seconds and those it takes at least from there */
  private readonly totals: Float64Array;
  /** The places that this search has reached, which are all that the next one has to clear */
  private readonly reached: Int32Array;
  private reachedCount = 0;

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
    this.restartAlongCells = this.alongCells.map((seconds, cells) => seconds - secondsAtTopSpeed(cells) + SAME_TIME);
    this.restartAlongCorners = this.alongCorners.map(
      (seconds, corners) => seconds - secondsAtTopSpeed(corners * Math.SQRT1_2) + SAME_TIME,
    );
    this.seconds = new Float64Array(places).fill(Infinity);
    this.cameFrom = new Int32Array(places);
    this.crossed = new Int8Array(places);
    this.hasEqual = new Uint8Array(places);
    this.heap = new Int32Array(places);
    this.heapIndex = new Int32Array(places).fill(NOT_WAITING);
    this.totals = new Float64Array(places);
    this.reached = new Int32Array(places);
  }

  /** Search from the mouse, and let `target` be the middle of the goal's cell if there is one. */
  startFrom({ cell, side }: MousePlace, goal?: DriveGoal): void {
    const { seconds, heapIndex, reached } = this;
    for (let i = 0; i < this.reachedCount; i++) {
      seconds[reached[i]] = Infinity;
      heapIndex[reached[i]] = NOT_WAITING;
    }
    this.reachedCount = 0;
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
    const { totals, seconds, target } = this;
    // An equal drive may still wait for its turn.
    while (this.waiting > 0 && totals[0] < seconds[target] + SAME_TIME) this.next();
    for (let at = target; at !== NO_STEP; at = this.cameFrom[at]) {
      if (this.hasEqual[at] === 1) return false;
    }
    return true;
  }

  /**
   * The places in marked cells that `next` would come to first, one in each cell and at most `most`. Their marks are gone
   * afterwards. `seconds` and `cellsTo` are good for these places then, and maybe not for others.
   *
   * This follows a way without the heap for as long as nothing else is quicker, and in a maze that is most of the time. The
   * order can only differ from that of `next` where two drives take exactly as long. That is rare, and `next` decides then.
   */
  nearestMarked(mouse: MousePlace, marked: Uint8Array, most: number): number[] {
    const found: number[] = [];
    this.startFrom(mouse);
    if (this.findMarked(marked, most, found)) return found;

    for (const place of found) marked[place >> 2] = 1;
    found.length = 0;
    this.startFrom(mouse);
    while (found.length < most) {
      const place = this.next();
      if (place === -1) break;
      if (marked[place >> 2] === 0) continue;
      marked[place >> 2] = 0;
      found.push(place);
    }
    return found;
  }

  /** Returns false if it comes across two drives that take exactly as long, where it can't tell what `next` would do. */
  private findMarked(marked: Uint8Array, most: number, found: number[]): boolean {
    const { closed, offsets, alongCells, alongCorners, seconds, cameFrom, crossed, reached, totals } = this;
    while (this.waiting > 0) {
      const total = totals[0];
      let place = this.takeFirst();
      if (total !== seconds[place]) continue; // There was a quicker drive to it.
      while (place !== -1) {
        const before = seconds[place];
        const cell = place >> 2;
        if (marked[cell] !== 0) {
          if (this.hasMarkedAt(before, marked, 0)) return false;
          marked[cell] = 0;
          found.push(place);
          if (found.length === most) return true;
        }

        // The same as in `driveOn`
        const ahead = place & 3;
        const cameAlong = crossed[place];
        const cameThrough = cameAlong === NO_STEP ? NO_STEP : (cameAlong >> 2) + (cameAlong & 3) - ahead;
        let quickest = -1;
        let quickestSeconds = Infinity;
        for (let turn = 0; turn < 4; turn++) {
          const first = (ahead + turn) & 3;
          if (turn === 2 || first === cameThrough) continue;
          const straight = turn === 0 ? alongCells : alongCorners;
          let at = cell;
          let side = first;
          for (let openings = 1; (closed[at] & (1 << side)) === 0; openings++) {
            at += offsets[side];
            const next = at * 4 + side;
            const arrival = before + straight[openings];
            const back = 1 << (side ^ 2);
            side = first + ahead - side;
            const soonest = seconds[next];
            if (arrival > soonest) continue;
            if (arrival === soonest || this.waiting === totals.length) return false;
            if (soonest === Infinity) reached[this.reachedCount++] = next;
            seconds[next] = arrival;
            cameFrom[next] = place;
            crossed[next] = first * 4 + ahead;
            // Nothing starts from a place where this straight is the only way on.
            if (marked[at] === 0 && (closed[at] | back | (1 << side)) === 15) continue;
            if (arrival < quickestSeconds) {
              if (quickest !== -1) this.moveUp(quickest, quickestSeconds, this.waiting++);
              quickest = next;
              quickestSeconds = arrival;
            } else {
              this.moveUp(next, arrival, this.waiting++);
            }
          }
        }
        place = quickest;
        if (place !== -1 && this.waiting > 0 && totals[0] <= quickestSeconds) {
          this.moveUp(place, quickestSeconds, this.waiting++);
          place = -1;
        }
      }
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
    const right = (ahead + 1) & 3;
    const left = (ahead + 3) & 3;
    if (ahead !== cameThrough) this.driveAlong(cell, ahead, ahead, seconds, this.alongCells, place);
    if (right !== cameThrough) this.driveAlong(cell, right, ahead, seconds, this.alongCorners, place);
    if (left !== cameThrough) this.driveAlong(cell, left, ahead, seconds, this.alongCorners, place);
  }

  /** From the middle of a cell */
  private driveOut(cell: number, side: number, seconds: number): void {
    this.driveAlong(cell, side, side, seconds, this.fromMiddle, NO_STEP);
  }

  /**
   * One straight: out of `cell` through `first`, then `second`, then `first` again, for as long as they are open.
   *
   * It stops early where it can't be the quickest any more. If the search is done with a place on the way, it has tried a new
   * straight from there. Even with the start that one loses, it was everywhere beyond before this one, and by more than
   * `SAME_TIME`.
   */
  private driveAlong(
    cell: number,
    first: number,
    second: number,
    before: number,
    straight: Float64Array,
    from: number,
  ): void {
    const { closed, offsets, seconds, heapIndex, targetCell } = this;
    if ((closed[cell] & (1 << first)) !== 0) return;
    const crossed = first * 4 + second;
    const restart = first === second ? this.restartAlongCells : this.restartAlongCorners;
    let at = cell;
    let side = first;
    for (let openings = 1; (closed[at] & (1 << side)) === 0; openings++) {
      at += offsets[side];
      const place = at * 4 + side;
      const arrival = before + straight[openings];
      if (heapIndex[place] === FINAL && arrival > seconds[place] + restart[openings]) return;
      // One that is only just as quick changes nothing here, but `reach` notes it.
      if (arrival < seconds[place] + SAME_TIME) this.reach(place, arrival, from, crossed);
      // On into the middle of the target, without a new start for the last half cell
      if (at === targetCell && first === second) {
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
    const total = this.atLeast === null ? seconds : seconds + this.atLeast[place];
    if (total >= this.limit) return;
    this.seconds[place] = seconds;
    this.cameFrom[place] = from;
    this.crossed[place] = crossed;
    let index = this.heapIndex[place];
    if (index === NOT_WAITING) {
      index = this.waiting++;
      this.reached[this.reachedCount++] = place;
    }
    this.moveUp(place, total, index);
  }

  /** Whether a marked place is in the heap, from `index` down, with just that total, which must be the lowest there. */
  private hasMarkedAt(total: number, marked: Uint8Array, index: number): boolean {
    if (index >= this.waiting || this.totals[index] !== total) return false;
    if (marked[this.heap[index] >> 2] !== 0) return true;
    return this.hasMarkedAt(total, marked, 2 * index + 1) || this.hasMarkedAt(total, marked, 2 * index + 2);
  }

  private takeQuickest(): number {
    const quickest = this.takeFirst();
    this.heapIndex[quickest] = FINAL;
    return quickest;
  }

  private takeFirst(): number {
    const first = this.heap[0];
    const last = --this.waiting;
    if (last > 0) this.moveDown(this.heap[last], this.totals[last]);
    return first;
  }

  private moveUp(place: number, total: number, from: number): void {
    const { heap, heapIndex, totals } = this;
    let index = from;
    while (index > 0) {
      const above = (index - 1) >> 1;
      if (totals[above] <= total) break;
      heap[index] = heap[above];
      totals[index] = totals[above];
      heapIndex[heap[index]] = index;
      index = above;
    }
    heap[index] = place;
    totals[index] = total;
    heapIndex[place] = index;
  }

  /** Put `place` in at the top and let it sink. */
  private moveDown(place: number, total: number): void {
    const { heap, heapIndex, totals, waiting } = this;
    let index = 0;
    for (let below = 1; below < waiting; below = 2 * index + 1) {
      if (below + 1 < waiting && totals[below + 1] < totals[below]) below++;
      if (total <= totals[below]) break;
      heap[index] = heap[below];
      totals[index] = totals[below];
      heapIndex[heap[index]] = index;
      index = below;
    }
    heap[index] = place;
    totals[index] = total;
    heapIndex[place] = index;
  }
}

import type { MousePlace } from '../driveSearch';
import type { Thought } from '../events';
import type { MazeGrid } from '../maze';
import { HopefulDistances } from './hopefulDistances';
import { KnownSteps, NO_KNOWN_WAY } from './knownSteps';
import { RaceMap } from './raceMap';

/**
 * The map of a mouse that questions its own route. It knows what every racing mouse knows and proves the same, but it asks
 * for other looks once it has found the exit, in this order:
 *
 * 1. If the exit has another way in, go back through that one until it meets what the mouse knows from the start. That is
 *    a second route to compare with the first, also where it can't be shorter any more.
 * 2. Drive to the start and try the first path again: look down the side ways that could still make a shorter route, in the
 *    order in which they leave that path.
 * 3. Check for a quicker drive, as every racing mouse does.
 *
 * It thinks while it does so: of the length of each path as it finds out, and of what it goes to check next.
 *
 * Only the order is its own. It is done when nothing is left that could be better, so its drive is the quickest as well. If
 * the exit has a single way in, there is nothing to go back through, and it looks where any racing mouse would.
 */
export class QuestionMap extends RaceMap {
  /** Without the ways that lead through the exit, because no route does. A cell that only those lead to has none here. */
  private readonly knownNotThroughExit: KnownSteps;
  /** `knownWalls`, but with the exit walled in */
  private readonly wallsWithoutExit: Uint8Array;
  /**
   * Steps to the start if every wall the mouse has not seen were open, except those around the exit. Only
   * `whereWayBackCouldBe` brings them up to date, and only when it has cells to ask about.
   */
  private readonly hopefulWayBack: HopefulDistances;
  /** The cells beside the walls that `hopefulWayBack` has not been told of */
  private readonly besideWallsToTell = new Set<number>();
  private knownFromExitBack: KnownSteps | null = null;

  /** The shortest way to the exit that the mouse knew when it had seen all of the exit's walls, from the start on */
  private firstPath: readonly number[] | null = null;
  private isGoingBack = false;
  private hasReturnedToStart = false;

  /** For each way into the exit, by the cell before it, the length of the shortest path through it that was thought of */
  private readonly pathLengths = new Map<number, number>();
  private thoughts: Thought[] = [];
  private readonly thoughtOnce = new Set<Thought['kind']>();

  constructor(maze: MazeGrid, start: number, exit: number) {
    super(maze, start, exit);
    this.knownNotThroughExit = new KnownSteps(this.notKnownOpen, maze.width, start, undefined, exit);
    this.wallsWithoutExit = this.knownWalls.slice();
    for (let d = 0; d < 4; d++) {
      if ((this.knownWalls[exit] & (1 << d)) !== 0) continue;
      this.wallsWithoutExit[exit] |= 1 << d;
      this.wallsWithoutExit[exit + this.offsets[d]] |= 1 << (d ^ 2);
    }
    this.hopefulWayBack = new HopefulDistances(this.wallsWithoutExit, maze.width, start);
  }

  override get isProvingFromExit(): boolean {
    return this.isGoingBack || super.isProvingFromExit;
  }

  protected override get near(): Int32Array {
    return this.isGoingBack ? this.knownFromExitBack!.steps : super.near;
  }

  protected override get far(): Int32Array {
    return this.isGoingBack ? this.hopefulWayBack.steps : super.far;
  }

  protected override connect(cell: number, beyond: number): void {
    super.connect(cell, beyond);
    this.knownNotThroughExit.connect(cell, beyond);
    this.knownFromExitBack?.connect(cell, beyond);
  }

  protected override updateHopes(besideNewWalls: readonly number[]): void {
    super.updateHopes(besideNewWalls);
    for (const cell of besideNewWalls) {
      this.wallsWithoutExit[cell] |= this.knownWalls[cell];
      this.besideWallsToTell.add(cell);
    }
  }

  override takeThoughts(): Thought[] {
    const { thoughts } = this;
    this.thoughts = [];
    return thoughts;
  }

  protected override whereBetterCouldBe(mouse: MousePlace): number[] {
    this.isGoingBack = false;
    // It may have seen the exit from afar. Whether that has another way in is the first question.
    if (!this.hasSeenAllWalls(this.exit)) return [this.exit];
    this.firstPath ??= this.findFirstPath();
    this.comparePaths(this.firstPath);

    if (this.waysIn > 1) {
      const wayBack = this.whereWayBackCouldBe();
      if (wayBack.length > 0) {
        this.thinkOnce({ kind: 'try-backward', ways: this.waysIn - this.pathLengths.size });
        this.knownFromExitBack ??= new KnownSteps(this.notKnownOpen, this.maze.width, this.exit);
        this.isGoingBack = true;
        return wayBack;
      }
      if (this.pathLengths.size < this.waysIn) this.thinkOnce({ kind: 'dead-end' });
    }

    const shorter = this.whereShorterCouldBe();
    if (shorter.length === 0) {
      const quicker = this.whereQuickerCouldBe();
      if (quicker.length > 0) this.thinkOnce({ kind: 'try-quicker' });
      return quicker;
    }
    if (this.waysIn < 2) {
      this.thinkOnce({ kind: 'try-shortcuts' });
      return shorter;
    }
    this.hasReturnedToStart ||= mouse.cell === this.start;
    if (!this.hasReturnedToStart) return [this.start];
    this.thinkOnce({ kind: 'try-first-again' });
    return this.firstAlongPath(shorter, this.firstPath);
  }

  private thinkOnce(thought: Thought): void {
    if (this.thoughtOnce.has(thought.kind)) return;
    this.thoughtOnce.add(thought.kind);
    this.thoughts.push(thought);
  }

  private findFirstPath(): number[] {
    const path = [this.exit];
    while (path[0] !== this.start) path.unshift(this.cellBefore(path[0]));
    const steps = path.length - 1;
    this.pathLengths.set(path[steps - 1], steps);
    this.thinkOnce({ kind: 'first-path', steps, waysIn: this.waysIn });
    return path;
  }

  /** Think of each way into the exit that has a path now, and then of each whose path has got shorter. */
  private comparePaths(firstPath: readonly number[]): void {
    const { pathLengths } = this;
    const found: Array<{ before: number; steps: number }> = [];
    for (let d = 0; d < 4; d++) {
      if ((this.notKnownOpen[this.exit] & (1 << d)) !== 0) continue;
      const before = this.exit + this.offsets[d];
      const steps = this.knownNotThroughExit.steps[before] + 1;
      if (steps < (pathLengths.get(before) ?? NO_KNOWN_WAY)) found.push({ before, steps });
    }

    const isNew = ({ before }: { before: number }) => !pathLengths.has(before);
    for (const { before, steps } of found.filter(isNew)) {
      const first = pathLengths.get(firstPath[firstPath.length - 2])!;
      this.thoughts.push({ kind: 'other-path', steps, first, best: Math.min(...pathLengths.values()) });
      pathLengths.set(before, steps);
    }
    for (const { before, steps } of found) {
      const from = pathLengths.get(before)!;
      if (steps === from) continue;
      pathLengths.delete(before);
      const others = pathLengths.size > 0 ? { best: Math.min(...pathLengths.values()) } : {};
      this.thoughts.push({ kind: 'shortcut', from, to: steps, ...others });
      pathLengths.set(before, steps);
    }
  }

  /**
   * Where the other ways into the exit could lead on to the start. None are left once each of them has met a way that the
   * mouse knows from the start, or is known to lead nowhere.
   */
  private whereWayBackCouldBe(): number[] {
    const { steps } = this.hopefulWayBack;
    const cells = this.unseenCells.filter((cell) => !this.knownNotThroughExit.has(cell));
    if (cells.length === 0) return cells;
    this.hopefulWayBack.update([...this.besideWallsToTell]);
    this.besideWallsToTell.clear();
    return cells.filter((cell) => this.hasUnseenSide(cell, (beyond) => steps[beyond] < steps[cell]));
  }

  /** Those of `cells` whose way from the start leaves `path` first */
  private firstAlongPath(cells: readonly number[], path: readonly number[]): number[] {
    const leavesAt = new Map(path.map((cell, place) => [cell, place]));
    const placeOf = (cell: number): number => {
      const way: number[] = [];
      let at = cell;
      for (; !leavesAt.has(at); at = this.cellBefore(at)) way.push(at);
      const place = leavesAt.get(at)!;
      for (const passed of way) leavesAt.set(passed, place);
      return place;
    };
    const first = Math.min(...cells.map(placeOf));
    return cells.filter((cell) => placeOf(cell) === first);
  }

  /** The one before `cell` on the shortest way from the start that the mouse knows */
  private cellBefore(cell: number): number {
    const { steps } = this.knownFromStart;
    const d = [0, 1, 2, 3].find(
      (side) => (this.notKnownOpen[cell] & (1 << side)) === 0 && steps[cell + this.offsets[side]] < steps[cell],
    );
    return cell + this.offsets[d!];
  }
}

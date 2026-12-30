/** Farther than any way in a maze, and safe to add to */
export const NO_KNOWN_WAY = 0x3fffffff;

/** Steps from one cell to every other along openings the mouse knows of. More openings can only make them fewer. */
export class KnownSteps {
  readonly steps: Int32Array;
  private readonly offsets: Int32Array;

  /** `notKnownOpen` has the bits of the sides of each cell that are walls or that nobody has seen. It may change. */
  constructor(
    private readonly notKnownOpen: Uint8Array,
    width: number,
    from: number,
    /** Called for each cell just before its first way comes to light */
    private readonly onFirstWay: (cell: number) => void = () => {},
    /** A cell that no way may lead through. It has its own steps, but no other cell gets any by way of it. */
    private readonly notThrough = -1,
  ) {
    this.steps = new Int32Array(notKnownOpen.length).fill(NO_KNOWN_WAY);
    this.offsets = Int32Array.of(-width, 1, width, -1);
    this.findWayTo(from, 0);
  }

  has(cell: number): boolean {
    return this.steps[cell] !== NO_KNOWN_WAY;
  }

  /** The mouse saw an opening between two cells. */
  connect(cell: number, beyond: number): void {
    if (cell !== this.notThrough) this.findWayTo(beyond, this.steps[cell] + 1);
    if (beyond !== this.notThrough) this.findWayTo(cell, this.steps[beyond] + 1);
  }

  /** A way of so many steps to `cell` came to light. Pass on what it makes shorter. */
  private findWayTo(cell: number, steps: number): void {
    if (steps >= this.steps[cell]) return;
    const queue = [cell];
    this.shorten(cell, steps);
    for (const from of queue) {
      if (from === this.notThrough) continue;
      for (let d = 0; d < 4; d++) {
        const next = from + this.offsets[d];
        if ((this.notKnownOpen[from] & (1 << d)) !== 0 || this.steps[next] <= this.steps[from] + 1) continue;
        this.shorten(next, this.steps[from] + 1);
        queue.push(next);
      }
    }
  }

  private shorten(cell: number, steps: number): void {
    if (!this.has(cell)) this.onFirstWay(cell);
    this.steps[cell] = steps;
  }
}

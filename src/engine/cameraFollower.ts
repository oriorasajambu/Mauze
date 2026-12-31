import type { Camera } from './camera';

interface Point {
  x: number;
  y: number;
}

/** How many cells the shorter side of the view shows, zoomed in on a mouse that walks */
const WALK_CELLS = 13;
/** The same for a mouse that jumps between branches. Up close it would be out of the view half of the time. */
const JUMP_CELLS = 25;
/** How much the view shows beyond the edge of the maze, for the notes that lie over it */
const EDGE_CELLS = 2;
/** How quickly the view catches up with a mouse, per second. It trails a walking one by 2 / rate seconds. */
const WALK_RATE = 8;
/** The rate right after a jump. A view that hurried after every jump would shake. */
const JUMP_RATE = 1.5;
/** How long after a jump the view is back at its full rate */
const CALM_SECONDS = 0.8;
/** Slower than the way to the mouse, so that the view is there before it is small */
const ZOOM_RATE = 4;
/** A view that may not glide moves only when the mouse is this far from the middle, as a share of the view. */
const STILL_SHARE = 0.35;

/** Moves a value to a target. It starts and stops gently and never overshoots, whatever the frame rate. */
class Spring {
  private velocity = 0;

  stop(): void {
    this.velocity = 0;
  }

  move(value: number, target: number, rate: number, seconds: number): number {
    const distance = value - target;
    const pull = (this.velocity + rate * distance) * seconds;
    const decay = Math.exp(-rate * seconds);
    this.velocity = (this.velocity - rate * pull) * decay;
    return target + (distance + pull) * decay;
  }
}

/** Keeps the view on a moving mouse, and zooms in on it once at the start. */
export class CameraFollower {
  private readonly x = new Spring();
  private readonly y = new Spring();
  /** Moves the logarithm of the zoom, so that every moment enlarges by the same share. */
  private readonly zoomLog = new Spring();
  private cellsAcross = WALK_CELLS;
  private isZooming = false;
  private shownZoom = 0;
  private rate = WALK_RATE;
  private lastTarget: Point | null = null;
  private lastMs = 0;

  constructor(private readonly camera: Camera) {}

  /** Call it before the first `update`, and again for another mouse or maze. */
  start(isJumping: boolean): void {
    this.cellsAcross = isJumping ? JUMP_CELLS : WALK_CELLS;
    this.lastTarget = null;
  }

  /** Call it on every frame with the place of the mouse. With `mayGlide` off, the view only jumps, and seldom. */
  update(target: Point, cellSize: number, nowMs: number, mayGlide: boolean): void {
    const { camera } = this;
    const { zoom, baseZoom } = camera.getState();
    const { width, height } = camera.getViewport();
    if (!this.lastTarget) {
      for (const spring of [this.x, this.y, this.zoomLog]) spring.stop();
      this.isZooming = true;
      this.shownZoom = zoom;
      this.rate = WALK_RATE;
      this.lastTarget = target;
      this.lastMs = nowMs;
    }
    if (zoom !== this.shownZoom) {
      this.isZooming = false; // Someone zoomed by hand, and that stays.
      this.zoomLog.stop();
    }

    const hasJumped = Math.hypot(target.x - this.lastTarget.x, target.y - this.lastTarget.y) > cellSize * 1.5;
    const seconds = Math.min(0.1, Math.max(0, (nowMs - this.lastMs) / 1000));
    this.lastTarget = target;
    this.lastMs = nowMs;

    const zoomFor = (cells: number) => Math.min(width, height) / (cells * cellSize);
    const goalZoom = this.isZooming ? Math.max(baseZoom, zoomFor(this.cellsAcross)) : zoom;
    const goal = camera.keepInside(target, goalZoom, cellSize * EDGE_CELLS);
    const center = camera.getCenter();
    if (mayGlide) {
      const fullRate = WALK_RATE * Math.max(1, goalZoom / zoomFor(WALK_CELLS)); // Closer up, the edge is nearer.
      this.rate = hasJumped ? JUMP_RATE : Math.min(fullRate, this.rate + (fullRate * seconds) / CALM_SECONDS);
      center.x = this.x.move(center.x, goal.x, this.rate, seconds);
      center.y = this.y.move(center.y, goal.y, this.rate, seconds);
      this.shownZoom = Math.exp(this.zoomLog.move(Math.log(zoom), Math.log(goalZoom), ZOOM_RATE, seconds));
      if (Math.abs(goalZoom / this.shownZoom - 1) < 0.001) this.shownZoom = goalZoom;
    } else {
      const isFarOff =
        Math.abs(target.x - center.x) * zoom > width * STILL_SHARE ||
        Math.abs(target.y - center.y) * zoom > height * STILL_SHARE;
      if (this.isZooming || isFarOff) Object.assign(center, goal);
      this.shownZoom = goalZoom;
    }
    if (this.shownZoom === goalZoom) this.isZooming = false;
    camera.moveTo(center, this.shownZoom);
  }
}

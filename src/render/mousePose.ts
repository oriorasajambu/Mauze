import { type DirectionBit, E, type MazeGrid, N, S, W, directionBetween, hasWallByIndex } from '../core/maze';
import { FOLLOW_SPEED_INDEX, type MouseTrackState, SPEED_OPTIONS } from '../engine/runner';

/** In cells from the top left corner of the maze */
export interface Point {
  x: number;
  y: number;
}

/** Where to draw a mouse, and which way it looks */
export interface Pose extends Point {
  angle: number;
}

export type MousePoses = Record<MouseTrackState['slot'], Pose>;

function directionToAngle(dir: DirectionBit): number {
  switch (dir) {
    case E:
      return 0;
    case S:
      return Math.PI * 0.5;
    case W:
      return Math.PI;
    case N:
      return -Math.PI * 0.5;
  }
}

export function middleOf(cell: number, width: number): Point {
  const x = cell % width;
  return { x: x + 0.5, y: (cell - x) / width + 0.5 };
}

function halfway(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Where a mouse is after its last step. One that cuts corners is in the opening it just drove into, and looks along the
 * corner if it drove along one. Only at the start and at the end is it in the middle of a cell.
 */
export function poseOf(mouse: MouseTrackState, width: number): Pose {
  const { corners, completed, prevCell, currentCell, facing, events, cursor } = mouse;
  const middle = middleOf(currentCell, width);
  const angle = directionToAngle(facing);
  if (corners !== 'diagonal' || completed || prevCell === currentCell) return { ...middle, angle };

  const place = halfway(middleOf(prevCell, width), middle);
  const [before, last] = [events[cursor - 2], events[cursor - 1]];
  if (before?.type !== 'move' || last?.type !== 'move') return { ...place, angle };
  if (last.leg === 'run' && before.leg !== 'run') return { ...place, angle }; // The fast run starts afresh.
  const a = middleOf(before.from, width);
  const b = middleOf(last.to, width);
  const isCorner = a.x !== b.x && a.y !== b.y;
  return { ...place, angle: isCorner ? Math.atan2(b.y - a.y, b.x - a.x) : angle };
}

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

function isBetween(place: Point, a: Point, b: Point): boolean {
  return distance(a, place) + distance(place, b) - distance(a, b) < 1e-9;
}

/**
 * The points where a mouse's trail turns, up to where the mouse is drawn: the middles of the cells, or the openings
 * between them if it cuts corners.
 */
export function trailOf(mouse: MouseTrackState, width: number, { x, y }: Pose): Point[] {
  let points = mouse.activeTrail.map((cell) => middleOf(cell, width));
  if (mouse.corners === 'diagonal') {
    const openings = points.slice(1).map((middle, i) => halfway(points[i], middle));
    points = [points[0], ...openings];
    const end = poseOf(mouse, width);
    if (distance(points[points.length - 1], end) > 0) points.push(end);
  }
  // A mouse on its way to its new place is short of the last point. One that turned back is still beyond it.
  while (points.length > 1 && isBetween({ x, y }, points[points.length - 2], points[points.length - 1])) points.pop();
  return [...points, { x, y }];
}

/** A gliding mouse gets to its new place just when the next step is due. */
const GLIDE_MS = 1000 / SPEED_OPTIONS[FOLLOW_SPEED_INDEX].eventsPerSecond;

/**
 * Moves the drawing of a mouse smoothly from step to step. The run knows only whole steps, so the drawing is up to one
 * step behind it. A mouse that jumps to another branch, as those of A* and BFS do, is drawn there at once.
 */
export class MouseGlide {
  private from: Pose | null = null;
  private to: Pose | null = null;
  private cell = -1;
  private startMs = 0;

  /** Call it on every frame. `steppedAtMs` is when the last step was due, in the time of `nowMs`. */
  update(mouse: MouseTrackState, maze: MazeGrid, steppedAtMs: number, nowMs: number): Pose {
    const target = poseOf(mouse, maze.width);
    const { from, to } = this;
    if (!from || !to || target.x !== to.x || target.y !== to.y || target.angle !== to.angle) {
      // Start from where it was when the step was due, not on this frame, or its speed would depend on the frame rate.
      this.from = from && canWalk(maze, this.cell, mouse.currentCell) ? this.poseAt(steppedAtMs) : target;
      this.to = target;
      this.cell = mouse.currentCell;
      this.startMs = steppedAtMs;
    }
    return this.poseAt(nowMs);
  }

  /** Forget where the mouse was, so that the next drawing doesn't start from there. */
  reset(): void {
    this.from = null;
    this.to = null;
  }

  private poseAt(ms: number): Pose {
    const from = this.from!;
    const to = this.to!;
    const share = Math.min(1, Math.max(0, (ms - this.startMs) / GLIDE_MS));
    const turn = Math.atan2(Math.sin(to.angle - from.angle), Math.cos(to.angle - from.angle)); // The shorter way round
    return {
      x: from.x + (to.x - from.x) * share,
      y: from.y + (to.y - from.y) * share,
      angle: share === 1 ? to.angle : from.angle + turn * Math.min(1, share * 2),
    };
  }
}

function canWalk(maze: MazeGrid, from: number, to: number): boolean {
  if (from === to) return true;
  const direction = directionBetween(maze.width, from, to);
  return direction !== null && !hasWallByIndex(maze, from, direction);
}

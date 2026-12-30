import { lookAhead } from '../core/frontSensor';
import {
  DIRECTIONS,
  type DirectionBit,
  E,
  type MazeGrid,
  N,
  S,
  W,
  dirDx,
  dirDy,
  hasWallByIndex,
} from '../core/maze';
import { ROUTE_LOOKS, type RouteCount } from '../core/routes';
import type { Camera } from '../engine/camera';
import type { MouseTrackState, RunnerSnapshot } from '../engine/runner';

export interface OverlayHoverCell {
  x: number;
  y: number;
  index: number;
}

const MOUSE_COLORS = {
  A: {
    exploredSolo: 'rgba(56, 189, 248, 0.14)',
    exploredDual: 'rgba(56, 189, 248, 0.18)',
    frontierBase: '56, 189, 248',
    trailGlow: 'rgba(56, 189, 248, 0.28)',
    trailCore: 'rgba(56, 189, 248, 0.90)',
    viewFrame: 'rgba(56, 189, 248, 0.75)',
    coat: '#38bdf8',
    ear: '#bae6fd',
    earInner: '#7dd3fc',
    outline: '#0369a1',
    tail: '#0ea5e9',
  },
  B: {
    exploredSolo: 'rgba(251, 146, 60, 0.14)',
    exploredDual: 'rgba(251, 146, 60, 0.18)',
    frontierBase: '251, 146, 60',
    trailGlow: 'rgba(251, 146, 60, 0.28)',
    trailCore: 'rgba(251, 146, 60, 0.90)',
    viewFrame: 'rgba(251, 146, 60, 0.75)',
    coat: '#fb923c',
    ear: '#fed7aa',
    earInner: '#fdba74',
    outline: '#c2410c',
    tail: '#f97316',
  },
};

const TRAIL_EDGE_COLOR = 'rgba(2, 6, 23, 0.85)';

/** A stretch of the maze that the same routes share, or that one has to itself */
interface RouteStretch {
  cells: number[];
  /** How many steps from the start its first cell is, so that dashes keep their place when only a part is drawn */
  firstStep: number;
  colors: string[];
}

function splitIntoStretches(routes: readonly number[][]): RouteStretch[] {
  const looks = ROUTE_LOOKS[routes.length as RouteCount];
  const passageOf = (a: number, b: number) => `${Math.min(a, b)}-${Math.max(a, b)}`;
  const users = new Map<string, number[]>();
  routes.forEach((cells, route) => {
    for (let i = 1; i < cells.length; i++) {
      const passage = passageOf(cells[i - 1], cells[i]);
      users.set(passage, [...(users.get(passage) ?? []), route]);
    }
  });

  const stretches: RouteStretch[] = [];
  routes.forEach((cells, route) => {
    let lastSharing = '';
    for (let i = 1; i < cells.length; i++) {
      const sharing = users.get(passageOf(cells[i - 1], cells[i]))!;
      const isDrawnHere = sharing[0] === route; // Otherwise a faster route has it already
      if (isDrawnHere && sharing.join() !== lastSharing) {
        stretches.push({ cells: [cells[i - 1]], firstStep: i - 1, colors: sharing.map((user) => looks[user].color) });
      }
      if (isDrawnHere) stretches[stretches.length - 1].cells.push(cells[i]);
      lastSharing = isDrawnHere ? sharing.join() : '';
    }
  });
  // Shared ones first, so that the round ends of the others cover theirs
  return stretches.sort((a, b) => b.colors.length - a.colors.length);
}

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

/** In cells from the top left corner of the maze */
interface Point {
  x: number;
  y: number;
}

function middleOf(cell: number, width: number): Point {
  const x = cell % width;
  return { x: x + 0.5, y: (cell - x) / width + 0.5 };
}

function halfway(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Where to draw a mouse, and which way it looks. One that cuts corners is in the opening it just drove into, and looks
 * along the corner if it drove along one. Only at the start and at the end is it in the middle of a cell.
 */
function poseOf(mouse: MouseTrackState, width: number): Point & { angle: number } {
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

/** The points where a mouse's trail turns: the middles of the cells, or the openings between them if it cuts corners */
function trailOf(mouse: MouseTrackState, width: number): Point[] {
  const middles = mouse.activeTrail.map((cell) => middleOf(cell, width));
  if (mouse.corners !== 'diagonal') return middles;
  const openings = middles.slice(1).map((middle, i) => halfway(middles[i], middle));
  return [middles[0], ...openings, poseOf(mouse, width)];
}

/**
 * Animated top-layer Canvas 2D renderer for exploration cells, frontiers,
 * split translucent trails for up to 2 mice, Start/Exit beacons, and vector mouse sprites.
 */
export class OverlayLayer {
  private routeStretches: RouteStretch[] = [];

  /** The routes to draw under the mice, fastest first. */
  setRoutes(routes: readonly number[][]): void {
    this.routeStretches = splitIntoStretches(routes);
  }

  /** With a `watched` mouse, only that one is drawn, with a frame around what it sees right now. */
  render(
    ctx: CanvasRenderingContext2D,
    viewportWidth: number,
    viewportHeight: number,
    dpr: number,
    camera: Camera,
    snapshot: RunnerSnapshot,
    cellSize: number,
    nowMs: number,
    hoverCell: OverlayHoverCell | null,
    watched: MouseTrackState | null = null,
  ): void {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, viewportWidth * dpr, viewportHeight * dpr);

    camera.applyTransform(ctx, dpr);

    const width = snapshot.workingMaze.width;

    // 1. Optional subtle hover highlight cell
    if (hoverCell) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.10)';
      ctx.fillRect(hoverCell.x * cellSize, hoverCell.y * cellSize, cellSize, cellSize);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = Math.max(1, cellSize * 0.04);
      ctx.strokeRect(
        hoverCell.x * cellSize + cellSize * 0.06,
        hoverCell.y * cellSize + cellSize * 0.06,
        cellSize * 0.88,
        cellSize * 0.88,
      );
    }

    // 2. Carving cursor if currently animating maze generation
    if (snapshot.phase === 'carving') {
      if (snapshot.carveHeadCell >= 0) {
        const cx = snapshot.carveHeadCell % width;
        const cy = (snapshot.carveHeadCell - cx) / width;
        const pad = cellSize * 0.14;
        ctx.fillStyle = 'rgba(52, 211, 153, 0.85)';
        ctx.fillRect(cx * cellSize + pad, cy * cellSize + pad, cellSize - pad * 2, cellSize - pad * 2);
      }
      return;
    }

    const { trackA, trackB } = snapshot;
    const mice = watched ? [watched] : trackB ? [trackA, trackB] : [trackA];
    const isDual = mice.length === 2;

    // 3. Explored cells (batched fills for 60 FPS on Massive 121x121)
    this.drawExploredRegions(ctx, width, cellSize, mice);

    // 4. Exploration frontiers (animated pulse)
    this.drawFrontiers(ctx, width, cellSize, mice, nowMs);

    // 5. The routes to the exit. In a mouse's view, only the parts that it has seen.
    const hasRunBegun = trackA.cursor > 0 || (trackB !== null && trackB.cursor > 0);
    this.drawRoutes(ctx, width, cellSize, camera.getState().zoom, hasRunBegun, watched?.seen ?? null);

    // 6. Split translucent trails
    mice.forEach((mouse, i) => {
      if (mouse.cursor === 0) return;
      const laneOffset = isDual ? cellSize * (i === 0 ? -0.135 : 0.135) : 0;
      const { trailGlow, trailCore } = MOUSE_COLORS[mouse.slot];
      this.drawTrail(ctx, width, cellSize, mouse, laneOffset, trailGlow, trailCore, isDual);
    });

    if (watched) this.drawViewFrame(ctx, snapshot.workingMaze, cellSize, camera.getState().zoom, watched);

    // 7. Start & Exit Markers
    this.drawStartMarker(ctx, width, cellSize, snapshot.startIndex);
    this.drawExitMarker(ctx, width, cellSize, snapshot.exitIndex, nowMs);

    // 8. Mouse Sprites (offset side-by-side if sharing the same cell)
    const sameCell = isDual && mice[0].currentCell === mice[1].currentCell;
    mice.forEach((mouse, i) => {
      const offsetX = sameCell ? cellSize * (i === 0 ? -0.15 : 0.15) : 0;
      const offsetY = sameCell ? cellSize * (i === 0 ? -0.08 : 0.1) : 0;
      const scale = sameCell ? 0.78 : 0.92;
      const { x, y, angle } = poseOf(mouse, width);
      this.drawMouse(ctx, x * cellSize + offsetX, y * cellSize + offsetY, angle, cellSize, MOUSE_COLORS[mouse.slot], scale);
    });
  }

  private drawExploredRegions(
    ctx: CanvasRenderingContext2D,
    width: number,
    cellSize: number,
    mice: readonly MouseTrackState[],
  ): void {
    const isDual = mice.length === 2;
    mice.forEach(({ slot, explored }, i) => {
      ctx.fillStyle = isDual ? MOUSE_COLORS[slot].exploredDual : MOUSE_COLORS[slot].exploredSolo;
      this.fillSharedCells(ctx, width, cellSize, cellSize * 0.07, explored, mice[1 - i]?.explored, i === 1);
    });
  }

  private drawFrontiers(
    ctx: CanvasRenderingContext2D,
    width: number,
    cellSize: number,
    mice: readonly MouseTrackState[],
    nowMs: number,
  ): void {
    const pulse = 0.44 + 0.2 * Math.sin(nowMs * 0.0065);
    mice.forEach(({ slot, frontier }, i) => {
      ctx.fillStyle = `rgba(${MOUSE_COLORS[slot].frontierBase}, ${pulse.toFixed(3)})`;
      this.fillSharedCells(ctx, width, cellSize, cellSize * 0.2, frontier, mice[1 - i]?.frontier, i === 1);
    });
  }

  /** Fill every marked cell, `inset` from its walls. A cell that the other mouse marked too gets only one half. */
  private fillSharedCells(
    ctx: CanvasRenderingContext2D,
    width: number,
    cellSize: number,
    inset: number,
    marked: Uint8Array,
    markedByOther: Uint8Array | undefined,
    isRightHalf: boolean,
  ): void {
    const size = cellSize - inset * 2;
    const half = size * 0.5;
    for (let i = 0; i < marked.length; i++) {
      if (marked[i] !== 1) continue;
      const x = i % width;
      const y = (i - x) / width;
      const px = x * cellSize + inset;
      const py = y * cellSize + inset;
      if (markedByOther?.[i] === 1) {
        ctx.fillRect(isRightHalf ? px + half : px, py, half, size);
      } else {
        ctx.fillRect(px, py, size, size);
      }
    }
  }

  /** Outline the window of an AI mouse, or draw how far it sees ahead. A mouse that sees only its own cell needs neither. */
  private drawViewFrame(
    ctx: CanvasRenderingContext2D,
    maze: MazeGrid,
    cellSize: number,
    zoom: number,
    watched: MouseTrackState,
  ): void {
    const { slot, currentCell, viewSize, seesAhead } = watched;
    if (seesAhead) this.drawLinesOfSight(ctx, maze, cellSize, zoom, watched);
    if (viewSize === 1) return;
    const { width, height } = maze;
    const radius = (viewSize - 1) / 2;
    const x = currentCell % width;
    const y = (currentCell - x) / width;
    const left = Math.max(0, x - radius) * cellSize;
    const top = Math.max(0, y - radius) * cellSize;
    const right = Math.min(width, x + radius + 1) * cellSize;
    const bottom = Math.min(height, y + radius + 1) * cellSize;

    ctx.strokeStyle = MOUSE_COLORS[slot].viewFrame;
    ctx.lineWidth = Math.max(cellSize * 0.06, 1.5 / zoom); // Still visible with all of a Massive maze on screen
    ctx.lineJoin = 'round';
    ctx.strokeRect(left, top, right - left, bottom - top);
  }

  /** From where the mouse is to the first wall on each line, only while it explores */
  private drawLinesOfSight(
    ctx: CanvasRenderingContext2D,
    maze: MazeGrid,
    cellSize: number,
    zoom: number,
    mouse: MouseTrackState,
  ): void {
    const { slot, currentCell, prevCell, facing, leg } = mouse;
    if (leg !== 'explore' || prevCell === currentCell) return;
    const { width } = maze;
    const start = poseOf(mouse, width);
    const lines: Point[][] = [];
    let ownSides = 4; // These come first.
    lookAhead(width, { cell: currentCell, side: DIRECTIONS.indexOf(facing) }, (cell, side) => {
      const { x, y } = middleOf(cell, width);
      const end = { x: x + dirDx(DIRECTIONS[side]) / 2, y: y + dirDy(DIRECTIONS[side]) / 2 };
      if (ownSides-- > 0) return false;
      if (cell === currentCell) lines.push([start]);
      lines[lines.length - 1].push(end);
      return !hasWallByIndex(maze, cell, DIRECTIONS[side]);
    });

    ctx.strokeStyle = MOUSE_COLORS[slot].viewFrame;
    ctx.lineWidth = Math.max(cellSize * 0.06, 1.5 / zoom);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const line of lines) {
      line.forEach(({ x, y }, i) => ctx[i === 0 ? 'moveTo' : 'lineTo'](x * cellSize, y * cellSize));
    }
    ctx.stroke();
  }

  /** A stretch that several routes share gets dashes of each color in turn. */
  private drawRoutes(
    ctx: CanvasRenderingContext2D,
    width: number,
    cellSize: number,
    zoom: number,
    isBackdrop: boolean,
    seen: Uint8Array | null,
  ): void {
    const dash = Math.max(cellSize * 0.5, 4 / zoom); // Still visible with all of a Massive maze on screen
    ctx.save();
    ctx.globalAlpha = isBackdrop ? 0.5 : 1; // Once the mice run, their trails come first
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(cellSize * 0.42, 1.5 / zoom);

    for (const { cells, firstStep, colors } of this.routeStretches) {
      const isShared = colors.length > 1;
      ctx.lineCap = isShared ? 'butt' : 'round';

      let from = 0;
      for (let to = 0; to <= cells.length; to++) {
        if (to < cells.length && (!seen || seen[cells[to]] !== 0)) continue;
        if (to - from > 1) {
          this.tracePath(
            ctx,
            cellSize,
            cells.slice(from, to).map((cell) => middleOf(cell, width)),
          );
          colors.forEach((color, turn) => {
            ctx.setLineDash(isShared ? [dash, dash * (colors.length - 1)] : []);
            ctx.lineDashOffset = (firstStep + from) * cellSize - turn * dash;
            ctx.strokeStyle = color;
            ctx.stroke();
          });
        }
        from = to + 1;
      }
    }
    ctx.restore();
  }

  private drawTrail(
    ctx: CanvasRenderingContext2D,
    width: number,
    cellSize: number,
    mouse: MouseTrackState,
    laneOffset: number,
    glowColor: string,
    coreColor: string,
    isDual: boolean,
  ): void {
    if (mouse.activeTrail.length < 2) return;

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    this.tracePath(ctx, cellSize, trailOf(mouse, width), laneOffset);

    // Translucent outer halo
    ctx.strokeStyle = glowColor;
    ctx.lineWidth = cellSize * (isDual ? 0.26 : 0.34);
    ctx.stroke();

    // Dark edge, which sets the trail apart from a route in a similar color
    const coreWidth = cellSize * (isDual ? 0.13 : 0.17);
    ctx.strokeStyle = TRAIL_EDGE_COLOR;
    ctx.lineWidth = coreWidth + cellSize * 0.09;
    ctx.stroke();

    // Crisp translucent core lane
    ctx.strokeStyle = coreColor;
    ctx.lineWidth = coreWidth;
    ctx.stroke();
  }

  /** Begin a line through `points`, or `offset` right of and below it. */
  private tracePath(ctx: CanvasRenderingContext2D, cellSize: number, points: readonly Point[], offset = 0): void {
    ctx.beginPath();
    points.forEach(({ x, y }, i) => {
      ctx[i === 0 ? 'moveTo' : 'lineTo'](x * cellSize + offset, y * cellSize + offset);
    });
  }

  private drawStartMarker(
    ctx: CanvasRenderingContext2D,
    width: number,
    cellSize: number,
    startIndex: number,
  ): void {
    const x = startIndex % width;
    const y = (startIndex - x) / width;
    const cx = (x + 0.5) * cellSize;
    const cy = (y + 0.5) * cellSize;
    const r = cellSize * 0.34;

    ctx.save();
    ctx.fillStyle = 'rgba(16, 185, 129, 0.22)';
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.15, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = Math.max(1.5, cellSize * 0.065);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.85, 0, Math.PI * 2);
    ctx.stroke();

    if (cellSize >= 20) {
      ctx.fillStyle = '#6ee7b7';
      ctx.font = `700 ${Math.round(cellSize * 0.34)}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('S', cx, cy + cellSize * 0.015);
    }
    ctx.restore();
  }

  private drawExitMarker(
    ctx: CanvasRenderingContext2D,
    width: number,
    cellSize: number,
    exitIndex: number,
    nowMs: number,
  ): void {
    const x = exitIndex % width;
    const y = (exitIndex - x) / width;
    const cx = (x + 0.5) * cellSize;
    const cy = (y + 0.5) * cellSize;
    const pulseScale = 1 + 0.08 * Math.sin(nowMs * 0.005);
    const r = cellSize * 0.36;

    ctx.save();
    ctx.translate(cx, cy);

    // Golden beacon glow
    ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.22 * pulseScale, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = Math.max(1.5, cellSize * 0.06);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.94, 0, Math.PI * 2);
    ctx.stroke();

    // Stylized golden cheese wedge
    const w = r * 0.68;
    ctx.fillStyle = '#facc15';
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = Math.max(1, cellSize * 0.04);
    ctx.beginPath();
    ctx.moveTo(-w * 0.85, w * 0.65);
    ctx.lineTo(w * 0.9, w * 0.65);
    ctx.lineTo(w * 0.25, -w * 0.78);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Tiny cheese holes
    ctx.fillStyle = '#d97706';
    ctx.beginPath();
    ctx.arc(-w * 0.12, w * 0.25, w * 0.16, 0, Math.PI * 2);
    ctx.arc(w * 0.3, w * 0.34, w * 0.12, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private drawMouse(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    angle: number,
    cellSize: number,
    palette: {
      coat: string;
      ear: string;
      earInner: string;
      outline: string;
      tail: string;
    },
    scaleFactor: number,
  ): void {
    const radius = cellSize * 0.27 * scaleFactor;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    // Tail (curves out behind the mouse along -X)
    ctx.strokeStyle = palette.tail;
    ctx.lineWidth = Math.max(1.2, radius * 0.24);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-radius * 0.85, 0);
    ctx.quadraticCurveTo(-radius * 1.45, -radius * 0.45, -radius * 1.65, radius * 0.15);
    ctx.stroke();

    // Ears
    const earR = radius * 0.48;
    ctx.fillStyle = palette.ear;
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = Math.max(1, radius * 0.16);

    ctx.beginPath();
    ctx.arc(-radius * 0.15, -radius * 0.72, earR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(-radius * 0.15, radius * 0.72, earR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Plump mouse body (pointed slightly toward +X nose)
    ctx.fillStyle = palette.coat;
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = Math.max(1.1, radius * 0.18);
    ctx.beginPath();
    ctx.ellipse(radius * 0.08, 0, radius * 1.05, radius * 0.76, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Eyes
    ctx.fillStyle = '#0f172a';
    const eyeR = Math.max(0.9, radius * 0.16);
    ctx.beginPath();
    ctx.arc(radius * 0.48, -radius * 0.28, eyeR, 0, Math.PI * 2);
    ctx.arc(radius * 0.48, radius * 0.28, eyeR, 0, Math.PI * 2);
    ctx.fill();

    // Nose tip
    ctx.fillStyle = '#fda4af';
    ctx.beginPath();
    ctx.arc(radius * 1.08, 0, Math.max(1, radius * 0.18), 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }
}

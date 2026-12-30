import { ALL_WALLS, E, type MazeGrid, N, S, W, isCellCarved } from '../core/maze';
import type { Camera } from '../engine/camera';

export function getCellWorldSize(width: number, height: number): number {
  const maxDim = Math.max(width, height);
  if (maxDim <= 20) return 44;
  if (maxDim <= 35) return 36;
  if (maxDim <= 70) return 26;
  return 22;
}

const SOLID_COLOR = '#070c18';
const FLOOR_COLOR = '#0f172a';
const FLOOR_DOT_COLOR = 'rgba(51, 65, 85, 0.32)';
const WALL_COLOR = '#475569';
const BORDER_COLOR = '#64748b';

/**
 * Offscreen cached Canvas 2D layer for static maze corridors and walls.
 * Redraws the offscreen bitmap ONLY when carved or resized, or when a watched mouse sees new cells, blitting to
 * the viewport in O(1) via drawImage() for locked 60 FPS on Massive (121x121) mazes.
 */
export class MazeLayer {
  private readonly offscreen: HTMLCanvasElement;
  private readonly offCtx: CanvasRenderingContext2D;
  private cellSize = 36;
  private margin = 4;
  private mazeWidth = 0;
  private mazeHeight = 0;
  /** For every cell the wall bits of the sides in the picture, or null when the whole maze is */
  private shownSides: Uint8Array | null = null;

  constructor() {
    this.offscreen = document.createElement('canvas');
    const ctx = this.offscreen.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Failed to acquire 2D context for offscreen MazeLayer.');
    }
    this.offCtx = ctx;
  }

  getCellSize(): number {
    return this.cellSize;
  }

  getWorldDimensions(): { width: number; height: number } {
    return {
      width: this.mazeWidth * this.cellSize,
      height: this.mazeHeight * this.cellSize,
    };
  }

  /**
   * Full rasterization of the maze onto the offscreen cache.
   * Called only on maze generation, size change, or full reset.
   */
  renderFull(maze: MazeGrid): void {
    const { width, height, walls } = maze;
    const cellSize = getCellWorldSize(width, height);
    const margin = 4;
    const canvasW = width * cellSize + margin * 2;
    const canvasH = height * cellSize + margin * 2;

    if (this.offscreen.width !== canvasW || this.offscreen.height !== canvasH) {
      this.offscreen.width = canvasW;
      this.offscreen.height = canvasH;
    }

    this.cellSize = cellSize;
    this.margin = margin;
    this.mazeWidth = width;
    this.mazeHeight = height;
    this.shownSides = null;

    this.offCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.paint(maze, Array.from(walls.keys()));
  }

  /**
   * Show only what is marked in `seen`, or the whole maze for null. `seen` has the wall bits of the sides that the mouse
   * has seen of each cell. A side it has not seen of a cell it has gets no line. Call it on every frame: it compares
   * `seen` with the picture and paints only what is new, or everything again after a restart or for another mouse.
   * Returns whether the picture changed.
   */
  showOnly(maze: MazeGrid, seen: Uint8Array | null): boolean {
    if (!seen) {
      if (!this.shownSides) return false;
      this.renderFull(maze);
      return true;
    }

    const shown = this.shownSides;
    const added: number[] = [];
    let mustHide = shown === null;
    for (let cell = 0; cell < seen.length; cell++) {
      const before = shown ? shown[cell] : 0;
      if (seen[cell] === before) continue;
      added.push(cell);
      if ((before & ~seen[cell]) !== 0) mustHide = true;
    }
    if (!mustHide && added.length === 0) return false;

    this.shownSides = seen.slice();
    if (mustHide) {
      this.paint(maze, Array.from(seen.keys()).filter((cell) => seen[cell] !== 0));
    } else {
      this.paintAdded(maze, added, seen);
    }
    return true;
  }

  /** Paint new cells into the picture, so that it looks as if it had been painted from nothing. */
  private paintAdded(maze: MazeGrid, added: readonly number[], shown: Uint8Array): void {
    const { width, height } = maze;
    const { offCtx: ctx, cellSize, margin } = this;
    const rim = Math.ceil(this.wallWidth()); // A wall reaches into the cells on both of its sides.

    const touching = new Set<number>();
    ctx.save();
    ctx.beginPath();
    for (const cell of added) {
      this.collectNeighborhood(cell, width, height, touching);
      const x = cell % width;
      const y = (cell - x) / width;
      ctx.rect(
        margin + x * cellSize - rim,
        margin + y * cellSize - rim,
        cellSize + rim * 2,
        cellSize + rim * 2,
      );
    }
    ctx.clip();
    this.paint(maze, Array.from(touching).filter((cell) => shown[cell] !== 0));
    ctx.restore();
  }

  private wallWidth(): number {
    return Math.max(1.6, Math.round(this.cellSize * 0.085 * 10) / 10);
  }

  /** Paint the given cells and their walls, and leave everything else solid. */
  private paint(maze: MazeGrid, cells: readonly number[]): void {
    const { width, height } = maze;
    const { offCtx: ctx, cellSize, margin } = this;

    ctx.fillStyle = SOLID_COLOR;
    ctx.fillRect(0, 0, this.offscreen.width, this.offscreen.height);

    // Carved corridor floor fill
    ctx.fillStyle = FLOOR_COLOR;
    for (const cell of cells) {
      if (!isCellCarved(maze, cell)) continue;
      const x = cell % width;
      const y = (cell - x) / width;
      ctx.fillRect(margin + x * cellSize, margin + y * cellSize, cellSize, cellSize);
    }

    // Subtle corridor center dots on Medium/Small/Big for visual scale
    if (cellSize >= 26) {
      ctx.fillStyle = FLOOR_DOT_COLOR;
      const dotSize = Math.max(1.5, cellSize * 0.06);
      const half = cellSize * 0.5 - dotSize * 0.5;
      for (const cell of cells) {
        if (!isCellCarved(maze, cell)) continue;
        const x = cell % width;
        const y = (cell - x) / width;
        ctx.fillRect(margin + x * cellSize + half, margin + y * cellSize + half, dotSize, dotSize);
      }
    }

    this.strokeWalls(maze, cells);

    // Crisp outer border accent
    ctx.strokeStyle = BORDER_COLOR;
    ctx.lineWidth = Math.max(2, this.wallWidth() * 1.15);
    ctx.strokeRect(margin, margin, width * cellSize, height * cellSize);
  }

  /** Batch every wall of the given cells in a single stroke call. */
  private strokeWalls({ width, walls }: MazeGrid, cells: Iterable<number>): void {
    const { offCtx: ctx, cellSize, margin } = this;
    ctx.strokeStyle = WALL_COLOR;
    ctx.lineWidth = this.wallWidth();
    ctx.lineCap = 'square';
    ctx.beginPath();

    for (const cell of cells) {
      const x = cell % width;
      const y = (cell - x) / width;
      const leftX = margin + x * cellSize;
      const rightX = leftX + cellSize;
      const topY = margin + y * cellSize;
      const botY = topY + cellSize;
      const mask = walls[cell] & (this.shownSides?.[cell] ?? ALL_WALLS);

      if ((mask & N) !== 0) {
        ctx.moveTo(leftX, topY);
        ctx.lineTo(rightX, topY);
      }
      if ((mask & E) !== 0) {
        ctx.moveTo(rightX, topY);
        ctx.lineTo(rightX, botY);
      }
      if ((mask & S) !== 0) {
        ctx.moveTo(leftX, botY);
        ctx.lineTo(rightX, botY);
      }
      if ((mask & W) !== 0) {
        ctx.moveTo(leftX, topY);
        ctx.lineTo(leftX, botY);
      }
    }
    ctx.stroke();
  }

  /**
   * Incrementally update only newly carved cells on the offscreen cache during animated carving.
   */
  applyCarveBatch(maze: MazeGrid, carvedPairs: ReadonlyArray<[number, number]>): void {
    if (carvedPairs.length === 0) return;
    if (maze.width !== this.mazeWidth || maze.height !== this.mazeHeight) {
      this.renderFull(maze);
      return;
    }

    // If a huge batch arrives at once, full redraw is just as fast and spotless
    if (carvedPairs.length > maze.width * maze.height * 0.25) {
      this.renderFull(maze);
      return;
    }

    const { width, height } = maze;
    const cs = this.cellSize;
    const margin = this.margin;
    const ctx = this.offCtx;

    // Collect dirty bounding cells (each carved cell + 1-ring neighbors to preserve wall caps)
    const dirty = new Set<number>();
    for (let i = 0; i < carvedPairs.length; i++) {
      const [a, b] = carvedPairs[i];
      this.collectNeighborhood(a, width, height, dirty);
      this.collectNeighborhood(b, width, height, dirty);
    }

    // Repaint floors of dirty cells
    for (const idx of dirty) {
      const x = idx % width;
      const y = (idx - x) / width;
      const px = margin + x * cs;
      const py = margin + y * cs;

      ctx.fillStyle = isCellCarved(maze, idx) ? FLOOR_COLOR : SOLID_COLOR;
      ctx.fillRect(px, py, cs, cs);
    }

    this.strokeWalls(maze, dirty);
  }

  private collectNeighborhood(idx: number, width: number, height: number, out: Set<number>): void {
    const x = idx % width;
    const y = (idx - x) / width;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= height) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= width) continue;
        out.add(ny * width + nx);
      }
    }
  }

  /**
   * Blit the cached offscreen wall bitmap onto the bottom display canvas using the camera transform.
   */
  drawToViewport(
    ctx: CanvasRenderingContext2D,
    viewportWidth: number,
    viewportHeight: number,
    dpr: number,
    camera: Camera,
  ): void {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#020617';
    ctx.fillRect(0, 0, viewportWidth * dpr, viewportHeight * dpr);

    camera.applyTransform(ctx, dpr);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.offscreen, -this.margin, -this.margin);
  }
}

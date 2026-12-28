import { E, type MazeGrid, N, S, W, isCellCarved } from '../core/maze';
import type { Camera } from '../engine/camera';

export function getCellWorldSize(width: number, height: number): number {
  const maxDim = Math.max(width, height);
  if (maxDim <= 20) return 44;
  if (maxDim <= 35) return 36;
  if (maxDim <= 70) return 26;
  return 22;
}

/**
 * Offscreen cached Canvas 2D layer for static maze corridors and walls.
 * Redraws the offscreen bitmap ONLY when carved or resized, blitting to the
 * viewport in O(1) via drawImage() for locked 60 FPS on Massive (121x121) mazes.
 */
export class MazeLayer {
  private readonly offscreen: HTMLCanvasElement;
  private readonly offCtx: CanvasRenderingContext2D;
  private cellSize = 36;
  private margin = 4;
  private mazeWidth = 0;
  private mazeHeight = 0;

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

    const ctx = this.offCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // Base uncarved background
    ctx.fillStyle = '#070c18';
    ctx.fillRect(0, 0, canvasW, canvasH);

    // Carved corridor floor fill
    ctx.fillStyle = '#0f172a';
    for (let y = 0; y < height; y++) {
      const py = margin + y * cellSize;
      const rowOffset = y * width;
      for (let x = 0; x < width; x++) {
        if (isCellCarved(maze, rowOffset + x)) {
          ctx.fillRect(margin + x * cellSize, py, cellSize, cellSize);
        }
      }
    }

    // Subtle corridor center dots on Medium/Small/Big for visual scale
    if (cellSize >= 26) {
      ctx.fillStyle = 'rgba(51, 65, 85, 0.32)';
      const dotSize = Math.max(1.5, cellSize * 0.06);
      const half = cellSize * 0.5 - dotSize * 0.5;
      for (let y = 0; y < height; y++) {
        const py = margin + y * cellSize + half;
        const rowOffset = y * width;
        for (let x = 0; x < width; x++) {
          if (isCellCarved(maze, rowOffset + x)) {
            ctx.fillRect(margin + x * cellSize + half, py, dotSize, dotSize);
          }
        }
      }
    }

    // Batch all interior and boundary walls in a single stroke call
    const wallWidth = Math.max(1.6, Math.round(cellSize * 0.085 * 10) / 10);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = wallWidth;
    ctx.lineCap = 'square';
    ctx.beginPath();

    for (let y = 0; y < height; y++) {
      const topY = margin + y * cellSize;
      const botY = topY + cellSize;
      const rowOffset = y * width;

      for (let x = 0; x < width; x++) {
        const leftX = margin + x * cellSize;
        const rightX = leftX + cellSize;
        const mask = walls[rowOffset + x];

        if (y === 0 && (mask & N) !== 0) {
          ctx.moveTo(leftX, topY);
          ctx.lineTo(rightX, topY);
        }
        if (x === 0 && (mask & W) !== 0) {
          ctx.moveTo(leftX, topY);
          ctx.lineTo(leftX, botY);
        }
        if ((mask & E) !== 0) {
          ctx.moveTo(rightX, topY);
          ctx.lineTo(rightX, botY);
        }
        if ((mask & S) !== 0) {
          ctx.moveTo(leftX, botY);
          ctx.lineTo(rightX, botY);
        }
      }
    }
    ctx.stroke();

    // Crisp outer border accent
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = Math.max(2, wallWidth * 1.15);
    ctx.strokeRect(margin, margin, width * cellSize, height * cellSize);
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

    const { width, height, walls } = maze;
    const cs = this.cellSize;
    const margin = this.margin;
    const ctx = this.offCtx;
    const wallWidth = Math.max(1.6, Math.round(cs * 0.085 * 10) / 10);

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

      ctx.fillStyle = isCellCarved(maze, idx) ? '#0f172a' : '#070c18';
      ctx.fillRect(px, py, cs, cs);
    }

    // Repaint standing walls of dirty cells
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = wallWidth;
    ctx.lineCap = 'square';
    ctx.beginPath();

    for (const idx of dirty) {
      const x = idx % width;
      const y = (idx - x) / width;
      const leftX = margin + x * cs;
      const rightX = leftX + cs;
      const topY = margin + y * cs;
      const botY = topY + cs;
      const mask = walls[idx];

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

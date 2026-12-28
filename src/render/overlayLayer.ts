import { type DirectionBit, E, N, S, W } from '../core/maze';
import type { Camera } from '../engine/camera';
import type { MouseTrackState, RunnerSnapshot } from '../engine/runner';

export interface OverlayHoverCell {
  x: number;
  y: number;
  index: number;
}

const MOUSE_A_COLORS = {
  exploredSolo: 'rgba(56, 189, 248, 0.14)',
  exploredDual: 'rgba(56, 189, 248, 0.18)',
  frontierBase: '56, 189, 248',
  trailGlow: 'rgba(56, 189, 248, 0.28)',
  trailCore: 'rgba(56, 189, 248, 0.90)',
  coat: '#38bdf8',
  ear: '#bae6fd',
  earInner: '#7dd3fc',
  outline: '#0369a1',
  tail: '#0ea5e9',
};

const MOUSE_B_COLORS = {
  exploredDual: 'rgba(251, 146, 60, 0.18)',
  frontierBase: '251, 146, 60',
  trailGlow: 'rgba(251, 146, 60, 0.28)',
  trailCore: 'rgba(251, 146, 60, 0.90)',
  coat: '#fb923c',
  ear: '#fed7aa',
  earInner: '#fdba74',
  outline: '#c2410c',
  tail: '#f97316',
};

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

/**
 * Animated top-layer Canvas 2D renderer for exploration cells, frontiers,
 * split translucent trails for up to 2 mice, Start/Exit beacons, and vector mouse sprites.
 */
export class OverlayLayer {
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
    const isDual = trackB !== null;

    // 3. Explored cells (batched fills for 60 FPS on Massive 121x121)
    this.drawExploredRegions(ctx, width, cellSize, trackA, trackB);

    // 4. Exploration frontiers (animated pulse)
    this.drawFrontiers(ctx, width, cellSize, trackA, trackB, nowMs);

    // 5. Split translucent trails
    if (trackA.cursor > 0 && trackA.activeTrail.length >= 2) {
      const laneOffset = isDual ? -cellSize * 0.135 : 0;
      this.drawTrail(
        ctx,
        width,
        cellSize,
        trackA.activeTrail,
        laneOffset,
        MOUSE_A_COLORS.trailGlow,
        MOUSE_A_COLORS.trailCore,
        isDual,
      );
    }

    if (trackB && trackB.cursor > 0 && trackB.activeTrail.length >= 2) {
      const laneOffset = cellSize * 0.135;
      this.drawTrail(
        ctx,
        width,
        cellSize,
        trackB.activeTrail,
        laneOffset,
        MOUSE_B_COLORS.trailGlow,
        MOUSE_B_COLORS.trailCore,
        true,
      );
    }

    // 6. Start & Exit Markers
    this.drawStartMarker(ctx, width, cellSize, snapshot.startIndex);
    this.drawExitMarker(ctx, width, cellSize, snapshot.exitIndex, nowMs);

    // 7. Mouse Sprites (offset side-by-side if sharing the same cell)
    const sameCell = trackB !== null && trackA.currentCell === trackB.currentCell;
    if (sameCell && trackB) {
      this.drawMouseAtCell(
        ctx,
        width,
        cellSize,
        trackA.currentCell,
        trackA.facing,
        MOUSE_A_COLORS,
        -cellSize * 0.15,
        -cellSize * 0.08,
        0.78,
      );
      this.drawMouseAtCell(
        ctx,
        width,
        cellSize,
        trackB.currentCell,
        trackB.facing,
        MOUSE_B_COLORS,
        cellSize * 0.15,
        cellSize * 0.10,
        0.78,
      );
    } else {
      this.drawMouseAtCell(ctx, width, cellSize, trackA.currentCell, trackA.facing, MOUSE_A_COLORS, 0, 0, 0.92);
      if (trackB) {
        this.drawMouseAtCell(ctx, width, cellSize, trackB.currentCell, trackB.facing, MOUSE_B_COLORS, 0, 0, 0.92);
      }
    }
  }

  private drawExploredRegions(
    ctx: CanvasRenderingContext2D,
    width: number,
    cellSize: number,
    trackA: MouseTrackState,
    trackB: MouseTrackState | null,
  ): void {
    const expA = trackA.explored;
    const total = expA.length;
    const inset = cellSize * 0.07;
    const boxSize = cellSize - inset * 2;

    if (!trackB) {
      ctx.fillStyle = MOUSE_A_COLORS.exploredSolo;
      for (let i = 0; i < total; i++) {
        if (expA[i] === 1) {
          const x = i % width;
          const y = (i - x) / width;
          ctx.fillRect(x * cellSize + inset, y * cellSize + inset, boxSize, boxSize);
        }
      }
      return;
    }

    const expB = trackB.explored;
    const halfBox = boxSize * 0.5;

    // Pass 1: Mouse A explored (full cell if A-only, left split if both A & B)
    ctx.fillStyle = MOUSE_A_COLORS.exploredDual;
    for (let i = 0; i < total; i++) {
      if (expA[i] === 1) {
        const x = i % width;
        const y = (i - x) / width;
        const px = x * cellSize + inset;
        const py = y * cellSize + inset;
        if (expB[i] === 1) {
          ctx.fillRect(px, py, halfBox, boxSize);
        } else {
          ctx.fillRect(px, py, boxSize, boxSize);
        }
      }
    }

    // Pass 2: Mouse B explored (full cell if B-only, right split if both A & B)
    ctx.fillStyle = MOUSE_B_COLORS.exploredDual;
    for (let i = 0; i < total; i++) {
      if (expB[i] === 1) {
        const x = i % width;
        const y = (i - x) / width;
        const px = x * cellSize + inset;
        const py = y * cellSize + inset;
        if (expA[i] === 1) {
          ctx.fillRect(px + halfBox, py, halfBox, boxSize);
        } else {
          ctx.fillRect(px, py, boxSize, boxSize);
        }
      }
    }
  }

  private drawFrontiers(
    ctx: CanvasRenderingContext2D,
    width: number,
    cellSize: number,
    trackA: MouseTrackState,
    trackB: MouseTrackState | null,
    nowMs: number,
  ): void {
    const pulse = 0.44 + 0.2 * Math.sin(nowMs * 0.0065);
    const pad = cellSize * 0.2;
    const size = cellSize - pad * 2;
    const halfSize = size * 0.5;

    const frontA = trackA.frontier;
    const frontB = trackB ? trackB.frontier : null;
    const total = frontA.length;

    ctx.fillStyle = `rgba(${MOUSE_A_COLORS.frontierBase}, ${pulse.toFixed(3)})`;
    for (let i = 0; i < total; i++) {
      if (frontA[i] === 1) {
        const x = i % width;
        const y = (i - x) / width;
        const px = x * cellSize + pad;
        const py = y * cellSize + pad;
        if (frontB && frontB[i] === 1) {
          ctx.fillRect(px, py, halfSize, size);
        } else {
          ctx.fillRect(px, py, size, size);
        }
      }
    }

    if (frontB) {
      ctx.fillStyle = `rgba(${MOUSE_B_COLORS.frontierBase}, ${pulse.toFixed(3)})`;
      for (let i = 0; i < total; i++) {
        if (frontB[i] === 1) {
          const x = i % width;
          const y = (i - x) / width;
          const px = x * cellSize + pad;
          const py = y * cellSize + pad;
          if (frontA[i] === 1) {
            ctx.fillRect(px + halfSize, py, halfSize, size);
          } else {
            ctx.fillRect(px, py, size, size);
          }
        }
      }
    }
  }

  private drawTrail(
    ctx: CanvasRenderingContext2D,
    width: number,
    cellSize: number,
    path: readonly number[],
    laneOffset: number,
    glowColor: string,
    coreColor: string,
    isDual: boolean,
  ): void {
    if (path.length < 2) return;

    const half = cellSize * 0.5 + laneOffset;

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();

    const first = path[0];
    const fx = first % width;
    const fy = (first - fx) / width;
    ctx.moveTo(fx * cellSize + half, fy * cellSize + half);

    for (let i = 1; i < path.length; i++) {
      const idx = path[i];
      const cx = idx % width;
      const cy = (idx - cx) / width;
      ctx.lineTo(cx * cellSize + half, cy * cellSize + half);
    }

    // Translucent outer halo
    ctx.strokeStyle = glowColor;
    ctx.lineWidth = cellSize * (isDual ? 0.26 : 0.34);
    ctx.stroke();

    // Crisp translucent core lane
    ctx.strokeStyle = coreColor;
    ctx.lineWidth = cellSize * (isDual ? 0.13 : 0.17);
    ctx.stroke();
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

  private drawMouseAtCell(
    ctx: CanvasRenderingContext2D,
    width: number,
    cellSize: number,
    cellIndex: number,
    facing: DirectionBit,
    palette: {
      coat: string;
      ear: string;
      earInner: string;
      outline: string;
      tail: string;
    },
    offsetX: number,
    offsetY: number,
    scaleFactor: number,
  ): void {
    const x = cellIndex % width;
    const y = (cellIndex - x) / width;
    const cx = (x + 0.5) * cellSize + offsetX;
    const cy = (y + 0.5) * cellSize + offsetY;
    const radius = cellSize * 0.27 * scaleFactor;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(directionToAngle(facing));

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

import {
  ALL_WALLS,
  DIRECTIONS,
  type DirectionBit,
  E,
  type MazeGrid,
  N,
  S,
  W,
  canMove,
  directionBetween,
} from '../maze';

/**
 * Standardized Mauze AI Observation & Action Contract (`mauze-ai-v1`).
 *
 * Observation Tensor: Flat Float32Array of length 257 (or split into 12-float scalar header
 * + [5, 7, 7] ego-centric spatial patch for 2D CNN models):
 *
 *   [0..4)    Local wall mask at current cell [N, E, S, W] (1.0 = wall present, 0.0 = open)
 *   [4..6)    Normalized relative exit vector [Δx / max(1, W-1), Δy / max(1, H-1)] in [-1, 1]
 *   [6..8)    Unit exit compass bearing [Δx / dist, Δy / dist] in [-1, 1] ([0, 0] at exit)
 *   [8..12)   Previous step reverse-direction mask [cameFromN, cameFromE, cameFromS, cameFromW]
 *   [12..257) 7×7 ego-centric spatial patch [5, 7, 7] (row-major dy ∈ [-3..+3], dx ∈ [-3..+3]):
 *               Plane 0 [12..61):   North wall bit (1.0 if wall or out-of-bounds, 0.0 if open)
 *               Plane 1 [61..110):  East wall bit  (1.0 if wall or out-of-bounds, 0.0 if open)
 *               Plane 2 [110..159): South wall bit (1.0 if wall or out-of-bounds, 0.0 if open)
 *               Plane 3 [159..208): West wall bit  (1.0 if wall or out-of-bounds, 0.0 if open)
 *               Plane 4 [208..257): Visit saturation (min(1.0, visits * 0.25) in-bounds, 1.0 OOB)
 *
 * Action Tensor: Float32Array of length 4 mapped to [N, E, S, W] with invalid-wall masking.
 */

export const MAUZE_AI_CONTRACT_VERSION = 'mauze-ai-v1' as const;

export const OBS_HEADER_DIM = 12 as const;
export const OBS_WINDOW_SIZE = 7 as const;
export const OBS_WINDOW_RADIUS = 3 as const; // (7 - 1) / 2
export const OBS_PATCH_CHANNELS = 5 as const;
export const OBS_PATCH_CELLS = 49 as const; // 7 * 7
export const OBS_PATCH_DIM = 245 as const; // 5 * 7 * 7
export const OBS_TOTAL_DIM = 257 as const; // 12 + 245

export const ACTION_DIM = 4 as const;
export const ACTION_DIRECTIONS: readonly [DirectionBit, DirectionBit, DirectionBit, DirectionBit] = [
  N,
  E,
  S,
  W,
] as const;
export const ACTION_LABELS = ['N', 'E', 'S', 'W'] as const;

export interface ObservationStateInput {
  maze: MazeGrid;
  currentCell: number;
  prevCell: number;
  exitCell: number;
  visitCounts: Uint16Array;
}

/**
 * Encode the current maze ego-state into a `mauze-ai-v1` Float32Array(257).
 * Reuses `out` when provided for zero GC pressure during fast rollouts.
 */
export function encodeMauzeObservation(
  state: ObservationStateInput,
  out: Float32Array = new Float32Array(OBS_TOTAL_DIM),
): Float32Array {
  const { maze, currentCell, prevCell, exitCell, visitCounts } = state;
  const { width, height, walls } = maze;

  const mx = currentCell % width;
  const my = (currentCell - mx) / width;
  const ex = exitCell % width;
  const ey = (exitCell - ex) / width;

  // 1. [0..4) Immediate local wall mask [N, E, S, W]
  const currMask = walls[currentCell] & ALL_WALLS;
  out[0] = (currMask & N) !== 0 ? 1 : 0;
  out[1] = (currMask & E) !== 0 ? 1 : 0;
  out[2] = (currMask & S) !== 0 ? 1 : 0;
  out[3] = (currMask & W) !== 0 ? 1 : 0;

  // 2. [4..6) Normalized relative exit vector & [6..8) Unit exit compass bearing
  const dx = ex - mx;
  const dy = ey - my;
  out[4] = dx / Math.max(1, width - 1);
  out[5] = dy / Math.max(1, height - 1);

  const dist = Math.hypot(dx, dy);
  if (dist > 1e-6) {
    out[6] = dx / dist;
    out[7] = dy / dist;
  } else {
    out[6] = 0;
    out[7] = 0;
  }

  // 3. [8..12) Reverse doorway mask (direction from currentCell back to prevCell)
  out[8] = 0;
  out[9] = 0;
  out[10] = 0;
  out[11] = 0;
  if (prevCell >= 0 && prevCell !== currentCell) {
    const backDir = directionBetween(width, currentCell, prevCell);
    if (backDir === N) out[8] = 1;
    else if (backDir === E) out[9] = 1;
    else if (backDir === S) out[10] = 1;
    else if (backDir === W) out[11] = 1;
  }

  // 4. [12..257) 7×7 ego-centric spatial patch [5, 7, 7]
  const plane0 = OBS_HEADER_DIM; // 12: N wall
  const plane1 = plane0 + OBS_PATCH_CELLS; // 61: E wall
  const plane2 = plane1 + OBS_PATCH_CELLS; // 110: S wall
  const plane3 = plane2 + OBS_PATCH_CELLS; // 159: W wall
  const plane4 = plane3 + OBS_PATCH_CELLS; // 208: Visit saturation

  let patchIdx = 0;
  for (let py = -OBS_WINDOW_RADIUS; py <= OBS_WINDOW_RADIUS; py++) {
    const gy = my + py;
    const yValid = gy >= 0 && gy < height;
    const rowBase = yValid ? gy * width : 0;

    for (let px = -OBS_WINDOW_RADIUS; px <= OBS_WINDOW_RADIUS; px++) {
      const gx = mx + px;
      if (yValid && gx >= 0 && gx < width) {
        const cellIdx = rowBase + gx;
        const m = walls[cellIdx];
        out[plane0 + patchIdx] = (m & N) !== 0 ? 1 : 0;
        out[plane1 + patchIdx] = (m & E) !== 0 ? 1 : 0;
        out[plane2 + patchIdx] = (m & S) !== 0 ? 1 : 0;
        out[plane3 + patchIdx] = (m & W) !== 0 ? 1 : 0;
        const v = visitCounts[cellIdx];
        out[plane4 + patchIdx] = v === 0 ? 0 : Math.min(1, v * 0.25);
      } else {
        out[plane0 + patchIdx] = 1;
        out[plane1 + patchIdx] = 1;
        out[plane2 + patchIdx] = 1;
        out[plane3 + patchIdx] = 1;
        out[plane4 + patchIdx] = 1;
      }
      patchIdx++;
    }
  }

  return out;
}

export interface MaskedActionDecision {
  actionIndex: number;
  dir: DirectionBit;
  /** Compact rounded raw logits [N, E, S, W] for JSON debug export & HUD inspection */
  roundedLogits: [number, number, number, number];
}

function roundLogit(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * 10000) / 10000;
}

/**
 * Apply invalid-wall masking to raw [N, E, S, W] logits and pick the highest-scoring open direction.
 * Returns null only if the cell is completely sealed on all 4 sides.
 */
export function selectMaskedAction(
  maze: MazeGrid,
  cellIndex: number,
  rawLogits: Float32Array | readonly number[],
): MaskedActionDecision | null {
  const roundedLogits: [number, number, number, number] = [
    roundLogit(rawLogits[0]),
    roundLogit(rawLogits[1]),
    roundLogit(rawLogits[2]),
    roundLogit(rawLogits[3]),
  ];

  let bestIdx = -1;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (let d = 0; d < DIRECTIONS.length; d++) {
    const dir = DIRECTIONS[d];
    if (!canMove(maze, cellIndex, dir)) {
      continue; // Invalid wall masked to -Infinity
    }
    const raw = rawLogits[d];
    const score = Number.isFinite(raw) ? raw : -1e9;
    if (bestIdx === -1 || score > bestScore) {
      bestScore = score;
      bestIdx = d;
    }
  }

  if (bestIdx === -1) return null;

  return {
    actionIndex: bestIdx,
    dir: ACTION_DIRECTIONS[bestIdx],
    roundedLogits,
  };
}

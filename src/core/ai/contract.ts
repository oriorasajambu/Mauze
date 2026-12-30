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
 * What a Mauze AI model sees and answers. With `mauze-ai-v4` it scores one opening at a time, for a mouse that explores
 * first and then runs: `openingFeatures.ts` lists its inputs. With `mauze-ai-v5` it scores one lookout at a time, for a
 * mouse that races the clock: see `lookoutFeatures.ts`. `mauze-ai-v6` has the same inputs, for a mouse that also questions
 * its route: see `questionMap.ts`. The contracts before those pick the direction of the next step. They all have the
 * layout below, and differ only in how wide the window around the mouse is, and in whether the app keeps a map for the
 * mouse. The input is a flat Float32Array: 12 leading values, then a [5, window, window] patch for 2D CNN models:
 *
 *   [0..4)   Local wall mask at current cell [N, E, S, W] (1.0 = wall present, 0.0 = open)
 *   [4..6)   Normalized relative exit vector [Δx / max(1, W-1), Δy / max(1, H-1)] in [-1, 1]
 *   [6..8)   Unit exit compass bearing [Δx / dist, Δy / dist] in [-1, 1] ([0, 0] at exit)
 *   [8..12)  Previous step reverse-direction mask [cameFromN, cameFromE, cameFromS, cameFromW]
 *   [12..)   Ego-centric patch, one plane of window × window cells after the other, row by row:
 *              Planes 0..3: North, east, south and west wall bit (1.0 if wall or out-of-bounds, 0.0 if open)
 *              Plane 4:     Visit saturation (min(1.0, visits * 0.25) in-bounds, 1.0 OOB)
 *
 * Action Tensor: Float32Array of length 4 mapped to [N, E, S, W] with invalid-wall masking.
 * With a map, the app also masks every direction that the map proves cannot lead to the exit (`mazeMap.ts`), and
 * asks the model only where more than one is left.
 */

export const OBS_HEADER_DIM = 12 as const;
export const OBS_PATCH_CHANNELS = 5 as const;
export const ACTION_DIM = 4 as const;

/** Length of the input for one opening. `describeOpenings` in `openingFeatures.ts` fills it. */
export const OPENING_DIM = 22 as const;

/** Length of the input for one lookout. `describeLookouts` in `lookoutFeatures.ts` fills it. */
export const LOOKOUT_DIM = 24 as const;

/** What the model scores: each direction of the next step, or one place to explore at a time */
export type ModelAnswer = 'directions' | 'opening' | 'lookout';

export interface ModelContract {
  readonly version: string;
  /** Cells across the window, an odd number. 1 for a mouse that sees only the walls of the cell it stands in */
  readonly windowSize: number;
  /** Cells in one plane of the window */
  readonly patchCells: number;
  /** Length of the whole observation */
  readonly observationDim: number;
  /** The app remembers every cell the mouse has seen and keeps it out of proven dead ends */
  readonly usesMap: boolean;
  /**
   * With `directions` the mouse makes a single run. With the others it explores until it has proven the best route, and
   * runs it then. The best is the shortest one for a mouse that picks openings, and the quickest one for a mouse that
   * picks lookouts.
   */
  readonly scores: ModelAnswer;
  /** Once it has found the exit, the mouse tries the other way in and then its first path again */
  readonly questionsItsRoute: boolean;
  /** Length of the answer: a score for each direction, or a single one */
  readonly answerDim: number;
}

function defineContract(version: string, windowSize: number, { usesMap = false } = {}): ModelContract {
  const patchCells = windowSize * windowSize;
  const observationDim = OBS_HEADER_DIM + OBS_PATCH_CHANNELS * patchCells;
  return {
    version,
    windowSize,
    patchCells,
    observationDim,
    usesMap,
    scores: 'directions',
    questionsItsRoute: false,
    answerDim: ACTION_DIM,
  };
}

/** Frozen. A model file that names no contract follows this one. */
export const MAUZE_AI_V1 = defineContract('mauze-ai-v1', 7);
/** Frozen */
export const MAUZE_AI_V2 = defineContract('mauze-ai-v2', 11);
/** The inputs and outputs of `mauze-ai-v2`, played with a map */
export const MAUZE_AI_V3 = defineContract('mauze-ai-v3', 11, { usesMap: true });
/** The contracts whose models see a window and pick the direction of every step */
export const WINDOW_CONTRACTS: readonly ModelContract[] = [MAUZE_AI_V1, MAUZE_AI_V2, MAUZE_AI_V3];

/** The mouse sees no window, and the model answers with a single score. */
function defineSearchContract(
  version: string,
  scores: 'opening' | 'lookout',
  observationDim: number,
  { questionsItsRoute = false } = {},
): ModelContract {
  return {
    version,
    windowSize: 1,
    patchCells: 0,
    observationDim,
    usesMap: false,
    scores,
    questionsItsRoute,
    answerDim: 1,
  };
}

/** Frozen */
export const MAUZE_AI_V4 = defineSearchContract('mauze-ai-v4', 'opening', OPENING_DIM);
/** Frozen */
export const MAUZE_AI_V5 = defineSearchContract('mauze-ai-v5', 'lookout', LOOKOUT_DIM);
/** The inputs and output of `mauze-ai-v5`, for a mouse that questions its route */
export const MAUZE_AI_V6 = defineSearchContract('mauze-ai-v6', 'lookout', LOOKOUT_DIM, { questionsItsRoute: true });
export const MODEL_CONTRACTS: readonly ModelContract[] = [
  ...WINDOW_CONTRACTS,
  MAUZE_AI_V4,
  MAUZE_AI_V5,
  MAUZE_AI_V6,
];

/** The contract of the model that played a recorded run. None for a mouse without a model */
export function contractOf({ modelMeta }: { modelMeta?: Record<string, unknown> }): ModelContract | undefined {
  return MODEL_CONTRACTS.find(({ version }) => version === modelMeta?.contractVersion);
}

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
 * Encode the current maze ego-state into the observation of `contract`.
 * Reuses `out` when provided for zero GC pressure during fast rollouts.
 */
export function encodeMauzeObservation(
  state: ObservationStateInput,
  contract: ModelContract,
  out: Float32Array = new Float32Array(contract.observationDim),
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

  // 4. [12..) Ego-centric spatial patch [5, window, window]
  const { patchCells, windowSize } = contract;
  const radius = (windowSize - 1) / 2;
  const plane0 = OBS_HEADER_DIM; // N wall
  const plane1 = plane0 + patchCells; // E wall
  const plane2 = plane1 + patchCells; // S wall
  const plane3 = plane2 + patchCells; // W wall
  const plane4 = plane3 + patchCells; // Visit saturation

  let patchIdx = 0;
  for (let py = -radius; py <= radius; py++) {
    const gy = my + py;
    const yValid = gy >= 0 && gy < height;
    const rowBase = yValid ? gy * width : 0;

    for (let px = -radius; px <= radius; px++) {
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
 * Apply invalid-wall masking to raw [N, E, S, W] logits and pick the highest-scoring open direction among
 * `allowed`, given as wall bits added together. Returns null only if none of those is open.
 */
export function selectMaskedAction(
  maze: MazeGrid,
  cellIndex: number,
  rawLogits: Float32Array | readonly number[],
  allowed: number = ALL_WALLS,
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
    if ((allowed & dir) === 0 || !canMove(maze, cellIndex, dir)) {
      continue; // Masked to -Infinity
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

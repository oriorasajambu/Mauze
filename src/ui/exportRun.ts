import { type DriveTimes, timeRun } from '../core/driving';
import type { CarveEvent, SolveEvent } from '../core/events';
import {
  ALL_WALLS,
  MAZE_SIZE_PRESETS,
  type MazeGrid,
  type MazeSizeKey,
  computeBfsDistances,
  toCoords,
} from '../core/maze';
import { ROUTE_COUNTS } from '../core/routes';
import type { SolverMetrics, SolverRunOutput } from '../core/solvers/registry';

/**
 * Version 2 added `routeLengths`, and a file of version 1 always has one route. Version 3 added what a mouse that
 * searches first and then runs records: the `leg` of each move and the `legSteps` metric. Version 4 added `times`.
 * Version 5 added `looks` to the moves of a mouse that sees ahead. Version 6 added the `thoughts` of a mouse that
 * questions its route. Older files can still be read.
 */
export const RUN_SCHEMA_VERSION = 6 as const;
const READABLE_VERSIONS: readonly unknown[] = [1, 2, 3, 4, 5, RUN_SCHEMA_VERSION];

export interface CellCoordRecord {
  index: number;
  x: number;
  y: number;
}

export interface ExportedSolverBundle {
  id: string;
  name: string;
  config?: Record<string, number | string | boolean>;
  modelMeta?: Record<string, unknown>;
  events: SolveEvent[];
  finalPath: number[];
  metrics: SolverMetrics;
  /** For readers of the file. The app works them out from the walk again, so every older run has times as well. */
  times?: DriveTimes;
}

export interface ExportedDebugRun {
  schemaVersion: typeof RUN_SCHEMA_VERSION;
  format: 'mauze-debug-run';
  timestamp: string;
  seed: string;
  size: {
    preset: MazeSizeKey | 'custom';
    width: number;
    height: number;
  };
  generator: {
    id: string;
    name: string;
  };
  start: CellCoordRecord;
  exit: CellCoordRecord;
  shortestPathLength: number;
  /** The length of every route from start to exit, fastest first */
  routeLengths: number[];
  wallGridBase64: string;
  solvers: {
    solverA: ExportedSolverBundle;
    solverB: ExportedSolverBundle | null;
  };
  carveEvents?: CarveEvent[];
}

export interface BuildExportInput {
  seed: string;
  sizePreset: MazeSizeKey | 'custom';
  generatorId: string;
  generatorName: string;
  maze: MazeGrid;
  startIndex: number;
  exitIndex: number;
  shortestPathLength: number;
  routeLengths: number[];
  solverA: SolverRunOutput;
  solverAConfig?: Record<string, number | string | boolean>;
  solverB: SolverRunOutput | null;
  solverBConfig?: Record<string, number | string | boolean>;
  carveEvents?: CarveEvent[];
}

export interface ImportedDebugSession {
  raw: ExportedDebugRun;
  maze: MazeGrid;
  startIndex: number;
  exitIndex: number;
  shortestPathLength: number;
  routeLengths: number[];
  distancesFromStart: Int32Array;
  solverA: SolverRunOutput;
  solverB: SolverRunOutput | null;
  carveEvents: CarveEvent[];
}

/**
 * Chunked Uint8Array -> Base64 encoder safe for large (121x121+) grids.
 */
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x2000; // 8192 bytes per chunk
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let binary = '';
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j]);
    }
    parts.push(binary);
  }
  return btoa(parts.join(''));
}

/**
 * Base64 -> Uint8Array decoder with strict error reporting.
 */
export function base64ToUint8Array(base64: string): Uint8Array {
  const cleaned = base64.trim();
  let binary: string;
  try {
    binary = atob(cleaned);
  } catch {
    throw new Error('Invalid base64 encoding in wallGridBase64.');
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i) & ALL_WALLS;
  }
  return out;
}

function toSolverBundle(
  run: SolverRunOutput,
  config?: Record<string, number | string | boolean>,
): ExportedSolverBundle {
  const { search, run: fastRun } = timeRun(run);
  return {
    id: run.solverId,
    name: run.solverName,
    ...(config ? { config } : {}),
    ...(run.modelMeta ? { modelMeta: run.modelMeta } : {}),
    events: run.events,
    finalPath: run.finalPath,
    metrics: { ...run.metrics },
    times: { search, run: fastRun },
  };
}

function fromSolverBundle(bundle: ExportedSolverBundle, label: string): SolverRunOutput {
  if (!bundle || typeof bundle !== 'object') {
    throw new Error(`Missing or invalid solver bundle for ${label}.`);
  }
  if (typeof bundle.id !== 'string' || !bundle.id) {
    throw new Error(`${label} is missing a valid solver id.`);
  }
  if (!Array.isArray(bundle.events)) {
    throw new Error(`${label} is missing its recorded SolveEvent stream.`);
  }
  if (!bundle.metrics || typeof bundle.metrics !== 'object') {
    throw new Error(`${label} is missing comparison metrics.`);
  }

  const m = bundle.metrics;
  return {
    solverId: bundle.id,
    solverName: typeof bundle.name === 'string' && bundle.name ? bundle.name : bundle.id,
    events: bundle.events,
    finalPath: Array.isArray(bundle.finalPath) ? bundle.finalPath : [],
    metrics: {
      solved: Boolean(m.solved),
      stepsTaken: Number(m.stepsTaken) || 0,
      cellsExplored: Number(m.cellsExplored) || 0,
      backtrackCount: Number(m.backtrackCount) || 0,
      shortestPathLength: Number(m.shortestPathLength) || 0,
      optimalPathRatio: Number(m.optimalPathRatio) || 0,
      solveTimeMs: Number(m.solveTimeMs) || 0,
      ...(m.legSteps
        ? {
            legSteps: {
              explore: Number(m.legSteps.explore) || 0,
              return: Number(m.legSteps.return) || 0,
              run: Number(m.legSteps.run) || 0,
            },
          }
        : {}),
    },
    ...(bundle.modelMeta ? { modelMeta: bundle.modelMeta } : {}),
  };
}

export function inferSizePreset(width: number, height: number): MazeSizeKey | 'custom' {
  for (const preset of Object.values(MAZE_SIZE_PRESETS)) {
    if (preset.width === width && preset.height === height) {
      return preset.key;
    }
  }
  return 'custom';
}

export function createDebugRunExport(input: BuildExportInput): ExportedDebugRun {
  const { width, height } = input.maze;
  const startCoords = toCoords(width, input.startIndex);
  const exitCoords = toCoords(width, input.exitIndex);

  return {
    schemaVersion: RUN_SCHEMA_VERSION,
    format: 'mauze-debug-run',
    timestamp: new Date().toISOString(),
    seed: input.seed,
    size: {
      preset: input.sizePreset,
      width,
      height,
    },
    generator: {
      id: input.generatorId,
      name: input.generatorName,
    },
    start: {
      index: input.startIndex,
      x: startCoords.x,
      y: startCoords.y,
    },
    exit: {
      index: input.exitIndex,
      x: exitCoords.x,
      y: exitCoords.y,
    },
    shortestPathLength: input.shortestPathLength,
    routeLengths: input.routeLengths,
    wallGridBase64: uint8ArrayToBase64(input.maze.walls),
    solvers: {
      solverA: toSolverBundle(input.solverA, input.solverAConfig),
      solverB: input.solverB ? toSolverBundle(input.solverB, input.solverBConfig) : null,
    },
  };
}

export function serializeDebugRun(bundle: ExportedDebugRun): string {
  return JSON.stringify(bundle, null, 2);
}

function areRouteLengths(value: unknown, shortest: number): value is number[] {
  return (
    Array.isArray(value) &&
    ROUTE_COUNTS.some((count) => count === value.length) &&
    value[0] === shortest &&
    value.every((length, i) => Number.isInteger(length) && (i === 0 || length > value[i - 1]))
  );
}

/**
 * Parse and validate an exported .json debug run so it can be replayed deterministically.
 */
export function parseDebugRunJson(jsonText: string): ImportedDebugSession {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('File is not valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid debug run root object.');
  }

  const doc = parsed as Omit<Partial<ExportedDebugRun>, 'schemaVersion'> & { schemaVersion?: unknown };
  if (!READABLE_VERSIONS.includes(doc.schemaVersion)) {
    throw new Error(
      `Unsupported schemaVersion "${String(doc.schemaVersion)}" (expected 1 to ${RUN_SCHEMA_VERSION}).`,
    );
  }

  const width = Number(doc.size?.width);
  const height = Number(doc.size?.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || width > 512 || height > 512) {
    throw new Error(`Invalid maze dimensions in JSON: ${String(doc.size?.width)}x${String(doc.size?.height)}.`);
  }

  if (typeof doc.wallGridBase64 !== 'string' || doc.wallGridBase64.length === 0) {
    throw new Error('Missing wallGridBase64 in JSON debug bundle.');
  }

  const walls = base64ToUint8Array(doc.wallGridBase64);
  const totalCells = width * height;
  if (walls.length !== totalCells) {
    throw new Error(`Decoded wallGridBase64 length (${walls.length}) does not match ${width}x${height} (${totalCells}).`);
  }

  const startIndex = Number(doc.start?.index);
  const exitIndex = Number(doc.exit?.index);
  if (!Number.isInteger(startIndex) || startIndex < 0 || startIndex >= totalCells) {
    throw new Error('Invalid start cell index in JSON debug bundle.');
  }
  if (!Number.isInteger(exitIndex) || exitIndex < 0 || exitIndex >= totalCells) {
    throw new Error('Invalid exit cell index in JSON debug bundle.');
  }

  if (!doc.solvers || typeof doc.solvers !== 'object') {
    throw new Error('Missing solvers section in JSON debug bundle.');
  }

  const maze: MazeGrid = { width, height, walls };
  const { distances } = computeBfsDistances(maze, startIndex);
  const computedShortest = distances[exitIndex] >= 0 ? distances[exitIndex] : Number(doc.shortestPathLength) || 0;

  const routeLengths = doc.schemaVersion === 1 ? [computedShortest] : doc.routeLengths;
  if (!areRouteLengths(routeLengths, computedShortest)) {
    throw new Error('Invalid routeLengths in JSON debug bundle.');
  }

  const solverA = fromSolverBundle(doc.solvers.solverA, 'solverA');
  const solverB = doc.solvers.solverB ? fromSolverBundle(doc.solvers.solverB, 'solverB') : null;

  const normalizedDoc: ExportedDebugRun = {
    schemaVersion: RUN_SCHEMA_VERSION,
    format: 'mauze-debug-run',
    timestamp: typeof doc.timestamp === 'string' ? doc.timestamp : new Date().toISOString(),
    seed: typeof doc.seed === 'string' && doc.seed.trim() ? doc.seed.trim() : 'imported',
    size: {
      preset: doc.size?.preset ?? inferSizePreset(width, height),
      width,
      height,
    },
    generator: {
      id: typeof doc.generator?.id === 'string' ? doc.generator.id : 'recursive-dfs',
      name: typeof doc.generator?.name === 'string' ? doc.generator.name : 'Imported Maze',
    },
    start: {
      index: startIndex,
      ...toCoords(width, startIndex),
    },
    exit: {
      index: exitIndex,
      ...toCoords(width, exitIndex),
    },
    shortestPathLength: computedShortest,
    routeLengths,
    wallGridBase64: doc.wallGridBase64,
    solvers: {
      solverA: doc.solvers.solverA,
      solverB: doc.solvers.solverB ?? null,
    },
    ...(Array.isArray(doc.carveEvents) ? { carveEvents: doc.carveEvents } : {}),
  };

  return {
    raw: normalizedDoc,
    maze,
    startIndex,
    exitIndex,
    shortestPathLength: computedShortest,
    routeLengths,
    distancesFromStart: distances,
    solverA,
    solverB,
    carveEvents: Array.isArray(doc.carveEvents) ? doc.carveEvents : [],
  };
}

export function downloadDebugRunJson(bundle: ExportedDebugRun): void {
  const json = serializeDebugRun(bundle);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const safeSeed = bundle.seed.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24) || 'seed';
  const filename = `mauze-run-${safeSeed}-${bundle.size.width}x${bundle.size.height}.json`;

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function readDebugRunFile(file: File): Promise<ImportedDebugSession> {
  const text = await file.text();
  return parseDebugRunJson(text);
}

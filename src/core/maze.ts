import type { Rng } from './rng';

/**
 * Wall bitmask flags per cell in the flat Uint8Array grid.
 * A set bit (1) indicates the wall is standing; a cleared bit (0) indicates an open passage.
 */
export const N = 1 as const;
export const E = 2 as const;
export const S = 4 as const;
export const W = 8 as const;
export const ALL_WALLS = 15 as const; // N | E | S | W

export type DirectionBit = typeof N | typeof E | typeof S | typeof W;

export const DIRECTIONS: readonly DirectionBit[] = [N, E, S, W] as const;

export type MazeSizeKey = 'small' | 'medium' | 'big' | 'massive';

export interface MazeSizePreset {
  key: MazeSizeKey;
  label: string;
  width: number;
  height: number;
}

export const MAZE_SIZE_PRESETS: Record<MazeSizeKey, MazeSizePreset> = {
  small: { key: 'small', label: 'Small', width: 15, height: 15 },
  medium: { key: 'medium', label: 'Medium', width: 31, height: 31 },
  big: { key: 'big', label: 'Big', width: 61, height: 61 },
  massive: { key: 'massive', label: 'Massive', width: 121, height: 121 },
};

export const DEFAULT_MAZE_SIZE: MazeSizeKey = 'medium';

export interface MazeGrid {
  readonly width: number;
  readonly height: number;
  /** Flat row-major wall bitmask array of length width * height */
  readonly walls: Uint8Array;
}

export interface ExitSelectionResult {
  exitIndex: number;
  shortestPathLength: number;
  optimalPath: number[];
  distances: Int32Array;
  parents: Int32Array;
  candidatePoolSize: number;
}

export function dirDx(dir: DirectionBit): number {
  if (dir === E) return 1;
  if (dir === W) return -1;
  return 0;
}

export function dirDy(dir: DirectionBit): number {
  if (dir === S) return 1;
  if (dir === N) return -1;
  return 0;
}

export function oppositeDir(dir: DirectionBit): DirectionBit {
  switch (dir) {
    case N:
      return S;
    case E:
      return W;
    case S:
      return N;
    case W:
      return E;
  }
}

export function createMazeGrid(width: number, height: number, initialMask: number = ALL_WALLS): MazeGrid {
  if (width < 2 || height < 2 || !Number.isInteger(width) || !Number.isInteger(height)) {
    throw new Error(`Invalid maze dimensions: ${width}x${height}`);
  }
  const walls = new Uint8Array(width * height);
  walls.fill(initialMask & ALL_WALLS);
  return { width, height, walls };
}

export function cloneMazeGrid(maze: MazeGrid): MazeGrid {
  return {
    width: maze.width,
    height: maze.height,
    walls: new Uint8Array(maze.walls),
  };
}

export function resetMazeWalls(maze: MazeGrid, mask: number = ALL_WALLS): void {
  maze.walls.fill(mask & ALL_WALLS);
}

export function toIndex(width: number, x: number, y: number): number {
  return y * width + x;
}

export function toCoords(width: number, index: number): { x: number; y: number } {
  const x = index % width;
  const y = (index - x) / width;
  return { x, y };
}

export function inBounds(maze: MazeGrid, x: number, y: number): boolean {
  return x >= 0 && x < maze.width && y >= 0 && y < maze.height;
}

export function hasWall(maze: MazeGrid, x: number, y: number, dir: DirectionBit): boolean {
  if (!inBounds(maze, x, y)) return true;
  return (maze.walls[y * maze.width + x] & dir) !== 0;
}

export function hasWallByIndex(maze: MazeGrid, index: number, dir: DirectionBit): boolean {
  return (maze.walls[index] & dir) !== 0;
}

export function neighborIndex(maze: MazeGrid, index: number, dir: DirectionBit): number {
  const { width, height } = maze;
  const x = index % width;
  const y = (index - x) / width;
  const nx = x + dirDx(dir);
  const ny = y + dirDy(dir);
  if (nx < 0 || nx >= width || ny < 0 || ny >= height) {
    return -1;
  }
  return ny * width + nx;
}

export function canMove(maze: MazeGrid, index: number, dir: DirectionBit): boolean {
  if ((maze.walls[index] & dir) !== 0) return false;
  return neighborIndex(maze, index, dir) !== -1;
}

export function directionBetween(width: number, fromIndex: number, toIndex: number): DirectionBit | null {
  const fx = fromIndex % width;
  const fy = (fromIndex - fx) / width;
  const tx = toIndex % width;
  const ty = (toIndex - tx) / width;
  const dx = tx - fx;
  const dy = ty - fy;
  if (dx === 0 && dy === -1) return N;
  if (dx === 1 && dy === 0) return E;
  if (dx === 0 && dy === 1) return S;
  if (dx === -1 && dy === 0) return W;
  return null;
}

/**
 * Carve (remove) the shared wall between (x, y) and its neighbor in direction `dir`.
 * Returns true if the neighbor was in-bounds and carved.
 */
export function carveWall(maze: MazeGrid, x: number, y: number, dir: DirectionBit): boolean {
  if (!inBounds(maze, x, y)) return false;
  const nx = x + dirDx(dir);
  const ny = y + dirDy(dir);
  if (!inBounds(maze, nx, ny)) return false;

  const idx = y * maze.width + x;
  const nIdx = ny * maze.width + nx;
  maze.walls[idx] &= ~dir;
  maze.walls[nIdx] &= ~oppositeDir(dir);
  return true;
}

/**
 * Carve the wall between two adjacent cell indices. Returns the direction carved, or null if not adjacent.
 */
export function carveBetween(maze: MazeGrid, fromIndex: number, toIndex: number): DirectionBit | null {
  const dir = directionBetween(maze.width, fromIndex, toIndex);
  if (dir === null) return null;
  maze.walls[fromIndex] &= ~dir;
  maze.walls[toIndex] &= ~oppositeDir(dir);
  return dir;
}

export function isCellCarved(maze: MazeGrid, index: number): boolean {
  return (maze.walls[index] & ALL_WALLS) !== ALL_WALLS;
}

export function openPassageCount(maze: MazeGrid, index: number): number {
  const mask = maze.walls[index] & ALL_WALLS;
  let open = 0;
  if ((mask & N) === 0) open++;
  if ((mask & E) === 0) open++;
  if ((mask & S) === 0) open++;
  if ((mask & W) === 0) open++;
  return open;
}

export function isDeadEnd(maze: MazeGrid, index: number): boolean {
  return openPassageCount(maze, index) === 1;
}

export function getAccessibleNeighbors(maze: MazeGrid, index: number): number[] {
  const result: number[] = [];
  const mask = maze.walls[index];
  if ((mask & N) === 0) {
    const n = neighborIndex(maze, index, N);
    if (n !== -1) result.push(n);
  }
  if ((mask & E) === 0) {
    const e = neighborIndex(maze, index, E);
    if (e !== -1) result.push(e);
  }
  if ((mask & S) === 0) {
    const s = neighborIndex(maze, index, S);
    if (s !== -1) result.push(s);
  }
  if ((mask & W) === 0) {
    const w = neighborIndex(maze, index, W);
    if (w !== -1) result.push(w);
  }
  return result;
}

export function manhattanDistance(width: number, indexA: number, indexB: number): number {
  const ax = indexA % width;
  const ay = (indexA - ax) / width;
  const bx = indexB % width;
  const by = (indexB - bx) / width;
  return Math.abs(ax - bx) + Math.abs(ay - by);
}

/**
 * Full Breadth-First Search from `startIndex` using preallocated Int32Arrays.
 * Computes exact shortest-path distances and parent tree for all reachable cells.
 */
export function computeBfsDistances(
  maze: MazeGrid,
  startIndex: number,
): { distances: Int32Array; parents: Int32Array; maxDistance: number } {
  const total = maze.width * maze.height;
  const distances = new Int32Array(total);
  const parents = new Int32Array(total);
  distances.fill(-1);
  parents.fill(-1);

  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  distances[startIndex] = 0;
  queue[tail++] = startIndex;
  let maxDistance = 0;

  const { walls, width, height } = maze;

  while (head < tail) {
    const curr = queue[head++];
    const nextDist = distances[curr] + 1;
    const mask = walls[curr];
    const x = curr % width;
    const y = (curr - x) / width;

    // N
    if ((mask & N) === 0 && y > 0) {
      const nb = curr - width;
      if (distances[nb] === -1) {
        distances[nb] = nextDist;
        parents[nb] = curr;
        if (nextDist > maxDistance) maxDistance = nextDist;
        queue[tail++] = nb;
      }
    }
    // E
    if ((mask & E) === 0 && x + 1 < width) {
      const nb = curr + 1;
      if (distances[nb] === -1) {
        distances[nb] = nextDist;
        parents[nb] = curr;
        if (nextDist > maxDistance) maxDistance = nextDist;
        queue[tail++] = nb;
      }
    }
    // S
    if ((mask & S) === 0 && y + 1 < height) {
      const nb = curr + width;
      if (distances[nb] === -1) {
        distances[nb] = nextDist;
        parents[nb] = curr;
        if (nextDist > maxDistance) maxDistance = nextDist;
        queue[tail++] = nb;
      }
    }
    // W
    if ((mask & W) === 0 && x > 0) {
      const nb = curr - 1;
      if (distances[nb] === -1) {
        distances[nb] = nextDist;
        parents[nb] = curr;
        if (nextDist > maxDistance) maxDistance = nextDist;
        queue[tail++] = nb;
      }
    }
  }

  return { distances, parents, maxDistance };
}

/**
 * Reconstruct shortest path [startIndex, ..., targetIndex] from BFS/search parent pointers.
 */
export function reconstructPath(parents: Int32Array, startIndex: number, targetIndex: number): number[] {
  if (startIndex === targetIndex) return [startIndex];
  const reversed: number[] = [];
  let curr = targetIndex;
  const maxGuard = parents.length + 1;
  let steps = 0;

  while (curr !== -1 && steps < maxGuard) {
    reversed.push(curr);
    if (curr === startIndex) {
      reversed.reverse();
      return reversed;
    }
    curr = parents[curr];
    steps++;
  }
  return [];
}

/**
 * Deterministically select a random starting cell in the maze.
 */
export function pickRandomStart(maze: MazeGrid, rng: Rng): number {
  return rng.nextInt(maze.width * maze.height);
}

/**
 * Deterministic BFS farthest-dead-end exit picker:
 * Guarantees the selected exit is within the top 10% (`topFraction = 0.10`) farthest
 * reachable cells from `startIndex`, preferring dead-end cells within that top 10% slice.
 */
export function pickFarthestDeadEndExit(
  maze: MazeGrid,
  startIndex: number,
  rng: Rng,
  topFraction = 0.1,
): ExitSelectionResult {
  const { distances, parents } = computeBfsDistances(maze, startIndex);
  const reachable: number[] = [];

  for (let i = 0; i < distances.length; i++) {
    if (i !== startIndex && distances[i] > 0) {
      reachable.push(i);
    }
  }

  if (reachable.length === 0) {
    throw new Error('Maze has no reachable non-start cells for exit placement.');
  }

  // Sort strictly descending by BFS distance, breaking ties deterministically by cell index
  reachable.sort((a, b) => {
    const diff = distances[b] - distances[a];
    return diff !== 0 ? diff : a - b;
  });

  const clampedFraction = Math.min(1, Math.max(0.01, topFraction));
  const topCount = Math.max(1, Math.ceil(reachable.length * clampedFraction));
  const topFarthestCells = reachable.slice(0, topCount);

  // Prefer dead-ends strictly inside the top 10% farthest cells; fallback to topFarthestCells for braided mazes
  const deadEndsInTop = topFarthestCells.filter((idx) => isDeadEnd(maze, idx));
  const candidatePool = deadEndsInTop.length > 0 ? deadEndsInTop : topFarthestCells;

  const exitIndex = rng.pick(candidatePool);
  const optimalPath = reconstructPath(parents, startIndex, exitIndex);

  return {
    exitIndex,
    shortestPathLength: distances[exitIndex],
    optimalPath,
    distances,
    parents,
    candidatePoolSize: candidatePool.length,
  };
}

import type { MoveLeg, SolveEvent } from '../events';
import {
  type MazeGrid,
  getAccessibleNeighbors,
  manhattanDistance,
  reconstructPath,
} from '../maze';
import type { Rng } from '../rng';
import type { ModelSource } from './modelSolver';

export interface SolverRunInput {
  maze: MazeGrid;
  start: number;
  exit: number;
  shortestPathLength: number;
  rng: Rng;
  maxSteps?: number;
}

export interface SolverMetrics {
  solved: boolean;
  stepsTaken: number;
  cellsExplored: number;
  backtrackCount: number;
  shortestPathLength: number;
  optimalPathRatio: number;
  solveTimeMs: number;
  /** How `stepsTaken` splits up, for a mouse that searches first and then runs */
  legSteps?: Record<MoveLeg, number>;
}

export interface SolverRunOutput {
  solverId: string;
  solverName: string;
  events: SolveEvent[];
  finalPath: number[];
  metrics: SolverMetrics;
  /** Optional metadata slot reserved for v2/v3 .safetensors AI models */
  modelMeta?: Record<string, unknown>;
}

export interface MazeSolverPlugin {
  readonly id: string;
  readonly name: string;
  readonly shortName: string;
  readonly category: 'classic' | 'ai';
  readonly description: string;
  readonly config?: Record<string, number | string | boolean>;
  /** The model that plays, once it is loaded. Only solvers of the `ai` category have one. */
  readonly modelSource?: ModelSource;
  solve(input: SolverRunInput): SolverRunOutput;
}

/**
 * Compact binary min-heap keyed on f-score with LIFO sequence tie-breaking
 * for smooth corridor commitment.
 */
class AStarMinHeap {
  private nodes: Int32Array;
  private fScores: Float64Array;
  private seqs: Int32Array;
  private length = 0;

  constructor(capacity: number) {
    const cap = Math.max(16, capacity);
    this.nodes = new Int32Array(cap);
    this.fScores = new Float64Array(cap);
    this.seqs = new Int32Array(cap);
  }

  get size(): number {
    return this.length;
  }

  private grow(): void {
    const nextCap = this.nodes.length * 2;
    const nextNodes = new Int32Array(nextCap);
    const nextF = new Float64Array(nextCap);
    const nextSeqs = new Int32Array(nextCap);
    nextNodes.set(this.nodes);
    nextF.set(this.fScores);
    nextSeqs.set(this.seqs);
    this.nodes = nextNodes;
    this.fScores = nextF;
    this.seqs = nextSeqs;
  }

  private isHigherPriority(i: number, j: number): boolean {
    const diff = this.fScores[i] - this.fScores[j];
    if (Math.abs(diff) > 1e-12) {
      return diff < 0;
    }
    // Prefer more recently discovered cell on exact f-score ties
    return this.seqs[i] > this.seqs[j];
  }

  private swap(i: number, j: number): void {
    const tn = this.nodes[i];
    this.nodes[i] = this.nodes[j];
    this.nodes[j] = tn;

    const tf = this.fScores[i];
    this.fScores[i] = this.fScores[j];
    this.fScores[j] = tf;

    const ts = this.seqs[i];
    this.seqs[i] = this.seqs[j];
    this.seqs[j] = ts;
  }

  push(node: number, fScore: number, seq: number): void {
    if (this.length >= this.nodes.length) {
      this.grow();
    }
    let idx = this.length++;
    this.nodes[idx] = node;
    this.fScores[idx] = fScore;
    this.seqs[idx] = seq;

    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.isHigherPriority(idx, parent)) {
        this.swap(idx, parent);
        idx = parent;
      } else {
        break;
      }
    }
  }

  pop(): number {
    const topNode = this.nodes[0];
    this.length--;
    if (this.length > 0) {
      this.nodes[0] = this.nodes[this.length];
      this.fScores[0] = this.fScores[this.length];
      this.seqs[0] = this.seqs[this.length];

      let idx = 0;
      const half = this.length >> 1;
      while (idx < half) {
        let best = (idx << 1) + 1;
        const right = best + 1;
        if (right < this.length && this.isHigherPriority(right, best)) {
          best = right;
        }
        if (this.isHigherPriority(best, idx)) {
          this.swap(idx, best);
          idx = best;
        } else {
          break;
        }
      }
    }
    return topNode;
  }
}

export const TIE_BREAKER_MULTIPLIER = 1.001;

/**
 * A* Search using Manhattan heuristic with subtle tie-breaker (h * 1.001).
 */
export const astarSolver: MazeSolverPlugin = {
  id: 'astar',
  name: 'A* (Manhattan · h×1.001)',
  shortName: 'A* Search',
  category: 'classic',
  description: 'Heuristic best-first search using Manhattan distance with a 1.001 tie-breaker for smooth routes.',
  config: {
    heuristic: 'manhattan',
    tieBreaker: TIE_BREAKER_MULTIPLIER,
  },

  solve(input: SolverRunInput): SolverRunOutput {
    const { maze, start, exit, shortestPathLength } = input;
    const total = maze.width * maze.height;
    const t0 = performance.now();

    const gScore = new Int32Array(total);
    gScore.fill(0x3fffffff);
    const parents = new Int32Array(total);
    parents.fill(-1);
    const closed = new Uint8Array(total);
    const inFrontier = new Uint8Array(total);

    const heap = new AStarMinHeap(Math.min(total * 2, 32768));
    const events: SolveEvent[] = [];

    let seq = 0;
    gScore[start] = 0;
    const h0 = manhattanDistance(maze.width, start, exit) * TIE_BREAKER_MULTIPLIER;
    heap.push(start, h0, ++seq);
    inFrontier[start] = 1;

    let prevCell = -1;
    let cellsExplored = 0;
    let backtrackCount = 0;

    while (heap.size > 0) {
      const curr = heap.pop();
      if (closed[curr] === 1) {
        continue;
      }

      closed[curr] = 1;
      inFrontier[curr] = 0;
      cellsExplored++;

      const parent = parents[curr];
      const branched = prevCell !== -1 && parent !== prevCell;
      if (branched) {
        backtrackCount++;
      }
      prevCell = curr;

      if (curr === exit) {
        events.push({
          type: 'explore',
          cell: curr,
          parent,
          branched,
          frontierAdded: [],
        });
        break;
      }

      const neighbors = getAccessibleNeighbors(maze, curr);
      const frontierAdded: number[] = [];
      const tentativeG = gScore[curr] + 1;

      for (let i = 0; i < neighbors.length; i++) {
        const nb = neighbors[i];
        if (closed[nb] === 1) continue;

        if (tentativeG < gScore[nb]) {
          parents[nb] = curr;
          gScore[nb] = tentativeG;
          const f = tentativeG + manhattanDistance(maze.width, nb, exit) * TIE_BREAKER_MULTIPLIER;
          heap.push(nb, f, ++seq);
          if (inFrontier[nb] === 0) {
            inFrontier[nb] = 1;
            frontierAdded.push(nb);
          }
        }
      }

      events.push({
        type: 'explore',
        cell: curr,
        parent,
        branched,
        frontierAdded,
      });
    }

    const solved = closed[exit] === 1;
    const finalPath = solved ? reconstructPath(parents, start, exit) : [];
    events.push({
      type: 'complete',
      solved,
      path: finalPath,
    });

    const solveTimeMs = performance.now() - t0;
    const forwardSteps = Math.max(0, cellsExplored - 1);
    const stepsTaken = forwardSteps + backtrackCount;
    const optimalPathRatio = solved ? (stepsTaken === 0 ? 1 : shortestPathLength / stepsTaken) : 0;

    return {
      solverId: astarSolver.id,
      solverName: astarSolver.name,
      events,
      finalPath,
      metrics: {
        solved,
        stepsTaken,
        cellsExplored,
        backtrackCount,
        shortestPathLength,
        optimalPathRatio,
        solveTimeMs,
      },
    };
  },
};

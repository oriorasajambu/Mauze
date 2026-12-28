import type { SolveEvent } from '../events';
import { getAccessibleNeighbors, reconstructPath } from '../maze';
import type { MazeSolverPlugin, SolverRunInput, SolverRunOutput } from './astar';

/**
 * Breadth-First Search (BFS) solver using a preallocated Int32Array FIFO queue.
 * Explores cells in uniform distance rings from Start, guaranteeing shortest path discovery.
 */
export const bfsSolver: MazeSolverPlugin = {
  id: 'bfs',
  name: 'Breadth-First Search (BFS)',
  shortName: 'BFS Wavefront',
  category: 'classic',
  description: 'Uninformed uniform wavefront search exploring all corridors layer-by-layer.',
  config: {
    strategy: 'fifo-wavefront',
  },

  solve(input: SolverRunInput): SolverRunOutput {
    const { maze, start, exit, shortestPathLength } = input;
    const total = maze.width * maze.height;
    const t0 = performance.now();

    const visited = new Uint8Array(total);
    const parents = new Int32Array(total);
    parents.fill(-1);

    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;

    visited[start] = 1;
    queue[tail++] = start;

    const events: SolveEvent[] = [];
    let prevCell = -1;
    let cellsExplored = 0;
    let backtrackCount = 0;

    while (head < tail) {
      const curr = queue[head++];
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

      for (let i = 0; i < neighbors.length; i++) {
        const nb = neighbors[i];
        if (visited[nb] === 0) {
          visited[nb] = 1;
          parents[nb] = curr;
          queue[tail++] = nb;
          frontierAdded.push(nb);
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

    const solved = visited[exit] === 1;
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
      solverId: bfsSolver.id,
      solverName: bfsSolver.name,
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

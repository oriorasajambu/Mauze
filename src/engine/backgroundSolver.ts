import type { SolverRunOutput } from '../core/solvers/astar';
import { type SolveJob, runSolveJob } from './solveJob';

/**
 * Plays models in web workers, so that the page stays responsive while a large maze is solved.
 *
 * Where a worker can't start or breaks down, the page solves the maze itself. The run is the same, only the page
 * freezes meanwhile.
 */
export class BackgroundSolver {
  /** Workers that finished their maze. Starting a new one takes longer than solving a small maze. */
  private readonly idle: Worker[] = [];

  /** Aborting stops the work at once, and the promise is rejected. */
  async solve(job: SolveJob, signal: AbortSignal): Promise<SolverRunOutput> {
    try {
      return await this.solveInWorker(job, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      return runSolveJob(job);
    }
  }

  private solveInWorker(job: SolveJob, signal: AbortSignal): Promise<SolverRunOutput> {
    return new Promise((resolve, reject) => {
      const worker = this.idle.pop() ?? new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' });
      // A worker can't be interrupted in the middle of a maze, only ended.
      const giveUp = () => {
        worker.terminate();
        reject(new Error('The worker stopped before it had solved the maze.'));
      };
      signal.addEventListener('abort', giveUp, { once: true });
      worker.onerror = giveUp;
      worker.onmessageerror = giveUp;
      worker.onmessage = ({ data }: MessageEvent<SolverRunOutput>) => {
        signal.removeEventListener('abort', giveUp);
        this.idle.push(worker);
        resolve(data);
      };
      worker.postMessage(job);
    });
  }
}

import { type SolveJob, runSolveJob } from './solveJob';

/** Solves one maze per message and sends the run back. `BackgroundSolver` is the other end. */
self.addEventListener('message', ({ data }: MessageEvent<SolveJob>) => {
  self.postMessage(runSolveJob(data));
});

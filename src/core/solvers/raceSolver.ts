import type { LookoutChoice, LookoutChooser } from '../ai/lookoutChoice';
import { QuestionMap } from '../ai/questionMap';
import { RaceMap } from '../ai/raceMap';
import type { MousePlace } from '../driveSearch';
import type { MoveChoice, MoveLeg, SolveEvent, Thought } from '../events';
import type { MazeSolverPlugin, SolverRunInput, SolverRunOutput } from './astar';
import type { AiTerminationReason } from './safetensorsSolver';

export interface RaceSolverOptions extends Omit<MazeSolverPlugin, 'solve' | 'modelSource'> {
  chooseLookout: LookoutChooser;
  /** Whether it tries the other way into the exit, and then its first path again, and thinks aloud. See `QuestionMap`. */
  questionsItsRoute?: boolean;
  /** Recorded with every run, for a mouse with a model */
  modelMeta?: Record<string, unknown>;
}

/**
 * A mouse that races the clock. It sees ahead, straight on and along both diagonals, and drives staircases of cells as
 * one straight. It explores until it has proven which drive is the quickest, goes back to the start, and makes it.
 *
 * `chooseLookout` decides where it looks next. A poor choice costs time but cannot make the final run slower.
 *
 * It needs neither a step cap nor a loop guard: every choice ends in a cell that has a wall it has not seen, so it runs
 * out of them. The one exception is the drive to the start of a mouse that questions its route, which it makes once.
 */
export function createRaceSolverPlugin({
  chooseLookout,
  questionsItsRoute = false,
  modelMeta,
  ...details
}: RaceSolverOptions): MazeSolverPlugin {
  const MouseMap = questionsItsRoute ? QuestionMap : RaceMap;
  return {
    ...details,

    solve({ maze, start, exit, shortestPathLength }: SolverRunInput): SolverRunOutput {
      const t0 = performance.now();
      const map = new MouseMap(maze, start, exit);
      const offsets = [-maze.width, 1, maze.width, -1];
      const hasBeenIn = new Uint8Array(maze.width * maze.height);
      let arrival: Extract<SolveEvent, { thoughts?: Thought[] }> = {
        type: 'explore',
        cell: start,
        parent: -1,
        branched: false,
        frontierAdded: [],
      };
      const events: SolveEvent[] = [arrival];
      const legSteps: Record<MoveLeg, number> = { explore: 0, return: 0, run: 0 };
      const mouse: MousePlace = { cell: start, side: null };
      let cellsExplored = 1;
      let backtrackCount = 0;
      hasBeenIn[start] = 1;

      const enter = (next: number, leg: MoveLeg, seen: { looks?: true; choice?: MoveChoice } = {}) => {
        const backtrack = hasBeenIn[next] === 1;
        if (backtrack) backtrackCount++;
        else cellsExplored++;
        hasBeenIn[next] = 1;
        arrival = { type: 'move', from: mouse.cell, to: next, backtrack, leg, ...seen };
        events.push(arrival);
        mouse.side = offsets.indexOf(next - mouse.cell);
        mouse.cell = next;
        legSteps[leg]++;
      };

      const think = (...thoughts: Thought[]) => {
        if (questionsItsRoute && thoughts.length > 0) (arrival.thoughts ??= []).push(...thoughts);
      };

      const findLookouts = () => {
        const lookouts = map.lookoutsWorthTrying(mouse);
        think(...map.takeThoughts());
        return lookouts;
      };

      /** Stops short of the last cell as soon as the mouse sees something new, because that may change its mind. */
      const explore = (path: readonly number[], choice: MoveChoice) => {
        for (const [i, next] of path.entries()) {
          const looks = !map.hasSeenAllWalls(next);
          enter(next, 'explore', { ...(looks ? { looks } : {}), ...(i === 0 ? { choice } : {}) });
          if (map.look(mouse)) return;
        }
      };

      think({ kind: 'look-for-exit' });
      map.look(mouse);
      for (let lookouts = findLookouts(); lookouts.length > 0; lookouts = findLookouts()) {
        const { lookout, score }: LookoutChoice =
          lookouts.length === 1 ? { lookout: lookouts[0] } : chooseLookout(lookouts, map);
        explore(map.cellsTo(lookout), {
          openings: lookouts.length,
          ...(score === undefined ? {} : { score: Number(score.toFixed(4)) }),
        });
      }

      const solved = map.exitFound;
      let finalPath: number[] = [];
      if (solved) {
        const run = map.quickestKnownDrive({ cell: start, side: null }, exit);
        think({ kind: 'proven', steps: run.length, shortest: map.stepsFromStart(exit) });
        for (const next of map.quickestKnownDrive(mouse, start)) enter(next, 'return');
        think({ kind: 'run', steps: run.length });
        for (const next of run) enter(next, 'run');
        finalPath = [start, ...run];
      }
      events.push({ type: 'complete', solved, path: finalPath });

      const solveTimeMs = performance.now() - t0;
      const stepsTaken = legSteps.explore + legSteps.return + legSteps.run;
      const terminationReason: AiTerminationReason = solved ? 'solved' : 'trapped';
      return {
        solverId: details.id,
        solverName: details.name,
        events,
        finalPath,
        metrics: {
          solved,
          stepsTaken,
          cellsExplored,
          backtrackCount,
          shortestPathLength,
          optimalPathRatio: solved ? (stepsTaken === 0 ? 1 : shortestPathLength / stepsTaken) : 0,
          solveTimeMs,
          legSteps,
        },
        modelMeta: { ...modelMeta, terminationReason },
      };
    },
  };
}

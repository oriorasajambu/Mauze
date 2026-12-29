import { ExploreMap } from '../ai/exploreMap';
import type { MousePosition, OpeningChoice, OpeningChooser } from '../ai/openingChoice';
import type { MoveChoice, MoveLeg, SolveEvent } from '../events';
import { directionBetween } from '../maze';
import type { MazeSolverPlugin, SolverRunInput, SolverRunOutput } from './astar';
import type { AiTerminationReason } from './safetensorsSolver';

export interface HuntSolverOptions {
  id: string;
  name: string;
  shortName: string;
  category: MazeSolverPlugin['category'];
  description: string;
  chooseOpening: OpeningChooser;
  config?: MazeSolverPlugin['config'];
  /** Recorded with every run, for a mouse with a model */
  modelMeta?: Record<string, unknown>;
}

/**
 * A mouse that plays like a robot in a Micromouse contest. It sees only the walls of the cell it stands in. It explores
 * until it has proven which route is the shortest, walks back to the start, and then runs that route.
 *
 * `chooseOpening` decides where it explores next. A poor choice costs steps but cannot make the final run longer.
 *
 * It needs neither a step cap nor a loop guard: every choice ends in a cell it has never been in, so it runs out of them.
 */
export function createHuntSolverPlugin({ chooseOpening, modelMeta, ...details }: HuntSolverOptions): MazeSolverPlugin {
  return {
    ...details,

    solve({ maze, start, exit, shortestPathLength }: SolverRunInput): SolverRunOutput {
      const t0 = performance.now();
      const map = new ExploreMap(maze, start, exit);
      const hasBeenIn = new Uint8Array(maze.width * maze.height);
      const events: SolveEvent[] = [{ type: 'explore', cell: start, parent: -1, branched: false, frontierAdded: [] }];
      const legSteps: Record<MoveLeg, number> = { explore: 0, return: 0, run: 0 };
      const mouse: MousePosition = { cell: start, heading: null, steps: 0 };
      let cellsExplored = 1;
      let backtrackCount = 0;
      hasBeenIn[start] = 1;

      const walk = (path: readonly number[], leg: MoveLeg, choice?: MoveChoice) => {
        path.forEach((next, i) => {
          const backtrack = hasBeenIn[next] === 1;
          if (backtrack) backtrackCount++;
          else cellsExplored++;
          hasBeenIn[next] = 1;
          events.push({
            type: 'move',
            from: mouse.cell,
            to: next,
            backtrack,
            leg,
            ...(choice && i === 0 ? { choice } : {}),
          });
          mouse.heading = directionBetween(maze.width, mouse.cell, next);
          mouse.cell = next;
          mouse.steps++;
        });
        legSteps[leg] += path.length;
      };

      map.enter(start, 0);
      for (
        let openings = map.openingsWorthTrying(start);
        openings.length > 0;
        openings = map.openingsWorthTrying(mouse.cell)
      ) {
        const { opening, score }: OpeningChoice =
          openings.length === 1 ? { opening: openings[0] } : chooseOpening(openings, mouse, map);
        const choice = {
          openings: openings.length,
          ...(score === undefined ? {} : { score: Number(score.toFixed(4)) }),
        };
        walk(map.pathThrough(opening), 'explore', choice);
        map.enter(mouse.cell, mouse.steps);
      }

      const solved = map.exitFound;
      let finalPath: number[] = [];
      if (solved) {
        walk(map.knownPathToStart(mouse.cell).slice(1), 'return');
        finalPath = map.knownPathToStart(exit).reverse();
        walk(finalPath.slice(1), 'run');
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

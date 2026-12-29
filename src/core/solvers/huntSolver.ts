import { ExploreMap, type Opening } from '../ai/exploreMap';
import type { MoveLeg, SolveEvent } from '../events';
import { type DirectionBit, directionBetween } from '../maze';
import type { MazeSolverPlugin, SolverRunInput, SolverRunOutput } from './astar';
import type { AiTerminationReason } from './safetensorsSolver';

/** The mouse as it picks its next opening */
export interface MousePosition {
  cell: number;
  /** The direction of its last step, or null before the first one */
  heading: DirectionBit | null;
}

/** Picks the opening to walk through next. `openings` has at least one. */
export type OpeningChooser = (openings: readonly Opening[], mouse: MousePosition) => Opening;

export interface HuntSolverOptions {
  id: string;
  name: string;
  shortName: string;
  category: MazeSolverPlugin['category'];
  description: string;
  chooseOpening: OpeningChooser;
}

const isStraightAhead = ({ cell, dir }: Opening, mouse: MousePosition) => cell === mouse.cell && dir === mouse.heading;

/**
 * The classic rule of Micromouse contests: walk towards the exit as if every unseen wall were open. Between equally
 * short ways it takes the opening nearest to the mouse, then the one straight ahead, then the one it came across first.
 */
export const chooseByFloodFill: OpeningChooser = (openings, mouse) => {
  const hopefulSteps = (opening: Opening) => opening.stepsFromMouse + opening.hopefulStepsToExit;
  return openings.reduce((best, opening) => {
    const difference =
      hopefulSteps(opening) - hopefulSteps(best) ||
      opening.stepsFromMouse - best.stepsFromMouse ||
      Number(isStraightAhead(best, mouse)) - Number(isStraightAhead(opening, mouse));
    return difference < 0 ? opening : best;
  });
};

/**
 * A mouse that plays like a robot in a Micromouse contest. It sees only the walls of the cell it stands in. It explores
 * until it has proven which route is the shortest, walks back to the start, and then runs that route.
 *
 * `chooseOpening` decides where it explores next. A poor choice costs steps but cannot make the final run longer.
 *
 * It needs neither a step cap nor a loop guard: every choice ends in a cell it has never been in, so it runs out of them.
 */
export function createHuntSolverPlugin({ chooseOpening, ...details }: HuntSolverOptions): MazeSolverPlugin {
  return {
    ...details,

    solve({ maze, start, exit, shortestPathLength }: SolverRunInput): SolverRunOutput {
      const t0 = performance.now();
      const map = new ExploreMap(maze, start, exit);
      const hasBeenIn = new Uint8Array(maze.width * maze.height);
      const events: SolveEvent[] = [{ type: 'explore', cell: start, parent: -1, branched: false, frontierAdded: [] }];
      const legSteps: Record<MoveLeg, number> = { explore: 0, return: 0, run: 0 };
      const mouse: MousePosition = { cell: start, heading: null };
      let cellsExplored = 1;
      let backtrackCount = 0;
      hasBeenIn[start] = 1;

      const walk = (path: readonly number[], leg: MoveLeg) => {
        for (const next of path) {
          const backtrack = hasBeenIn[next] === 1;
          if (backtrack) backtrackCount++;
          else cellsExplored++;
          hasBeenIn[next] = 1;
          events.push({ type: 'move', from: mouse.cell, to: next, backtrack, leg });
          mouse.heading = directionBetween(maze.width, mouse.cell, next);
          mouse.cell = next;
        }
        legSteps[leg] += path.length;
      };

      map.enter(start);
      for (
        let openings = map.openingsWorthTrying(start);
        openings.length > 0;
        openings = map.openingsWorthTrying(mouse.cell)
      ) {
        walk(map.pathThrough(chooseOpening(openings, mouse)), 'explore');
        map.enter(mouse.cell);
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
        modelMeta: { terminationReason },
      };
    },
  };
}

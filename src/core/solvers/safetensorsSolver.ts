import {
  ACTION_DIRECTIONS,
  type MaskedActionDecision,
  encodeMauzeObservation,
  selectMaskedAction,
} from '../ai/contract';
import type { AiModelMetadata, CompiledMauzeModel } from '../ai/inference';
import { MazeMap } from '../ai/mazeMap';
import { createModelChooser } from '../ai/openingChoice';
import { createLookoutModelChooser } from '../ai/lookoutChoice';
import type { SolveEvent } from '../events';
import { ALL_WALLS, type DirectionBit, neighborIndex } from '../maze';
import type { MazeSolverPlugin, SolverRunInput, SolverRunOutput } from './astar';
import { createHuntSolverPlugin } from './huntSolver';
import { createRaceSolverPlugin } from './raceSolver';

export type AiTerminationReason = 'solved' | 'loop-detected' | 'step-limit' | 'trapped';

export interface SafetensorsSolverOptions {
  solverId: string;
  displayName?: string;
  shortName?: string;
  /** Optional explicit step cap override; defaults to min(25000, max(300, width * height * 4)) */
  maxStepsCap?: number;
  /** Consecutive stagnant traversals of the exact same directed edge before loop cutoff (default 4) */
  loopEdgeRepeatThreshold?: number;
}

/** What a recorded run says about the model that played it */
function recordedMetadata({ ignoredAuxiliaryTensors: _, ...metadata }: AiModelMetadata): Record<string, unknown> {
  return metadata;
}

/**
 * Create a pluggable `MazeSolverPlugin` backed by a compiled `.safetensors` neural policy.
 * Enforces invalid-wall logit masking, a step-limit cap, and directed-edge stagnation loop detection.
 * If the model's contract asks for a map, it also keeps the mouse out of the ways the map rules out.
 * A model that scores openings plays the mouse of `huntSolver.ts`, and one that scores lookouts that of `raceSolver.ts`.
 * Those need none of these guards.
 */
export function createSafetensorsSolverPlugin(
  model: CompiledMauzeModel,
  options: SafetensorsSolverOptions,
): MazeSolverPlugin {
  const { contract, metadata } = model;
  const cleanFile = metadata.filename.replace(/\.safetensors$/i, '');
  const name = options.displayName ?? `AI · ${cleanFile}`;
  const shortName = options.shortName ?? cleanFile;
  const loopThreshold = options.loopEdgeRepeatThreshold ?? 4;
  const details = {
    id: options.solverId,
    name,
    shortName,
    category: 'ai',
    description: `Client-side .safetensors model (${metadata.architecture}, ${metadata.parameterCount.toLocaleString()} params).`,
  } as const;
  const config = { contract: metadata.contractVersion, activation: metadata.activation };

  const modelMeta = recordedMetadata(metadata);
  if (contract.scores === 'opening') {
    return createHuntSolverPlugin({ ...details, config, chooseOpening: createModelChooser(model), modelMeta });
  }
  if (contract.scores === 'lookout') {
    const { questionsItsRoute } = contract;
    const chooseLookout = createLookoutModelChooser(model);
    return createRaceSolverPlugin({ ...details, config, chooseLookout, questionsItsRoute, modelMeta });
  }

  return {
    ...details,
    config: { ...config, loopThreshold },

    solve(input: SolverRunInput): SolverRunOutput {
      const { maze, start, exit, shortestPathLength } = input;
      const totalCells = maze.width * maze.height;
      const stepCap =
        input.maxSteps ??
        options.maxStepsCap ??
        Math.min(25_000, Math.max(300, totalCells * 4));

      const t0 = performance.now();

      const visitCounts = new Uint16Array(totalCells);
      const obsBuffer = new Float32Array(contract.observationDim);
      const logitsBuffer = new Float32Array(4);
      const map = contract.usesMap ? new MazeMap(maze, start, exit, contract.windowSize) : null;

      // Directed edge loop-stagnation trackers (totalCells * 4 directed actions [N, E, S, W]):
      // Records `cellsExplored` when edge (u, dir) was last traversed and how many times in a row
      // it was traversed without discovering ANY new cell in the maze.
      const edgeLastExploredCount = new Int32Array(totalCells * 4);
      edgeLastExploredCount.fill(-1);
      const edgeStagnantRepeats = new Uint8Array(totalCells * 4);

      const events: SolveEvent[] = [];
      const walkHistory: number[] = [start];

      visitCounts[start] = 1;
      let cellsExplored = 1;
      let stepsTaken = 0;
      let backtrackCount = 0;

      let currCell = start;
      let prevCell = -1;
      let terminationReason: AiTerminationReason = start === exit ? 'solved' : 'step-limit';

      // Mark start cell explored at step 0
      events.push({
        type: 'explore',
        cell: start,
        parent: -1,
        branched: false,
        frontierAdded: [],
      });

      while (currCell !== exit && stepsTaken < stepCap) {
        map?.look(currCell);
        // The map always leaves a way, with loops or without. If it ever left none, every open one would count.
        const allowed = map?.allowedDirections(currCell) || ALL_WALLS;

        // With a single way left there is nothing to ask the model. -1 means there is a choice.
        let actionIndex = ACTION_DIRECTIONS.indexOf(allowed as DirectionBit);
        let logits: MaskedActionDecision['roundedLogits'] | undefined;
        if (actionIndex === -1) {
          encodeMauzeObservation(
            {
              maze,
              currentCell: currCell,
              prevCell,
              exitCell: exit,
              visitCounts,
            },
            contract,
            obsBuffer,
          );

          const rawLogits = model.forward(obsBuffer, logitsBuffer);
          const decision = selectMaskedAction(maze, currCell, rawLogits, allowed);

          if (!decision) {
            terminationReason = 'trapped';
            break;
          }
          actionIndex = decision.actionIndex;
          logits = decision.roundedLogits;
        }

        const nextCell = neighborIndex(maze, currCell, ACTION_DIRECTIONS[actionIndex]);
        if (nextCell === -1) {
          terminationReason = 'trapped';
          break;
        }

        // Check directed-edge stagnation loop guardrail before committing infinite cycles
        const edgeKey = currCell * 4 + actionIndex;
        if (edgeLastExploredCount[edgeKey] === cellsExplored) {
          edgeStagnantRepeats[edgeKey]++;
          if (edgeStagnantRepeats[edgeKey] >= loopThreshold) {
            terminationReason = 'loop-detected';
            break;
          }
        } else {
          edgeLastExploredCount[edgeKey] = cellsExplored;
          edgeStagnantRepeats[edgeKey] = 1;
        }

        const isBacktrack = visitCounts[nextCell] > 0;
        if (!isBacktrack) {
          cellsExplored++;
        } else {
          backtrackCount++;
        }

        if (visitCounts[nextCell] < 65535) {
          visitCounts[nextCell]++;
        }
        stepsTaken++;

        events.push({
          type: 'move',
          from: currCell,
          to: nextCell,
          backtrack: isBacktrack,
          ...(logits ? { logits } : {}),
        });

        prevCell = currCell;
        currCell = nextCell;
        walkHistory.push(currCell);

        if (currCell === exit) {
          terminationReason = 'solved';
          break;
        }
      }

      const solved = currCell === exit;
      if (solved) {
        terminationReason = 'solved';
      }

      // Collapse loop-erased simple trail from walkHistory so the final corridor ribbon is clean,
      // while preserving exact physical stepsTaken & backtrackCount in metrics and SolveEvent stream!
      const finalPath = solved ? collapseLoopErasedPath(walkHistory) : [];
      events.push({
        type: 'complete',
        solved,
        path: finalPath,
      });

      const solveTimeMs = performance.now() - t0;
      const optimalPathRatio = solved ? (stepsTaken === 0 ? 1 : shortestPathLength / stepsTaken) : 0;

      return {
        solverId: options.solverId,
        solverName: name,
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
        modelMeta: {
          ...recordedMetadata(metadata),
          stepLimitCap: stepCap,
          terminationReason,
        },
      };
    },
  };
}

/**
 * Extract the simple loop-erased path from a physical walk [start, ..., exit]
 * so the completed trail ribbon highlights the mouse's net route cleanly.
 */
function collapseLoopErasedPath(walk: readonly number[]): number[] {
  const stack: number[] = [];
  const indexInStack = new Map<number, number>();

  for (let i = 0; i < walk.length; i++) {
    const cell = walk[i];
    const existingPos = indexInStack.get(cell);
    if (existingPos !== undefined) {
      while (stack.length - 1 > existingPos) {
        const popped = stack.pop()!;
        indexInStack.delete(popped);
      }
    } else {
      indexInStack.set(cell, stack.length);
      stack.push(cell);
    }
  }

  return stack;
}

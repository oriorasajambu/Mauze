import type { DirectionBit } from './maze';

/**
 * Stream of events emitted by maze generators for both instant carving and animated playback.
 */
export type CarveEvent =
  | {
      type: 'visit';
      cell: number;
    }
  | {
      type: 'carve';
      from: number;
      to: number;
      dir: DirectionBit;
    }
  | {
      type: 'backtrack';
      from: number;
      to: number;
    }
  | {
      type: 'complete';
      carvedEdges: number;
    };

/** What a mouse that searches first is doing: exploring, walking back to the start, or running the route it found */
export type MoveLeg = 'explore' | 'return' | 'run';

/** What such a mouse chose from, on the first step towards the opening it picked */
export interface MoveChoice {
  /** How many openings were worth trying */
  openings: number;
  /** The model's score for the one it picked, the lowest of all. Missing without a model, or with a single opening. */
  score?: number;
}

/**
 * Stream of events emitted by classical and AI solvers for deterministic playback and JSON export.
 */
export type SolveEvent =
  | {
      type: 'explore';
      cell: number;
      parent: number;
      /** True when switching branches instead of stepping directly from the previously expanded cell */
      branched: boolean;
      /** Frontier cells added to the open set during this step */
      frontierAdded: number[];
      /** Optional per-step action logits [N, E, S, W] for v2/v3 .safetensors AI models */
      logits?: [number, number, number, number];
    }
  | {
      type: 'move';
      from: number;
      to: number;
      /** True when retreating onto a previously visited cell */
      backtrack: boolean;
      /** The model's action logits [N, E, S, W]. Missing where the map left a single way, so the model was not asked. */
      logits?: [number, number, number, number];
      /** Only from a mouse that searches first and then runs */
      leg?: MoveLeg;
      /**
       * Only from a mouse that sees ahead. True where it stops on its way into `to`, because it has not seen all the
       * walls of that cell yet.
       */
      looks?: boolean;
      choice?: MoveChoice;
    }
  | {
      type: 'backtrack';
      from: number;
      to: number;
    }
  | {
      type: 'complete';
      solved: boolean;
      path: number[];
    };

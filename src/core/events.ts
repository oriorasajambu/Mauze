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
 * What a mouse that questions its route thinks when it has come into a cell. Only a kind and numbers, for the app to put
 * into words. It thinks of a question only when it then goes and checks. All lengths are in steps.
 */
export type Thought =
  | { kind: 'look-for-exit' }
  /** It has seen all the walls of the exit, and knows a first path to it. */
  | { kind: 'first-path'; steps: number; waysIn: number }
  /** It goes back from the exit, through this many other ways in. */
  | { kind: 'try-backward'; ways: number }
  /** Another way in has met what it knew from the start. `first` and `best` are as they were before that. */
  | { kind: 'other-path'; steps: number; first: number; best: number }
  /** No other way in is left to follow, but one of them never led to the start. */
  | { kind: 'dead-end' }
  /** It is back at the start, for the side ways of its first path. */
  | { kind: 'try-first-again' }
  /** The exit has a single way in, so it looks for shortcuts from there. */
  | { kind: 'try-shortcuts' }
  /** Nothing can be shorter any more, but a path with fewer turns could be quicker. */
  | { kind: 'try-quicker' }
  /** One of its paths got shorter. `best` is the length of the shortest of the others, if it has any. */
  | { kind: 'shortcut'; from: number; to: number; best?: number }
  /** Nothing is left to check. `steps` is the length of the quickest path, which can be longer than the shortest. */
  | { kind: 'proven'; steps: number; shortest: number }
  | { kind: 'run'; steps: number };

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
      /** Only from a mouse that questions its route: what it thinks on the start */
      thoughts?: Thought[];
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
      /** Only from a mouse that questions its route: what it thinks once it is in `to` */
      thoughts?: Thought[];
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

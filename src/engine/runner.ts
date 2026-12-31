import { type CornerStyle, type DriveTimes, type TimedRun, cornerStyleOf, timeRun } from '../core/driving';
import type { CarveEvent, MoveChoice, MoveLeg, SolveEvent, Thought } from '../core/events';
import {
  ALL_WALLS,
  DIRECTIONS,
  type DirectionBit,
  E,
  type MazeGrid,
  carveBetween,
  cloneMazeGrid,
  createMazeGrid,
  directionBetween,
  getAccessibleNeighbors,
  reconstructPath,
} from '../core/maze';
import { markView, markViewAhead, seesAhead, viewSizeOf } from '../core/sight';
import type { SolverMetrics, SolverRunOutput } from '../core/solvers/registry';

export type RunnerPhase = 'carving' | 'ready' | 'solving' | 'finished';

export interface SpeedOption {
  readonly index: number;
  readonly label: string;
  readonly eventsPerSecond: number;
  readonly isInstant: boolean;
}

export const SPEED_OPTIONS: readonly SpeedOption[] = [
  { index: 0, label: '1x', eventsPerSecond: 12, isInstant: false },
  { index: 1, label: '2x', eventsPerSecond: 25, isInstant: false },
  { index: 2, label: '5x', eventsPerSecond: 60, isInstant: false },
  { index: 3, label: '10x', eventsPerSecond: 150, isInstant: false },
  { index: 4, label: '25x', eventsPerSecond: 400, isInstant: false },
  { index: 5, label: '50x', eventsPerSecond: 950, isInstant: false },
  { index: 6, label: '100x', eventsPerSecond: 2600, isInstant: false },
  { index: 7, label: 'Instant', eventsPerSecond: Number.POSITIVE_INFINITY, isInstant: true },
] as const;

export const DEFAULT_SPEED_INDEX = 2; // 5x (60 steps/sec)
/** The only speed at which the view follows a mouse: 1x */
export const FOLLOW_SPEED_INDEX = 0;

/** Stepping back plays at most this many steps again, or the run up to there once for every so many steps. */
const CHECKPOINT_DISTANCE = 500;

export interface MouseTrackState {
  readonly slot: 'A' | 'B';
  readonly solverId: string;
  readonly solverName: string;
  readonly events: SolveEvent[];
  cursor: number;
  currentCell: number;
  prevCell: number;
  facing: DirectionBit;
  explored: Uint8Array;
  frontier: Uint8Array;
  /** Cells across the square the mouse sees around itself */
  readonly viewSize: number;
  /** Whether it also sees along straights and diagonals while it explores */
  readonly seesAhead: boolean;
  readonly corners: CornerStyle;
  /** For every cell, the bits of the sides the mouse has seen so far. 0 for a cell it has not seen at all. Only for drawing: a solver never gets it. */
  readonly seen: Uint8Array;
  parents: Int32Array;
  /** What a mouse that searches first is doing now. Null for every other mouse. */
  leg: MoveLeg | null;
  /** What it chose from on its way to the opening it is walking to */
  lastChoice: MoveChoice | null;
  /**
   * What a mouse that questions its route has thought so far, one list for each place where it thought something. A new
   * run and a restart begin a new array.
   */
  thoughts: Thought[][];
  /** The way from Start to the mouse. On the fast run it holds only that run, not the search before it. */
  activeTrail: number[];
  lastLogits: [number, number, number, number] | null;
  /** The last move was the only one the AI mouse's map allowed, so there are no logits for it */
  onlyWayLeft: boolean;
  modelMeta?: Record<string, unknown>;
  completed: boolean;
  solved: boolean;
  finalMetrics: SolverMetrics;
  liveMetrics: SolverMetrics;
  /** What the walk would take in a real maze */
  readonly timedRun: TimedRun;
  liveTimes: DriveTimes;
}

export interface RunnerSessionInput {
  finalMaze: MazeGrid;
  carveEvents: CarveEvent[];
  startIndex: number;
  exitIndex: number;
  shortestPathLength: number;
  distancesFromStart: Int32Array;
  solverA: SolverRunOutput;
  solverB: SolverRunOutput | null;
}

export interface RunnerSnapshot {
  phase: RunnerPhase;
  isPlaying: boolean;
  speedIndex: number;
  speed: SpeedOption;
  workingMaze: MazeGrid;
  startIndex: number;
  exitIndex: number;
  shortestPathLength: number;
  carveCursor: number;
  carveTotal: number;
  carveHeadCell: number;
  trackA: MouseTrackState;
  trackB: MouseTrackState | null;
  solveProgress: number;
  solveStepCurrent: number;
  solveStepTotal: number;
  /** When the last step was due, in the time that frames are given */
  steppedAtMs: number;
}

export interface RunnerCallbacks {
  /** Full maze wall grid changed (e.g. new maze, instant carve, or carve reset) */
  onMazeReset?: (maze: MazeGrid) => void;
  /** Incremental batch of carved cell pairs [fromIndex, toIndex] applied this frame */
  onMazeCarveBatch?: (maze: MazeGrid, carvedPairs: Array<[number, number]>) => void;
  /** Emitted whenever playback state, mouse positions, or live metrics update */
  onUpdate?: (snapshot: RunnerSnapshot) => void;
}

/** The times before the first step. A mouse that never walks a search has none to count. */
function createLiveTimes({ search }: DriveTimes): DriveTimes {
  return { search: search === null ? null : 0, run: null };
}

/** Both mice as they were at one step of the run */
interface Checkpoint {
  step: number;
  trackA: MouseTrackState;
  trackB: MouseTrackState | null;
}

/** A copy that stays as it is when the mouse goes on. */
function copyTrack(track: MouseTrackState): MouseTrackState {
  const { liveMetrics } = track;
  return {
    ...track,
    explored: track.explored.slice(),
    frontier: track.frontier.slice(),
    seen: track.seen.slice(),
    parents: track.parents.slice(),
    thoughts: track.thoughts.slice(),
    activeTrail: track.activeTrail.slice(),
    liveMetrics: { ...liveMetrics, ...(liveMetrics.legSteps ? { legSteps: { ...liveMetrics.legSteps } } : {}) },
    liveTimes: { ...track.liveTimes },
  };
}

/** Step +1 carves on until one of these, and Step −1 goes back to the one before. */
function endsCarveStep({ type }: CarveEvent): boolean {
  return type === 'carve' || type === 'backtrack' || type === 'complete';
}

export class Runner {
  private session!: RunnerSessionInput;
  private workingMaze!: MazeGrid;
  private phase: RunnerPhase = 'ready';
  private isPlaying = false;
  private speedIndex = DEFAULT_SPEED_INDEX;

  private carveCursor = 0;
  private carveHeadCell = -1;

  private trackA!: MouseTrackState;
  private trackB: MouseTrackState | null = null;
  /** Where the last step back started from, close behind it */
  private checkpoint: Checkpoint | null = null;

  private accumulator = 0;
  private rafId: number | null = null;
  private lastFrameTime = 0;
  private steppedAtMs = 0;

  private readonly callbacks: RunnerCallbacks;

  constructor(callbacks: RunnerCallbacks = {}) {
    this.callbacks = callbacks;
  }

  loadSession(
    session: RunnerSessionInput,
    options: { animateCarve?: boolean; autoSolve?: boolean } = {},
  ): void {
    this.stopLoop();
    this.session = session;
    this.accumulator = 0;
    this.createTracks();

    const animateCarve = Boolean(options.animateCarve) && session.carveEvents.length > 0;
    const isInstant = SPEED_OPTIONS[this.speedIndex].isInstant;

    if (animateCarve && !isInstant) {
      this.closeAllWalls();
      this.phase = 'carving';
      this.callbacks.onMazeReset?.(this.workingMaze);
      this.isPlaying = true;
      this.startLoop();
      this.emitUpdate();
      return;
    }

    // Instant maze walls
    this.workingMaze = cloneMazeGrid(session.finalMaze);
    this.carveCursor = session.carveEvents.length;
    this.carveHeadCell = -1;
    this.phase = 'ready';
    this.isPlaying = false;
    this.callbacks.onMazeReset?.(this.workingMaze);

    if (options.autoSolve) {
      this.releaseMice(true);
    } else {
      this.emitUpdate();
    }
  }

  /**
   * Swap solver outputs on the existing maze without regenerating walls.
   */
  updateSolvers(
    solverA: SolverRunOutput,
    solverB: SolverRunOutput | null,
    autoPlay = false,
  ): void {
    this.session = {
      ...this.session,
      solverA,
      solverB,
    };
    this.createTracks();

    // Carving goes on, because the mice only start after it.
    if (this.phase !== 'carving') {
      this.stopLoop();
      this.accumulator = 0;
      this.phase = 'ready';
      this.isPlaying = false;
    }

    if (autoPlay) {
      this.releaseMice(true);
    } else {
      this.emitUpdate();
    }
  }

  /**
   * Reset mice to Start and start solving (or complete immediately if speed is Instant).
   */
  releaseMice(autoPlay = true): void {
    this.stopLoop();
    this.accumulator = 0;

    if (this.phase === 'carving') {
      this.workingMaze = cloneMazeGrid(this.session.finalMaze);
      this.carveCursor = this.session.carveEvents.length;
      this.carveHeadCell = -1;
      this.callbacks.onMazeReset?.(this.workingMaze);
    }

    this.resetSolverTracks();

    if (!autoPlay) {
      this.phase = 'ready';
      this.isPlaying = false;
      this.emitUpdate();
      return;
    }

    this.phase = 'solving';
    if (SPEED_OPTIONS[this.speedIndex].isInstant) {
      this.advanceSolvers(Number.MAX_SAFE_INTEGER);
      this.phase = 'finished';
      this.isPlaying = false;
      this.emitUpdate();
      return;
    }

    this.isPlaying = true;
    this.startLoop();
    this.emitUpdate();
  }

  play(): void {
    if (this.isPlaying) return;

    if (this.phase === 'finished') {
      this.resetSolverTracks();
      this.phase = 'solving';
    } else if (this.phase === 'ready') {
      this.phase = 'solving';
    }

    if (SPEED_OPTIONS[this.speedIndex].isInstant) {
      this.skipToEnd();
      return;
    }

    this.accumulator = 0;
    this.isPlaying = true;
    this.startLoop();
    this.emitUpdate();
  }

  pause(): void {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    this.stopLoop();
    this.emitUpdate();
  }

  togglePlayPause(): void {
    if (this.isPlaying) {
      this.pause();
    } else {
      this.play();
    }
  }

  /**
   * Advance exactly 1 step while paused (ideal for inspecting imported debug runs).
   */
  stepForward(): void {
    this.stopLoop();
    this.isPlaying = false;
    this.accumulator = 0;

    if (this.phase === 'carving') {
      this.stepCarveOnce();
      this.emitUpdate();
      return;
    }

    if (this.phase === 'finished') {
      return;
    }

    if (this.phase === 'ready') {
      this.phase = 'solving';
    }

    this.advanceSolvers(1);
    this.steppedAtMs = performance.now();
    if (this.areAllTracksComplete()) {
      this.phase = 'finished';
    }
    this.emitUpdate();
  }

  /**
   * Go back exactly 1 step and pause there. Everything is then as it was when the run first got to that step. While the
   * maze is being carved, this closes the wall that was opened last.
   */
  stepBackward(): void {
    if (this.phase === 'ready') return;
    this.stopLoop();
    this.isPlaying = false;
    this.accumulator = 0;

    if (this.phase === 'carving') {
      this.stepCarveBack();
    } else {
      this.goBackTo(Math.max(0, this.getSolveStep() - 1));
      this.steppedAtMs = performance.now();
    }
    this.emitUpdate();
  }

  /**
   * Restart current phase back to step 0 (paused so user can Play or Step Forward).
   */
  restart(): void {
    this.stopLoop();
    this.isPlaying = false;
    this.accumulator = 0;

    if (this.phase === 'carving') {
      this.closeAllWalls();
      this.callbacks.onMazeReset?.(this.workingMaze);
      this.emitUpdate();
      return;
    }

    this.resetSolverTracks();
    this.phase = 'ready';
    this.emitUpdate();
  }

  /**
   * Jump straight to the end of the active phase.
   */
  skipToEnd(): void {
    this.stopLoop();
    this.isPlaying = false;
    this.accumulator = 0;

    if (this.phase === 'carving') {
      this.workingMaze = cloneMazeGrid(this.session.finalMaze);
      this.carveCursor = this.session.carveEvents.length;
      this.carveHeadCell = -1;
      this.phase = 'ready';
      this.callbacks.onMazeReset?.(this.workingMaze);
      this.emitUpdate();
      return;
    }

    this.phase = 'solving';
    this.advanceSolvers(Number.MAX_SAFE_INTEGER);
    this.phase = 'finished';
    this.emitUpdate();
  }

  setSpeedIndex(index: number): void {
    const clamped = Math.max(0, Math.min(SPEED_OPTIONS.length - 1, Math.round(index)));
    this.speedIndex = clamped;
    this.accumulator = 0;

    if (SPEED_OPTIONS[clamped].isInstant && this.isPlaying) {
      this.skipToEnd();
      return;
    }

    this.emitUpdate();
  }

  getSpeedIndex(): number {
    return this.speedIndex;
  }

  getSnapshot(): RunnerSnapshot {
    const totalA = this.trackA.events.length;
    const totalB = this.trackB ? this.trackB.events.length : 0;
    const solveStepTotal = Math.max(totalA, totalB);
    const solveStepCurrent = this.getSolveStep();
    const solveProgress = solveStepTotal > 0 ? Math.min(1, solveStepCurrent / solveStepTotal) : 0;

    return {
      phase: this.phase,
      isPlaying: this.isPlaying,
      speedIndex: this.speedIndex,
      speed: SPEED_OPTIONS[this.speedIndex],
      workingMaze: this.workingMaze,
      startIndex: this.session.startIndex,
      exitIndex: this.session.exitIndex,
      shortestPathLength: this.session.shortestPathLength,
      carveCursor: this.carveCursor,
      carveTotal: this.session.carveEvents.length,
      carveHeadCell: this.carveHeadCell,
      trackA: this.trackA,
      trackB: this.trackB,
      solveProgress,
      solveStepCurrent,
      solveStepTotal,
      steppedAtMs: this.steppedAtMs,
    };
  }

  destroy(): void {
    this.stopLoop();
  }

  /** Mice for the runs of this session, waiting at Start */
  private createTracks(): void {
    const { solverA, solverB } = this.session;
    this.trackA = this.createTrack('A', solverA);
    this.trackB = solverB ? this.createTrack('B', solverB) : null;
    this.checkpoint = null;
  }

  private createTrack(slot: 'A' | 'B', output: SolverRunOutput): MouseTrackState {
    const timedRun = timeRun(output);
    const total = this.session.finalMaze.width * this.session.finalMaze.height;
    const parents = new Int32Array(total);
    parents.fill(-1);

    const track: MouseTrackState = {
      slot,
      solverId: output.solverId,
      solverName: output.solverName,
      events: output.events,
      cursor: 0,
      currentCell: this.session.startIndex,
      prevCell: this.session.startIndex,
      facing: E,
      explored: new Uint8Array(total),
      frontier: new Uint8Array(total),
      viewSize: viewSizeOf(output),
      seesAhead: seesAhead(output),
      corners: cornerStyleOf(output),
      seen: new Uint8Array(total),
      parents,
      leg: output.metrics.legSteps ? 'explore' : null,
      lastChoice: null,
      thoughts: [],
      activeTrail: [this.session.startIndex],
      lastLogits: null,
      onlyWayLeft: false,
      modelMeta: output.modelMeta,
      completed: false,
      solved: false,
      finalMetrics: { ...output.metrics },
      liveMetrics: this.createLiveMetrics(output.metrics),
      timedRun,
      liveTimes: createLiveTimes(timedRun),
    };
    this.lookAround(track);
    return track;
  }

  /** What the stats show before the first step */
  private createLiveMetrics({ solveTimeMs, legSteps }: SolverMetrics): SolverMetrics {
    return {
      solved: false,
      stepsTaken: 0,
      cellsExplored: 0,
      backtrackCount: 0,
      shortestPathLength: this.session.shortestPathLength,
      optimalPathRatio: 1,
      solveTimeMs,
      ...(legSteps ? { legSteps: { explore: 0, return: 0, run: 0 } } : {}),
    };
  }

  private showFinalScores(track: MouseTrackState): void {
    track.liveMetrics = { ...track.finalMetrics };
    track.liveTimes = { search: track.timedRun.search, run: track.timedRun.run };
  }

  /** Mark what the mouse sees from where it is now. */
  private lookAround({ seen, cursor, currentCell, viewSize, seesAhead, leg, facing }: MouseTrackState): void {
    if (seesAhead) {
      const isExploring = leg === 'explore' && cursor > 1; // The first event only puts it on the start.
      markViewAhead(seen, this.session.finalMaze, {
        cell: currentCell,
        side: isExploring ? DIRECTIONS.indexOf(facing) : null,
      });
    } else {
      markView(seen, this.session.finalMaze, currentCell, viewSize);
    }
  }

  private resetTrackInPlace(track: MouseTrackState): void {
    track.cursor = 0;
    track.currentCell = this.session.startIndex;
    track.prevCell = this.session.startIndex;
    track.facing = E;
    track.explored.fill(0);
    track.frontier.fill(0);
    track.parents.fill(-1);
    track.leg = track.finalMetrics.legSteps ? 'explore' : null;
    track.lastChoice = null;
    track.thoughts = [];
    track.activeTrail = [this.session.startIndex];
    track.lastLogits = null;
    track.onlyWayLeft = false;
    track.completed = false;
    track.solved = false;
    track.liveMetrics = this.createLiveMetrics(track.finalMetrics);
    track.liveTimes = createLiveTimes(track.timedRun);
    track.seen.fill(0);
    this.lookAround(track);
  }

  private resetSolverTracks(): void {
    this.resetTrackInPlace(this.trackA);
    if (this.trackB) {
      this.resetTrackInPlace(this.trackB);
    }
  }

  /** Both mice take their steps together, and the one with the shorter run waits at its end. */
  private getSolveStep(): number {
    return Math.max(this.trackA.cursor, this.trackB?.cursor ?? 0);
  }

  /**
   * Put both mice where they were at an earlier step. A step can't be undone, so this plays the run again: from a
   * checkpoint, because the last steps of a long run would otherwise all take as long as the whole run.
   */
  private goBackTo(step: number): void {
    const distance = step - (this.checkpoint?.step ?? Infinity);
    if (distance < 0 || distance > CHECKPOINT_DISTANCE) this.checkpoint = this.createCheckpoint(step);
    const { step: from, trackA, trackB } = this.checkpoint!;

    this.trackA = copyTrack(trackA);
    this.trackB = trackB && copyTrack(trackB);
    if (step > from) this.advanceSolvers(step - from);
    this.phase = step === 0 ? 'ready' : 'solving';
  }

  /** As far before `step` as a checkpoint may be, so that it also serves the steps back that follow. */
  private createCheckpoint(step: number): Checkpoint {
    const from = Math.max(0, step - CHECKPOINT_DISTANCE);
    this.resetSolverTracks();
    if (from > 0) this.advanceSolvers(from);
    return { step: from, trackA: copyTrack(this.trackA), trackB: this.trackB && copyTrack(this.trackB) };
  }

  private startLoop(): void {
    if (this.rafId !== null) return;
    this.lastFrameTime = performance.now();
    const tick = (now: number) => {
      if (!this.isPlaying) {
        this.rafId = null;
        return;
      }

      const dtSeconds = Math.min(0.1, Math.max(0, (now - this.lastFrameTime) / 1000));
      this.lastFrameTime = now;

      const speed = SPEED_OPTIONS[this.speedIndex];
      if (speed.isInstant) {
        this.skipToEnd();
        return;
      }

      // Scale carving slightly faster than solving on huge grids so animated carving stays snappy
      const rateMultiplier = this.phase === 'carving' ? 2.2 : 1.0;
      this.accumulator += dtSeconds * speed.eventsPerSecond * rateMultiplier;
      const steps = Math.floor(this.accumulator);

      if (steps > 0) {
        this.accumulator -= steps;
        if (this.phase === 'carving') {
          this.advanceCarve(steps);
        } else if (this.phase === 'solving') {
          this.advanceSolvers(steps);
          this.steppedAtMs = now - (this.accumulator / speed.eventsPerSecond) * 1000;
          if (this.areAllTracksComplete()) {
            this.phase = 'finished';
            this.isPlaying = false;
            this.rafId = null;
            this.emitUpdate();
            return;
          }
        }
        this.emitUpdate();
      }

      if (this.isPlaying) {
        this.rafId = requestAnimationFrame(tick);
      } else {
        this.rafId = null;
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  /** The maze before anything is carved */
  private closeAllWalls(): void {
    const { width, height } = this.session.finalMaze;
    this.workingMaze = createMazeGrid(width, height, ALL_WALLS);
    this.carveCursor = 0;
    this.carveHeadCell = -1;
  }

  /** Play the next carve event, and add the two cells to `carvedPairs` if it opens the wall between them. */
  private playCarveEvent(carvedPairs: Array<[number, number]>): CarveEvent {
    const ev = this.session.carveEvents[this.carveCursor++];
    if (ev.type === 'visit') {
      this.carveHeadCell = ev.cell;
    } else if (ev.type === 'complete') {
      this.carveHeadCell = -1;
    } else {
      this.carveHeadCell = ev.to;
      if (ev.type === 'carve') {
        carveBetween(this.workingMaze, ev.from, ev.to);
        carvedPairs.push([ev.from, ev.to]);
      }
    }
    return ev;
  }

  private stepCarveBack(): void {
    const events = this.session.carveEvents;
    let target = Math.max(0, this.carveCursor - 1);
    while (target > 0 && !endsCarveStep(events[target - 1])) target--;

    this.closeAllWalls();
    while (this.carveCursor < target) this.playCarveEvent([]);
    this.callbacks.onMazeReset?.(this.workingMaze);
  }

  private stepCarveOnce(): void {
    const events = this.session.carveEvents;
    const carvedPairs: Array<[number, number]> = [];

    while (this.carveCursor < events.length) {
      if (endsCarveStep(this.playCarveEvent(carvedPairs))) break;
    }

    if (carvedPairs.length > 0) {
      this.callbacks.onMazeCarveBatch?.(this.workingMaze, carvedPairs);
    }
    if (this.carveCursor >= events.length) {
      this.carveHeadCell = -1;
      this.phase = 'ready';
    }
  }

  private advanceCarve(eventBudget: number): void {
    const events = this.session.carveEvents;
    const carvedPairs: Array<[number, number]> = [];
    let processed = 0;

    while (this.carveCursor < events.length && processed < eventBudget) {
      this.playCarveEvent(carvedPairs);
      processed++;
    }

    if (carvedPairs.length > 0) {
      this.callbacks.onMazeCarveBatch?.(this.workingMaze, carvedPairs);
    }

    if (this.carveCursor >= events.length) {
      this.carveHeadCell = -1;
      this.phase = 'ready';
      this.isPlaying = false;
    }
  }

  private advanceSolvers(stepBudget: number): void {
    this.advanceSingleTrack(this.trackA, stepBudget);
    if (this.trackB) {
      this.advanceSingleTrack(this.trackB, stepBudget);
    }
  }

  private advanceSingleTrack(track: MouseTrackState, stepBudget: number): void {
    if (track.completed) return;

    const { events } = track;
    const width = this.session.finalMaze.width;
    let count = 0;

    while (track.cursor < events.length && count < stepBudget) {
      const ev = events[track.cursor++];
      count++;

      switch (ev.type) {
        case 'explore': {
          const isNew = track.explored[ev.cell] === 0;
          track.explored[ev.cell] = 1;
          track.frontier[ev.cell] = 0;
          if (ev.parent >= 0) {
            track.parents[ev.cell] = ev.parent;
          }
          for (let i = 0; i < ev.frontierAdded.length; i++) {
            const f = ev.frontierAdded[i];
            if (track.explored[f] === 0) {
              track.frontier[f] = 1;
            }
          }

          if (isNew) {
            track.liveMetrics.cellsExplored++;
          }

          if (ev.parent >= 0) {
            if (ev.branched) {
              track.liveMetrics.backtrackCount++;
              track.liveMetrics.stepsTaken += 2;
            } else {
              track.liveMetrics.stepsTaken += 1;
            }
            const dir = directionBetween(width, ev.parent, ev.cell);
            if (dir !== null) {
              track.facing = dir;
            }
          }

          if (ev.logits) {
            track.lastLogits = ev.logits;
          }
          if (ev.thoughts) track.thoughts.push(ev.thoughts);

          track.prevCell = track.currentCell;
          track.currentCell = ev.cell;
          break;
        }

        case 'move': {
          const alreadyVisited = track.explored[ev.to] === 1;
          if (track.explored[ev.from] === 0) {
            track.explored[ev.from] = 1;
            track.frontier[ev.from] = 0;
            track.liveMetrics.cellsExplored++;
          }
          track.explored[ev.to] = 1;
          track.frontier[ev.to] = 0;
          track.liveMetrics.stepsTaken++;

          // Highlight sensed open unvisited neighbors as local AI frontier
          const sensed = getAccessibleNeighbors(this.session.finalMaze, ev.to);
          for (let i = 0; i < sensed.length; i++) {
            const nb = sensed[i];
            if (track.explored[nb] === 0) {
              track.frontier[nb] = 1;
            }
          }

          if (ev.backtrack || alreadyVisited) {
            track.liveMetrics.backtrackCount++;
          } else {
            track.liveMetrics.cellsExplored++;
            if (track.parents[ev.to] === -1 && ev.to !== this.session.startIndex) {
              track.parents[ev.to] = ev.from;
            }
          }

          track.lastLogits = ev.logits ?? null;
          track.onlyWayLeft = !ev.logits && !ev.leg;
          if (ev.thoughts) track.thoughts.push(ev.thoughts);

          if (ev.leg) {
            if (ev.leg === 'run') {
              if (track.leg !== 'run') track.activeTrail = [ev.from];
              track.activeTrail.push(ev.to);
            }
            track.leg = ev.leg;
            if (ev.choice) track.lastChoice = ev.choice;
            else if (ev.leg !== 'explore') track.lastChoice = null;
            if (track.liveMetrics.legSteps) track.liveMetrics.legSteps[ev.leg]++;
          }
          const part = ev.leg === 'run' ? 'run' : 'search';
          track.liveTimes[part] = (track.liveTimes[part] ?? 0) + track.timedRun.eventSeconds[track.cursor - 1];

          const dir = directionBetween(width, ev.from, ev.to);
          if (dir !== null) {
            track.facing = dir;
          }
          track.prevCell = ev.from;
          track.currentCell = ev.to;
          break;
        }

        case 'backtrack': {
          track.liveMetrics.backtrackCount++;
          track.liveMetrics.stepsTaken++;
          const dir = directionBetween(width, ev.from, ev.to);
          if (dir !== null) {
            track.facing = dir;
          }
          track.prevCell = ev.from;
          track.currentCell = ev.to;
          break;
        }

        case 'complete': {
          track.completed = true;
          track.solved = ev.solved;
          if (ev.path.length > 0) {
            track.activeTrail = ev.path;
            track.currentCell = ev.path[ev.path.length - 1];
            if (ev.path.length >= 2) {
              const dir = directionBetween(width, ev.path[ev.path.length - 2], ev.path[ev.path.length - 1]);
              if (dir !== null) track.facing = dir;
            }
          } else {
            const partial = reconstructPath(track.parents, this.session.startIndex, track.currentCell);
            track.activeTrail = partial.length > 0 ? partial : [track.currentCell];
          }
          // Synchronize final exact metrics on completion
          this.showFinalScores(track);
          break;
        }
      }
      this.lookAround(track);
    }

    if (!track.completed) {
      if (track.cursor >= events.length) {
        track.completed = true;
        this.showFinalScores(track);
      } else {
        if (track.leg !== 'run') {
          track.activeTrail = reconstructPath(track.parents, this.session.startIndex, track.currentCell);
          if (track.activeTrail.length === 0) {
            track.activeTrail = [track.currentCell];
          }
        }
        const steps = track.liveMetrics.stepsTaken;
        const distAtCurr = this.session.distancesFromStart[track.currentCell];
        track.liveMetrics.optimalPathRatio =
          steps <= 0 ? 1 : distAtCurr >= 0 ? Math.min(1, distAtCurr / steps) : 0;
      }
    }
  }

  private areAllTracksComplete(): boolean {
    if (!this.trackA.completed) return false;
    if (this.trackB && !this.trackB.completed) return false;
    return true;
  }

  private emitUpdate(): void {
    this.callbacks.onUpdate?.(this.getSnapshot());
  }
}

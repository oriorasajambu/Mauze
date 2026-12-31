import './style.css';

import { SAMPLE_MODEL_FILENAME, buildSampleSafetensorsBytes } from './core/ai/sampleModel';
import type { CarveEvent } from './core/events';
import { type GenerationOutput, generatorRegistry } from './core/generators/registry';
import {
  MAZE_SIZE_PRESETS,
  type MazeGrid,
  type MazeSizeKey,
  computeBfsDistances,
  pickFarthestDeadEndExit,
  pickRandomStart,
  toIndex,
} from './core/maze';
import { type Rng, createRng, generateRandomSeed } from './core/rng';
import { type RouteCount, addRoutes, findRoutes, withOpenings } from './core/routes';
import { isLazySolver } from './core/solvers/builtInSolver';
import { createModelSolver } from './core/solvers/modelSolver';
import {
  DEFAULT_SOLVER_A_ID,
  DEFAULT_SOLVER_B_ID,
  type MazeSolverPlugin,
  NONE_SOLVER_ID,
  type SolverRunInput,
  type SolverRunOutput,
  solverRegistry,
} from './core/solvers/registry';
import { BackgroundSolver } from './engine/backgroundSolver';
import { Camera } from './engine/camera';
import { CameraFollower } from './engine/cameraFollower';
import { DEFAULT_SPEED_INDEX, FOLLOW_SPEED_INDEX, type MouseTrackState, Runner, type RunnerSnapshot } from './engine/runner';
import { createSolveJob } from './engine/solveJob';
import { MazeLayer } from './render/mazeLayer';
import { MouseGlide, type MousePoses, poseOf } from './render/mousePose';
import { type OverlayHoverCell, OverlayLayer } from './render/overlayLayer';
import { Coachmarks, isBareUrlHash, prefersReducedMotion } from './ui/coachmarks';
import { Controls } from './ui/controls';
import {
  createDebugRunExport,
  downloadDebugRunJson,
  inferSizePreset,
  readDebugRunFile,
} from './ui/exportRun';
import {
  type UrlSandboxState,
  buildShareableUrl,
  readUrlState,
  subscribeHashChange,
  writeUrlState,
} from './ui/urlState';

interface ActiveMazeContext {
  seed: string;
  sizePreset: MazeSizeKey | 'custom';
  generatorId: string;
  generatorName: string;
  finalMaze: MazeGrid;
  carveEvents: CarveEvent[];
  startIndex: number;
  exitIndex: number;
  shortestPathLength: number;
  /** The length of every route from start to exit, fastest first */
  routeLengths: number[];
  distancesFromStart: Int32Array;
  solverA: SolverRunOutput;
  solverB: SolverRunOutput | null;
  isImported: boolean;
}

/** An AI mouse whose run is not there yet */
interface WaitingMouse {
  slot: 'solverA' | 'solverB';
  plugin: MazeSolverPlugin;
  input: SolverRunInput;
}

/** Most mazes are solved sooner than this. Saying so each time would only make the panel flicker. */
const SOLVING_NOTICE_DELAY_MS = 150;

const joinNames = (plugins: readonly MazeSolverPlugin[]) => plugins.map(({ name }) => name).join(' and ');

function slugifyModelId(filename: string, index: number): string {
  const stem = filename
    .replace(/\.safetensors$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  return `byo-${stem || 'model'}-${index}`;
}

/** Where the mice start and where they must get to, and the ways between. Opens walls in `maze` for more than one. */
function placeRoutes({ maze, events }: GenerationOutput, count: RouteCount, rootRng: Rng) {
  const placementRng = rootRng.fork('placement');
  const start = pickRandomStart(maze, placementRng);
  if (count === 1) {
    const { exitIndex, shortestPathLength } = pickFarthestDeadEndExit(maze, start, placementRng, 0.1);
    return { start, exit: exitIndex, routeLengths: [shortestPathLength], carveEvents: events };
  }
  const { opened, ...routes } = addRoutes(maze, start, count, rootRng.fork('routes'));
  return { ...routes, carveEvents: withOpenings(events, maze.width, opened) };
}

/** Stands in for the run of an AI mouse until it is there: the mouse waits at Start. */
function createWaitingRun(plugin: MazeSolverPlugin, shortestPathLength: number): SolverRunOutput {
  return {
    solverId: plugin.id,
    solverName: plugin.name,
    events: [],
    finalPath: [],
    metrics: {
      solved: false,
      stepsTaken: 0,
      cellsExplored: 0,
      backtrackCount: 0,
      shortestPathLength,
      optimalPathRatio: 0,
      solveTimeMs: 0,
    },
  };
}

function bootstrap(): void {
  const appRoot = document.querySelector<HTMLElement>('#app');
  if (!appRoot) {
    throw new Error('Missing #app mount container.');
  }

  const arrivedWithBareHash = isBareUrlHash(window.location.hash);
  const initialUrlState = readUrlState();
  writeUrlState(initialUrlState);

  let currentUrlState: UrlSandboxState = { ...initialUrlState };
  let animateCarve = false;
  let isPovOn = false;
  let isFollowOn = false;
  /** The mouse that Mouse POV shows and Follow Mouse keeps in the view */
  let pickedSlot: MouseTrackState['slot'] = 'A';
  /** What the view is on now, or null while it follows no mouse */
  let followed: { maze: MazeGrid; slot: MouseTrackState['slot']; isJumping: boolean } | null = null;
  let activeContext!: ActiveMazeContext;
  let uploadedModelSeq = 0;
  /** Set while an AI mouse waits for its model or its run. Aborting it stops that work. */
  let pendingRuns: AbortController | null = null;
  let coachmarks: Coachmarks | null = null;
  let cancelPendingAutoStart = false;

  const backgroundSolver = new BackgroundSolver();
  const camera = new Camera();
  const follower = new CameraFollower(camera);
  const glides = { A: new MouseGlide(), B: new MouseGlide() };
  const mazeLayer = new MazeLayer();
  const overlayLayer = new OverlayLayer();

  let viewportWidth = 800;
  let viewportHeight = 600;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let mazeCanvasDirty = true;
  let hoverCell: OverlayHoverCell | null = null;

  function loadSafetensorsBytesIntoArena(bytes: ArrayBuffer | Uint8Array, filename: string): void {
    try {
      const solverId = slugifyModelId(filename, uploadedModelSeq + 1);
      const plugin = createModelSolver({ bytes, filename, options: { solverId } });
      uploadedModelSeq++;
      solverRegistry.register(plugin);

      // Pair the uploaded AI mouse (Mouse A) head-to-head against a classical solver (Mouse B)
      const nextSolverB =
        currentUrlState.solverB === NONE_SOLVER_ID ? DEFAULT_SOLVER_A_ID : currentUrlState.solverB;

      currentUrlState = {
        ...currentUrlState,
        solverA: solverId,
        solverB: nextSolverB,
      };
      writeUrlState(currentUrlState);

      controls.populateSolvers(
        solverRegistry.list(),
        currentUrlState.solverA,
        currentUrlState.solverB,
      );
      controls.showLoadedAiModel(plugin.metadata);
      recomputeSolvers(false);
      controls.showToast(`Loaded AI model "${filename}" — press Release Mice!`);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to parse or validate .safetensors model.';
      controls.showAiValidationError(message);
      controls.showToast('Model validation failed — see error details', 'error');
    }
  }

  const controls = new Controls(
    {
      container: appRoot,
      generators: generatorRegistry.list(),
      solvers: solverRegistry.list(),
      initialSeed: currentUrlState.seed,
      initialSize: currentUrlState.size,
      initialGen: currentUrlState.gen,
      initialSolverA: currentUrlState.solverA,
      initialSolverB: currentUrlState.solverB,
      initialSpeedIndex: DEFAULT_SPEED_INDEX,
      initialAnimateCarve: animateCarve,
    },
    {
      onSelectSize(size) {
        if (currentUrlState.size === size && !activeContext.isImported) return;
        currentUrlState = { ...currentUrlState, size };
        writeUrlState(currentUrlState);
        generateAndLoadMaze({ refitCamera: true, autoSolve: false });
      },

      onSelectGenerator(genId) {
        const resolved = generatorRegistry.resolveId(genId);
        currentUrlState = { ...currentUrlState, gen: resolved };
        writeUrlState(currentUrlState);
        generateAndLoadMaze({ refitCamera: false, autoSolve: false });
      },

      onSelectRoutes(routes) {
        if (currentUrlState.routes === routes && !activeContext.isImported) return;
        currentUrlState = { ...currentUrlState, routes };
        writeUrlState(currentUrlState);
        generateAndLoadMaze({ refitCamera: false, autoSolve: false });
      },

      onApplySeed(seed) {
        currentUrlState = { ...currentUrlState, seed };
        writeUrlState(currentUrlState);
        generateAndLoadMaze({ refitCamera: false, autoSolve: false });
        controls.showToast(`Generated maze for seed "${seed}"`);
      },

      onRandomizeMaze() {
        const nextSeed = generateRandomSeed();
        currentUrlState = { ...currentUrlState, seed: nextSeed };
        writeUrlState(currentUrlState);
        generateAndLoadMaze({ refitCamera: false, autoSolve: false });
      },

      onToggleAnimateCarve(enabled) {
        animateCarve = enabled;
      },

      onTogglePov(enabled) {
        isPovOn = enabled;
        showSnapshot(runner.getSnapshot());
      },

      onToggleFollow(enabled) {
        isFollowOn = enabled;
        if (enabled) {
          controls.setSpeedIndex(FOLLOW_SPEED_INDEX);
          runner.setSpeedIndex(FOLLOW_SPEED_INDEX);
        }
        showSnapshot(runner.getSnapshot());
      },

      onSelectMouse(slot) {
        pickedSlot = slot;
        showSnapshot(runner.getSnapshot());
      },

      onSelectSolverA(solverId) {
        const resolved = solverRegistry.resolveId(solverId, false);
        currentUrlState = { ...currentUrlState, solverA: resolved };
        writeUrlState(currentUrlState);
        recomputeSolvers(false);
      },

      onSelectSolverB(solverId) {
        const resolved = solverRegistry.resolveId(solverId, true);
        currentUrlState = { ...currentUrlState, solverB: resolved };
        writeUrlState(currentUrlState);
        recomputeSolvers(false);
      },

      async onUploadSafetensorsFile(file) {
        try {
          const buffer = await file.arrayBuffer();
          loadSafetensorsBytesIntoArena(buffer, file.name);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Unable to read .safetensors file.';
          controls.showAiValidationError(msg);
          controls.showToast('Failed to read .safetensors file', 'error');
        }
      },

      onLoadDemoSafetensors() {
        const bytes = buildSampleSafetensorsBytes();
        loadSafetensorsBytesIntoArena(bytes, SAMPLE_MODEL_FILENAME);
      },

      onDownloadDemoSafetensors() {
        const bytes = buildSampleSafetensorsBytes();
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy.buffer], { type: 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = SAMPLE_MODEL_FILENAME;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        controls.showToast(`Downloaded ${SAMPLE_MODEL_FILENAME}`);
      },

      // The HUD disables these buttons while a mouse waits for its run, but the keyboard shortcuts still fire.
      onReleaseMice() {
        if (!pendingRuns) runner.releaseMice(true);
      },

      onTogglePlayPause() {
        if (!pendingRuns) runner.togglePlayPause();
      },

      onStepForward() {
        if (!pendingRuns) runner.stepForward();
      },

      onStepBackward() {
        if (!pendingRuns) runner.stepBackward();
      },

      onRestart() {
        if (!pendingRuns) runner.restart();
      },

      onSkipToEnd() {
        if (!pendingRuns) runner.skipToEnd();
      },

      onSpeedChange(speedIndex) {
        runner.setSpeedIndex(speedIndex);
      },

      async onCopyShareUrl() {
        const url = buildShareableUrl(currentUrlState);
        try {
          await navigator.clipboard.writeText(url);
          controls.markLinkCopied();
          controls.showToast('Shareable URL hash copied to clipboard');
        } catch {
          window.prompt('Copy shareable Mauze URL:', url);
        }
      },

      onExportJson() {
        if (pendingRuns) return;
        const pluginA = solverRegistry.has(activeContext.solverA.solverId)
          ? solverRegistry.get(activeContext.solverA.solverId)
          : undefined;
        const pluginB =
          activeContext.solverB && solverRegistry.has(activeContext.solverB.solverId)
            ? solverRegistry.get(activeContext.solverB.solverId)
            : undefined;

        const bundle = createDebugRunExport({
          seed: activeContext.seed,
          sizePreset: activeContext.sizePreset,
          generatorId: activeContext.generatorId,
          generatorName: activeContext.generatorName,
          maze: activeContext.finalMaze,
          startIndex: activeContext.startIndex,
          exitIndex: activeContext.exitIndex,
          shortestPathLength: activeContext.shortestPathLength,
          routeLengths: activeContext.routeLengths,
          solverA: activeContext.solverA,
          solverAConfig: pluginA?.config,
          solverB: activeContext.solverB,
          solverBConfig: pluginB?.config,
        });

        downloadDebugRunJson(bundle);
        controls.showToast('Exported debug run (.json)');
      },

      async onImportJsonFile(file) {
        try {
          const imported = await readDebugRunFile(file);
          const preset = inferSizePreset(imported.maze.width, imported.maze.height);
          cancelPendingRuns(); // The recorded run replays without its model.

          activeContext = {
            seed: imported.raw.seed,
            sizePreset: preset,
            generatorId: imported.raw.generator.id,
            generatorName: imported.raw.generator.name,
            finalMaze: imported.maze,
            carveEvents: imported.carveEvents,
            startIndex: imported.startIndex,
            exitIndex: imported.exitIndex,
            shortestPathLength: imported.shortestPathLength,
            routeLengths: imported.routeLengths,
            distancesFromStart: imported.distancesFromStart,
            solverA: imported.solverA,
            solverB: imported.solverB,
            isImported: true,
          };

          overlayLayer.setRoutes(findRoutes(imported.maze, imported.startIndex, imported.exitIndex, imported.routeLengths));

          if (preset !== 'custom') {
            currentUrlState = {
              seed: imported.raw.seed,
              size: preset,
              gen: generatorRegistry.resolveId(imported.raw.generator.id),
              routes: imported.routeLengths.length as RouteCount,
              solverA: solverRegistry.resolveId(imported.solverA.solverId, false),
              solverB: imported.solverB
                ? solverRegistry.resolveId(imported.solverB.solverId, true)
                : NONE_SOLVER_ID,
            };
            writeUrlState(currentUrlState);
          }

          controls.syncControlsState({
            seed: activeContext.seed,
            size: activeContext.sizePreset,
            gen: activeContext.generatorId,
            routeLengths: activeContext.routeLengths,
            solverA: activeContext.solverA.solverId,
            solverB: activeContext.solverB ? activeContext.solverB.solverId : NONE_SOLVER_ID,
            isImported: true,
          });

          runner.loadSession(
            {
              finalMaze: activeContext.finalMaze,
              carveEvents: activeContext.carveEvents,
              startIndex: activeContext.startIndex,
              exitIndex: activeContext.exitIndex,
              shortestPathLength: activeContext.shortestPathLength,
              distancesFromStart: activeContext.distancesFromStart,
              solverA: activeContext.solverA,
              solverB: activeContext.solverB,
            },
            { animateCarve: false, autoSolve: false },
          );

          fitCameraToMaze();
          controls.updateHoverCell(null, activeContext.finalMaze.width, activeContext.finalMaze.height);
          controls.showToast(
            `Imported "${file.name}" — press Play or Step +1 to inspect`,
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Failed to parse JSON debug run.';
          controls.showToast(`Import Error: ${message}`, 'error');
        }
      },

      onResetCamera() {
        stopFollowing();
        camera.resetView();
      },

      onZoomStep(factor) {
        camera.zoomStep(factor);
      },

      onStartTour() {
        cancelPendingAutoStart = true;
        coachmarks?.start(0);
      },

      onModalOpen() {
        cancelPendingAutoStart = true;
        coachmarks?.close('skipped', { restoreFocus: false });
      },

      onFileDragStart() {
        cancelPendingAutoStart = true;
        coachmarks?.close('skipped', { restoreFocus: false });
      },
    },
  );

  coachmarks = new Coachmarks({
    root: controls.rootElement,
    restoreFocusTarget: controls.tourButton,
    isBlocked: () => pendingRuns !== null,
  });

  const mazeCtx = controls.mazeCanvas.getContext('2d');
  const overlayCtx = controls.overlayCanvas.getContext('2d');
  if (!mazeCtx || !overlayCtx) {
    throw new Error('Canvas 2D context is not supported in this browser.');
  }

  const runner = new Runner({
    onMazeReset(maze) {
      mazeLayer.renderFull(maze);
      mazeCanvasDirty = true;
    },
    onMazeCarveBatch(maze, carvedPairs) {
      mazeLayer.applyCarveBatch(maze, carvedPairs);
      mazeCanvasDirty = true;
    },
    onUpdate: showSnapshot,
  });

  function showSnapshot(snapshot: RunnerSnapshot): void {
    if (!snapshot.trackB) pickedSlot = 'A';
    controls.updateSnapshot(snapshot, isPovOn ? pickedSlot : null);
    controls.showPickedMouse(snapshot.trackB && (isPovOn || isFollowOn) ? pickedSlot : null);
    controls.showFollow(isFollowOn, isFollowOn && snapshot.speedIndex !== FOLLOW_SPEED_INDEX ? 'Follows at 1x speed' : '');
  }

  function getPickedMouse({ trackA, trackB }: RunnerSnapshot): MouseTrackState {
    return pickedSlot === 'B' && trackB ? trackB : trackA;
  }

  /** The mouse whose view is on screen. Carving is always shown in full, because no mouse has started yet. */
  function getWatchedMouse(snapshot: RunnerSnapshot): MouseTrackState | null {
    return isPovOn && snapshot.phase !== 'carving' ? getPickedMouse(snapshot) : null;
  }

  /** The mouse to keep in the view. A faster speed only interrupts that. */
  function getFollowedMouse(snapshot: RunnerSnapshot): MouseTrackState | null {
    const canFollow = snapshot.speedIndex === FOLLOW_SPEED_INDEX && snapshot.phase !== 'carving';
    return isFollowOn && canFollow ? getPickedMouse(snapshot) : null;
  }

  /** When someone moves the view by hand, it is theirs until they turn Follow Mouse on again. */
  function stopFollowing(): void {
    if (!followed) return;
    followed = null;
    isFollowOn = false;
    showSnapshot(runner.getSnapshot());
    controls.showToast('Follow Mouse is off. Tick it to follow again.');
  }

  /**
   * Move the view with the followed mouse, and say where to draw both mice for that: between two steps, so that they
   * glide. Null while the view follows no mouse, or for someone who asked their device for less motion.
   */
  function followMouse(snapshot: RunnerSnapshot, nowMs: number): MousePoses | null {
    const { workingMaze: maze, trackA, trackB, steppedAtMs } = snapshot;
    const mouse = getFollowedMouse(snapshot);
    if (!mouse) {
      followed = null;
      return null;
    }
    const { slot, events } = mouse;
    const isJumping = events[1]?.type === 'explore'; // A* and BFS. An AI mouse walks from its first step on.
    if (followed?.maze !== maze || followed.slot !== slot || followed.isJumping !== isJumping) {
      if (!followed) for (const glide of [glides.A, glides.B]) glide.reset();
      followed = { maze, slot, isJumping };
      follower.start(isJumping);
    }

    let poses: MousePoses | null = null;
    if (!prefersReducedMotion()) {
      const poseA = glides.A.update(trackA, maze, steppedAtMs, nowMs);
      poses = { A: poseA, B: trackB ? glides.B.update(trackB, maze, steppedAtMs, nowMs) : poseA };
    }
    const { x, y } = poses?.[slot] ?? poseOf(mouse, maze.width);
    const cellSize = mazeLayer.getCellSize();
    follower.update({ x: x * cellSize, y: y * cellSize }, cellSize, nowMs, poses !== null);
    return poses;
  }

  function fitCameraToMaze(): void {
    const { width, height } = mazeLayer.getWorldDimensions();
    camera.fitToWorld(width, height);
  }

  /** Call it before the maze or a mouse changes: the runs that are still on their way no longer count. */
  function cancelPendingRuns(): void {
    pendingRuns?.abort();
    finishPendingRuns();
  }

  function finishPendingRuns(): void {
    pendingRuns = null;
    controls.setSolverLoading(null);
    coachmarks?.setSuspended(false);
  }

  function showPending(message: string): void {
    controls.setSolverLoading(message);
    coachmarks?.setSuspended(true);
  }

  /** Swap the mice that could not run for the default ones, and say why. */
  function replaceFailedMice(failed: ReadonlySet<MazeSolverPlugin>, reason: unknown): void {
    const hasFailed = (id: string) => id !== NONE_SOLVER_ID && failed.has(solverRegistry.get(id));
    currentUrlState = {
      ...currentUrlState,
      solverA: hasFailed(currentUrlState.solverA) ? DEFAULT_SOLVER_A_ID : currentUrlState.solverA,
      solverB: hasFailed(currentUrlState.solverB) ? DEFAULT_SOLVER_B_ID : currentUrlState.solverB,
    };
    writeUrlState(currentUrlState);
    const message = reason instanceof Error ? reason.message : 'The model could not be loaded.';
    controls.showToast(`${message} Pick it again to retry.`, 'error');
    recomputeSolvers(false);
  }

  /**
   * Get the runs of the AI mice, which wait at Start until then: download the models that are still missing, and solve
   * the maze in the background. A newer selection, maze or import takes over from work that is still under way.
   */
  async function solveWithModels(mice: readonly WaitingMouse[]): Promise<void> {
    cancelPendingRuns();
    if (mice.length === 0) return;
    const controller = new AbortController();
    const { signal } = controller;
    pendingRuns = controller;

    const plugins = [...new Set(mice.map(({ plugin }) => plugin))];
    const missing = plugins.filter(isLazySolver).filter((plugin) => !plugin.isReady);
    if (missing.length > 0) {
      showPending(`Loading ${joinNames(missing)}…`);
      const results = await Promise.allSettled(missing.map((plugin) => plugin.load()));
      if (signal.aborted) return;
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) {
        replaceFailedMice(new Set(missing.filter((plugin) => !plugin.isReady)), failure.reason);
        return;
      }
    }

    const notice = setTimeout(() => showPending(`Solving with ${joinNames(plugins)}…`), SOLVING_NOTICE_DELAY_MS);
    const results = await Promise.allSettled(
      mice.map(({ plugin, input }) => backgroundSolver.solve(createSolveJob(plugin.modelSource!, input), signal)),
    );
    clearTimeout(notice);
    if (signal.aborted) return;
    const failed = new Set<MazeSolverPlugin>();
    let reason: unknown;
    results.forEach((result, i) => {
      const { slot, plugin } = mice[i];
      if (result.status === 'fulfilled') {
        activeContext[slot] = result.value;
      } else {
        failed.add(plugin);
        reason = result.reason;
      }
    });
    if (failed.size > 0) {
      replaceFailedMice(failed, reason);
      return;
    }
    finishPendingRuns();
    runner.updateSolvers(activeContext.solverA, activeContext.solverB);
  }

  /** A* and BFS solve a maze right away. An AI mouse gets a stand-in, and is listed in `waiting`. */
  function runConfiguredSolvers(
    maze: MazeGrid,
    startIndex: number,
    exitIndex: number,
    shortestPathLength: number,
    seed: string,
    solverAId: string,
    solverBId: string,
  ): { solverA: SolverRunOutput; solverB: SolverRunOutput | null; waiting: WaitingMouse[] } {
    const baseRng = createRng(seed);
    const waiting: WaitingMouse[] = [];

    function run(slot: WaitingMouse['slot'], solverId: string): SolverRunOutput {
      const plugin = solverRegistry.get(solverId);
      const rng = baseRng.fork(`${slot}:${plugin.id}`);
      const input = { maze, start: startIndex, exit: exitIndex, shortestPathLength, rng };
      if (plugin.category === 'classic') return plugin.solve(input);
      waiting.push({ slot, plugin, input });
      return createWaitingRun(plugin, shortestPathLength);
    }

    const solverA = run('solverA', solverAId);
    const solverB = solverBId === NONE_SOLVER_ID ? null : run('solverB', solverBId);
    return { solverA, solverB, waiting };
  }

  function generateAndLoadMaze(options: { refitCamera: boolean; autoSolve: boolean }): void {
    const preset = MAZE_SIZE_PRESETS[currentUrlState.size];
    const rootRng = createRng(currentUrlState.seed);
    const genPlugin = generatorRegistry.get(currentUrlState.gen);

    const genOutput = genPlugin.generate({
      width: preset.width,
      height: preset.height,
      rng: rootRng.fork('generator'),
    });

    const routes = placeRoutes(genOutput, currentUrlState.routes, rootRng);
    const { start: startIndex, exit: exitIndex, routeLengths, carveEvents } = routes;
    const [shortestPathLength] = routeLengths;

    const { solverA, solverB, waiting } = runConfiguredSolvers(
      genOutput.maze,
      startIndex,
      exitIndex,
      shortestPathLength,
      currentUrlState.seed,
      currentUrlState.solverA,
      currentUrlState.solverB,
    );

    activeContext = {
      seed: currentUrlState.seed,
      sizePreset: preset.key,
      generatorId: genOutput.generatorId,
      generatorName: genOutput.generatorName,
      finalMaze: genOutput.maze,
      carveEvents,
      startIndex,
      exitIndex,
      shortestPathLength,
      routeLengths,
      distancesFromStart: computeBfsDistances(genOutput.maze, startIndex).distances,
      solverA,
      solverB,
      isImported: false,
    };

    overlayLayer.setRoutes(findRoutes(activeContext.finalMaze, startIndex, exitIndex, routeLengths));

    controls.syncControlsState({
      ...currentUrlState,
      routeLengths: activeContext.routeLengths,
      isImported: false,
    });

    runner.loadSession(
      {
        finalMaze: activeContext.finalMaze,
        carveEvents: activeContext.carveEvents,
        startIndex: activeContext.startIndex,
        exitIndex: activeContext.exitIndex,
        shortestPathLength: activeContext.shortestPathLength,
        distancesFromStart: activeContext.distancesFromStart,
        solverA: activeContext.solverA,
        solverB: activeContext.solverB,
      },
      {
        animateCarve,
        autoSolve: options.autoSolve,
      },
    );

    // Carving goes on all over the maze, so a view that was close to a mouse would miss it.
    if (options.refitCamera || (followed && runner.getSnapshot().phase === 'carving')) fitCameraToMaze();

    hoverCell = null;
    controls.updateHoverCell(null, preset.width, preset.height);
    void solveWithModels(waiting);
  }

  function recomputeSolvers(autoPlay: boolean): void {
    const { solverA, solverB, waiting } = runConfiguredSolvers(
      activeContext.finalMaze,
      activeContext.startIndex,
      activeContext.exitIndex,
      activeContext.shortestPathLength,
      activeContext.seed,
      currentUrlState.solverA,
      currentUrlState.solverB,
    );

    activeContext.solverA = solverA;
    activeContext.solverB = solverB;
    activeContext.isImported = false;

    controls.syncControlsState({
      seed: activeContext.seed,
      size: activeContext.sizePreset,
      gen: activeContext.generatorId,
      routeLengths: activeContext.routeLengths,
      solverA: currentUrlState.solverA,
      solverB: currentUrlState.solverB,
      isImported: false,
    });

    runner.updateSolvers(solverA, solverB, autoPlay);
    void solveWithModels(waiting);
  }

  function syncViewportSize(refit: boolean): void {
    const rect = controls.canvasViewport.getBoundingClientRect();
    viewportWidth = Math.max(1, Math.floor(rect.width));
    viewportHeight = Math.max(1, Math.floor(rect.height));
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    const pixelW = Math.floor(viewportWidth * dpr);
    const pixelH = Math.floor(viewportHeight * dpr);

    if (controls.mazeCanvas.width !== pixelW || controls.mazeCanvas.height !== pixelH) {
      controls.mazeCanvas.width = pixelW;
      controls.mazeCanvas.height = pixelH;
      controls.overlayCanvas.width = pixelW;
      controls.overlayCanvas.height = pixelH;
      mazeCanvasDirty = true;
    }

    camera.setViewport(viewportWidth, viewportHeight, refit);
  }

  camera.onChange(() => {
    mazeCanvasDirty = true;
    controls.updateZoomRatio(camera.getZoomRatio());
  });

  camera.onHover((info) => {
    if (!activeContext || !info) {
      hoverCell = null;
      if (activeContext) {
        controls.updateHoverCell(null, activeContext.finalMaze.width, activeContext.finalMaze.height);
      }
      return;
    }
    const cs = mazeLayer.getCellSize();
    const cx = Math.floor(info.worldX / cs);
    const cy = Math.floor(info.worldY / cs);
    const { width, height } = activeContext.finalMaze;

    if (cx >= 0 && cx < width && cy >= 0 && cy < height) {
      hoverCell = { x: cx, y: cy, index: toIndex(width, cx, cy) };
      controls.updateHoverCell({ x: cx, y: cy }, width, height);
    } else {
      hoverCell = null;
      controls.updateHoverCell(null, width, height);
    }
  });

  camera.onDrag(stopFollowing);
  camera.attach(controls.canvasViewport);

  syncViewportSize(false);
  generateAndLoadMaze({ refitCamera: true, autoSolve: false });

  if (arrivedWithBareHash && coachmarks.shouldAutoStart()) {
    requestAnimationFrame(() => {
      if (
        !cancelPendingAutoStart &&
        !pendingRuns &&
        coachmarks?.shouldAutoStart() &&
        !coachmarks.isOpen()
      ) {
        coachmarks.start(0, { autoStarted: true });
      }
    });
  }

  const resizeObserver = new ResizeObserver(() => {
    syncViewportSize(false);
  });
  resizeObserver.observe(controls.canvasViewport);

  subscribeHashChange((nextState) => {
    const mazeChanged =
      nextState.seed !== currentUrlState.seed ||
      nextState.size !== currentUrlState.size ||
      nextState.gen !== currentUrlState.gen ||
      nextState.routes !== currentUrlState.routes;
    const sizeChanged = nextState.size !== currentUrlState.size;

    currentUrlState = nextState;
    if (mazeChanged) {
      generateAndLoadMaze({ refitCamera: sizeChanged, autoSolve: false });
    } else {
      recomputeSolvers(false);
    }
  });

  function renderFrame(nowMs: number): void {
    const snapshot = runner.getSnapshot();
    const watched = getWatchedMouse(snapshot);
    const poses = followMouse(snapshot, nowMs);
    if (mazeLayer.showOnly(snapshot.workingMaze, watched?.seen ?? null)) mazeCanvasDirty = true;
    if (mazeCanvasDirty) {
      mazeLayer.drawToViewport(mazeCtx!, viewportWidth, viewportHeight, dpr, camera);
      mazeCanvasDirty = false;
    }

    overlayLayer.render(
      overlayCtx!,
      viewportWidth,
      viewportHeight,
      dpr,
      camera,
      snapshot,
      mazeLayer.getCellSize(),
      nowMs,
      followed ? null : hoverCell, // The maze moves away from under the pointer.
      watched,
      poses,
    );

    requestAnimationFrame(renderFrame);
  }

  requestAnimationFrame(renderFrame);
}

bootstrap();

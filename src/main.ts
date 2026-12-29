import './style.css';

import { compileMauzeAiModel } from './core/ai/inference';
import { parseSafetensors } from './core/ai/safetensors';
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
import {
  DEFAULT_SOLVER_A_ID,
  DEFAULT_SOLVER_B_ID,
  type MazeSolverPlugin,
  NONE_SOLVER_ID,
  type SolverRunInput,
  type SolverRunOutput,
  solverRegistry,
} from './core/solvers/registry';
import { createSafetensorsSolverPlugin } from './core/solvers/safetensorsSolver';
import { Camera } from './engine/camera';
import { DEFAULT_SPEED_INDEX, type MouseTrackState, Runner, type RunnerSnapshot } from './engine/runner';
import { MazeLayer } from './render/mazeLayer';
import { type OverlayHoverCell, OverlayLayer } from './render/overlayLayer';
import { Coachmarks, isBareUrlHash } from './ui/coachmarks';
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

/** Stands in for a run while its model downloads: the mouse waits at Start. */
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
  /** Mouse POV: whether it is on, and which mouse it shows */
  let isPovOn = false;
  let povSlot: MouseTrackState['slot'] = 'A';
  let activeContext!: ActiveMazeContext;
  let uploadedModelSeq = 0;
  let isLoadingSolvers = false;
  let solverLoadTicket = 0;
  let coachmarks: Coachmarks | null = null;
  let cancelPendingAutoStart = false;

  const camera = new Camera();
  const mazeLayer = new MazeLayer();
  const overlayLayer = new OverlayLayer();

  let viewportWidth = 800;
  let viewportHeight = 600;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let mazeCanvasDirty = true;
  let hoverCell: OverlayHoverCell | null = null;

  function loadSafetensorsBytesIntoArena(bytes: ArrayBuffer | Uint8Array, filename: string): void {
    try {
      const parsed = parseSafetensors(bytes, filename);
      const compiled = compileMauzeAiModel(parsed);

      uploadedModelSeq++;
      const solverId = slugifyModelId(filename, uploadedModelSeq);
      const plugin = createSafetensorsSolverPlugin(compiled, { solverId });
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
      controls.showLoadedAiModel(compiled.metadata);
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

      onSelectPovMouse(slot) {
        povSlot = slot;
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

      // The HUD disables these buttons while a model downloads, but the keyboard shortcuts still fire.
      onReleaseMice() {
        if (!isLoadingSolvers) runner.releaseMice(true);
      },

      onTogglePlayPause() {
        if (!isLoadingSolvers) runner.togglePlayPause();
      },

      onStepForward() {
        if (!isLoadingSolvers) runner.stepForward();
      },

      onRestart() {
        if (!isLoadingSolvers) runner.restart();
      },

      onSkipToEnd() {
        if (!isLoadingSolvers) runner.skipToEnd();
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
          cancelSolverLoading(); // The recorded run replays without its model.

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

          const world = mazeLayer.getWorldDimensions();
          camera.fitToWorld(world.width, world.height);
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
        camera.resetView();
      },

      onZoomStep(factor) {
        camera.zoomStep(factor);
      },

      onStartTour() {
        cancelPendingAutoStart = true;
        coachmarks?.start(0);
      },

      onContractModalOpen() {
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
    isBlocked: () => isLoadingSolvers,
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
    if (!snapshot.trackB) povSlot = 'A';
    controls.updateSnapshot(snapshot, isPovOn ? povSlot : null);
  }

  /** The mouse whose view is on screen. Carving is always shown in full, because no mouse has started yet. */
  function getWatchedMouse({ phase, trackA, trackB }: RunnerSnapshot): MouseTrackState | null {
    if (!isPovOn || phase === 'carving') return null;
    return povSlot === 'B' ? trackB : trackA;
  }

  function cancelSolverLoading(): void {
    solverLoadTicket++;
    isLoadingSolvers = false;
    controls.setSolverLoading(null);
    coachmarks?.setSuspended(false);
  }

  /**
   * Download the models of any selected solver that needs one, then run it on the current maze.
   * A newer selection, maze or import takes over from a download that is still under way.
   */
  async function loadSelectedSolvers(): Promise<void> {
    cancelSolverLoading();
    const selected = new Set([currentUrlState.solverA, currentUrlState.solverB]);
    const waiting = [...selected]
      .filter((id) => id !== NONE_SOLVER_ID)
      .map((id) => solverRegistry.get(id))
      .filter(isLazySolver)
      .filter((plugin) => !plugin.isReady);
    if (waiting.length === 0) return;

    const ticket = solverLoadTicket;
    isLoadingSolvers = true;
    controls.setSolverLoading(waiting.map((plugin) => plugin.name).join(' and '));
    coachmarks?.setSuspended(true);

    const results = await Promise.allSettled(waiting.map((plugin) => plugin.load()));
    if (ticket !== solverLoadTicket) return;
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) {
      const failed = new Set(waiting.filter((plugin) => !plugin.isReady).map((plugin) => plugin.id));
      currentUrlState = {
        ...currentUrlState,
        solverA: failed.has(currentUrlState.solverA) ? DEFAULT_SOLVER_A_ID : currentUrlState.solverA,
        solverB: failed.has(currentUrlState.solverB) ? DEFAULT_SOLVER_B_ID : currentUrlState.solverB,
      };
      writeUrlState(currentUrlState);
      const reason =
        failure.reason instanceof Error ? failure.reason.message : 'The model could not be loaded.';
      controls.showToast(`${reason} Pick it again to retry.`, 'error');
    }
    recomputeSolvers(false);
  }

  function runSolver(plugin: MazeSolverPlugin, input: SolverRunInput): SolverRunOutput {
    return isLazySolver(plugin) && !plugin.isReady
      ? createWaitingRun(plugin, input.shortestPathLength)
      : plugin.solve(input);
  }

  function runConfiguredSolvers(
    maze: MazeGrid,
    startIndex: number,
    exitIndex: number,
    shortestPathLength: number,
    seed: string,
    solverAId: string,
    solverBId: string,
  ): { solverA: SolverRunOutput; solverB: SolverRunOutput | null } {
    const baseRng = createRng(seed);
    const pluginA = solverRegistry.get(solverAId);
    const solverA = runSolver(pluginA, {
      maze,
      start: startIndex,
      exit: exitIndex,
      shortestPathLength,
      rng: baseRng.fork(`solverA:${pluginA.id}`),
    });

    let solverB: SolverRunOutput | null = null;
    if (solverBId !== NONE_SOLVER_ID) {
      const pluginB = solverRegistry.get(solverBId);
      solverB = runSolver(pluginB, {
        maze,
        start: startIndex,
        exit: exitIndex,
        shortestPathLength,
        rng: baseRng.fork(`solverB:${pluginB.id}`),
      });
    }

    return { solverA, solverB };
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

    const { solverA, solverB } = runConfiguredSolvers(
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

    if (options.refitCamera) {
      const world = mazeLayer.getWorldDimensions();
      camera.fitToWorld(world.width, world.height);
    }

    hoverCell = null;
    controls.updateHoverCell(null, preset.width, preset.height);
    void loadSelectedSolvers();
  }

  function recomputeSolvers(autoPlay: boolean): void {
    const { solverA, solverB } = runConfiguredSolvers(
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
    void loadSelectedSolvers();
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

  camera.attach(controls.canvasViewport);

  syncViewportSize(false);
  generateAndLoadMaze({ refitCamera: true, autoSolve: false });

  if (arrivedWithBareHash && coachmarks.shouldAutoStart()) {
    requestAnimationFrame(() => {
      if (
        !cancelPendingAutoStart &&
        !isLoadingSolvers &&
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
      hoverCell,
      watched,
    );

    requestAnimationFrame(renderFrame);
  }

  requestAnimationFrame(renderFrame);
}

bootstrap();

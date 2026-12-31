import {
  MAUZE_AI_V1,
  MAUZE_AI_V2,
  MAUZE_AI_V3,
  MAUZE_AI_V4,
  MAUZE_AI_V5,
  MAUZE_AI_V6,
  MODEL_CONTRACTS,
  WINDOW_CONTRACTS,
} from '../core/ai/contract';
import type { AiModelMetadata } from '../core/ai/inference';
import type { MoveLeg } from '../core/events';
import type { MazeGeneratorPlugin } from '../core/generators/registry';
import { MAZE_SIZE_PRESETS, type MazeSizeKey } from '../core/maze';
import { ROUTE_COUNTS, ROUTE_LOOKS, type RouteCount, routeTaken } from '../core/routes';
import { NONE_SOLVER_ID, type MazeSolverPlugin, type SolverMetrics } from '../core/solvers/registry';
import { SPEED_OPTIONS, type MouseTrackState, type RunnerSnapshot } from '../engine/runner';
import { createAiInfoDialog } from './aiInfo';
import { ThoughtsView, thoughtListHtml, thoughtStripHtml } from './thoughtsView';

export interface ControlsInitConfig {
  container: HTMLElement;
  generators: MazeGeneratorPlugin[];
  solvers: MazeSolverPlugin[];
  initialSeed: string;
  initialSize: MazeSizeKey;
  initialGen: string;
  initialSolverA: string;
  initialSolverB: string;
  initialSpeedIndex: number;
  initialAnimateCarve: boolean;
}

export interface ControlsCallbacks {
  onSelectSize: (size: MazeSizeKey) => void;
  onSelectGenerator: (genId: string) => void;
  onSelectRoutes: (routes: RouteCount) => void;
  onApplySeed: (seed: string) => void;
  onRandomizeMaze: () => void;
  onToggleAnimateCarve: (enabled: boolean) => void;
  onTogglePov: (enabled: boolean) => void;
  onToggleFollow: (enabled: boolean) => void;
  onSelectMouse: (slot: MouseTrackState['slot']) => void;
  onSelectSolverA: (solverId: string) => void;
  onSelectSolverB: (solverId: string) => void;
  onUploadSafetensorsFile: (file: File) => void;
  onLoadDemoSafetensors: () => void;
  onDownloadDemoSafetensors: () => void;
  onReleaseMice: () => void;
  onTogglePlayPause: () => void;
  onStepForward: () => void;
  onStepBackward: () => void;
  onRestart: () => void;
  onSkipToEnd: () => void;
  onSpeedChange: (speedIndex: number) => void;
  onCopyShareUrl: () => void;
  onExportJson: () => void;
  onImportJsonFile: (file: File) => void;
  onResetCamera: () => void;
  onZoomStep: (factor: number) => void;
  onStartTour?: () => void;
  onModalOpen?: () => void;
  onFileDragStart?: () => void;
}

const TOAST_CLASS = 'transition-opacity duration-200 px-3.5 py-1.5 rounded-lg shadow-lg border';
/** For a mouse that isn't there. Always the same list, so that nothing is drawn again for it. */
const NO_THOUGHTS: MouseTrackState['thoughts'] = [];

function choiceButtonClass(isSelected: boolean): string {
  return isSelected
    ? 'py-1.5 px-1.5 rounded-lg border text-center transition cursor-pointer bg-sky-500/20 border-sky-400 text-sky-200 shadow-sm'
    : 'py-1.5 px-1.5 rounded-lg border text-center transition cursor-pointer bg-slate-900 border-slate-700/80 text-slate-300 hover:bg-slate-800 hover:border-slate-600';
}

function formatRatio(ratio: number, hasStarted: boolean, solved: boolean, completed: boolean): string {
  if (!hasStarted) return '—';
  if (completed && !solved) return '0.0% (Unsolved)';
  const clamped = Math.max(0, Math.min(1, ratio));
  return `${(clamped * 100).toFixed(1)}% (${clamped.toFixed(3)})`;
}

function formatMs(ms: number): string {
  if (ms < 0.01) return '<0.01 ms';
  if (ms < 10) return `${ms.toFixed(2)} ms`;
  return `${ms.toFixed(1)} ms`;
}

/** Such as "9.99 s", "2 min 45 s" or "1 h 05 min", and a dash for a time that a mouse doesn't have */
function formatDriveTime(seconds: number | null): string {
  if (seconds === null) return '—';
  if (seconds < 59.995) return `${seconds.toFixed(2)} s`;
  const whole = Math.round(seconds);
  const twoDigits = (value: number) => String(value).padStart(2, '0');
  if (whole < 3600) return `${Math.floor(whole / 60)} min ${twoDigits(whole % 60)} s`;
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)} h ${twoDigits(minutes % 60)} min`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const LEG_LABELS: Record<MoveLeg, string> = { explore: 'Exploring', return: 'Walking back', run: 'Fast run' };

/** The steps before and during the fast run, which is null until it starts, or if there is none */
function splitSteps({ stepsTaken, legSteps }: SolverMetrics): { search: number; fastRun: number | null } {
  const fastRun = legSteps?.run || null;
  return { search: stepsTaken - (fastRun ?? 0), fastRun };
}

function describeTrackStatus(track: MouseTrackState): { text: string; colorClass: string } {
  if (track.cursor === 0) {
    return { text: 'Ready', colorClass: 'text-slate-400' };
  }
  if (!track.completed) {
    return { text: track.leg ? LEG_LABELS[track.leg] : 'Running', colorClass: 'text-sky-300' };
  }
  if (track.solved) {
    return { text: 'Solved', colorClass: 'text-emerald-300 font-semibold' };
  }
  const reason = track.modelMeta?.terminationReason;
  if (reason === 'loop-detected') {
    return { text: 'Loop Guard', colorClass: 'text-amber-300 font-semibold' };
  }
  if (reason === 'step-limit') {
    return { text: 'Step Cap', colorClass: 'text-rose-300 font-semibold' };
  }
  return { text: 'Halted', colorClass: 'text-rose-300' };
}

/**
 * Clean dark-slate Tailwind HUD & Canvas stage shell (v2 with BYO .safetensors AI).
 * Caches DOM element references so 60 FPS live telemetry updates never rebuild the DOM.
 */
export class Controls {
  readonly rootElement: HTMLElement;
  readonly tourButton: HTMLButtonElement;
  readonly mazeCanvas: HTMLCanvasElement;
  readonly overlayCanvas: HTMLCanvasElement;
  readonly canvasViewport: HTMLElement;

  private readonly sizeButtons = new Map<MazeSizeKey, HTMLButtonElement>();
  private readonly routeButtons = new Map<RouteCount, HTMLButtonElement>();
  private readonly legendExitLabel: HTMLElement;
  private readonly legendRoutes: HTMLElement;
  private readonly routeLengthsLabel: HTMLElement;
  private readonly routeTakenRow: HTMLElement;
  private readonly metricRouteA: HTMLElement;
  private readonly metricRouteB: HTMLElement;
  /** The length of every route in this maze, shortest first */
  private routeLengths: number[] = [];
  private readonly seedInput: HTMLInputElement;
  private readonly genSelect: HTMLSelectElement;
  private readonly animateCarveCheckbox: HTMLInputElement;
  private readonly povCheckbox: HTMLInputElement;
  private readonly followCheckbox: HTMLInputElement;
  private readonly followHint: HTMLElement;
  private readonly mousePicker: HTMLElement;
  private readonly mouseButtons: Record<MouseTrackState['slot'], HTMLButtonElement>;
  private readonly solverASelect: HTMLSelectElement;
  private readonly solverBSelect: HTMLSelectElement;

  private readonly aiDropzone: HTMLElement;
  private readonly aiErrorCard: HTMLElement;
  private readonly aiErrorMessage: HTMLElement;
  private readonly aiModelCard: HTMLElement;
  private readonly aiModelTitle: HTMLElement;
  private readonly aiModelStats: HTMLElement;
  private readonly aiModelShapesPre: HTMLElement;
  private readonly contractModal: HTMLElement;
  private readonly aiInfoDialog: HTMLDialogElement;

  private readonly solverLoadingRow: HTMLElement;
  private readonly solverLoadingLabel: HTMLElement;
  private readonly releaseBtn: HTMLButtonElement;
  private readonly playPauseBtn: HTMLButtonElement;
  private readonly playPauseLabel: HTMLElement;
  private readonly stepBackBtn: HTMLButtonElement;
  private readonly stepBtn: HTMLButtonElement;
  private readonly restartBtn: HTMLButtonElement;
  private readonly skipEndBtn: HTMLButtonElement;
  private readonly exportBtn: HTMLButtonElement;
  private readonly speedSlider: HTMLInputElement;
  private readonly speedBadge: HTMLElement;

  private readonly phaseBadge: HTMLElement;
  private readonly stepCounterEl: HTMLElement;
  private readonly progressBarFill: HTMLElement;
  private readonly mazeSummaryBadge: HTMLElement;
  private readonly importedBadge: HTMLElement;
  private readonly legendMouseAItem: HTMLElement;
  private readonly legendMouseBItem: HTMLElement;
  private readonly hoverCoordBadge: HTMLElement;
  private readonly zoomBadge: HTMLElement;
  private readonly copyLinkBtnLabel: HTMLElement;
  private readonly dragOverlay: HTMLElement;

  // Telemetry cells
  private readonly colHeaderA: HTMLElement;
  private readonly colHeaderB: HTMLElement;
  private readonly metricStatusA: HTMLElement;
  private readonly metricStatusB: HTMLElement;
  private readonly metricStepsA: HTMLElement;
  private readonly metricStepsB: HTMLElement;
  /** Two rows that show only while a mouse races that searches first and then runs */
  private readonly legStepsRows: readonly HTMLElement[];
  private readonly metricSearch: Record<MouseTrackState['slot'], HTMLElement>;
  private readonly metricFastRun: Record<MouseTrackState['slot'], HTMLElement>;
  private readonly metricSearchTime: Record<MouseTrackState['slot'], HTMLElement>;
  private readonly metricRunTime: Record<MouseTrackState['slot'], HTMLElement>;
  private readonly metricExploredA: HTMLElement;
  private readonly metricExploredB: HTMLElement;
  private readonly metricBacktrackA: HTMLElement;
  private readonly metricBacktrackB: HTMLElement;
  private readonly metricRatioA: HTMLElement;
  private readonly metricRatioB: HTMLElement;
  private readonly metricTimeA: HTMLElement;
  private readonly metricTimeB: HTMLElement;
  private readonly metricOptimalLength: HTMLElement;
  private readonly logitsPanel: HTMLElement;
  private readonly logitsTitle: HTMLElement;
  private readonly logitsRowA: HTMLElement;
  private readonly logitsValuesA: HTMLElement;
  private readonly logitsRowB: HTMLElement;
  private readonly logitsValuesB: HTMLElement;

  private isLoading = false;
  /** Where the playback is, so that a button with nothing left to do is off */
  private isAtFirstStep = true;
  private isAtLastStep = false;

  private readonly thoughtViews: Record<MouseTrackState['slot'], ThoughtsView>;
  private readonly toastEl: HTMLElement;
  private toastTimer: number | null = null;
  private copyResetTimer: number | null = null;

  constructor(config: ControlsInitConfig, callbacks: ControlsCallbacks) {
    const { container } = config;
    container.innerHTML = '';

    const root = document.createElement('div');
    root.className = 'flex flex-col h-full w-full bg-slate-950 text-slate-100 select-none relative';
    root.innerHTML = `
      <!-- Top Header Bar -->
      <header class="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-900/95 border-b border-slate-800/90 backdrop-blur z-20 shrink-0">
        <div class="flex items-center gap-3">
          <div class="flex items-center gap-2">
            <div class="w-7 h-7 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center shadow-inner">
              <span class="w-2.5 h-2.5 rounded-full bg-sky-400 shadow-[0_0_8px_#38bdf8]"></span>
            </div>
            <h1 class="text-base font-bold tracking-wider text-slate-100">MAUZE</h1>
            <span class="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-300 border border-violet-500/30">
              v9 Mauze AI
            </span>
          </div>
          <span id="mz-summary-badge" class="hidden sm:inline-flex items-center text-xs text-slate-400 bg-slate-800/70 border border-slate-700/70 px-2.5 py-0.5 rounded-md font-mono">
            31×31
          </span>
          <span id="mz-imported-badge" class="hidden items-center text-[11px] font-medium px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/30">
            Imported JSON Replay
          </span>
        </div>

        <div class="flex items-center gap-1.5 sm:gap-2">
          <div class="hidden md:flex items-center bg-slate-800/80 border border-slate-700/80 rounded-lg overflow-hidden mr-1">
            <button id="mz-zoom-out" type="button" title="Zoom Out" class="px-2 py-1 text-xs text-slate-300 hover:bg-slate-700/80 hover:text-white transition cursor-pointer">−</button>
            <button id="mz-fit-view" type="button" title="Reset Camera Zoom & Pan" class="px-2.5 py-1 text-xs font-mono text-slate-300 hover:bg-slate-700/80 hover:text-white border-x border-slate-700/80 transition cursor-pointer">
              <span id="mz-zoom-badge">100%</span>
            </button>
            <button id="mz-zoom-in" type="button" title="Zoom In" class="px-2 py-1 text-xs text-slate-300 hover:bg-slate-700/80 hover:text-white transition cursor-pointer">+</button>
          </div>

          <button id="mz-open-spec-top" type="button" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-violet-500/15 hover:bg-violet-500/25 text-violet-200 border border-violet-500/35 transition cursor-pointer">
            <span>AI Contract</span>
          </button>

          <button id="mz-tour-btn" type="button" title="Guided Tour" aria-label="Start guided tour"
            class="inline-flex items-center justify-center w-7 h-7 rounded-lg text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition cursor-pointer">
            ?
          </button>

          <div id="mz-data-actions" class="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button id="mz-copy-link" type="button" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition cursor-pointer">
              <svg class="w-3.5 h-3.5 text-sky-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
              </svg>
              <span id="mz-copy-link-label">Share Link</span>
            </button>

            <button id="mz-export-json" type="button" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition cursor-pointer">
              <svg class="w-3.5 h-3.5 text-emerald-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V4" />
              </svg>
              <span>Export JSON</span>
            </button>

            <button id="mz-import-json" type="button" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition cursor-pointer">
              <svg class="w-3.5 h-3.5 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M17 8l-5-5m0 0L7 8m5-5v12" />
              </svg>
              <span>Import JSON</span>
            </button>
          </div>
          <input id="mz-import-input" type="file" accept=".json,application/json" class="hidden" />
        </div>
      </header>

      <!-- Main Workspace -->
      <div class="flex flex-1 min-h-0 flex-col lg:flex-row overflow-hidden">
        <!-- Left HUD Control Sidebar -->
        <aside class="w-full lg:w-[380px] xl:w-[404px] shrink-0 bg-slate-900/90 border-b lg:border-b-0 lg:border-r border-slate-800/90 overflow-y-auto p-3.5 space-y-3 max-h-[48vh] lg:max-h-none z-10">
          <!-- 1. Maze Generation Card -->
          <section id="mz-card-generator" class="rounded-xl bg-slate-950/65 border border-slate-800/90 p-3 space-y-2.5">
            <div class="flex items-center justify-between">
              <h2 class="text-xs font-semibold uppercase tracking-wider text-slate-400">Maze Generator</h2>
              <label class="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                <input id="mz-animate-carve" type="checkbox" class="rounded border-slate-600 bg-slate-800 text-sky-500 focus:ring-sky-500/40 cursor-pointer" />
                <span>Animate Carve</span>
              </label>
            </div>

            <div id="mz-size-grid" class="grid grid-cols-4 gap-1.5"></div>

            <div>
              <label for="mz-gen-select" class="block text-[11px] font-medium text-slate-400 mb-1">Algorithm</label>
              <select id="mz-gen-select" class="w-full rounded-lg bg-slate-900 border border-slate-700/90 px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-sky-500 cursor-pointer"></select>
            </div>

            <div>
              <div id="mz-routes-label" class="text-[11px] font-medium text-slate-400 mb-1">Routes to the Exit</div>
              <div id="mz-routes" role="group" aria-labelledby="mz-routes-label" class="grid grid-cols-5 gap-1.5"></div>
            </div>

            <div class="flex items-center gap-1.5">
              <div class="relative flex-1">
                <span class="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Seed</span>
                <input id="mz-seed-input" type="text" spellcheck="false" maxlength="64"
                  class="w-full rounded-lg bg-slate-900 border border-slate-700/90 pl-11 pr-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500 select-text" />
              </div>
              <button id="mz-apply-seed" type="button" title="Rebuild Maze With This Seed"
                class="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition cursor-pointer">
                Apply
              </button>
              <button id="mz-new-maze" type="button" title="Roll Random Seed & Generate New Maze"
                class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600/90 hover:bg-emerald-500 text-white shadow-sm transition cursor-pointer">
                New Maze
              </button>
            </div>
          </section>

          <!-- 2. Bring Your Own AI (.safetensors Upload) Card -->
          <section id="mz-card-byo-ai" class="rounded-xl bg-slate-950/65 border border-violet-500/30 p-3 space-y-2.5">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-1.5">
                <span class="w-2 h-2 rounded-full bg-violet-400"></span>
                <h2 class="text-xs font-semibold uppercase tracking-wider text-violet-200">Bring Your Own AI</h2>
              </div>
              <button id="mz-open-spec-card" type="button" class="text-[11px] font-mono text-violet-300 hover:text-violet-200 underline underline-offset-2 cursor-pointer">
                AI contract
              </button>
            </div>

            <div id="mz-ai-dropzone" role="button" tabindex="0"
              class="rounded-lg border border-dashed border-slate-700 hover:border-violet-400/70 bg-slate-900/60 hover:bg-slate-900/90 px-3 py-2.5 text-center transition cursor-pointer">
              <div class="text-xs font-medium text-slate-200">
                Drop <span class="font-mono text-violet-300">.safetensors</span> model or click to browse
              </div>
              <div class="text-[10px] text-slate-400 mt-0.5">
                100% local browser parse · F32 / F16 / BF16 / I8 · MLP or Conv2d+MLP
              </div>
            </div>
            <input id="mz-safetensors-input" type="file" accept=".safetensors" class="hidden" />

            <!-- Validation Error Banner (Actionable Shape Diagnostics) -->
            <div id="mz-ai-error" class="hidden rounded-lg bg-rose-950/75 border border-rose-500/50 p-2.5 text-xs space-y-1.5">
              <div class="flex items-center justify-between">
                <span class="font-semibold text-rose-200">Model Contract Mismatch</span>
                <button id="mz-ai-error-dismiss" type="button" class="text-[11px] text-rose-300 hover:text-white cursor-pointer">Dismiss</button>
              </div>
              <p id="mz-ai-error-msg" class="text-[11px] text-rose-200/90 leading-relaxed font-mono break-words select-text"></p>
              <button id="mz-ai-error-spec" type="button" class="text-[11px] text-violet-300 hover:text-violet-200 underline cursor-pointer">
                Inspect the expected tensor shapes →
              </button>
            </div>

            <!-- Active Loaded Model Summary -->
            <div id="mz-ai-model-card" class="hidden rounded-lg bg-violet-950/25 border border-violet-500/35 p-2.5 space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <span id="mz-ai-model-title" class="text-xs font-semibold text-violet-200 truncate font-mono"></span>
                <span class="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-medium">Validated</span>
              </div>
              <div id="mz-ai-model-stats" class="text-[11px] text-slate-300 font-mono"></div>
              <details class="text-[11px] text-slate-400">
                <summary class="cursor-pointer hover:text-slate-200 select-none">View parsed tensor shapes</summary>
                <pre id="mz-ai-model-shapes" class="mt-1.5 p-2 rounded bg-slate-950/90 border border-slate-800 text-[10px] text-slate-300 font-mono overflow-x-auto select-text"></pre>
              </details>
            </div>
          </section>

          <!-- 3. Mice & Solvers Arena Card -->
          <section id="mz-card-solver-arena" class="rounded-xl bg-slate-950/65 border border-slate-800/90 p-3 space-y-2.5">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2">
                <h2 class="text-xs font-semibold uppercase tracking-wider text-slate-400">Solver Arena</h2>
                <!-- The invisible frame around it makes it big enough for a finger. -->
                <button id="mz-ai-info-btn" type="button" title="How Each AI Works" aria-label="How each AI works" aria-haspopup="dialog"
                  class="relative after:absolute after:-inset-2.5 shrink-0 inline-flex items-center justify-center w-5 h-5 rounded-full text-[11px] font-bold bg-violet-500/15 hover:bg-violet-500/25 text-violet-200 border border-violet-500/35 transition cursor-pointer">
                  ?
                </button>
              </div>
              <label id="mz-pov-toggle" class="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer" title="Show the maze the way one mouse knows it">
                <input id="mz-pov" type="checkbox" class="rounded border-slate-600 bg-slate-800 text-sky-500 focus:ring-sky-500/40 cursor-pointer" />
                <span>Mouse POV</span>
              </label>
            </div>

            <div class="flex items-center justify-between gap-2">
              <span id="mz-follow-hint" role="status" class="text-[11px] text-slate-400"></span>
              <label id="mz-follow-toggle" class="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer" title="Keep the view on one mouse, at 1x speed">
                <input id="mz-follow" type="checkbox" class="rounded border-slate-600 bg-slate-800 text-sky-500 focus:ring-sky-500/40 cursor-pointer" />
                <span>Follow Mouse</span>
              </label>
            </div>

            <div id="mz-mouse-picker" class="hidden">
              <div role="group" aria-label="Mouse to watch" class="grid grid-cols-2 gap-1.5">
                <button id="mz-pick-a" type="button"><span class="inline-block w-2 h-2 rounded-full bg-sky-400 mr-1.5"></span>Mouse A</button>
                <button id="mz-pick-b" type="button"><span class="inline-block w-2 h-2 rounded-full bg-orange-400 mr-1.5"></span>Mouse B</button>
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
              <div>
                <label for="mz-solver-a" class="flex items-center gap-1.5 text-[11px] font-medium text-sky-300 mb-1">
                  <span class="w-2 h-2 rounded-full bg-sky-400"></span>
                  <span>Mouse A</span>
                </label>
                <select id="mz-solver-a" class="w-full rounded-lg bg-slate-900 border border-sky-500/40 px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-sky-400 cursor-pointer"></select>
              </div>

              <div>
                <label for="mz-solver-b" class="flex items-center gap-1.5 text-[11px] font-medium text-orange-300 mb-1">
                  <span class="w-2 h-2 rounded-full bg-orange-400"></span>
                  <span>Mouse B (Comparison)</span>
                </label>
                <select id="mz-solver-b" class="w-full rounded-lg bg-slate-900 border border-orange-500/40 px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-orange-400 cursor-pointer"></select>
              </div>
            </div>

            <div id="mz-solver-loading" role="status" class="hidden items-center gap-2 text-[11px] text-violet-200">
              <span class="w-3 h-3 rounded-full border-2 border-violet-400/40 border-t-violet-300 animate-spin"></span>
              <span id="mz-solver-loading-label"></span>
            </div>

            <button id="mz-release-btn" type="button"
              class="disabled:cursor-wait w-full py-2 px-3 rounded-lg text-xs font-semibold tracking-wide bg-sky-500 hover:bg-sky-400 text-slate-950 shadow-[0_0_18px_rgba(56,189,248,0.25)] transition flex items-center justify-center gap-2 cursor-pointer">
              <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                <path d="M8 5v14l11-7z"/>
              </svg>
              <span>Release Mice</span>
            </button>
          </section>

          <!-- 4. Playback Controls Card -->
          <section id="mz-card-playback" class="rounded-xl bg-slate-950/65 border border-slate-800/90 p-3 space-y-2.5">
            <div class="flex items-center justify-between text-xs">
              <span id="mz-phase-badge" class="font-medium text-slate-300">Ready</span>
              <span id="mz-step-counter" class="font-mono text-[11px] text-slate-400">Step 0 / 0</span>
            </div>

            <div class="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div id="mz-progress-fill" class="h-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-[width] duration-75" style="width: 0%"></div>
            </div>

            <div class="grid grid-cols-5 gap-1.5 whitespace-nowrap">
              <button id="mz-play-pause" type="button" title="Play / Pause (Space)"
                class="col-span-2 py-1.5 px-2.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 transition flex items-center justify-center gap-1.5 cursor-pointer">
                <span id="mz-play-pause-label">Play</span>
              </button>
              <button id="mz-step-backward" type="button" title="Step Back 1 Event (Left Arrow)"
                class="py-1.5 px-1 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition cursor-pointer">
                Step −1
              </button>
              <button id="mz-step-forward" type="button" title="Step Forward 1 Event (Right Arrow)"
                class="py-1.5 px-1 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition cursor-pointer">
                Step +1
              </button>
              <button id="mz-restart" type="button" title="Restart Playback from Step 0 (R)"
                class="py-1.5 px-1 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition cursor-pointer">
                Restart
              </button>
            </div>

            <div class="pt-0.5">
              <div class="flex items-center justify-between text-[11px] mb-1">
                <span class="text-slate-400 font-medium">Playback Speed</span>
                <div class="flex items-center gap-2">
                  <button id="mz-skip-end" type="button" class="text-[11px] text-sky-400 hover:text-sky-300 underline underline-offset-2 cursor-pointer">
                    Skip to End
                  </button>
                  <span id="mz-speed-badge" class="font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-800 text-sky-300 border border-slate-700">5x</span>
                </div>
              </div>
              <input id="mz-speed-slider" type="range" min="0" max="${SPEED_OPTIONS.length - 1}" step="1"
                class="w-full accent-sky-400 cursor-pointer h-1.5 bg-slate-800 rounded-lg" />
              <div class="flex justify-between text-[10px] text-slate-500 font-mono mt-0.5">
                <span>1x</span>
                <span>10x</span>
                <span>50x</span>
                <span>Instant</span>
              </div>
            </div>
          </section>

          <!-- 5. Live Comparison Telemetry Card -->
          <section id="mz-card-telemetry" class="rounded-xl bg-slate-950/65 border border-slate-800/90 p-3 space-y-2">
            <div class="flex items-center justify-between">
              <h2 class="text-xs font-semibold uppercase tracking-wider text-slate-400">Live Telemetry</h2>
              <span class="text-[11px] font-mono text-emerald-400">
                <span id="mz-route-lengths-label">Shortest Path</span>: <strong id="mz-optimal-len">0</strong>
              </span>
            </div>

            <div class="overflow-hidden rounded-lg border border-slate-800/90 bg-slate-900/60">
              <table class="w-full text-xs border-collapse">
                <thead>
                  <tr class="border-b border-slate-800 bg-slate-900/95">
                    <th class="text-left py-1.5 px-2.5 text-[11px] font-medium text-slate-400">Metric</th>
                    <th id="mz-col-a" class="text-right py-1.5 px-2.5 text-[11px] font-semibold text-sky-300">Mouse A</th>
                    <th id="mz-col-b" class="text-right py-1.5 px-2.5 text-[11px] font-semibold text-orange-300">Mouse B</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-800/70 font-mono text-[11px]">
                  <tr>
                    <td class="py-1.5 px-2.5 font-sans text-slate-300">Status</td>
                    <td id="mz-m-status-a" class="py-1.5 px-2.5 text-right text-slate-400">Ready</td>
                    <td id="mz-m-status-b" class="py-1.5 px-2.5 text-right text-slate-400">Ready</td>
                  </tr>
                  <tr>
                    <td class="py-1.5 px-2.5 font-sans text-slate-300">Steps Taken</td>
                    <td id="mz-m-steps-a" class="py-1.5 px-2.5 text-right text-slate-100">0</td>
                    <td id="mz-m-steps-b" class="py-1.5 px-2.5 text-right text-slate-100">0</td>
                  </tr>
                  <tr id="mz-search-row" class="hidden">
                    <td class="py-1.5 px-2.5 font-sans text-slate-300" title="Exploring, plus the walk back to Start">Search Steps</td>
                    <td id="mz-m-search-a" class="py-1.5 px-2.5 text-right text-slate-100">—</td>
                    <td id="mz-m-search-b" class="py-1.5 px-2.5 text-right text-slate-100">—</td>
                  </tr>
                  <tr id="mz-fast-run-row" class="hidden">
                    <td class="py-1.5 px-2.5 font-sans text-slate-300" title="From Start to Exit, after the search">Fast Run Steps</td>
                    <td id="mz-m-fast-run-a" class="py-1.5 px-2.5 text-right text-slate-100">—</td>
                    <td id="mz-m-fast-run-b" class="py-1.5 px-2.5 text-right text-slate-100">—</td>
                  </tr>
                  <tr>
                    <td class="py-1.5 px-2.5 font-sans text-slate-300" title="What a robot would take in a real maze to find its way, walk back included">Search Time</td>
                    <td id="mz-m-search-time-a" class="py-1.5 px-2.5 text-right text-slate-100">—</td>
                    <td id="mz-m-search-time-b" class="py-1.5 px-2.5 text-right text-slate-100">—</td>
                  </tr>
                  <tr>
                    <td class="py-1.5 px-2.5 font-sans text-slate-300" title="What a robot would take in a real maze from Start to Exit, once it knows the way">Run Time</td>
                    <td id="mz-m-run-time-a" class="py-1.5 px-2.5 text-right text-slate-100">—</td>
                    <td id="mz-m-run-time-b" class="py-1.5 px-2.5 text-right text-slate-100">—</td>
                  </tr>
                  <tr>
                    <td class="py-1.5 px-2.5 font-sans text-slate-300">Cells Explored</td>
                    <td id="mz-m-exp-a" class="py-1.5 px-2.5 text-right text-slate-100">0</td>
                    <td id="mz-m-exp-b" class="py-1.5 px-2.5 text-right text-slate-100">0</td>
                  </tr>
                  <tr>
                    <td class="py-1.5 px-2.5 font-sans text-slate-300">Backtrack Count</td>
                    <td id="mz-m-bt-a" class="py-1.5 px-2.5 text-right text-slate-100">0</td>
                    <td id="mz-m-bt-b" class="py-1.5 px-2.5 text-right text-slate-100">0</td>
                  </tr>
                  <tr>
                    <td class="py-1.5 px-2.5 font-sans text-slate-300" title="shortestPathLength / stepsTaken">Optimal Ratio</td>
                    <td id="mz-m-ratio-a" class="py-1.5 px-2.5 text-right text-slate-100">—</td>
                    <td id="mz-m-ratio-b" class="py-1.5 px-2.5 text-right text-slate-100">—</td>
                  </tr>
                  <tr id="mz-route-taken-row" class="hidden">
                    <td class="py-1.5 px-2.5 font-sans text-slate-300" title="1 is the shortest route. A mouse that cuts corners can be quicker on a longer one.">Route Taken</td>
                    <td id="mz-m-route-a" class="py-1.5 px-2.5 text-right text-slate-100">—</td>
                    <td id="mz-m-route-b" class="py-1.5 px-2.5 text-right text-slate-100">—</td>
                  </tr>
                  <tr>
                    <td class="py-1.5 px-2.5 font-sans text-slate-300" title="How long this device computed">Solve Time</td>
                    <td id="mz-m-time-a" class="py-1.5 px-2.5 text-right text-slate-100">0.00 ms</td>
                    <td id="mz-m-time-b" class="py-1.5 px-2.5 text-right text-slate-100">0.00 ms</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <!-- Live Per-Step AI Logits Readout [N, E, S, W] -->
            <div id="mz-logits-panel" class="hidden rounded-lg bg-slate-900/75 border border-slate-800 px-2.5 py-2 space-y-1">
              <div id="mz-logits-title" class="text-[10px] font-semibold uppercase tracking-wider text-violet-300"></div>
              <div id="mz-logits-row-a" class="hidden items-center justify-between text-[11px] font-mono">
                <span class="text-sky-300">Mouse A:</span>
                <span id="mz-logits-val-a" class="text-slate-200"></span>
              </div>
              <div id="mz-logits-row-b" class="hidden items-center justify-between text-[11px] font-mono">
                <span class="text-orange-300">Mouse B:</span>
                <span id="mz-logits-val-b" class="text-slate-200"></span>
              </div>
            </div>

            <!-- What a mouse that questions its route has thought in this run -->
            ${thoughtListHtml('A')}
            ${thoughtListHtml('B')}
          </section>
        </aside>

        <!-- Dual-Layer Canvas Viewport -->
        <main id="mz-viewport" class="relative flex-1 min-h-[300px] bg-slate-950 overflow-hidden">
          <canvas id="mz-maze-canvas" class="absolute inset-0 w-full h-full block"></canvas>
          <canvas id="mz-overlay-canvas" class="absolute inset-0 w-full h-full block pointer-events-none"></canvas>

          <!-- Full-Viewport File Drop Overlay -->
          <div id="mz-drag-overlay" class="hidden pointer-events-none absolute inset-3 rounded-2xl border-2 border-dashed border-violet-400/80 bg-slate-950/75 backdrop-blur-sm z-40 items-center justify-center">
            <div class="text-center px-6 py-4 rounded-xl bg-slate-900/95 border border-violet-500/40 shadow-2xl">
              <div class="text-sm font-semibold text-violet-200">Drop <span class="font-mono">.safetensors</span> Model or <span class="font-mono">.json</span> Debug Run</div>
              <div class="text-xs text-slate-400 mt-1">Parsed 100% locally in your browser</div>
            </div>
          </div>

          <!-- The newest thought of each mouse that questions its route, and the toast below them -->
          <div class="pointer-events-none absolute top-3 inset-x-3 z-30 flex flex-col items-center gap-1.5 text-xs font-medium">
            ${thoughtStripHtml('A')}
            ${thoughtStripHtml('B')}
            <div id="mz-toast" class="${TOAST_CLASS} opacity-0 bg-slate-900/95 border-slate-700 text-slate-100"></div>
          </div>

          <!-- Bottom Legend & Coordinate Readout -->
          <div class="pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 z-10">
            <div class="flex flex-wrap items-center gap-3 px-3 py-1.5 rounded-lg bg-slate-900/85 border border-slate-800/90 backdrop-blur text-[11px] text-slate-300">
              <span class="inline-flex items-center gap-1.5">
                <span class="w-2.5 h-2.5 rounded-full bg-emerald-400"></span>Start
              </span>
              <span class="inline-flex items-center gap-1.5">
                <span class="w-2.5 h-2.5 rounded-sm bg-amber-400"></span><span id="mz-legend-exit"></span>
              </span>
              <span id="mz-legend-routes" class="contents"></span>
              <span id="mz-legend-a" class="inline-flex items-center gap-1.5">
                <span class="w-2.5 h-2.5 rounded-full bg-sky-400"></span>Mouse A
              </span>
              <span id="mz-legend-b" class="inline-flex items-center gap-1.5">
                <span class="w-2.5 h-2.5 rounded-full bg-orange-400"></span>Mouse B
              </span>
              <span class="hidden sm:inline text-slate-500">· Scroll to Zoom · Drag to Pan</span>
            </div>

            <div class="flex items-center gap-2">
              <button id="mz-mobile-fit" type="button" class="md:hidden pointer-events-auto px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-700 text-[11px] text-slate-200">
                Fit View
              </button>
              <div id="mz-hover-coord" class="px-2.5 py-1.5 rounded-lg bg-slate-900/85 border border-slate-800/90 backdrop-blur font-mono text-[11px] text-slate-400">
                Cell —
              </div>
            </div>
          </div>
        </main>
      </div>

      <!-- Standardized AI Contract Modal -->
      <div id="mz-contract-modal" class="hidden fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm items-center justify-center p-4">
        <div class="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl bg-slate-900 border border-slate-700/90 shadow-2xl overflow-hidden select-text">
          <div class="flex items-center justify-between px-5 py-3.5 border-b border-slate-800 bg-slate-900/95 shrink-0">
            <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
              ${MODEL_CONTRACTS.map(
                ({ version }) =>
                  `<span class="px-2 py-0.5 rounded text-xs font-mono font-semibold bg-violet-500/20 text-violet-300 border border-violet-500/35">${version}</span>`,
              ).join('\n              ')}
              <h3 class="text-sm font-bold text-slate-100">Observation &amp; Action Tensor Contract</h3>
            </div>
            <button id="mz-close-modal" type="button" class="px-2.5 py-1 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer">
              Close (Esc)
            </button>
          </div>

          <div class="p-5 overflow-y-auto space-y-4 text-xs text-slate-300 leading-relaxed">
            <p class="text-slate-300">
              Train a policy network in PyTorch, JAX, or NumPy and export weights to <code class="font-mono text-violet-300">.safetensors</code>.
              Mauze parses the binary header and runs inference 100% locally in TypeScript.
            </p>
            <p class="text-slate-300">
              <code class="font-mono text-violet-300">${MAUZE_AI_V2.version}</code> has a wider window than
              <code class="font-mono text-violet-300">${MAUZE_AI_V1.version}</code>.
              <code class="font-mono text-violet-300">${MAUZE_AI_V3.version}</code> has the same inputs as
              ${MAUZE_AI_V2.version}, and the app also keeps a map of every cell the mouse has seen.
              Name the one you trained for in the file's metadata. A file that names none is read as ${MAUZE_AI_V1.version}.
            </p>
            <p class="text-slate-300">
              <code class="font-mono text-violet-300">${MAUZE_AI_V4.version}</code> plays another game. The mouse sees only the walls of
              the cell it stands in. It explores until the shortest route is proven, walks back to the start and runs that
              route. The model picks where to explore next: it gets ${MAUZE_AI_V4.observationDim} numbers about one unexplored opening at a time
              and answers with one score, and the mouse walks to the lowest. The README lists the ${MAUZE_AI_V4.observationDim} numbers.
            </p>
            <p class="text-slate-300">
              <code class="font-mono text-violet-300">${MAUZE_AI_V5.version}</code> is that game by the clock. The mouse sees ahead,
              straight on and along both diagonals, and cuts corners. The model gets ${MAUZE_AI_V5.observationDim} numbers about one place to look
              from at a time, and the mouse drives to the lowest score. The README lists those numbers too.
              <code class="font-mono text-violet-300">${MAUZE_AI_V6.version}</code> has the same inputs, for a mouse that questions
              its route: it goes back through the exit's other way in, compares, and then tries its first path again.
            </p>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div class="rounded-xl bg-slate-950/80 border border-slate-800 p-3 space-y-1.5">
                <div class="font-semibold text-sky-300">Observation Input, ${MAUZE_AI_V1.version} to ${MAUZE_AI_V3.version}: <code class="font-mono">float32</code></div>
                <ul class="space-y-1 text-[11px] font-mono text-slate-300">
                  <li><span class="text-slate-500">[0..4)</span>   Local walls [N, E, S, W] (1=wall, 0=open)</li>
                  <li><span class="text-slate-500">[4..6)</span>   Exit vector [Δx/(W-1), Δy/(H-1)]</li>
                  <li><span class="text-slate-500">[6..8)</span>   Exit unit bearing [Δx/d, Δy/d]</li>
                  <li><span class="text-slate-500">[8..12)</span>  Reverse step mask [cameN,E,S,W]</li>
                  ${WINDOW_CONTRACTS
                    .map(
                      ({ version, windowSize, observationDim }) =>
                        `<li><span class="text-slate-500">[12..${observationDim})</span> ${version}: ego patch <code class="text-violet-300">[5, ${windowSize}, ${windowSize}]</code></li>`,
                    )
                    .join('\n                  ')}
                  <li>Patch planes 0..3 = N/E/S/W walls, plane 4 = min(1, visits×0.25)</li>
                </ul>
              </div>

              <div class="rounded-xl bg-slate-950/80 border border-slate-800 p-3 space-y-1.5">
                <div class="font-semibold text-emerald-300">Action Output, ${MAUZE_AI_V1.version} to ${MAUZE_AI_V3.version}: <code class="font-mono">float32[4]</code></div>
                <ul class="space-y-1 text-[11px] text-slate-300">
                  <li>4 raw logits mapped to <code class="font-mono text-emerald-200">[N, E, S, W]</code>.</li>
                  <li>Blocked walls are masked to <code class="font-mono">-Infinity</code> automatically.</li>
                  <li><strong>${MAUZE_AI_V3.version}:</strong> so is every way that the map proves cannot lead to the exit. With one way left, the model is not asked.</li>
                  <li><strong>Guardrails:</strong> Step limit cap (<code class="font-mono">min(25k, 4·W·H)</code>) + directed-edge stagnation loop detector.</li>
                  <li><strong>Dtypes:</strong> <code class="font-mono">F32</code>, <code class="font-mono">F16</code>, <code class="font-mono">BF16</code>, <code class="font-mono">I8</code>.</li>
                </ul>
              </div>
            </div>

            <div class="space-y-1.5">
              <div class="font-semibold text-slate-200">PyTorch Export Example: ${MAUZE_AI_V1.version}</div>
              <pre class="p-3 rounded-xl bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-200 overflow-x-auto">import torch.nn as nn
from safetensors.torch import save_file

model = nn.Sequential(
    nn.Linear(${MAUZE_AI_V1.observationDim}, 128),
    nn.ReLU(),
    nn.Linear(128, 64),
    nn.ReLU(),
    nn.Linear(64, 4),  # [N, E, S, W] logits
)
save_file(model.state_dict(), "my_mouse.safetensors", metadata={"contract": "${MAUZE_AI_V1.version}", "activation": "relu"})</pre>
            </div>

            <div class="space-y-1.5">
              <div class="font-semibold text-slate-200">The Same Network for ${MAUZE_AI_V2.version} and ${MAUZE_AI_V3.version}</div>
              <pre class="p-3 rounded-xl bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-200 overflow-x-auto">model = nn.Sequential(
    nn.Linear(${MAUZE_AI_V2.observationDim}, 128),
    nn.ReLU(),
    nn.Linear(128, 64),
    nn.ReLU(),
    nn.Linear(64, 4),  # [N, E, S, W] logits
)
save_file(model.state_dict(), "my_mouse.safetensors", metadata={"contract": "${MAUZE_AI_V2.version}", "activation": "relu"})  # or "${MAUZE_AI_V3.version}"</pre>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-t border-slate-800 bg-slate-900/95 shrink-0">
            <span class="text-[11px] text-slate-400">Need a working <code class="font-mono">.safetensors</code> file to test right now?</span>
            <div class="flex items-center gap-2">
              <button id="mz-download-demo-st" type="button" class="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition cursor-pointer">
                Download Demo .safetensors
              </button>
              <button id="mz-load-demo-st" type="button" class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-violet-500 hover:bg-violet-400 text-slate-950 transition cursor-pointer">
                Load Demo AI into Arena
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    container.appendChild(root);

    // Grab element refs
    this.rootElement = root;
    this.tourButton = root.querySelector('#mz-tour-btn') as HTMLButtonElement;
    this.mazeCanvas = root.querySelector('#mz-maze-canvas') as HTMLCanvasElement;
    this.overlayCanvas = root.querySelector('#mz-overlay-canvas') as HTMLCanvasElement;
    this.canvasViewport = root.querySelector('#mz-viewport') as HTMLElement;

    this.seedInput = root.querySelector('#mz-seed-input') as HTMLInputElement;
    this.genSelect = root.querySelector('#mz-gen-select') as HTMLSelectElement;
    this.animateCarveCheckbox = root.querySelector('#mz-animate-carve') as HTMLInputElement;
    this.povCheckbox = root.querySelector('#mz-pov') as HTMLInputElement;
    this.followCheckbox = root.querySelector('#mz-follow') as HTMLInputElement;
    this.followHint = root.querySelector('#mz-follow-hint') as HTMLElement;
    this.mousePicker = root.querySelector('#mz-mouse-picker') as HTMLElement;
    this.mouseButtons = {
      A: root.querySelector('#mz-pick-a') as HTMLButtonElement,
      B: root.querySelector('#mz-pick-b') as HTMLButtonElement,
    };
    this.solverASelect = root.querySelector('#mz-solver-a') as HTMLSelectElement;
    this.solverBSelect = root.querySelector('#mz-solver-b') as HTMLSelectElement;

    this.aiDropzone = root.querySelector('#mz-ai-dropzone') as HTMLElement;
    this.aiErrorCard = root.querySelector('#mz-ai-error') as HTMLElement;
    this.aiErrorMessage = root.querySelector('#mz-ai-error-msg') as HTMLElement;
    this.aiModelCard = root.querySelector('#mz-ai-model-card') as HTMLElement;
    this.aiModelTitle = root.querySelector('#mz-ai-model-title') as HTMLElement;
    this.aiModelStats = root.querySelector('#mz-ai-model-stats') as HTMLElement;
    this.aiModelShapesPre = root.querySelector('#mz-ai-model-shapes') as HTMLElement;
    this.contractModal = root.querySelector('#mz-contract-modal') as HTMLElement;
    this.aiInfoDialog = createAiInfoDialog(config.solvers);
    root.appendChild(this.aiInfoDialog);

    this.solverLoadingRow = root.querySelector('#mz-solver-loading') as HTMLElement;
    this.solverLoadingLabel = root.querySelector('#mz-solver-loading-label') as HTMLElement;
    this.releaseBtn = root.querySelector('#mz-release-btn') as HTMLButtonElement;
    this.playPauseBtn = root.querySelector('#mz-play-pause') as HTMLButtonElement;
    this.playPauseLabel = root.querySelector('#mz-play-pause-label') as HTMLElement;
    this.stepBackBtn = root.querySelector('#mz-step-backward') as HTMLButtonElement;
    this.stepBtn = root.querySelector('#mz-step-forward') as HTMLButtonElement;
    this.restartBtn = root.querySelector('#mz-restart') as HTMLButtonElement;
    this.skipEndBtn = root.querySelector('#mz-skip-end') as HTMLButtonElement;
    this.exportBtn = root.querySelector('#mz-export-json') as HTMLButtonElement;
    this.speedSlider = root.querySelector('#mz-speed-slider') as HTMLInputElement;
    this.speedBadge = root.querySelector('#mz-speed-badge') as HTMLElement;

    this.phaseBadge = root.querySelector('#mz-phase-badge') as HTMLElement;
    this.stepCounterEl = root.querySelector('#mz-step-counter') as HTMLElement;
    this.progressBarFill = root.querySelector('#mz-progress-fill') as HTMLElement;
    this.mazeSummaryBadge = root.querySelector('#mz-summary-badge') as HTMLElement;
    this.importedBadge = root.querySelector('#mz-imported-badge') as HTMLElement;
    this.legendExitLabel = root.querySelector('#mz-legend-exit') as HTMLElement;
    this.legendRoutes = root.querySelector('#mz-legend-routes') as HTMLElement;
    this.legendMouseAItem = root.querySelector('#mz-legend-a') as HTMLElement;
    this.legendMouseBItem = root.querySelector('#mz-legend-b') as HTMLElement;
    this.hoverCoordBadge = root.querySelector('#mz-hover-coord') as HTMLElement;
    this.zoomBadge = root.querySelector('#mz-zoom-badge') as HTMLElement;
    this.copyLinkBtnLabel = root.querySelector('#mz-copy-link-label') as HTMLElement;
    this.dragOverlay = root.querySelector('#mz-drag-overlay') as HTMLElement;

    this.colHeaderA = root.querySelector('#mz-col-a') as HTMLElement;
    this.colHeaderB = root.querySelector('#mz-col-b') as HTMLElement;
    this.metricStatusA = root.querySelector('#mz-m-status-a') as HTMLElement;
    this.metricStatusB = root.querySelector('#mz-m-status-b') as HTMLElement;
    this.metricStepsA = root.querySelector('#mz-m-steps-a') as HTMLElement;
    this.metricStepsB = root.querySelector('#mz-m-steps-b') as HTMLElement;
    this.legStepsRows = [...root.querySelectorAll<HTMLElement>('#mz-search-row, #mz-fast-run-row')];
    this.metricSearch = {
      A: root.querySelector('#mz-m-search-a') as HTMLElement,
      B: root.querySelector('#mz-m-search-b') as HTMLElement,
    };
    this.metricFastRun = {
      A: root.querySelector('#mz-m-fast-run-a') as HTMLElement,
      B: root.querySelector('#mz-m-fast-run-b') as HTMLElement,
    };
    this.metricSearchTime = {
      A: root.querySelector('#mz-m-search-time-a') as HTMLElement,
      B: root.querySelector('#mz-m-search-time-b') as HTMLElement,
    };
    this.metricRunTime = {
      A: root.querySelector('#mz-m-run-time-a') as HTMLElement,
      B: root.querySelector('#mz-m-run-time-b') as HTMLElement,
    };
    this.metricExploredA = root.querySelector('#mz-m-exp-a') as HTMLElement;
    this.metricExploredB = root.querySelector('#mz-m-exp-b') as HTMLElement;
    this.metricBacktrackA = root.querySelector('#mz-m-bt-a') as HTMLElement;
    this.metricBacktrackB = root.querySelector('#mz-m-bt-b') as HTMLElement;
    this.routeLengthsLabel = root.querySelector('#mz-route-lengths-label') as HTMLElement;
    this.routeTakenRow = root.querySelector('#mz-route-taken-row') as HTMLElement;
    this.metricRouteA = root.querySelector('#mz-m-route-a') as HTMLElement;
    this.metricRouteB = root.querySelector('#mz-m-route-b') as HTMLElement;
    this.metricRatioA = root.querySelector('#mz-m-ratio-a') as HTMLElement;
    this.metricRatioB = root.querySelector('#mz-m-ratio-b') as HTMLElement;
    this.metricTimeA = root.querySelector('#mz-m-time-a') as HTMLElement;
    this.metricTimeB = root.querySelector('#mz-m-time-b') as HTMLElement;
    this.metricOptimalLength = root.querySelector('#mz-optimal-len') as HTMLElement;

    this.logitsPanel = root.querySelector('#mz-logits-panel') as HTMLElement;
    this.logitsTitle = root.querySelector('#mz-logits-title') as HTMLElement;
    this.logitsRowA = root.querySelector('#mz-logits-row-a') as HTMLElement;
    this.logitsValuesA = root.querySelector('#mz-logits-val-a') as HTMLElement;
    this.logitsRowB = root.querySelector('#mz-logits-row-b') as HTMLElement;
    this.logitsValuesB = root.querySelector('#mz-logits-val-b') as HTMLElement;

    this.thoughtViews = { A: new ThoughtsView(root, 'A'), B: new ThoughtsView(root, 'B') };
    this.toastEl = root.querySelector('#mz-toast') as HTMLElement;

    // Populate Size Preset Buttons
    const sizeGrid = root.querySelector('#mz-size-grid') as HTMLElement;
    for (const preset of Object.values(MAZE_SIZE_PRESETS)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.innerHTML = `
        <div class="text-xs font-semibold leading-tight">${preset.label}</div>
        <div class="text-[10px] font-mono opacity-75">${preset.width}×${preset.height}</div>
      `;
      btn.addEventListener('click', () => callbacks.onSelectSize(preset.key));
      sizeGrid.appendChild(btn);
      this.sizeButtons.set(preset.key, btn);
    }

    const routesGroup = root.querySelector('#mz-routes') as HTMLElement;
    for (const count of ROUTE_COUNTS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = String(count);
      btn.addEventListener('click', () => callbacks.onSelectRoutes(count));
      routesGroup.appendChild(btn);
      this.routeButtons.set(count, btn);
    }

    this.populateGenerators(config.generators, config.initialGen);
    this.populateSolvers(config.solvers, config.initialSolverA, config.initialSolverB);

    this.seedInput.value = config.initialSeed;
    this.animateCarveCheckbox.checked = config.initialAnimateCarve;
    this.setActiveSize(config.initialSize);
    this.setSpeedIndex(config.initialSpeedIndex);

    // Wire Generator & Seed Events
    this.genSelect.addEventListener('change', () => {
      callbacks.onSelectGenerator(this.genSelect.value);
    });

    this.animateCarveCheckbox.addEventListener('change', () => {
      callbacks.onToggleAnimateCarve(this.animateCarveCheckbox.checked);
    });

    this.povCheckbox.addEventListener('change', () => callbacks.onTogglePov(this.povCheckbox.checked));
    this.followCheckbox.addEventListener('change', () => callbacks.onToggleFollow(this.followCheckbox.checked));
    this.mouseButtons.A.addEventListener('click', () => callbacks.onSelectMouse('A'));
    this.mouseButtons.B.addEventListener('click', () => callbacks.onSelectMouse('B'));

    const submitSeed = () => {
      const trimmed = this.seedInput.value.trim();
      if (trimmed) {
        callbacks.onApplySeed(trimmed);
      }
    };
    (root.querySelector('#mz-apply-seed') as HTMLButtonElement).addEventListener('click', submitSeed);
    this.seedInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitSeed();
      }
    });

    (root.querySelector('#mz-new-maze') as HTMLButtonElement).addEventListener('click', () => {
      callbacks.onRandomizeMaze();
    });

    // Wire BYO .safetensors Dropzone & Modal
    const safetensorsInput = root.querySelector('#mz-safetensors-input') as HTMLInputElement;
    this.aiDropzone.addEventListener('click', () => {
      safetensorsInput.value = '';
      safetensorsInput.click();
    });
    this.aiDropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        safetensorsInput.value = '';
        safetensorsInput.click();
      }
    });
    safetensorsInput.addEventListener('change', () => {
      const file = safetensorsInput.files?.[0];
      if (file) {
        callbacks.onUploadSafetensorsFile(file);
      }
    });

    this.aiDropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      this.aiDropzone.classList.add('border-violet-400', 'bg-violet-950/30');
    });
    this.aiDropzone.addEventListener('dragleave', () => {
      this.aiDropzone.classList.remove('border-violet-400', 'bg-violet-950/30');
    });
    this.aiDropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.aiDropzone.classList.remove('border-violet-400', 'bg-violet-950/30');
      this.setDragOverlayVisible(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        this.routeDroppedFile(file, callbacks);
      }
    });

    (root.querySelector('#mz-ai-error-dismiss') as HTMLButtonElement).addEventListener('click', () => {
      this.clearAiValidationError();
    });

    const openModal = () => {
      callbacks.onModalOpen?.();
      this.contractModal.classList.remove('hidden');
      this.contractModal.classList.add('flex');
    };
    const closeModal = () => {
      this.contractModal.classList.add('hidden');
      this.contractModal.classList.remove('flex');
    };

    this.tourButton.addEventListener('click', () => callbacks.onStartTour?.());
    (root.querySelector('#mz-open-spec-top') as HTMLButtonElement).addEventListener('click', openModal);
    (root.querySelector('#mz-open-spec-card') as HTMLButtonElement).addEventListener('click', openModal);
    (root.querySelector('#mz-ai-error-spec') as HTMLButtonElement).addEventListener('click', openModal);
    (root.querySelector('#mz-close-modal') as HTMLButtonElement).addEventListener('click', closeModal);
    this.contractModal.addEventListener('click', (e) => {
      if (e.target === this.contractModal) closeModal();
    });

    (root.querySelector('#mz-ai-info-btn') as HTMLButtonElement).addEventListener('click', () => {
      callbacks.onModalOpen?.();
      this.aiInfoDialog.showModal();
    });

    (root.querySelector('#mz-load-demo-st') as HTMLButtonElement).addEventListener('click', () => {
      closeModal();
      callbacks.onLoadDemoSafetensors();
    });
    (root.querySelector('#mz-download-demo-st') as HTMLButtonElement).addEventListener('click', () => {
      callbacks.onDownloadDemoSafetensors();
    });

    // Solver Dropdowns & Playback
    this.solverASelect.addEventListener('change', () => {
      callbacks.onSelectSolverA(this.solverASelect.value);
    });
    this.solverBSelect.addEventListener('change', () => {
      callbacks.onSelectSolverB(this.solverBSelect.value);
    });

    this.releaseBtn.addEventListener('click', () => callbacks.onReleaseMice());
    this.playPauseBtn.addEventListener('click', () => callbacks.onTogglePlayPause());
    this.stepBackBtn.addEventListener('click', () => callbacks.onStepBackward());
    this.stepBtn.addEventListener('click', () => callbacks.onStepForward());
    this.restartBtn.addEventListener('click', () => callbacks.onRestart());
    this.skipEndBtn.addEventListener('click', () => callbacks.onSkipToEnd());

    this.speedSlider.addEventListener('input', () => {
      const idx = Number(this.speedSlider.value);
      this.speedBadge.textContent = SPEED_OPTIONS[idx]?.label ?? '1x';
      callbacks.onSpeedChange(idx);
    });

    // Share & JSON Export/Import
    (root.querySelector('#mz-copy-link') as HTMLButtonElement).addEventListener('click', () => {
      callbacks.onCopyShareUrl();
    });
    this.exportBtn.addEventListener('click', () => {
      callbacks.onExportJson();
    });

    const importInput = root.querySelector('#mz-import-input') as HTMLInputElement;
    (root.querySelector('#mz-import-json') as HTMLButtonElement).addEventListener('click', () => {
      importInput.value = '';
      importInput.click();
    });
    importInput.addEventListener('change', () => {
      const file = importInput.files?.[0];
      if (file) {
        callbacks.onImportJsonFile(file);
      }
    });

    // Camera toolbar buttons
    (root.querySelector('#mz-fit-view') as HTMLButtonElement).addEventListener('click', () => {
      callbacks.onResetCamera();
    });
    (root.querySelector('#mz-mobile-fit') as HTMLButtonElement).addEventListener('click', () => {
      callbacks.onResetCamera();
    });
    (root.querySelector('#mz-zoom-in') as HTMLButtonElement).addEventListener('click', () => {
      callbacks.onZoomStep(1.3);
    });
    (root.querySelector('#mz-zoom-out') as HTMLButtonElement).addEventListener('click', () => {
      callbacks.onZoomStep(1 / 1.3);
    });

    // Global Window Drag-and-Drop (.safetensors or .json)
    let dragDepth = 0;
    window.addEventListener('dragenter', (e) => {
      if (e.dataTransfer?.types.includes('Files')) {
        callbacks.onFileDragStart?.();
        dragDepth++;
        this.setDragOverlayVisible(true);
      }
    });
    window.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    window.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        this.setDragOverlayVisible(false);
      }
    });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      this.setDragOverlayVisible(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        this.routeDroppedFile(file, callbacks);
      }
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (this.aiInfoDialog.open) return;

      if (e.key === 'Escape' && !this.contractModal.classList.contains('hidden')) {
        e.preventDefault();
        closeModal();
        return;
      }

      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

      if (e.code === 'Space') {
        e.preventDefault();
        callbacks.onTogglePlayPause();
      } else if (e.code === 'ArrowRight' || e.key === '.') {
        e.preventDefault();
        callbacks.onStepForward();
      } else if (e.code === 'ArrowLeft' || e.key === ',') {
        e.preventDefault();
        callbacks.onStepBackward();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        callbacks.onRestart();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        callbacks.onResetCamera();
      }
    });
  }

  private setDragOverlayVisible(visible: boolean): void {
    this.dragOverlay.classList.toggle('hidden', !visible);
    this.dragOverlay.classList.toggle('flex', visible);
  }

  private routeDroppedFile(file: File, callbacks: ControlsCallbacks): void {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.safetensors')) {
      callbacks.onUploadSafetensorsFile(file);
    } else if (lower.endsWith('.json')) {
      callbacks.onImportJsonFile(file);
    } else {
      this.showAiValidationError(
        `Unsupported file "${file.name}". Upload a .safetensors model file or a .json debug run.`,
      );
      this.showToast(`Unsupported file type: ${file.name}`, 'error');
    }
  }

  showAiValidationError(message: string): void {
    this.aiErrorMessage.textContent = message;
    this.aiErrorCard.classList.remove('hidden');
  }

  clearAiValidationError(): void {
    this.aiErrorCard.classList.add('hidden');
    this.aiErrorMessage.textContent = '';
  }

  showLoadedAiModel(meta: AiModelMetadata): void {
    this.clearAiValidationError();
    this.aiModelCard.classList.remove('hidden');
    this.aiModelTitle.textContent = meta.filename;
    this.aiModelStats.textContent = `${meta.architecture} · ${meta.dtypes.join('/')} · ${meta.parameterCount.toLocaleString()} params (${formatBytes(meta.byteSize)})`;

    const shapeLines = Object.entries(meta.tensorShapes).map(
      ([name, info]) => `${name}: ${info.dtype} [${info.shape.join(', ')}]`,
    );
    this.aiModelShapesPre.textContent = shapeLines.join('\n');
  }

  /** Say what the mice are waiting for and hold back the actions that need it; null when done. */
  setSolverLoading(message: string | null): void {
    const loading = message !== null;
    this.solverLoadingRow.classList.toggle('hidden', !loading);
    this.solverLoadingRow.classList.toggle('flex', loading);
    this.solverLoadingLabel.textContent = message ?? '';
    const held = [this.releaseBtn, this.playPauseBtn, this.restartBtn, this.skipEndBtn, this.exportBtn];
    for (const button of held) {
      button.disabled = loading;
    }
    this.isLoading = loading;
    this.updateStepButtons();
  }

  private updateStepButtons(): void {
    this.stepBackBtn.disabled = this.isLoading || this.isAtFirstStep;
    this.stepBtn.disabled = this.isLoading || this.isAtLastStep;
  }

  populateGenerators(generators: MazeGeneratorPlugin[], selectedId: string): void {
    this.genSelect.innerHTML = '';
    for (const gen of generators) {
      const opt = document.createElement('option');
      opt.value = gen.id;
      opt.textContent = gen.name;
      this.genSelect.appendChild(opt);
    }
    this.genSelect.value = selectedId;
  }

  populateSolvers(solvers: MazeSolverPlugin[], selectedA: string, selectedB: string): void {
    this.solverASelect.innerHTML = '';
    this.solverBSelect.innerHTML = '';

    const noneOpt = document.createElement('option');
    noneOpt.value = NONE_SOLVER_ID;
    noneOpt.textContent = 'None (Solo — 1 Mouse)';
    this.solverBSelect.appendChild(noneOpt);

    for (const solver of solvers) {
      const prefix = solver.category === 'ai' ? '[AI] ' : '';
      const optA = document.createElement('option');
      optA.value = solver.id;
      optA.textContent = `${prefix}${solver.name}`;
      this.solverASelect.appendChild(optA);

      const optB = document.createElement('option');
      optB.value = solver.id;
      optB.textContent = `${prefix}${solver.name}`;
      this.solverBSelect.appendChild(optB);
    }

    if (Array.from(this.solverASelect.options).some((o) => o.value === selectedA)) {
      this.solverASelect.value = selectedA;
    }
    if (Array.from(this.solverBSelect.options).some((o) => o.value === selectedB)) {
      this.solverBSelect.value = selectedB;
    }
  }

  syncControlsState(params: {
    seed: string;
    size: MazeSizeKey | 'custom';
    gen: string;
    routeLengths: number[];
    solverA: string;
    solverB: string;
    isImported?: boolean;
  }): void {
    if (document.activeElement !== this.seedInput) {
      this.seedInput.value = params.seed;
    }
    this.setActiveSize(params.size);
    this.showRoutes(params.routeLengths);
    if (Array.from(this.genSelect.options).some((o) => o.value === params.gen)) {
      this.genSelect.value = params.gen;
    }
    if (Array.from(this.solverASelect.options).some((o) => o.value === params.solverA)) {
      this.solverASelect.value = params.solverA;
    }
    if (Array.from(this.solverBSelect.options).some((o) => o.value === params.solverB)) {
      this.solverBSelect.value = params.solverB;
    }

    if (params.isImported) {
      this.importedBadge.classList.remove('hidden');
      this.importedBadge.classList.add('inline-flex');
    } else {
      this.importedBadge.classList.add('hidden');
      this.importedBadge.classList.remove('inline-flex');
    }
  }

  setActiveSize(active: MazeSizeKey | 'custom'): void {
    for (const [key, btn] of this.sizeButtons.entries()) {
      btn.className = choiceButtonClass(key === active);
    }
  }

  private showRoutes(routeLengths: number[]): void {
    this.routeLengths = routeLengths;
    const active = routeLengths.length;
    for (const [count, btn] of this.routeButtons.entries()) {
      btn.className = `${choiceButtonClass(count === active)} text-xs font-semibold`;
      btn.setAttribute('aria-pressed', String(count === active));
    }
    this.legendExitLabel.textContent = active === 1 ? 'Exit (Top 10% Farthest)' : 'Exit (Two Ways In)';
    this.routeLengthsLabel.textContent = active === 1 ? 'Shortest Path' : 'Routes';
    const looks = ROUTE_LOOKS[active as RouteCount];
    this.legendRoutes.innerHTML = looks
      .map(({ name, color }) => `<span class="inline-flex items-center gap-1.5"><span class="w-3.5 h-1 rounded-full" style="background: ${color}"></span>${name}</span>`)
      .join('');
    const lengths = looks.map(({ color }, i) => `<span style="color: ${color}">${routeLengths[i]}</span>`);
    this.metricOptimalLength.innerHTML = `${lengths.join(' · ')} steps`;
    this.routeTakenRow.classList.toggle('hidden', active === 1);
  }

  setSpeedIndex(speedIndex: number): void {
    this.speedSlider.value = String(speedIndex);
    this.speedBadge.textContent = SPEED_OPTIONS[speedIndex]?.label ?? '1x';
  }

  updateZoomRatio(ratio: number): void {
    this.zoomBadge.textContent = `${Math.round(ratio * 100)}%`;
  }

  updateHoverCell(cell: { x: number; y: number } | null, mazeWidth: number, mazeHeight: number): void {
    if (!cell) {
      this.hoverCoordBadge.textContent = `${mazeWidth}×${mazeHeight} · Cell —`;
    } else {
      this.hoverCoordBadge.textContent = `${mazeWidth}×${mazeHeight} · (${cell.x}, ${cell.y})`;
    }
  }

  markLinkCopied(): void {
    if (this.copyResetTimer !== null) {
      window.clearTimeout(this.copyResetTimer);
    }
    this.copyLinkBtnLabel.textContent = 'Copied!';
    this.copyResetTimer = window.setTimeout(() => {
      this.copyLinkBtnLabel.textContent = 'Share Link';
      this.copyResetTimer = null;
    }, 1800);
  }

  showToast(message: string, tone: 'info' | 'error' = 'info'): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastEl.textContent = message;
    const colors =
      tone === 'error'
        ? 'bg-rose-950/95 border-rose-500/60 text-rose-200'
        : 'bg-slate-900/95 border-sky-500/40 text-slate-100';
    this.toastEl.className = `${TOAST_CLASS} opacity-100 ${colors}`;

    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('opacity-100');
      this.toastEl.classList.add('opacity-0');
      this.toastTimer = null;
    }, 3200);
  }

  /** Show which mouse is picked, or null while there is nothing to pick one for. */
  showPickedMouse(picked: MouseTrackState['slot'] | null): void {
    this.mousePicker.classList.toggle('hidden', !picked);
    for (const slot of ['A', 'B'] as const) {
      this.mouseButtons[slot].className = `${choiceButtonClass(slot === picked)} text-xs font-semibold`;
      this.mouseButtons[slot].setAttribute('aria-pressed', String(slot === picked));
    }
  }

  /** Whether Follow Mouse is on, and what it is waiting for, if anything */
  showFollow(isOn: boolean, hint: string): void {
    this.followCheckbox.checked = isOn;
    if (this.followHint.textContent !== hint) this.followHint.textContent = hint;
  }

  /**
   * Fast O(1) HUD refresh called on playback frames. `watchedSlot` is the mouse that Mouse POV shows, if it is on.
   */
  updateSnapshot(snapshot: RunnerSnapshot, watchedSlot: MouseTrackState['slot'] | null): void {
    const { phase, isPlaying, workingMaze, shortestPathLength, trackA, trackB } = snapshot;

    this.mazeSummaryBadge.textContent = `${workingMaze.width}×${workingMaze.height} · Opt ${shortestPathLength}`;

    if (isPlaying) {
      this.playPauseLabel.textContent = 'Pause';
    } else if (phase === 'finished') {
      this.playPauseLabel.textContent = 'Replay';
    } else {
      this.playPauseLabel.textContent = 'Play';
    }

    if (phase === 'carving') {
      this.phaseBadge.textContent = isPlaying ? 'Carving Maze…' : 'Carving Paused';
      this.stepCounterEl.textContent = `${snapshot.carveCursor.toLocaleString()} / ${snapshot.carveTotal.toLocaleString()}`;
      const pct = snapshot.carveTotal > 0 ? (snapshot.carveCursor / snapshot.carveTotal) * 100 : 0;
      this.progressBarFill.style.width = `${pct.toFixed(1)}%`;
    } else if (phase === 'ready') {
      this.phaseBadge.textContent = 'Ready · Mice at Start';
      this.stepCounterEl.textContent = `0 / ${snapshot.solveStepTotal.toLocaleString()}`;
      this.progressBarFill.style.width = '0%';
    } else if (phase === 'solving') {
      this.phaseBadge.textContent = isPlaying ? 'Solving…' : 'Paused';
      this.stepCounterEl.textContent = `Event ${snapshot.solveStepCurrent.toLocaleString()} / ${snapshot.solveStepTotal.toLocaleString()}`;
      this.progressBarFill.style.width = `${(snapshot.solveProgress * 100).toFixed(1)}%`;
    } else {
      this.phaseBadge.textContent = 'Complete';
      this.stepCounterEl.textContent = `${snapshot.solveStepTotal.toLocaleString()} / ${snapshot.solveStepTotal.toLocaleString()}`;
      this.progressBarFill.style.width = '100%';
    }

    this.isAtFirstStep = phase === 'ready' || (phase === 'carving' && snapshot.carveCursor === 0);
    this.isAtLastStep = phase === 'finished';
    this.updateStepButtons();

    this.colHeaderA.textContent = this.shortLabel(trackA.solverName);
    if (trackB) {
      this.colHeaderB.textContent = this.shortLabel(trackB.solverName);
      this.colHeaderB.classList.remove('opacity-40');
    } else {
      this.colHeaderB.textContent = 'Solo (Off)';
      this.colHeaderB.classList.add('opacity-40');
    }
    this.legendMouseAItem.classList.toggle('hidden', watchedSlot === 'B');
    this.legendMouseBItem.classList.toggle('hidden', !trackB || watchedSlot === 'A');

    const statusA = describeTrackStatus(trackA);
    this.metricStatusA.textContent = statusA.text;
    this.metricStatusA.className = `py-1.5 px-2.5 text-right ${statusA.colorClass}`;

    const startedA = trackA.cursor > 0;
    const mA = trackA.liveMetrics;
    this.metricStepsA.textContent = mA.stepsTaken.toLocaleString();
    this.metricExploredA.textContent = mA.cellsExplored.toLocaleString();
    this.metricBacktrackA.textContent = mA.backtrackCount.toLocaleString();
    this.metricRatioA.textContent = formatRatio(mA.optimalPathRatio, startedA, trackA.solved, trackA.completed);
    this.metricRouteA.textContent = this.formatRouteTaken(trackA);
    this.metricTimeA.textContent = formatMs(mA.solveTimeMs);

    if (trackB) {
      const statusB = describeTrackStatus(trackB);
      this.metricStatusB.textContent = statusB.text;
      this.metricStatusB.className = `py-1.5 px-2.5 text-right ${statusB.colorClass}`;

      const startedB = trackB.cursor > 0;
      const mB = trackB.liveMetrics;
      this.metricStepsB.textContent = mB.stepsTaken.toLocaleString();
      this.metricExploredB.textContent = mB.cellsExplored.toLocaleString();
      this.metricBacktrackB.textContent = mB.backtrackCount.toLocaleString();
      this.metricRatioB.textContent = formatRatio(mB.optimalPathRatio, startedB, trackB.solved, trackB.completed);
      this.metricRouteB.textContent = this.formatRouteTaken(trackB);
      this.metricTimeB.textContent = formatMs(mB.solveTimeMs);
      this.setColumnMuted(false);

      this.applyWinnerHighlights(phase === 'finished' ? trackA : null, phase === 'finished' ? trackB : null);
    } else {
      this.metricStatusB.textContent = '—';
      this.metricStatusB.className = 'py-1.5 px-2.5 text-right text-slate-500';
      this.metricStepsB.textContent = '—';
      this.metricExploredB.textContent = '—';
      this.metricBacktrackB.textContent = '—';
      this.metricRatioB.textContent = '—';
      this.metricRouteB.textContent = '—';
      this.metricTimeB.textContent = '—';
      this.setColumnMuted(true);
      this.applyWinnerHighlights(null, null);
    }

    const isSearchShown = [trackA, trackB].some((track) => track?.leg);
    for (const row of this.legStepsRows) row.classList.toggle('hidden', !isSearchShown);
    this.showLegSteps('A', trackA);
    this.showLegSteps('B', trackB);
    this.showDriveTimes('A', trackA);
    this.showDriveTimes('B', trackB);

    // Update live per-step AI logits strip if active
    const logitsA = this.formatLogits(trackA);
    const logitsB = trackB ? this.formatLogits(trackB) : null;
    this.logitsPanel.classList.toggle('hidden', !logitsA && !logitsB);
    const isPickingDirections = [trackA, trackB].some((track) => track && !track.leg && this.formatLogits(track));
    this.logitsTitle.textContent = isPickingDirections ? 'AI Action Logits [N, E, S, W]' : 'AI Search Scores';
    this.showLogitsRow(this.logitsRowA, this.logitsValuesA, logitsA);
    this.showLogitsRow(this.logitsRowB, this.logitsValuesB, logitsB);

    this.thoughtViews.A.update(trackA.thoughts, watchedSlot !== 'B');
    this.thoughtViews.B.update(trackB?.thoughts ?? NO_THOUGHTS, watchedSlot !== 'A');
  }

  /** A mouse that makes a single run searches all the way, and never makes a fast run. */
  private showLegSteps(slot: MouseTrackState['slot'], track: MouseTrackState | null): void {
    const { search, fastRun } = track ? splitSteps(track.liveMetrics) : { search: null, fastRun: null };
    this.metricSearch[slot].textContent = search?.toLocaleString() ?? '—';
    this.metricFastRun[slot].textContent = fastRun?.toLocaleString() ?? '—';
  }

  private showDriveTimes(slot: MouseTrackState['slot'], track: MouseTrackState | null): void {
    this.metricSearchTime[slot].textContent = formatDriveTime(track?.liveTimes.search ?? null);
    this.metricRunTime[slot].textContent = formatDriveTime(track?.liveTimes.run ?? null);
  }

  private showLogitsRow(row: HTMLElement, values: HTMLElement, text: string | null): void {
    row.classList.toggle('hidden', !text);
    row.classList.toggle('flex', Boolean(text));
    if (text) values.textContent = text;
  }

  /**
   * Such as "2 of 3" once a mouse has arrived. Its trail is then its route, without the detours. A mouse that races the
   * clock takes a longer route only when that is the quickest one, and then this says so.
   */
  private formatRouteTaken({ solved, activeTrail, corners }: MouseTrackState): string {
    const route = solved ? routeTaken(activeTrail, this.routeLengths) : null;
    if (route === null) return '—';
    const isQuicker = corners === 'diagonal' && route > 1;
    return `${route} of ${this.routeLengths.length}${isQuicker ? ', quickest' : ''}`;
  }

  /** What the panel says about a mouse's last move, or null for a mouse without a model. */
  private formatLogits({ lastLogits, onlyWayLeft, lastChoice, modelMeta, seesAhead }: MouseTrackState): string | null {
    const option = seesAhead ? 'lookout' : 'opening';
    if (lastChoice?.openings === 1 && modelMeta?.contractVersion) return `Only one ${option} left`;
    if (lastChoice?.score !== undefined) return `${lastChoice.openings} ${option}s · lowest ${lastChoice.score.toFixed(2)}`;
    if (onlyWayLeft) return 'Only one way left';
    if (!lastLogits) return null;
    const [n, e, s, w] = lastLogits.map((logit) => logit.toFixed(2));
    return `N:${n} E:${e} S:${s} W:${w}`;
  }

  private setColumnMuted(muted: boolean): void {
    const els = [
      this.metricStepsB,
      this.metricSearch.B,
      this.metricFastRun.B,
      this.metricSearchTime.B,
      this.metricRunTime.B,
      this.metricExploredB,
      this.metricBacktrackB,
      this.metricRatioB,
      this.metricRouteB,
      this.metricTimeB,
    ];
    for (const el of els) {
      el.classList.toggle('text-slate-500', muted);
      el.classList.toggle('text-slate-100', !muted);
    }
  }

  private applyWinnerHighlights(trackA: MouseTrackState | null, trackB: MouseTrackState | null): void {
    const mA = trackA?.liveMetrics;
    const mB = trackB?.liveMetrics;
    const timesA = trackA?.liveTimes;
    const timesB = trackB?.liveTimes;
    const legsA = mA && splitSteps(mA);
    const legsB = mB && splitSteps(mB);
    // Null for a score that a mouse doesn't have. Nobody wins that row.
    const pairs: Array<[HTMLElement, HTMLElement, number | null, number | null, 'min' | 'max']> = [
      [this.metricStepsA, this.metricStepsB, mA?.stepsTaken ?? 0, mB?.stepsTaken ?? 0, 'min'],
      [this.metricSearch.A, this.metricSearch.B, legsA?.search ?? 0, legsB?.search ?? 0, 'min'],
      [this.metricSearchTime.A, this.metricSearchTime.B, timesA?.search ?? null, timesB?.search ?? null, 'min'],
      [this.metricRunTime.A, this.metricRunTime.B, timesA?.run ?? null, timesB?.run ?? null, 'min'],
      [this.metricExploredA, this.metricExploredB, mA?.cellsExplored ?? 0, mB?.cellsExplored ?? 0, 'min'],
      [this.metricBacktrackA, this.metricBacktrackB, mA?.backtrackCount ?? 0, mB?.backtrackCount ?? 0, 'min'],
      [this.metricRatioA, this.metricRatioB, mA?.optimalPathRatio ?? 0, mB?.optimalPathRatio ?? 0, 'max'],
      [this.metricTimeA, this.metricTimeB, mA?.solveTimeMs ?? 0, mB?.solveTimeMs ?? 0, 'min'],
    ];

    for (const [elA, elB, valA, valB, mode] of pairs) {
      elA.classList.remove('text-emerald-300', 'font-semibold');
      elB.classList.remove('text-emerald-300', 'font-semibold');
      if (!mA || !mB || valA === null || valB === null) continue;

      // An unsolved run never beats a solved run on step/exploration counts
      if (mA.solved && !mB.solved) {
        elA.classList.add('text-emerald-300', 'font-semibold');
        continue;
      }
      if (mB.solved && !mA.solved) {
        elB.classList.add('text-emerald-300', 'font-semibold');
        continue;
      }
      if (!mA.solved && !mB.solved) continue;

      if (Math.abs(valA - valB) < 1e-9) continue;
      const aWins = mode === 'min' ? valA < valB : valA > valB;
      if (aWins) {
        elA.classList.add('text-emerald-300', 'font-semibold');
      } else {
        elB.classList.add('text-emerald-300', 'font-semibold');
      }
    }
  }

  private shortLabel(name: string): string {
    if (name.startsWith('A*')) return 'A* (h×1.001)';
    if (name.includes('BFS')) return 'BFS';
    const codename = /^Mauze AI \((.+)\)$/.exec(name)?.[1];
    if (codename) return codename;
    return name.length > 15 ? `${name.slice(0, 14)}…` : name;
  }
}

// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { type Rollup, build } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSeededMaze, buildSeededRoutes } from '../scripts/seededMaze';
import { buildSampleSafetensorsBytes } from '../src/core/ai/sampleModel';
import { MAZE_SIZE_PRESETS } from '../src/core/maze';
import { ROUTE_COUNTS } from '../src/core/routes';
import type { SolverRunOutput } from '../src/core/solvers/astar';
import { BUILT_IN_MODELS } from '../src/core/solvers/builtInSolver';
import { type ModelSource, createModelSolver } from '../src/core/solvers/modelSolver';
import { BackgroundSolver } from '../src/engine/backgroundSolver';
import { type SolveJob, createSolveJob, runSolveJob } from '../src/engine/solveJob';

const sources: ModelSource[] = [
  ...BUILT_IN_MODELS.map(({ filename, solverId, name, codename }) => ({
    bytes: new Uint8Array(readFileSync(`public/models/${filename}`)),
    filename,
    options: { solverId, displayName: name, shortName: codename },
  })),
  { bytes: buildSampleSafetensorsBytes(), filename: 'demo.safetensors', options: { solverId: 'demo' } },
];
const dexis = sources[3];

/** Stands in for a web worker. It solves nothing until the test says so, and copies messages like a browser does. */
class FakeWorker {
  static started: FakeWorker[] = [];
  static working = () => FakeWorker.started.filter(({ job, isTerminated }) => job && !isTerminated);

  onmessage: ((event: { data: SolverRunOutput }) => void) | null = null;
  onerror: (() => void) | null = null;
  job: SolveJob | null = null;
  isTerminated = false;

  constructor() {
    FakeWorker.started.push(this);
  }

  postMessage(job: SolveJob): void {
    this.job = structuredClone(job);
  }

  terminate(): void {
    this.isTerminated = true;
  }

  finish(): void {
    const run = structuredClone(runSolveJob(this.job!));
    this.job = null;
    this.onmessage!({ data: run });
  }
}

/** A run as an exported file would hold it, without the time it took */
const recorded = ({ metrics: { solveTimeMs: _, ...metrics }, ...run }: SolverRunOutput) => JSON.stringify({ ...run, metrics });

beforeEach(() => {
  FakeWorker.started = [];
  vi.stubGlobal('Worker', FakeWorker);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Solving in a background worker', () => {
  const input = buildSeededMaze('background', MAZE_SIZE_PRESETS.small);
  const job = createSolveJob(dexis, input);
  const expected = recorded(createModelSolver(dexis).solve(input));

  it.each(sources)('gives $filename the very run it has on the page', async (source) => {
    const solver = new BackgroundSolver();
    for (const routes of ROUTE_COUNTS) {
      const maze = buildSeededRoutes(`same-${routes}`, MAZE_SIZE_PRESETS.medium, routes);
      const run = solver.solve(createSolveJob(source, maze), new AbortController().signal);
      FakeWorker.started[0].finish();
      expect(recorded(await run)).toBe(recorded(createModelSolver(source).solve(maze)));
    }
    expect(FakeWorker.started).toHaveLength(1); // The same worker for one maze after another
  });

  it('solves for two mice at once, each in its own worker', async () => {
    const solver = new BackgroundSolver();
    const { signal } = new AbortController();
    const runs = [solver.solve(job, signal), solver.solve(job, signal)];
    expect(FakeWorker.working()).toHaveLength(2);
    for (const worker of FakeWorker.working()) worker.finish();
    expect((await Promise.all(runs)).map(recorded)).toEqual([expected, expected]);
  });

  it('ends the worker when the run is no longer wanted, and keeps one that had finished', async () => {
    const solver = new BackgroundSolver();
    const first = new AbortController();
    const runs = [solver.solve(job, first.signal), solver.solve(job, first.signal)];
    const [done, busy] = FakeWorker.started;
    done.finish();
    await runs[0];
    first.abort();
    await expect(runs[1]).rejects.toThrow();
    expect([done.isTerminated, busy.isTerminated]).toEqual([false, true]);

    const next = solver.solve(job, new AbortController().signal);
    expect(FakeWorker.working()).toEqual([done]);
    done.finish();
    expect(recorded(await next)).toBe(expected);
  });

  it('solves on the page when a worker breaks down or cannot start', async () => {
    const solver = new BackgroundSolver();
    const { signal } = new AbortController();
    const run = solver.solve(job, signal);
    FakeWorker.started[0].onerror!();
    expect(recorded(await run)).toBe(expected);
    expect(FakeWorker.started[0].isTerminated).toBe(true);

    vi.stubGlobal('Worker', undefined);
    expect(recorded(await solver.solve(job, signal))).toBe(expected);
  });

  it('is built as a file of its own that needs nothing from the page', async () => {
    const { output } = (await build({ logLevel: 'silent', build: { write: false } })) as Rollup.RollupOutput;
    const file = output.find(({ fileName }) => fileName.includes('solver.worker'));
    const code = file?.type === 'asset' ? String(file.source) : '';

    let solve: (event: { data: SolveJob }) => void = () => {};
    const runs: SolverRunOutput[] = [];
    const self = {
      addEventListener: (_: 'message', listener: typeof solve) => (solve = listener),
      postMessage: (run: SolverRunOutput) => runs.push(run),
    };
    runInNewContext(code, { self, performance, TextDecoder, structuredClone });
    solve({ data: job });
    expect(runs.map(recorded)).toEqual([expected]);
  }, 60_000);
});

describe('The app while a mouse is being solved for', () => {
  const $ = <T extends HTMLElement>(selector: string) => document.querySelector(selector) as T;
  const isVisible = (selector: string) => !$(selector).classList.contains('hidden');
  const status = () => $('#mz-m-status-a').textContent;
  const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

  // Otherwise the app from one test would go on solving mazes in the next.
  let stopListening = () => {};
  afterEach(() => stopListening());

  function pick(select: string, value: string): void {
    $<HTMLSelectElement>(select).value = value;
    $(select).dispatchEvent(new Event('change'));
  }

  /** The app with Dexis as Mouse A, loaded and at work */
  async function openWithDexis(solverB = 'bfs') {
    const context: object = new Proxy(() => context, { get: () => context, set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('fetch', async (url: string) => {
      const { filename } = BUILT_IN_MODELS.find((model) => url.endsWith(model.filename))!;
      return { ok: true, arrayBuffer: async () => new Uint8Array(readFileSync(`public/models/${filename}`)).buffer };
    });
    window.location.hash = `#seed=wait&size=small&solverA=mauze-ai-dexis&solverB=${solverB}`;
    document.body.innerHTML = '<div id="app"></div>';
    vi.resetModules();
    const listen = vi.spyOn(window, 'addEventListener');
    await import('../src/main');
    stopListening = () => {
      for (const [type, listener] of listen.mock.calls) window.removeEventListener(type, listener as EventListener);
    };
    await vi.waitFor(() => expect(FakeWorker.working()).not.toHaveLength(0));
  }

  async function finishAll(): Promise<void> {
    for (const worker of FakeWorker.working()) worker.finish();
    await vi.waitFor(() => expect(isVisible('#mz-solver-loading')).toBe(false));
    await tick();
  }

  it('says so after a moment and holds back every button and key that needs the run', async () => {
    await openWithDexis();
    await vi.waitFor(() => expect($('#mz-solver-loading').textContent).toContain('Solving with Mauze AI (Dexis)…'));
    const held = ['#mz-release-btn', '#mz-play-pause', '#mz-step-forward', '#mz-restart', '#mz-skip-end', '#mz-export-json'];
    for (const button of held) expect($<HTMLButtonElement>(button).disabled, button).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    expect(status()).toBe('Ready');

    await finishAll();
    for (const button of held) expect($<HTMLButtonElement>(button).disabled, button).toBe(false);
    $('#mz-skip-end').click();
    expect([status(), $('#mz-m-status-b').textContent]).toEqual(['Solved', 'Solved']);
  });

  it('drops the run when the maze changes, and plays the one for the new maze', async () => {
    await openWithDexis();
    const [stale] = FakeWorker.working();
    $('#mz-new-maze').click();
    await tick();
    expect(stale.isTerminated).toBe(true);
    const [current, ...others] = FakeWorker.working();
    expect(others).toHaveLength(0);
    expect(current.job!.input.maze.walls).not.toEqual(stale.job!.input.maze.walls);

    const { metrics } = runSolveJob(current.job!);
    await finishAll();
    $('#mz-skip-end').click();
    expect(status()).toBe('Solved');
    expect($('#mz-m-steps-a').textContent!.replace(/\D/g, '')).toBe(String(metrics.stepsTaken));
  });

  it('drops the run when another mouse is picked', async () => {
    await openWithDexis();
    pick('#mz-solver-a', 'astar');
    await tick(200);
    expect(FakeWorker.working()).toHaveLength(0);
    expect(isVisible('#mz-solver-loading')).toBe(false);
    $('#mz-skip-end').click();
    expect([status(), $('#mz-col-a').textContent]).toEqual(['Solved', expect.stringContaining('A*')]);
  });

  it('waits for both mice, whichever is done first', async () => {
    await openWithDexis('mauze-ai');
    const [dexisWorker, axionWorker] = FakeWorker.working();
    axionWorker.finish();
    await tick();
    $('#mz-skip-end').click();
    expect(status()).toBe('Ready');
    dexisWorker.finish();
    await tick();
    $('#mz-skip-end').click();
    expect([status(), $('#mz-m-status-b').textContent]).toEqual(['Solved', 'Solved']);
  });

  it('goes on carving when the run arrives in the middle of it', async () => {
    await openWithDexis();
    await finishAll();
    $<HTMLInputElement>('#mz-animate-carve').checked = true;
    $('#mz-animate-carve').dispatchEvent(new Event('change'));
    $('#mz-new-maze').click();
    await vi.waitFor(() => expect(FakeWorker.working()).toHaveLength(1));
    await finishAll();
    expect($('#mz-phase-badge').textContent).toContain('Carving');
    $('#mz-skip-end').click(); // the carving
    $('#mz-skip-end').click(); // the run
    expect(status()).toBe('Solved');
  });
});

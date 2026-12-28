// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { E, carveWall, createMazeGrid } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { bfsSolver } from '../src/core/solvers/bfs';
import {
  BUILT_IN_MODEL_CODENAME,
  BUILT_IN_MODEL_FILENAME,
  BUILT_IN_SOLVER_ID,
} from '../src/core/solvers/builtInSolver';
import { createDebugRunExport, serializeDebugRun } from '../src/ui/exportRun';

const modelBytes = readFileSync(`public/models/${BUILT_IN_MODEL_FILENAME}`);
const modelBuffer = modelBytes.buffer.slice(
  modelBytes.byteOffset,
  modelBytes.byteOffset + modelBytes.byteLength,
);

const $ = <T extends HTMLElement>(selector: string) => document.querySelector(selector) as T;
const loadingRow = () => $('#mz-solver-loading');
const statusA = () => $('#mz-m-status-a').textContent;

function pick(select: string, value: string): void {
  const element = $<HTMLSelectElement>(select);
  element.value = value;
  element.dispatchEvent(new Event('change'));
}

function recordedRun(): string {
  const maze = createMazeGrid(15, 15);
  for (let x = 0; x < 14; x++) carveWall(maze, x, 0, E);
  const [startIndex, exitIndex, shortestPathLength] = [0, 14, 14];
  const solverA = bfsSolver.solve({
    maze,
    start: startIndex,
    exit: exitIndex,
    shortestPathLength,
    rng: createRng('recorded'),
  });
  return serializeDebugRun(
    createDebugRunExport({
      seed: 'recorded',
      sizePreset: 'small',
      generatorId: 'recursive-dfs',
      generatorName: 'DFS',
      maze,
      startIndex,
      exitIndex,
      shortestPathLength,
      solverA,
      solverB: null,
    }),
  );
}

/** Start the real app on an empty page, with a fetch the test settles by hand. */
async function openApp(hash: string) {
  const requests: Array<{ url: string; succeed: () => void; fail: () => void }> = [];
  vi.stubGlobal('fetch', (url: string) => {
    return new Promise((resolve, reject) => {
      requests.push({
        url,
        succeed: () => resolve({ ok: true, arrayBuffer: async () => modelBuffer }),
        fail: () => reject(new Error('Network down.')),
      });
    });
  });
  window.location.hash = hash;
  document.body.innerHTML = '<div id="app"></div>';
  vi.resetModules();
  await import('../src/main');
  return requests;
}

describe('Picking Mauze AI in the app', () => {
  beforeEach(() => {
    // happy-dom has no canvas drawing; every call and property on this stand-in is accepted.
    const context: object = new Proxy(() => context, { get: () => context, set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    vi.stubGlobal('requestAnimationFrame', () => 0);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('downloads nothing until it is picked, shows progress, then solves', async () => {
    const requests = await openApp('#seed=ui&size=small&solverA=astar&solverB=bfs');
    expect(requests).toHaveLength(0);

    pick('#mz-solver-a', BUILT_IN_SOLVER_ID);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe(`${import.meta.env.BASE_URL}models/${BUILT_IN_MODEL_FILENAME}`);
    expect(loadingRow().classList.contains('hidden')).toBe(false);
    expect(loadingRow().textContent).toContain(`Loading Mauze AI (${BUILT_IN_MODEL_CODENAME})`);
    expect($<HTMLButtonElement>('#mz-release-btn').disabled).toBe(true);

    requests[0].succeed();
    await vi.waitFor(() => expect(loadingRow().classList.contains('hidden')).toBe(true));
    expect($<HTMLButtonElement>('#mz-release-btn').disabled).toBe(false);
    $('#mz-skip-end').click();
    expect(statusA()).toBe('Solved');

    // A new maze and the other mouse reuse the loaded model.
    $('#mz-new-maze').click();
    pick('#mz-solver-b', BUILT_IN_SOLVER_ID);
    $('#mz-skip-end').click();
    expect(statusA()).toBe('Solved');
    expect($('#mz-m-status-b').textContent).toBe('Solved');
    expect(requests).toHaveLength(1);
  });

  it('opens a shared link that names it and keeps the link intact', async () => {
    const requests = await openApp('#seed=shared&size=small&solverA=mauze-ai&solverB=none');
    expect(requests).toHaveLength(1);
    expect(window.location.hash).toContain('solverA=mauze-ai');

    requests[0].succeed();
    await vi.waitFor(() => expect(loadingRow().classList.contains('hidden')).toBe(true));
    $('#mz-skip-end').click();
    expect(statusA()).toBe('Solved');
    expect(window.location.hash).toContain('solverA=mauze-ai');
  });

  it('keeps a newer choice when the download finishes late', async () => {
    const requests = await openApp('#seed=late&size=small&solverA=mauze-ai&solverB=none');
    pick('#mz-solver-a', 'bfs');
    expect(loadingRow().classList.contains('hidden')).toBe(true);

    requests[0].succeed();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect($<HTMLSelectElement>('#mz-solver-a').value).toBe('bfs');
    expect($('#mz-col-a').textContent).toBe('BFS');
  });

  it('replays an imported run at once, even while the model is still downloading', async () => {
    const requests = await openApp('#seed=busy&size=small&solverA=mauze-ai&solverB=none');
    const input = $<HTMLInputElement>('#mz-import-input');
    const file = new File([recordedRun()], 'run.json', { type: 'application/json' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));

    await vi.waitFor(() => expect($('#mz-toast').textContent).toContain('Imported "run.json"'));
    expect(loadingRow().classList.contains('hidden')).toBe(true);
    requests[0].succeed();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect($('#mz-imported-badge').classList.contains('hidden')).toBe(false);
    $('#mz-skip-end').click();
    expect(statusA()).toBe('Solved');
    expect($('#mz-col-a').textContent).toBe('BFS');
  });

  it('falls back to A* with a clear message when the download fails, and can retry', async () => {
    const requests = await openApp('#seed=offline&size=small&solverA=mauze-ai&solverB=none');
    requests[0].fail();
    await vi.waitFor(() => expect($('#mz-toast').textContent).toBe('Network down. Pick it again to retry.'));
    expect($<HTMLSelectElement>('#mz-solver-a').value).toBe('astar');
    expect(loadingRow().classList.contains('hidden')).toBe(true);

    pick('#mz-solver-a', BUILT_IN_SOLVER_ID);
    expect(requests).toHaveLength(2);
    requests[1].succeed();
    await vi.waitFor(() => expect(loadingRow().classList.contains('hidden')).toBe(true));
    $('#mz-skip-end').click();
    expect(statusA()).toBe('Solved');
  });
});

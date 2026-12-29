// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSeededMaze, buildSeededRoutes } from '../scripts/seededMaze';
import { E, MAZE_SIZE_PRESETS, carveWall, createMazeGrid } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { bfsSolver } from '../src/core/solvers/bfs';
import { BUILT_IN_MODELS } from '../src/core/solvers/builtInSolver';
import { createDebugRunExport, serializeDebugRun } from '../src/ui/exportRun';

const [AXION, BARYON, CYPHER] = BUILT_IN_MODELS;
const modelUrl = (filename: string) => `${import.meta.env.BASE_URL}models/${filename}`;
const modelBuffers = new Map(
  BUILT_IN_MODELS.map(({ filename }) => [modelUrl(filename), new Uint8Array(readFileSync(`public/models/${filename}`)).buffer]),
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
      routeLengths: [shortestPathLength],
      solverA,
      solverB: null,
    }),
  );
}

function chooseFile(selector: string, file: File): void {
  const input = $<HTMLInputElement>(selector);
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change'));
}

/** Start the real app on an empty page, with a fetch the test settles by hand. */
async function openApp(hash: string) {
  const requests: Array<{ url: string; succeed: () => void; fail: () => void }> = [];
  vi.stubGlobal('fetch', (url: string) => {
    return new Promise((resolve, reject) => {
      requests.push({
        url,
        succeed: () => resolve({ ok: true, arrayBuffer: async () => modelBuffers.get(url) }),
        fail: () => reject(new Error('Network down.')),
      });
    });
  });
  window.location.hash = hash;
  document.body.innerHTML = '<div id="app"></div>';
  // The app from the test before still listens to the address bar. Let it react, then forget what it asked for.
  await new Promise((resolve) => setTimeout(resolve));
  requests.length = 0;
  vi.resetModules();
  await import('../src/main');
  return requests;
}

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

describe('Picking Mauze AI in the app', () => {
  it('downloads nothing until it is picked, shows progress, then solves', async () => {
    const requests = await openApp('#seed=ui&size=small&solverA=astar&solverB=bfs');
    expect(requests).toHaveLength(0);

    pick('#mz-solver-a', AXION.solverId);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe(modelUrl(AXION.filename));
    expect(loadingRow().classList.contains('hidden')).toBe(false);
    expect(loadingRow().textContent).toContain('Loading Mauze AI (Axion)…');
    expect($<HTMLButtonElement>('#mz-release-btn').disabled).toBe(true);

    requests[0].succeed();
    await vi.waitFor(() => expect(loadingRow().classList.contains('hidden')).toBe(true));
    expect($<HTMLButtonElement>('#mz-release-btn').disabled).toBe(false);
    $('#mz-skip-end').click();
    expect(statusA()).toBe('Solved');

    // A new maze and the other mouse reuse the loaded model.
    $('#mz-new-maze').click();
    pick('#mz-solver-b', AXION.solverId);
    $('#mz-skip-end').click();
    expect(statusA()).toBe('Solved');
    expect($('#mz-m-status-b').textContent).toBe('Solved');
    expect(requests).toHaveLength(1);
  });

  it('downloads each model on its own and names both mice', async () => {
    const requests = await openApp('#seed=both&size=small&solverA=mauze-ai&solverB=mauze-ai-baryon');
    expect(requests.map(({ url }) => url)).toEqual([modelUrl(AXION.filename), modelUrl(BARYON.filename)]);
    expect(loadingRow().textContent).toContain('Loading Mauze AI (Axion) and Mauze AI (Baryon)…');

    for (const request of requests) request.succeed();
    await vi.waitFor(() => expect(loadingRow().classList.contains('hidden')).toBe(true));
    $('#mz-skip-end').click();
    expect([statusA(), $('#mz-m-status-b').textContent]).toEqual(['Solved', 'Solved']);
    expect([$('#mz-col-a').textContent, $('#mz-col-b').textContent]).toEqual(['Axion', 'Baryon']);
  });

  it('keeps the model that arrived when the other download fails', async () => {
    const requests = await openApp('#seed=half&size=small&solverA=mauze-ai&solverB=mauze-ai-baryon');
    requests[0].succeed();
    requests[1].fail();
    await vi.waitFor(() => expect($('#mz-toast').textContent).toBe('Network down. Pick it again to retry.'));
    expect($<HTMLSelectElement>('#mz-solver-a').value).toBe(AXION.solverId);
    expect($<HTMLSelectElement>('#mz-solver-b').value).toBe('bfs');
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
    chooseFile('#mz-import-input', new File([recordedRun()], 'run.json', { type: 'application/json' }));

    await vi.waitFor(() => expect($('#mz-toast').textContent).toContain('Imported "run.json"'));
    expect(loadingRow().classList.contains('hidden')).toBe(true);
    requests[0].succeed();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect($('#mz-imported-badge').classList.contains('hidden')).toBe(false);
    $('#mz-skip-end').click();
    expect(statusA()).toBe('Solved');
    expect($('#mz-col-a').textContent).toBe('BFS');
  });

  it.each(BUILT_IN_MODELS)('plays an uploaded copy of $codename, whatever its contract', async ({ filename }) => {
    await openApp('#seed=upload&size=small&solverA=astar&solverB=none');
    chooseFile('#mz-safetensors-input', new File([modelBuffers.get(modelUrl(filename))!], 'mine.safetensors'));
    await vi.waitFor(() => expect($('#mz-col-a').textContent).toBe('AI · mine'));
    $('#mz-skip-end').click();
    expect(statusA()).toBe('Solved');
  });

  it("says so in the logits panel when Cypher's map left a single way", async () => {
    const requests = await openApp('#seed=panel&size=small&solverA=mauze-ai-cypher&solverB=none');
    const panel = $('#mz-logits-panel');
    const scores = () => $('#mz-logits-val-a').textContent;

    expect(requests.map(({ url }) => url)).toEqual([modelUrl(CYPHER.filename)]);
    requests[0].succeed();
    await vi.waitFor(() => expect(loadingRow().classList.contains('hidden')).toBe(true));
    expect($('#mz-col-a').textContent).toBe('Cypher');
    expect(panel.classList.contains('hidden')).toBe(true);

    $('#mz-step-forward').click(); // the start
    const shown = new Set<string>();
    while ($('#mz-m-status-a').textContent !== 'Solved') {
      $('#mz-step-forward').click();
      expect(panel.classList.contains('hidden')).toBe(false);
      shown.add(scores()!);
    }
    expect(shown).toContain('Only one way left');
    expect([...shown].some((text) => /^N:-?\d+\.\d\d E:/.test(text))).toBe(true);

    pick('#mz-solver-a', 'bfs');
    expect(panel.classList.contains('hidden')).toBe(true);
  });

  it('falls back to A* with a clear message when the download fails, and can retry', async () => {
    const requests = await openApp('#seed=offline&size=small&solverA=mauze-ai&solverB=none');
    requests[0].fail();
    await vi.waitFor(() => expect($('#mz-toast').textContent).toBe('Network down. Pick it again to retry.'));
    expect($<HTMLSelectElement>('#mz-solver-a').value).toBe('astar');
    expect(loadingRow().classList.contains('hidden')).toBe(true);

    pick('#mz-solver-a', AXION.solverId);
    expect(requests).toHaveLength(2);
    requests[1].succeed();
    await vi.waitFor(() => expect(loadingRow().classList.contains('hidden')).toBe(true));
    $('#mz-skip-end').click();
    expect(statusA()).toBe('Solved');
  });
});

describe('Choosing the number of routes in the app', () => {
  const routeButton = (count: number) => [...document.querySelectorAll<HTMLElement>('#mz-routes button')][count - 1];
  const chosen = () =>
    [...document.querySelectorAll('#mz-routes button')]
      .filter((button) => button.getAttribute('aria-pressed') === 'true')
      .map((button) => button.textContent);
  const shortest = () => $('#mz-optimal-len').textContent;
  const routesTaken = () => [$('#mz-m-route-a').textContent, $('#mz-m-route-b').textContent];
  const oneRoute = '#seed=routes&size=small&gen=recursive-dfs&solverA=astar&solverB=bfs';

  it('opens an old link with one route, and the same maze again after trying more', async () => {
    await openApp(oneRoute);
    expect(chosen()).toEqual(['1']);
    expect(window.location.hash).toBe(oneRoute);
    expect($('#mz-legend-exit').textContent).toBe('Exit (Top 10% Farthest)');
    const { shortestPathLength } = buildSeededMaze('routes', MAZE_SIZE_PRESETS.small);
    expect(shortest()).toBe(`${shortestPathLength} steps`);
    expect($('#mz-route-lengths-label').textContent).toBe('Shortest Path');
    expect($('#mz-route-taken-row').classList.contains('hidden')).toBe(true);

    for (const count of [2, 3] as const) {
      routeButton(count).click();
      expect(chosen()).toEqual([String(count)]);
      expect(window.location.hash).toContain(`seed=routes&size=small&gen=recursive-dfs&routes=${count}&`);
      expect($('#mz-legend-exit').textContent).toBe('Exit (Two Ways In)');
      const { routeLengths } = buildSeededRoutes('routes', MAZE_SIZE_PRESETS.small, count);
      expect(shortest()).toBe(`${routeLengths.join(' · ')} steps`);
      expect($('#mz-route-lengths-label').textContent).toBe('Routes');
      expect($('#mz-route-taken-row').classList.contains('hidden')).toBe(false);
      expect(routesTaken()).toEqual(['—', '—']);

      $('#mz-skip-end').click();
      expect([statusA(), $('#mz-m-status-b').textContent]).toEqual(['Solved', 'Solved']);
      expect(routesTaken()).toEqual([`1 of ${count}`, `1 of ${count}`]); // A* and BFS always find the fastest
    }

    routeButton(1).click();
    expect(window.location.hash).toBe(oneRoute);
    expect(shortest()).toBe(`${shortestPathLength} steps`);
  });

  it('opens a shared link with three routes, and keeps the choice for a new maze and another mouse', async () => {
    await openApp('#seed=shared&size=small&routes=3&solverA=astar&solverB=none');
    expect(chosen()).toEqual(['3']);
    $('#mz-new-maze').click();
    pick('#mz-solver-a', 'bfs');
    expect(chosen()).toEqual(['3']);
    expect(window.location.hash).toContain('routes=3');
  });

  it('says which route an AI mouse took, only once it has arrived', async () => {
    // Cypher ends up on the slowest route here.
    const requests = await openApp('#seed=taken-13&size=small&routes=3&solverA=mauze-ai-cypher&solverB=none');
    requests[0].succeed();
    await vi.waitFor(() => expect(loadingRow().classList.contains('hidden')).toBe(true));
    while (statusA() !== 'Solved') {
      expect(routesTaken()).toEqual(['—', '—']);
      $('#mz-step-forward').click();
    }
    expect(routesTaken()).toEqual(['3 of 3', '—']);
    $('#mz-restart').click();
    expect(routesTaken()).toEqual(['—', '—']);
  });

  it('shows the routes of an imported run, and one route for a file from before there were more', async () => {
    await openApp('#seed=before&size=small&routes=2&solverA=astar&solverB=none');
    const old = readFileSync('tests/fixtures/runVersion1.json', 'utf8');
    chooseFile('#mz-import-input', new File([old], 'old.json', { type: 'application/json' }));
    await vi.waitFor(() => expect($('#mz-toast').textContent).toContain('Imported "old.json"'));
    expect(chosen()).toEqual(['1']);
    expect(window.location.hash).not.toContain('routes');

    const { maze, start, exit, shortestPathLength, routeLengths, rng } = buildSeededRoutes('three', MAZE_SIZE_PRESETS.small, 3);
    const run = serializeDebugRun(
      createDebugRunExport({
        seed: 'three',
        sizePreset: 'small',
        generatorId: 'recursive-dfs',
        generatorName: 'DFS',
        maze,
        startIndex: start,
        exitIndex: exit,
        shortestPathLength,
        routeLengths,
        solverA: bfsSolver.solve({ maze, start, exit, shortestPathLength, rng }),
        solverB: null,
      }),
    );
    chooseFile('#mz-import-input', new File([run], 'new.json', { type: 'application/json' }));
    await vi.waitFor(() => expect($('#mz-toast').textContent).toContain('Imported "new.json"'));
    expect(chosen()).toEqual(['3']);
    expect(shortest()).toBe(`${routeLengths.join(' · ')} steps`);
    $('#mz-skip-end').click();
    expect(routesTaken()).toEqual(['1 of 3', '—']);
    expect(window.location.hash).toContain('seed=three&size=small&gen=recursive-dfs&routes=3');
  });
});

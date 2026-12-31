// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildFluxionModel } from '../scripts/fluxionModel';
import { buildSeededMaze, buildSeededRoutes } from '../scripts/seededMaze';
import { E, MAZE_SIZE_PRESETS, carveWall, createMazeGrid } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import type { RouteCount } from '../src/core/routes';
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

/** Press Skip to End until it works. The app ignores it while an AI mouse waits for its run. */
async function skipToEnd(): Promise<void> {
  await vi.waitFor(() => {
    $('#mz-skip-end').click();
    expect(statusA()).toBe('Solved');
  });
}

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
    await skipToEnd();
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

  it('shows what an uploaded mauze-ai-v6 model thinks, and forgets it with a new maze', async () => {
    await openApp('#seed=labflux-small-427&size=small&routes=3&solverA=astar&solverB=none');
    chooseFile('#mz-safetensors-input', new File([Uint8Array.from(buildFluxionModel())], 'mine.safetensors'));
    await vi.waitFor(() => expect($('#mz-col-a').textContent).toBe('AI · mine'));
    expect($('#mz-thought-a').classList.contains('hidden')).toBe(true);
    await skipToEnd();
    expect($('#mz-thought-a').textContent).toBe('40 steps. Here I go!');
    expect(document.querySelectorAll('#mz-thoughts-a li')).toHaveLength(6);

    $('#mz-new-maze').click();
    expect($('#mz-thought-a').classList.contains('hidden')).toBe(true);
    expect($('#mz-thoughts-a').classList.contains('hidden')).toBe(true);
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
  const legend = () => $('#mz-legend-routes').textContent;
  const oneRoute = '#seed=routes&size=small&gen=recursive-dfs&solverA=astar&solverB=bfs';

  it('opens an old link with one route, and the same maze again after trying more', async () => {
    await openApp(oneRoute);
    expect(chosen()).toEqual(['1']);
    expect(window.location.hash).toBe(oneRoute);
    expect($('#mz-legend-exit').textContent).toBe('Exit (Top 10% Farthest)');
    const { shortestPathLength } = buildSeededMaze('routes', MAZE_SIZE_PRESETS.small);
    expect(shortest()).toBe(`${shortestPathLength} steps`);
    expect($('#mz-route-lengths-label').textContent).toBe('Shortest Path');
    expect(legend()).toBe('Shortest');
    expect($('#mz-route-taken-row').classList.contains('hidden')).toBe(true);

    for (const count of [2, 3] as const) {
      routeButton(count).click();
      expect(chosen()).toEqual([String(count)]);
      expect(window.location.hash).toContain(`seed=routes&size=small&gen=recursive-dfs&routes=${count}&`);
      expect($('#mz-legend-exit').textContent).toBe('Exit (Two Ways In)');
      const { routeLengths } = buildSeededRoutes('routes', MAZE_SIZE_PRESETS.small, count);
      expect(shortest()).toBe(`${routeLengths.join(' · ')} steps`);
      expect($('#mz-route-lengths-label').textContent).toBe('Routes');
      expect(legend()).toBe(count === 2 ? 'ShortestLongest' : 'ShortestMiddleLongest');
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

  it('follows every setting that is edited in the address of the open page', async () => {
    let settings = { seed: 'address', size: 'small' as 'small' | 'medium', routes: 1 as RouteCount, solverA: 'astar', solverB: 'bfs' };
    const address = () => {
      const { seed, size, routes, solverA, solverB } = settings;
      return `#seed=${seed}&size=${size}&gen=recursive-dfs&routes=${routes}&solverA=${solverA}&solverB=${solverB}`;
    };
    await openApp(address());

    const edits: Partial<typeof settings>[] = [
      { routes: 3 },
      { routes: 2 },
      { seed: 'another' },
      { size: 'medium' },
      { solverA: 'bfs' },
      { solverB: 'astar' },
      { routes: 1 },
    ];
    for (const edit of edits) {
      settings = { ...settings, ...edit };
      window.location.hash = address();
      await new Promise((resolve) => setTimeout(resolve));

      const { routeLengths } = buildSeededRoutes(settings.seed, MAZE_SIZE_PRESETS[settings.size], settings.routes);
      expect(shortest()).toBe(`${routeLengths.join(' · ')} steps`);
      expect(chosen()).toEqual([String(settings.routes)]);
      expect($<HTMLSelectElement>('#mz-solver-a').value).toBe(settings.solverA);
      expect($<HTMLSelectElement>('#mz-solver-b').value).toBe(settings.solverB);
      $('#mz-skip-end').click();
      expect([statusA(), $('#mz-m-status-b').textContent]).toEqual(['Solved', 'Solved']);
    }
  });

  it('draws the routes of the maze on screen, before any mouse moves', async () => {
    await openApp(oneRoute);
    const { OverlayLayer } = await import('../src/render/overlayLayer');
    const setRoutes = vi.spyOn(OverlayLayer.prototype, 'setRoutes');
    for (const count of [3, 2, 1] as const) {
      routeButton(count).click();
      const { routeLengths } = buildSeededRoutes('routes', MAZE_SIZE_PRESETS.small, count);
      expect(setRoutes.mock.lastCall![0].map((route) => route.length - 1)).toEqual(routeLengths);
    }
    chooseFile('#mz-import-input', new File([recordedRun()], 'run.json', { type: 'application/json' }));
    await vi.waitFor(() => expect(setRoutes.mock.lastCall![0]).toEqual([Array.from({ length: 15 }, (_, cell) => cell)]));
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

describe('Stepping back in the app', () => {
  const back = () => $<HTMLButtonElement>('#mz-step-backward');
  const forward = () => $<HTMLButtonElement>('#mz-step-forward');
  const counter = () => $('#mz-step-counter').textContent;
  const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key, code: key }));

  it('has a button and two keys for it, and turns the button off where nothing is before', async () => {
    await openApp('#seed=back&size=small&solverA=astar&solverB=bfs');
    expect([back().disabled, forward().disabled]).toEqual([true, false]);

    $('#mz-skip-end').click();
    expect([back().disabled, forward().disabled]).toEqual([false, true]);
    const total = Number(counter()!.split(' / ')[1]);
    back().click();
    expect(counter()).toBe(`Event ${total - 1} / ${total}`);
    expect($('#mz-phase-badge').textContent).toBe('Paused');
    expect(forward().disabled).toBe(false);
    press('ArrowLeft');
    press(',');
    expect(counter()).toBe(`Event ${total - 3} / ${total}`);

    $('#mz-restart').click();
    forward().click();
    back().click();
    expect(counter()).toBe(`0 / ${total}`);
    expect(statusA()).toBe('Ready');
    expect(back().disabled).toBe(true);
  });

  it('keeps both step buttons off while an AI mouse waits for its run, whatever else is pressed', async () => {
    const requests = await openApp('#seed=wait&size=small&solverA=mauze-ai&solverB=bfs');
    $('#mz-pov').click(); // Updates the panel
    expect([back().disabled, forward().disabled]).toEqual([true, true]);
    requests[0].succeed();
    await vi.waitFor(() => expect(loadingRow().classList.contains('hidden')).toBe(true));
    expect([back().disabled, forward().disabled]).toEqual([true, false]);
  });

  it('works while the maze is being carved', async () => {
    await openApp('#seed=carve&size=small&solverA=astar&solverB=none');
    $('#mz-animate-carve').click();
    $('#mz-new-maze').click();
    expect(back().disabled).toBe(true);
    forward().click();
    const first = counter();
    expect(back().disabled).toBe(false);
    forward().click();
    back().click();
    expect(counter()).toBe(first);
    back().click();
    expect(counter()).toMatch(/^0 /);
    expect(back().disabled).toBe(true);
  });
});

describe('Mouse POV in the app', () => {
  const povCheckbox = () => $<HTMLInputElement>('#mz-pov');
  const isVisible = (selector: string) => !$(selector).classList.contains('hidden');
  const pressed = () => ['A', 'B'].filter((slot) => $(`#mz-pick-${slot.toLowerCase()}`).getAttribute('aria-pressed') === 'true');
  const legend = () => [isVisible('#mz-legend-a'), isVisible('#mz-legend-b')];
  const twoMice = '#seed=pov&size=small&gen=recursive-dfs&solverA=astar&solverB=mauze-ai-cypher';

  function setPov(isOn: boolean): void {
    povCheckbox().checked = isOn;
    povCheckbox().dispatchEvent(new Event('change'));
  }

  /** The app with Cypher as Mouse B, and `drawFrame`, which draws one frame and says what the maze layer was told to show. */
  async function openWithCypher() {
    let nextFrame: FrameRequestCallback = () => {};
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      if (callback.name === 'renderFrame') nextFrame = callback;
      return 0;
    });
    const requests = await openApp(twoMice);
    requests[0].succeed();
    await vi.waitFor(() => expect(isVisible('#mz-solver-loading')).toBe(false));
    const { MazeLayer } = await import('../src/render/mazeLayer');
    const { OverlayLayer } = await import('../src/render/overlayLayer');
    const showOnly = vi.spyOn(MazeLayer.prototype, 'showOnly');
    const render = vi.spyOn(OverlayLayer.prototype, 'render');
    return () => {
      nextFrame(0);
      const seen = showOnly.mock.lastCall![1];
      const watched = render.mock.lastCall![9];
      expect(watched?.seen ?? null).toBe(seen);
      return watched && { slot: watched.slot, seenCells: seen!.filter((sides) => sides !== 0).length };
    };
  }

  it('is off at first, then shows Mouse A, and the other mouse once it is picked', async () => {
    const drawFrame = await openWithCypher();
    expect(povCheckbox().checked).toBe(false);
    expect(isVisible('#mz-mouse-picker')).toBe(false);
    expect(legend()).toEqual([true, true]);
    expect(drawFrame()).toBeNull();

    setPov(true);
    expect(isVisible('#mz-mouse-picker')).toBe(true);
    expect(pressed()).toEqual(['A']);
    expect(legend()).toEqual([true, false]);
    expect(drawFrame()).toEqual({ slot: 'A', seenCells: 1 });

    $('#mz-pick-b').click();
    expect(pressed()).toEqual(['B']);
    expect(legend()).toEqual([false, true]);
    expect(drawFrame()!.slot).toBe('B');
    expect(drawFrame()!.seenCells).toBeGreaterThanOrEqual(36); // What an 11x11 window holds even in a corner

    setPov(false);
    expect(isVisible('#mz-mouse-picker')).toBe(false);
    expect(legend()).toEqual([true, true]);
    expect(drawFrame()).toBeNull();
  });

  it('goes dark again on Restart and for a new maze, and keeps the picked mouse', async () => {
    const drawFrame = await openWithCypher();
    setPov(true);
    $('#mz-pick-b').click();
    const atStart = drawFrame()!.seenCells;
    $('#mz-skip-end').click();
    expect(drawFrame()!.seenCells).toBeGreaterThan(atStart);
    $('#mz-restart').click();
    expect(drawFrame()).toEqual({ slot: 'B', seenCells: atStart });

    $('#mz-skip-end').click();
    $('#mz-new-maze').click();
    expect(pressed()).toEqual(['B']);
    expect(drawFrame()!.slot).toBe('B');
    expect(drawFrame()!.seenCells).toBeLessThanOrEqual(121);
  });

  it('goes back to Mouse A when Mouse B leaves', async () => {
    const drawFrame = await openWithCypher();
    setPov(true);
    $('#mz-pick-b').click();
    pick('#mz-solver-b', 'none');
    expect(isVisible('#mz-mouse-picker')).toBe(false);
    expect(legend()).toEqual([true, false]);
    expect(drawFrame()!.slot).toBe('A');

    pick('#mz-solver-b', 'bfs');
    expect(pressed()).toEqual(['A']);
  });

  it('shows the whole maze while it is being carved', async () => {
    const drawFrame = await openWithCypher();
    setPov(true);
    $<HTMLInputElement>('#mz-animate-carve').checked = true;
    $('#mz-animate-carve').dispatchEvent(new Event('change'));
    $('#mz-new-maze').click();
    expect($('#mz-phase-badge').textContent).toContain('Carving');
    expect(drawFrame()).toBeNull();
    await vi.waitFor(() => {
      $('#mz-skip-end').click();
      expect($('#mz-phase-badge').textContent).not.toContain('Carving');
    });
    expect(drawFrame()!.slot).toBe('A');
  });

  it('changes nothing about the run, the scores, the link or the exported file', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(0); // Solve times are measured, so they never repeat
    const files: Blob[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue(); // It would leave the page here
    vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => `blob:${files.push(file as Blob)}`);

    async function playAndExport(watch: () => void) {
      const requests = await openApp(twoMice);
      watch();
      requests[0].succeed(); // Cypher solves after this, so with Mouse POV already on
      await vi.waitFor(() => expect(isVisible('#mz-solver-loading')).toBe(false));
      const scores: Array<string | null> = [];
      for (let i = 0; i < 40; i++) {
        $('#mz-step-forward').click();
        scores.push($('#mz-m-steps-a').textContent, $('#mz-m-steps-b').textContent, $('#mz-logits-val-b').textContent);
      }
      $('#mz-skip-end').click();
      scores.push(...[...document.querySelectorAll('[id^="mz-m-"]')].map((cell) => cell.textContent));
      $('#mz-export-json').click();
      const { timestamp, ...run } = JSON.parse(await files.pop()!.text());
      expect(timestamp).toBeTruthy();
      return { scores, run, hash: window.location.hash };
    }

    const off = await playAndExport(() => {});
    expect(off.hash).toBe(twoMice);
    expect(await playAndExport(() => setPov(true))).toEqual(off);
    const watchB = () => {
      setPov(true);
      $('#mz-pick-b').click();
    };
    expect(await playAndExport(watchB)).toEqual(off);
    expect(pressed()).toEqual(['B']);
  });
});

describe('Follow Mouse in the app', () => {
  const follow = () => $<HTMLInputElement>('#mz-follow');
  const hint = () => $('#mz-follow-hint').textContent;
  const speed = () => $('#mz-speed-badge').textContent;
  const isPickerShown = () => !$('#mz-mouse-picker').classList.contains('hidden');
  const viewport = () => $('#mz-viewport');
  const twoMice = '#seed=follow&size=big&gen=recursive-dfs&solverA=astar&solverB=mauze-ai-cypher';

  function setSpeed(index: number): void {
    $<HTMLInputElement>('#mz-speed-slider').value = String(index);
    $('#mz-speed-slider').dispatchEvent(new Event('input'));
  }

  function touch(type: string, x: number, y: number, pointerId = 1): void {
    viewport().dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, pointerId }));
  }

  /** The app with Cypher as Mouse B, and `watch`, which lets time pass and says what is on screen after it. */
  async function openWithCypher() {
    let clock = 5000;
    let frames: FrameRequestCallback[] = [];
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', () => (frames = frames.filter(({ name }) => name !== 'tick')));
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 900, 700));
    HTMLElement.prototype.setPointerCapture = () => {};
    HTMLElement.prototype.hasPointerCapture = () => false;
    const requests = await openApp(twoMice);
    frames = frames.slice(-1); // Without the one of the app from the test before
    requests[0].succeed();
    await vi.waitFor(() => expect(loadingRow().classList.contains('hidden')).toBe(true));

    const { OverlayLayer } = await import('../src/render/overlayLayer');
    const { poseOf } = await import('../src/render/mousePose');
    const render = vi.spyOn(OverlayLayer.prototype, 'render');
    return (seconds: number) => {
      for (let i = 0; i < seconds * 60; i++) {
        clock += 16.9; // Never adds up to a whole step, where rounding would decide
        for (const callback of frames.splice(0)) callback(clock);
      }
      const [, , , , camera, { trackA, trackB, workingMaze }, cellSize, , , , poses] = render.mock.lastCall!;
      const center = camera.getCenter();
      const cellsFrom = (track: typeof trackA) => {
        const { x, y } = poseOf(track, workingMaze.width);
        return Math.hypot(center.x / cellSize - x, center.y / cellSize - y);
      };
      return { fromA: cellsFrom(trackA), fromB: cellsFrom(trackB!), zoom: camera.getZoomRatio(), isGliding: Boolean(poses) };
    };
  }

  it('is off at first. Turned on, it sets the speed to 1x, zooms in and stays with the picked mouse', async () => {
    const watch = await openWithCypher();
    expect([follow().checked, isPickerShown(), speed()]).toEqual([false, false, '5x']);
    expect(watch(1)).toMatchObject({ zoom: 1, isGliding: false });

    follow().click();
    expect([follow().checked, isPickerShown(), speed(), hint()]).toEqual([true, true, '1x', '']);
    expect($('#mz-pick-a').getAttribute('aria-pressed')).toBe('true');
    expect($('#mz-legend-b').classList.contains('hidden')).toBe(false); // Both mice are still there.

    $('#mz-pick-b').click();
    $('#mz-release-btn').click();
    for (let i = 0; i < 10; i++) {
      const view = watch(1.5);
      expect(view).toMatchObject({ isGliding: true });
      expect(view.zoom).toBeGreaterThan(3);
      expect(view.fromB).toBeLessThan(6.5);
    }
  });

  it('lets go at a faster speed and says why, and goes on by itself back at 1x', async () => {
    const watch = await openWithCypher();
    follow().click();
    $('#mz-pick-b').click();
    $('#mz-release-btn').click();
    const { zoom } = watch(3);

    setSpeed(3);
    expect([follow().checked, hint()]).toEqual([true, 'Follows at 1x speed']);
    watch(3);
    const left = watch(1);
    expect(left).toMatchObject({ zoom, isGliding: false });
    expect(left.fromB).toBeGreaterThan(6.5);

    setSpeed(0);
    expect(hint()).toBe('');
    watch(2);
    expect(watch(1).fromB).toBeLessThan(6.5);
  });

  it('is turned off by a drag and by Fit View, but not by a tap, a pinch or the zoom buttons', async () => {
    const watch = await openWithCypher();
    follow().click();
    const { zoom } = watch(3);

    touch('pointerdown', 300, 300);
    touch('pointermove', 303, 302);
    touch('pointerup', 303, 302);
    touch('pointerdown', 300, 300);
    touch('pointermove', 302, 300);
    touch('pointerdown', 500, 300, 2);
    for (let x = 500; x <= 600; x += 10) touch('pointermove', x, 300, 2);
    touch('pointerup', 600, 300, 2);
    touch('pointermove', 305, 300);
    touch('pointerup', 305, 300);
    $('#mz-zoom-in').click();
    expect(follow().checked).toBe(true);
    const closer = watch(3);
    expect(closer.zoom).toBeGreaterThan(zoom * 1.5);

    touch('pointerdown', 300, 300);
    for (let x = 300; x <= 500; x += 10) touch('pointermove', x, 300);
    expect(follow().checked).toBe(false);
    expect($('#mz-toast').textContent).toBe('Follow Mouse is off. Tick it to follow again.');
    expect(isPickerShown()).toBe(false);
    const dragged = watch(0.1);
    expect(watch(2)).toEqual(dragged);

    follow().click();
    watch(1);
    $('#mz-fit-view').click();
    expect(follow().checked).toBe(false);
    expect(watch(1).zoom).toBe(1);
  });

  it('shows the whole maze while a new one is carved, and then goes to the mouse', async () => {
    const watch = await openWithCypher();
    pick('#mz-solver-b', 'bfs');
    $('#mz-animate-carve').click();
    follow().click();
    expect(watch(3).zoom).toBeGreaterThan(2);
    $('#mz-new-maze').click();
    expect($('#mz-phase-badge').textContent).toContain('Carving');
    expect(watch(1)).toMatchObject({ zoom: 1, isGliding: false });
    $('#mz-skip-end').click();
    expect(watch(3).zoom).toBeGreaterThan(2);
    expect(follow().checked).toBe(true);
  });

  it('changes nothing about the run', async () => {
    const watch = await openWithCypher();
    const scores = () => [...document.querySelectorAll('[id^="mz-m-"]')].map((cell) => cell.textContent);
    const play = () => {
      const seen: unknown[] = [];
      $('#mz-release-btn').click();
      for (let i = 0; i < 20; i++) {
        watch(0.5);
        seen.push([$('#mz-step-counter').textContent, scores()]);
      }
      $('#mz-skip-end').click();
      return [...seen, scores(), window.location.hash];
    };
    setSpeed(0);
    const alone = play();
    follow().click();
    $('#mz-pick-b').click();
    expect(play()).toEqual(alone);
  });
});

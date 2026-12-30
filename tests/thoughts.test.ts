// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadModel } from '../scripts/comparison';
import { buildFluxionModel } from '../scripts/fluxionModel';
import { buildSeededRoutes } from '../scripts/seededMaze';
import type { SolveEvent, Thought } from '../src/core/events';
import { E, MAZE_SIZE_PRESETS, S, carveWall, computeBfsDistances, createMazeGrid, getAccessibleNeighbors } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { ROUTE_COUNTS } from '../src/core/routes';
import { astarSolver } from '../src/core/solvers/astar';
import { createModelSolver } from '../src/core/solvers/modelSolver';
import type { SolverRunInput, SolverRunOutput } from '../src/core/solvers/registry';
import { Runner } from '../src/engine/runner';
import { Controls, type ControlsCallbacks } from '../src/ui/controls';
import { createDebugRunExport, parseDebugRunJson, serializeDebugRun } from '../src/ui/exportRun';
import { wordThoughts } from '../src/ui/thoughts';
import { createPlainMouse, movesOf, wallIn } from './plainMouse';

const fluxion = createModelSolver({
  bytes: buildFluxionModel(),
  filename: 'fluxion.safetensors',
  options: { solverId: 'fluxion' },
});
const echelon = await loadModel('public/models/mauze-ai-echelon.safetensors');

type Thinking = Extract<SolveEvent, { thoughts?: Thought[] }>;
const placesOf = ({ events }: SolverRunOutput) =>
  events.filter((event): event is Thinking & { thoughts: Thought[] } => 'thoughts' in event);
const linesOf = (run: SolverRunOutput) => wordThoughts(placesOf(run).map(({ thoughts }) => thoughts));

/** The exit has two ways in. The one from the right comes from a dead end behind a corner, and so does a way off the start. */
function buildDeadEnd(): SolverRunInput {
  const maze = createMazeGrid(6, 3);
  for (const x of [0, 1, 2, 3]) carveWall(maze, x, 0, E);
  for (const y of [0, 1]) carveWall(maze, 4, y, S);
  carveWall(maze, 0, 0, S);
  return { maze, start: 0, exit: 2, shortestPathLength: 2, rng: createRng('nowhere') };
}

describe('What a mouse that questions its route says', () => {
  it.each([
    {
      story: 'the other way in is shorter, and nothing else is',
      seed: 'mm4zqn48',
      size: 'massive',
      routes: 2,
      lines: [
        'Where is the finish?',
        "My first path is 1,632 steps. There's another way in! Let's try it backward.",
        "This way it's 1,414 steps, 218 fewer than my first path!",
        "Let's try the first path again. Is there any other shortcut?",
        'No other shortcut. Nothing can beat 1,414 steps.',
        '1,414 steps. Here I go!',
      ],
    },
    {
      story: 'the other way in is shorter, and still is after a shortcut on the first path',
      seed: 'labflux-small-427',
      size: 'small',
      routes: 3,
      lines: [
        'Where is the finish?',
        "My first path is 60 steps. There's another way in! Let's try it backward.",
        "This way it's 40 steps, 20 fewer than my first path!",
        "Let's try the first path again. Is there any other shortcut?",
        'There is! 60 steps become 48, but 40 is still shorter. Nothing can beat 40 steps.',
        '40 steps. Here I go!',
      ],
    },
    {
      story: 'the other way in is longer, and a shortcut on the first path wins',
      seed: 'labq-medium-23',
      size: 'medium',
      routes: 5,
      lines: [
        'Where is the finish?',
        "My first path is 102 steps. There's another way in! Let's try it backward.",
        "This way it's 108 steps. My first path is still shorter.",
        "Let's try the first path again. Is there any other shortcut?",
        'There is! 102 steps become 88, my best so far.',
        'Nothing can beat 88 steps.',
        '88 steps. Here I go!',
      ],
    },
    {
      story: 'there is a single way in and nothing to check',
      seed: 'labflux-small-5',
      size: 'small',
      routes: 1,
      lines: [
        'Where is the finish?',
        'My path is 115 steps, and this is the only way in. Nothing can beat 115 steps.',
        '115 steps. Here I go!',
      ],
    },
  ] as const)('tells that $story', ({ seed, size, routes, lines }) => {
    expect(linesOf(fluxion.solve(buildSeededRoutes(seed, MAZE_SIZE_PRESETS[size], routes)))).toEqual(lines);
  });

  it('tells that a way in leads nowhere', () => {
    expect(linesOf(fluxion.solve(buildDeadEnd())).slice(1, -1)).toEqual([
      "My first path is 2 steps. There's another way in! Let's try it backward.",
      'This way leads nowhere. Nothing can beat 2 steps.',
    ]);
  });

  it.each<[string, Thought[][], string[]]>([
    [
      'more than two ways in, one of them as short as the best',
      [
        [{ kind: 'first-path', steps: 60, waysIn: 4 }, { kind: 'try-backward', ways: 3 }],
        [{ kind: 'other-path', steps: 50, first: 60, best: 60 }],
        [{ kind: 'other-path', steps: 50, first: 60, best: 50 }],
        [{ kind: 'other-path', steps: 54, first: 60, best: 50 }],
      ],
      [
        "My first path is 60 steps. There are 3 other ways in! Let's try them backward.",
        "This way it's 50 steps, 10 fewer than my first path!",
        "This way it's 50 steps, as short as my best so far.",
        "This way it's 54 steps. 50 is still shorter.",
      ],
    ],
    [
      'shortcuts it did not ask for, and more than one',
      [
        [{ kind: 'shortcut', from: 60, to: 50 }],
        [{ kind: 'shortcut', from: 50, to: 44, best: 44 }],
        [{ kind: 'try-first-again' }],
        [{ kind: 'shortcut', from: 44, to: 40, best: 44 }],
        [{ kind: 'shortcut', from: 40, to: 38, best: 44 }],
      ],
      [
        'A shortcut! 60 steps become 50, my best so far.',
        'Another shortcut! 50 steps become 44, as short as my best.',
        "Let's try the first path again. Is there any other shortcut?",
        'There is! 44 steps become 40, my best so far.',
        'Another shortcut! 40 steps become 38, my best so far.',
      ],
    ],
    [
      'a longer path that is quicker',
      [[{ kind: 'try-shortcuts' }], [{ kind: 'try-quicker' }], [{ kind: 'proven', steps: 92, shortest: 88 }]],
      [
        'Is there a shortcut?',
        'No shortcut. Could a path with fewer turns be quicker?',
        'My shortest path is 88 steps, but the one with 92 is quicker.',
      ],
    ],
    [
      'a search that ends on the start',
      [[{ kind: 'proven', steps: 1, shortest: 1 }, { kind: 'run', steps: 1 }]],
      ['Nothing can beat 1 step. Here I go!'],
    ],
  ])('has words for %s', (_, places, lines) => {
    expect(wordThoughts(places)).toEqual(lines);
  });
});

describe('The thoughts in a run', () => {
  const runs = Array.from({ length: 150 }, (_, i) => {
    const input = buildSeededRoutes(`thoughts-${i}`, MAZE_SIZE_PRESETS.small, ROUTE_COUNTS[i % ROUTE_COUNTS.length]);
    return { input, run: fluxion.solve(input) };
  });

  it('give the length of each path, where the mouse sees it', () => {
    for (const { input, run } of runs) {
      const { maze, start, exit } = input;
      const { known, hopeful, goTo } = createPlainMouse(maze, start);
      const lengths = new Map<number, number>();
      for (const { to, leg, thoughts = [] } of movesOf(run)) {
        if (leg !== 'explore') break;
        goTo(to);
        const told: number[] = [];
        for (const thought of thoughts) {
          if (thought.kind === 'first-path' || thought.kind === 'other-path') told.push(thought.steps);
          if (thought.kind === 'shortcut') told.push(thought.to);
        }

        const seen: number[] = [];
        const { distances } = computeBfsDistances(known, start);
        if (distances[exit] !== -1 && known.walls[exit] === hopeful.walls[exit]) {
          const around = computeBfsDistances(wallIn(known, exit), start).distances;
          for (const before of getAccessibleNeighbors(known, exit)) {
            const length = around[before] + 1;
            if (length === 0 || length === lengths.get(before)) continue;
            lengths.set(before, length);
            seen.push(length);
          }
        }
        expect(told.sort((a, b) => a - b)).toEqual(seen.sort((a, b) => a - b));
      }
      const thoughts = placesOf(run).flatMap((place) => place.thoughts);
      const steps = run.finalPath.length - 1;
      expect(thoughts.slice(-2)).toEqual([
        { kind: 'proven', steps, shortest: input.shortestPathLength },
        { kind: 'run', steps },
      ]);
    }
  });

  it('ask a question only where the mouse then goes and checks', () => {
    let questions = 0;
    for (const { run } of runs) {
      for (const [i, event] of run.events.entries()) {
        if (!('thoughts' in event) || !event.thoughts?.some(({ kind }) => kind.startsWith('try-'))) continue;
        questions++;
        expect(run.events[i + 1]).toMatchObject({ type: 'move', leg: 'explore' });
        expect(event.thoughts.at(-1)!.kind).toMatch(/^try-/);
      }
    }
    expect(questions).toBeGreaterThan(100);
  });

  it('come one line at a time, and few of them', () => {
    for (const { run } of runs) {
      const lines = linesOf(run);
      expect(lines.length).toBeLessThanOrEqual(9);
      for (const line of lines) expect(line.length).toBeLessThanOrEqual(120);
    }
  });

  it('are missing for a mouse that only drives', () => {
    expect(placesOf(echelon.solve(runs[1].input))).toEqual([]);
  });
});

const input = buildSeededRoutes('labq-medium-23', MAZE_SIZE_PRESETS.medium, 5);
const run = fluxion.solve(input);
const lines = linesOf(run);

describe('An exported run with thoughts', () => {
  it('comes back the same', () => {
    const exported = createDebugRunExport({
      seed: 'labq-medium-23',
      sizePreset: 'medium',
      generatorId: 'recursive-dfs',
      generatorName: 'DFS',
      maze: input.maze,
      startIndex: input.start,
      exitIndex: input.exit,
      shortestPathLength: input.shortestPathLength,
      routeLengths: input.routeLengths,
      solverA: run,
      solverB: null,
    });
    expect(exported.schemaVersion).toBe(6);
    expect(parseDebugRunJson(serializeDebugRun(exported)).solverA).toEqual(run);
  });

  it('has none in a file from before them, which still opens', () => {
    // Exported by the app before version 6, with a run of Echelon.
    const file = readFileSync('tests/fixtures/runVersion5.json', 'utf8');
    expect(JSON.parse(file).schemaVersion).toBe(5);
    const { solverA } = parseDebugRunJson(file);
    expect(solverA.metrics.solved).toBe(true);
    expect(placesOf(solverA)).toEqual([]);
  });
});

describe('The thoughts on screen', () => {
  const $ = (id: string) => document.querySelector<HTMLElement>(`#mz-${id}`)!;
  const strip = (slot: 'a' | 'b') => ($(`thought-${slot}`).classList.contains('hidden') ? null : $(`thought-${slot}`).textContent);
  const list = (slot: 'a' | 'b') =>
    $(`thoughts-${slot}`).classList.contains('hidden')
      ? null
      : [...$(`thoughts-${slot}`).querySelectorAll('li')].map((item) => item.textContent);

  let controls: Controls;
  let watched: 'A' | 'B' | null;

  beforeEach(() => {
    watched = null;
    document.body.innerHTML = '<div id="app"></div>';
    controls = new Controls(
      {
        container: document.querySelector<HTMLElement>('#app')!,
        generators: [],
        solvers: [],
        initialSeed: 'thoughts',
        initialSize: 'medium',
        initialGen: 'recursive-dfs',
        initialSolverA: 'astar',
        initialSolverB: 'none',
        initialSpeedIndex: 0,
        initialAnimateCarve: false,
      },
      {} as ControlsCallbacks,
    );
  });

  function load(solverA: SolverRunOutput, solverB: SolverRunOutput | null): Runner {
    const runner = new Runner({ onUpdate: (snapshot) => controls.updateSnapshot(snapshot, watched) });
    runner.loadSession({
      finalMaze: input.maze,
      carveEvents: [],
      startIndex: input.start,
      exitIndex: input.exit,
      shortestPathLength: input.shortestPathLength,
      distancesFromStart: computeBfsDistances(input.maze, input.start).distances,
      solverA,
      solverB,
    });
    return runner;
  }

  const astar = astarSolver.solve(input);

  it('come up one by one, the newest over the maze and all of them in the list', () => {
    const runner = load(astar, run);
    expect([strip('b'), list('b')]).toEqual([null, null]);

    let said = 0;
    for (const event of run.events) {
      runner.stepForward();
      if ('thoughts' in event) said++;
      expect(strip('b')).toBe(lines[said - 1]);
      expect(list('b')).toEqual(lines.slice(0, said));
    }
    expect(said).toBe(lines.length);
    expect([strip('a'), list('a')]).toEqual([null, null]);
  });

  it('are all there after a jump to the end, and gone after a restart or with another mouse', () => {
    const runner = load(run, null);
    runner.skipToEnd();
    expect(list('a')).toEqual(lines);
    expect(strip('a')).toBe(lines.at(-1));
    runner.restart();
    expect([strip('a'), list('a')]).toEqual([null, null]);

    runner.skipToEnd();
    runner.updateSolvers(astar, null);
    expect([strip('a'), list('a')]).toEqual([null, null]);
  });

  it('change with a run that has as many of them', () => {
    const runner = load(run, null);
    runner.skipToEnd();
    const deadEnd: Thought[] = [{ kind: 'dead-end' }];
    const events = run.events.map((event) => ('thoughts' in event ? { ...event, thoughts: deadEnd } : event));
    runner.updateSolvers({ ...run, events }, null);
    runner.skipToEnd();
    expect(list('a')).toEqual(lines.map(() => 'This way leads nowhere.'));
  });

  it('stay off the maze for the mouse that Mouse POV leaves out', () => {
    watched = 'A';
    const runner = load(run, run);
    runner.skipToEnd();
    expect(strip('a')).toBe(lines.at(-1));
    expect(strip('b')).toBeNull();
    expect(list('b')).toEqual(lines);
  });

  it('let clicks and drags through, and leave room for the toast', () => {
    const area = $('toast').parentElement!;
    expect(area.classList.contains('pointer-events-none')).toBe(true);
    expect([...area.children].map(({ id }) => id)).toEqual(['mz-thought-a', 'mz-thought-b', 'mz-toast']);
    controls.showToast('Copied', 'error');
    expect($('toast').className).not.toContain('absolute');
  });
});

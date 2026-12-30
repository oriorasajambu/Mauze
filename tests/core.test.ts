import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { generatorRegistry } from '../src/core/generators/registry';
import {
  ALL_WALLS,
  E,
  MAZE_SIZE_PRESETS,
  N,
  S,
  W,
  canMove,
  carveBetween,
  carveWall,
  computeBfsDistances,
  createMazeGrid,
  hasWall,
  isDeadEnd,
  pickFarthestDeadEndExit,
  pickRandomStart,
} from '../src/core/maze';
import { createRng, mulberry32 } from '../src/core/rng';
import { solverRegistry } from '../src/core/solvers/registry';
import { Runner } from '../src/engine/runner';
import {
  base64ToUint8Array,
  createDebugRunExport,
  parseDebugRunJson,
  serializeDebugRun,
  uint8ArrayToBase64,
} from '../src/ui/exportRun';
import { parseHashString, serializeHashState } from '../src/ui/urlState';

describe('mulberry32 & Rng determinism', () => {
  it('produces identical sequences for identical seeds and diverges for distinct seeds', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const c = mulberry32(43);

    for (let i = 0; i < 50; i++) {
      const va = a();
      const vb = b();
      expect(va).toBe(vb);
      expect(va).toBeGreaterThanOrEqual(0);
      expect(va).toBeLessThan(1);
    }
    expect(c()).not.toBe(mulberry32(42)());

    const rng1 = createRng('mauze-seed-1');
    const rng2 = createRng('mauze-seed-1');
    expect(Array.from({ length: 10 }, () => rng1.nextInt(1000))).toEqual(
      Array.from({ length: 10 }, () => rng2.nextInt(1000)),
    );
  });
});

describe('MazeGrid bitmask & BFS farthest-dead-end exit picker', () => {
  it('uses N=1, E=2, S=4, W=8 bitmasks and carves symmetric passages', () => {
    expect(N).toBe(1);
    expect(E).toBe(2);
    expect(S).toBe(4);
    expect(W).toBe(8);
    expect(ALL_WALLS).toBe(15);

    const grid = createMazeGrid(4, 4);
    expect(hasWall(grid, 1, 1, E)).toBe(true);
    expect(hasWall(grid, 2, 1, W)).toBe(true);

    expect(carveWall(grid, 1, 1, E)).toBe(true);
    expect(hasWall(grid, 1, 1, E)).toBe(false);
    expect(hasWall(grid, 2, 1, W)).toBe(false);
    expect(canMove(grid, 1 * 4 + 1, E)).toBe(true);
  });

  it('generates connected spanning-tree mazes across all size presets including Massive (121x121)', () => {
    const dfs = generatorRegistry.get('recursive-dfs');

    for (const preset of Object.values(MAZE_SIZE_PRESETS)) {
      const rng = createRng(`preset-${preset.key}`);
      const out = dfs.generate({
        width: preset.width,
        height: preset.height,
        rng: rng.fork('gen'),
      });

      const total = preset.width * preset.height;
      const { distances } = computeBfsDistances(out.maze, 0);

      // Every cell must be reachable in a spanning tree
      for (let i = 0; i < total; i++) {
        expect(distances[i]).toBeGreaterThanOrEqual(0);
      }

      // Replaying CarveEvents reproduces exact byte-for-byte wall grid
      const replayed = createMazeGrid(preset.width, preset.height);
      let carveCount = 0;
      for (const ev of out.events) {
        if (ev.type === 'carve') {
          carveBetween(replayed, ev.from, ev.to);
          carveCount++;
        }
      }
      expect(carveCount).toBe(total - 1);
      expect(Array.from(replayed.walls)).toEqual(Array.from(out.maze.walls));
    }
  });

  it('guarantees exit is a dead-end within the top 10% farthest cells from Start', () => {
    const dfs = generatorRegistry.get('recursive-dfs');
    for (let trial = 0; trial < 10; trial++) {
      const rng = createRng(`exit-trial-${trial}`);
      const { maze } = dfs.generate({ width: 31, height: 31, rng: rng.fork('gen') });
      const start = pickRandomStart(maze, rng);
      const exitRes = pickFarthestDeadEndExit(maze, start, rng, 0.1);

      expect(exitRes.exitIndex).not.toBe(start);
      expect(isDeadEnd(maze, exitRes.exitIndex)).toBe(true);

      // Verify rank is strictly within top 10% farthest non-start cells
      const allDists: number[] = [];
      for (let i = 0; i < exitRes.distances.length; i++) {
        if (i !== start) allDists.push(exitRes.distances[i]);
      }
      allDists.sort((a, b) => b - a);
      const topCount = Math.ceil(allDists.length * 0.1);
      const thresholdDist = allDists[topCount - 1];
      expect(exitRes.shortestPathLength).toBeGreaterThanOrEqual(thresholdDist);
    }
  });
});

describe('Solvers (A* h*1.001 & BFS), Runner, URL Hash, and JSON Export/Import', () => {
  it('solves optimally with A* exploring no more cells than BFS and round-trips JSON cleanly', () => {
    const rng = createRng('benchmark-seed-99');
    const dfs = generatorRegistry.get('recursive-dfs');
    const { maze, events: carveEvents } = dfs.generate({ width: 31, height: 31, rng: rng.fork('gen') });
    const start = pickRandomStart(maze, rng);
    const exit = pickFarthestDeadEndExit(maze, start, rng);

    const astar = solverRegistry.get('astar').solve({
      maze,
      start,
      exit: exit.exitIndex,
      shortestPathLength: exit.shortestPathLength,
      rng: rng.fork('a'),
    });

    const bfs = solverRegistry.get('bfs').solve({
      maze,
      start,
      exit: exit.exitIndex,
      shortestPathLength: exit.shortestPathLength,
      rng: rng.fork('b'),
    });

    expect(astar.metrics.solved).toBe(true);
    expect(bfs.metrics.solved).toBe(true);
    expect(astar.finalPath.length - 1).toBe(exit.shortestPathLength);
    expect(bfs.finalPath.length - 1).toBe(exit.shortestPathLength);
    expect(astar.metrics.cellsExplored).toBeLessThanOrEqual(bfs.metrics.cellsExplored);
    expect(astar.metrics.optimalPathRatio).toBeCloseTo(
      exit.shortestPathLength / astar.metrics.stepsTaken,
      6,
    );

    // Runner step-by-step playback matches final solver metrics
    const runner = new Runner();
    runner.loadSession({
      finalMaze: maze,
      carveEvents,
      startIndex: start,
      exitIndex: exit.exitIndex,
      shortestPathLength: exit.shortestPathLength,
      distancesFromStart: exit.distances,
      solverA: astar,
      solverB: bfs,
    });

    runner.stepForward();
    expect(runner.getSnapshot().phase).toBe('solving');
    expect(runner.getSnapshot().trackA.cursor).toBe(1);

    runner.skipToEnd();
    const snap = runner.getSnapshot();
    expect(snap.phase).toBe('finished');
    expect(snap.trackA.liveMetrics.stepsTaken).toBe(astar.metrics.stepsTaken);
    expect(snap.trackB?.liveMetrics.stepsTaken).toBe(bfs.metrics.stepsTaken);

    // JSON export & import round-trip
    const bundle = createDebugRunExport({
      seed: 'benchmark-seed-99',
      sizePreset: 'medium',
      generatorId: 'recursive-dfs',
      generatorName: 'Recursive Backtracking (DFS)',
      maze,
      startIndex: start,
      exitIndex: exit.exitIndex,
      shortestPathLength: exit.shortestPathLength,
      routeLengths: [exit.shortestPathLength],
      solverA: astar,
      solverB: bfs,
    });

    const json = serializeDebugRun(bundle);
    const reimported = parseDebugRunJson(json);
    expect(Array.from(reimported.maze.walls)).toEqual(Array.from(maze.walls));
    expect(reimported.startIndex).toBe(start);
    expect(reimported.exitIndex).toBe(exit.exitIndex);
    expect(reimported.solverA.events.length).toBe(astar.events.length);
    expect(reimported.solverB?.events.length).toBe(bfs.events.length);
  });

  it('encodes/decodes Massive 121x121 wall grids and URL hashes cleanly', () => {
    const massiveBytes = new Uint8Array(121 * 121);
    for (let i = 0; i < massiveBytes.length; i++) {
      massiveBytes[i] = i & 15;
    }
    const b64 = uint8ArrayToBase64(massiveBytes);
    const decoded = base64ToUint8Array(b64);
    expect(Array.from(decoded)).toEqual(Array.from(massiveBytes));

    const hash = serializeHashState({
      seed: 'abc12345',
      size: 'massive',
      gen: 'recursive-dfs',
      routes: 3,
      solverA: 'astar',
      solverB: 'none',
    });
    const parsed = parseHashString(hash);
    expect(parsed).toEqual({
      seed: 'abc12345',
      size: 'massive',
      gen: 'recursive-dfs',
      routes: 3,
      solverA: 'astar',
      solverB: 'none',
    });
  });

  it('gives a link without a usable number of routes one route, and leaves such links as they were', () => {
    const oldLink = '#seed=abc12345&size=big&gen=recursive-dfs&solverA=astar&solverB=bfs';
    expect(parseHashString(oldLink).routes).toBe(1);
    expect(serializeHashState(parseHashString(oldLink))).toBe(oldLink);
    for (const routes of ['1', '0', '6', '-2', '2.5', '02', 'three', '']) {
      expect(parseHashString(`${oldLink}&routes=${routes}`).routes, routes).toBe(1);
    }
    for (const routes of [2, 3, 4, 5]) expect(parseHashString(`${oldLink}&routes=${routes}`).routes).toBe(routes);
  });
});

describe('Exported runs', () => {
  const { maze, start, exit, shortestPathLength, routeLengths, rng } = buildSeededRoutes('export', MAZE_SIZE_PRESETS.small, 3);
  const solverA = solverRegistry.get('astar').solve({ maze, start, exit, shortestPathLength, rng });
  const exported = createDebugRunExport({
    seed: 'export',
    sizePreset: 'small',
    generatorId: 'recursive-dfs',
    generatorName: 'DFS',
    maze,
    startIndex: start,
    exitIndex: exit,
    shortestPathLength,
    routeLengths,
    solverA,
    solverB: null,
  });
  const reread = (changes: object) => parseDebugRunJson(JSON.stringify({ ...exported, ...changes }));

  it('carry the length of every route', () => {
    expect(exported.schemaVersion).toBe(4);
    expect(reread({}).routeLengths).toEqual(routeLengths);
  });

  it('of version 1 still open, with one route', () => {
    // Exported by the app before version 2.
    const file = readFileSync('tests/fixtures/runVersion1.json', 'utf8');
    expect(JSON.parse(file).schemaVersion).toBe(1);
    const { shortestPathLength: shortest, routeLengths: lengths, solverA: run } = parseDebugRunJson(file);
    expect(lengths).toEqual([shortest]);
    expect(run.metrics.solved).toBe(true);
  });

  it.each([
    ['missing', undefined],
    ['not a list', 12],
    ['empty', []],
    ['too many', [shortestPathLength, 100, 200, 300, 400, 500]],
    ['not starting at the shortest', routeLengths.slice(1)],
    ['out of order', [routeLengths[0], routeLengths[2], routeLengths[1]]],
  ])('are refused when their route lengths are %s', (_, lengths) => {
    expect(() => reread({ routeLengths: lengths })).toThrow('Invalid routeLengths');
  });

  it('of a newer version are refused', () => {
    expect(() => reread({ schemaVersion: 5 })).toThrow('Unsupported schemaVersion "5"');
  });
});

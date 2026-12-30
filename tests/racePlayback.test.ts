import { describe, expect, it } from 'vitest';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { LOOKOUT_DIM, MAUZE_AI_V5 } from '../src/core/ai/contract';
import { compileMauzeAiModel } from '../src/core/ai/inference';
import { RaceMap } from '../src/core/ai/raceMap';
import { parseSafetensors, serializeSafetensors } from '../src/core/ai/safetensors';
import type { SolveEvent } from '../src/core/events';
import {
  DIRECTIONS,
  type DirectionBit,
  MAZE_SIZE_PRESETS,
  computeBfsDistances,
  neighborIndex,
  oppositeDir,
} from '../src/core/maze';
import { createSafetensorsSolverPlugin } from '../src/core/solvers/safetensorsSolver';
import { Camera } from '../src/engine/camera';
import { type MouseTrackState, Runner } from '../src/engine/runner';
import { getCellWorldSize } from '../src/render/mazeLayer';
import { OverlayLayer } from '../src/render/overlayLayer';

// The score of this model is simply the first input.
const racer = createSafetensorsSolverPlugin(
  compileMauzeAiModel(
    parseSafetensors(
      serializeSafetensors(
        [
          {
            name: 'score.weight',
            shape: [1, LOOKOUT_DIM],
            data: Float32Array.from({ length: LOOKOUT_DIM }, (_, i) => Number(i === 0)),
          },
        ],
        { contract: MAUZE_AI_V5.version },
      ),
    ),
  ),
  { solverId: 'racer' },
);
const input = buildSeededRoutes('race-playback', MAZE_SIZE_PRESETS.small, 3);
const { maze, start, exit } = input;
const run = racer.solve(input);
const cellSize = getCellWorldSize(maze.width, maze.height);

function load(): Runner {
  const runner = new Runner();
  runner.loadSession({
    finalMaze: maze,
    carveEvents: [],
    startIndex: start,
    exitIndex: exit,
    shortestPathLength: input.shortestPathLength,
    distancesFromStart: computeBfsDistances(maze, start).distances,
    solverA: run,
    solverB: null,
  });
  return runner;
}

interface Point {
  x: number;
  y: number;
}

/** Draws one frame, and gives the points of the trail and the place and angle of the mouse, in cells. */
function draw(runner: Runner, watched: MouseTrackState | null = null) {
  const lines: Point[][] = [];
  const places: Point[] = [];
  const angles: number[] = [];
  let points: Point[] = [];
  const add = (x: number, y: number) => points.push({ x: x / cellSize, y: y / cellSize });
  const context: Record<string, unknown> = {
    beginPath: () => (points = []),
    moveTo: add,
    lineTo: add,
    stroke: () => lines.push(points),
    translate: (x: number, y: number) => places.push({ x: x / cellSize, y: y / cellSize }),
    rotate: (angle: number) => angles.push(angle),
    createRadialGradient: () => ({ addColorStop() {} }),
  };
  const ctx = new Proxy(context, {
    get: (target, key) => target[key as string] ?? (() => {}),
    set: () => true,
  }) as unknown as CanvasRenderingContext2D;
  const camera = Object.assign(new Camera(), { applyTransform() {} });
  new OverlayLayer().render(ctx, 400, 400, 1, camera, runner.getSnapshot(), cellSize, 0, null, watched);
  return { lines, trail: lines.find(({ length }) => length > 1), place: places.at(-1)!, angle: angles.at(-1)! };
}

const middleOf = (cell: number): Point => ({ x: (cell % maze.width) + 0.5, y: Math.floor(cell / maze.width) + 0.5 });
const isBetweenCells = ({ x, y }: Point) => Number.isInteger(x) !== Number.isInteger(y);

describe('Playing a mouse that races the clock', () => {
  it('shows exactly the walls that the mouse knows, step by step', () => {
    const runner = load();
    const { trackA } = runner.getSnapshot();
    const map = new RaceMap(maze, start, exit);
    const countUnseen = (cell: number) =>
      DIRECTIONS.filter((side: DirectionBit) => {
        const beyond = neighborIndex(maze, cell, side);
        return (trackA.seen[cell] & side) === 0 && (beyond === -1 || (trackA.seen[beyond] & oppositeDir(side)) === 0);
      }).length;

    map.look({ cell: start, side: null });
    for (const event of run.events) {
      if (event.type === 'move' && event.leg === 'explore') {
        map.look({ cell: event.to, side: DIRECTIONS.findIndex((side) => neighborIndex(maze, event.from, side) === event.to) });
      }
      runner.stepForward();
      const wrong = Array.from(maze.walls.keys()).filter((cell) => {
        const isOnEdge = DIRECTIONS.some((side) => neighborIndex(maze, cell, side) === -1);
        return !isOnEdge && countUnseen(cell) !== map.unseenSidesOf(cell).unseen;
      });
      expect(wrong).toEqual([]);
    }
  });

  it('cuts corners through the openings, with the mouse at the end of its trail', () => {
    const runner = load();
    const { trackA } = runner.getSnapshot();
    const angles = new Set<number>();
    while (!trackA.completed) {
      runner.stepForward();
      const { trail, place, angle } = draw(runner);
      angles.add(Math.round((angle / Math.PI) * 180) % 360);
      if (trackA.completed || trackA.activeTrail.length < 2) continue;
      expect(trail![0]).toEqual(middleOf(start));
      expect(trail!.slice(1).every(isBetweenCells)).toBe(true);
      expect(trail!.at(-1)).toEqual(place);
      trail!.slice(1).forEach((to, i) => {
        expect(Math.max(Math.abs(to.x - trail![i].x), Math.abs(to.y - trail![i].y))).toBeLessThanOrEqual(1);
      });
    }
    expect(draw(runner).trail!.at(-1)).toEqual(middleOf(exit));
    expect([...angles].filter((angle) => angle % 90 !== 0).length).toBeGreaterThan(2);
    expect([...angles].every((angle) => angle % 45 === 0)).toBe(true);
  });

  it('shows how far the watched mouse sees, but only while it explores', () => {
    const runner = load();
    const { trackA } = runner.getSnapshot();
    const legOf = (event: SolveEvent) => (event.type === 'move' ? event.leg : null);
    const firstOf = (leg: string) => run.events.findIndex((event) => legOf(event) === leg);
    const addedLines = () => draw(runner, trackA).lines.length - draw(runner).lines.length;

    for (let i = 0; i <= firstOf('explore'); i++) runner.stepForward();
    expect(addedLines()).toBe(1);
    for (let i = trackA.cursor; i <= firstOf('run'); i++) runner.stepForward();
    expect(trackA.leg).toBe('run');
    expect(addedLines()).toBe(0);
  });
});

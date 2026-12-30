import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSeededMaze } from '../scripts/seededMaze';
import { E, MAZE_SIZE_PRESETS, type MazeGrid, N, S, W } from '../src/core/maze';
import { markView, markViewAhead } from '../src/core/sight';
import { Camera } from '../src/engine/camera';
import type { MouseTrackState, RunnerSnapshot } from '../src/engine/runner';
import { MazeLayer, getCellWorldSize } from '../src/render/mazeLayer';
import { OverlayLayer } from '../src/render/overlayLayer';

const { maze, start } = buildSeededMaze('dark', MAZE_SIZE_PRESETS.small);
const other = buildSeededMaze('another', MAZE_SIZE_PRESETS.small).maze;
const { width, height } = maze;
const cellSize = getCellWorldSize(width, height);
const middle = 7 * width + 7;
const MARGIN = 4;
const DARK = '#070c18';
const FLOOR = '#0f172a';
const WALL = '#475569';

function marks(...views: Array<[cell: number, viewSize: number]>): Uint8Array {
  const seen = new Uint8Array(width * height);
  for (const [cell, viewSize] of views) markView(seen, maze, cell, viewSize);
  return seen;
}

/** Stands in for the offscreen canvas. It remembers the color at a floor point and some wall points of every cell. */
function createFakeCanvas() {
  const points = Array.from({ length: width * height }, (_, cell) => {
    const left = MARGIN + (cell % width) * cellSize;
    const top = MARGIN + Math.floor(cell / width) * cellSize;
    const at = (x: number, y: number) => ({ x: left + x * cellSize, y: top + y * cellSize, color: '' });
    const wallEnds = { northEnd: at(0.97, 0), westEnd: at(0, 0.97) }; // Close enough to be repainted with the next cell
    return { floor: at(0.25, 0.25), [N]: at(0.5, 0), [E]: at(1, 0.5), [S]: at(0.5, 1), [W]: at(0, 0.5), ...wallEnds };
  });
  const everyPoint = points.flatMap((cell) => Object.values(cell));
  type Box = [left: number, top: number, right: number, bottom: number];
  let boxes: Box[] = [];
  let clip: Box[] | null = null;
  let from = [0, 0];
  let paintCount = 0;
  const color = (box: Box, value: string) => {
    const holds = ([left, top, right, bottom]: Box, x: number, y: number) => x >= left && x <= right && y >= top && y <= bottom;
    for (const point of everyPoint) {
      if (!holds(box, point.x, point.y)) continue;
      if (!clip || clip.some((part) => holds(part, point.x, point.y))) point.color = value;
    }
  };
  const context = {
    fillStyle: '',
    strokeStyle: '',
    setTransform() {},
    strokeRect() {},
    save() {},
    restore: () => (clip = null),
    beginPath: () => (boxes = []),
    rect: (x: number, y: number, w: number, h: number) => boxes.push([x, y, x + w, y + h]),
    clip: () => (clip = boxes),
    moveTo: (x: number, y: number) => (from = [x, y]),
    lineTo: (x: number, y: number) => boxes.push([from[0], from[1], x, y]),
    stroke: () => boxes.forEach((box) => color(box, context.strokeStyle)),
    fillRect(x: number, y: number, w: number, h: number) {
      if (context.fillStyle === DARK) paintCount++;
      color([x, y, x + w, y + h], context.fillStyle);
    },
  };
  const picture = () => points.map((cell) => Object.values(cell).map((point) => point.color).join(' '));
  return { canvas: { width: 0, height: 0, getContext: () => context }, points, picture, countPaints: () => paintCount };
}

let fake: ReturnType<typeof createFakeCanvas>;
let layer: MazeLayer;

function createLayer(grid: MazeGrid = maze) {
  const canvas = createFakeCanvas();
  vi.stubGlobal('document', { createElement: () => canvas.canvas });
  const mazeLayer = new MazeLayer();
  mazeLayer.renderFull(grid);
  return { canvas, mazeLayer };
}

function pictureOf(seen: Uint8Array | null, grid: MazeGrid = maze): string[] {
  const { canvas, mazeLayer } = createLayer(grid);
  mazeLayer.showOnly(grid, seen);
  return canvas.picture();
}

beforeEach(() => {
  const { canvas, mazeLayer } = createLayer();
  fake = canvas;
  layer = mazeLayer;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('The maze as one mouse knows it', () => {
  it('draws the cells it has seen with their walls, and nothing of the others', () => {
    const seen = marks([start, 5], [middle, 1]);
    expect(layer.showOnly(maze, seen)).toBe(true);

    fake.points.forEach((cell, index) => {
      expect(cell.floor.color).toBe(seen[index] !== 0 ? FLOOR : DARK);
      const neighbors = { [N]: index - width, [E]: index + 1, [S]: index + width, [W]: index - 1 };
      for (const side of [N, E, S, W] as const) {
        const isWall = (maze.walls[index] & side) !== 0;
        const isEdge = side === E ? index % width === width - 1 : side === W && index % width === 0;
        const isKnown = seen[index] !== 0 || (!isEdge && (seen[neighbors[side]] ?? 0) !== 0);
        expect(cell[side].color === WALL).toBe(isWall && isKnown);
      }
    });
  });

  it('draws only the walls that a mouse which looks ahead has seen', () => {
    const seen = new Uint8Array(width * height);
    for (const [cell, side] of [[start, 1], [middle, 0], [middle, 3]]) markViewAhead(seen, maze, { cell, side });
    layer.showOnly(maze, seen);

    let unseenWalls = 0;
    fake.points.forEach((cell, index) => {
      const neighbors = { [N]: index - width, [E]: index + 1, [S]: index + width, [W]: index - 1 };
      const opposite = { [N]: S, [E]: W, [S]: N, [W]: E };
      expect(cell.floor.color).toBe(seen[index] !== 0 ? FLOOR : DARK);
      for (const side of [N, E, S, W] as const) {
        const isWall = (maze.walls[index] & side) !== 0;
        const isSeen = ((seen[index] & side) | ((seen[neighbors[side]] ?? 0) & opposite[side])) !== 0;
        if (seen[index] !== 0 && isWall && !isSeen) unseenWalls++;
        expect(cell[side].color === WALL).toBe(isWall && isSeen);
      }
    });
    expect(unseenWalls).toBeGreaterThan(0);
  });

  it('adds what the mouse sees next, as if it had drawn everything at once', () => {
    const walk: Array<[number, number]> = [];
    for (let cell = start, i = 0; i < 12; i++, cell = (cell + (i % 2 ? 1 : width)) % (width * height)) {
      walk.push([cell, 5]);
      const seen = marks(...walk);
      layer.showOnly(maze, seen);
      expect(fake.picture()).toEqual(pictureOf(seen));
    }
  });

  it('paints only when something changed', () => {
    expect(layer.showOnly(maze, null)).toBe(false);
    const seen = marks([start, 1]);
    expect(layer.showOnly(maze, seen)).toBe(true);
    const paints = fake.countPaints();
    expect(layer.showOnly(maze, seen)).toBe(false);
    expect(fake.countPaints()).toBe(paints);
    markView(seen, maze, middle, 5); // The runner keeps writing in the same array
    expect(layer.showOnly(maze, seen)).toBe(true);
    expect(fake.countPaints()).toBe(paints + 1);
  });

  it('hides cells again after a restart, for the other mouse and in a new maze', () => {
    layer.showOnly(maze, marks([start, 11], [middle, 11]));
    for (const seen of [marks([start, 11]), marks([middle, 7])]) {
      expect(layer.showOnly(maze, seen)).toBe(true);
      expect(fake.picture()).toEqual(pictureOf(seen));
    }
    const seen = marks([middle, 7]);
    layer.renderFull(other);
    expect(layer.showOnly(other, seen)).toBe(true);
    expect(fake.picture()).toEqual(pictureOf(seen, other));
  });

  it('gives the whole maze back when it is switched off', () => {
    const whole = fake.picture();
    layer.showOnly(maze, marks([start, 1]));
    expect(fake.picture()).not.toEqual(whole);
    expect(layer.showOnly(maze, null)).toBe(true);
    expect(fake.picture()).toEqual(whole);
  });
});

describe('The mice on top of it', () => {
  const BLUE = /56, 189, 248|#38bdf8/;
  const ORANGE = /251, 146, 60|#fb923c/;

  function createTrack(slot: 'A' | 'B', currentCell: number, viewSize: number): MouseTrackState {
    const explored = marks([currentCell, 1]);
    const frontier = marks([currentCell + 1, 1]);
    return { slot, currentCell, viewSize, explored, frontier, facing: E, cursor: 2, activeTrail: [currentCell + 1, currentCell] } as unknown as MouseTrackState;
  }

  /** Draw both mice, or only the watched one, and note the colors used and the frames drawn. */
  function render(trackA: MouseTrackState, trackB: MouseTrackState | null, watched: MouseTrackState | null) {
    const colors = new Set<string>();
    const frames: Array<{ color: string; box: number[] }> = [];
    let strokeStyle = '';
    const context: Record<string, unknown> = {
      createRadialGradient: () => ({ addColorStop() {} }),
      strokeRect: (...box: number[]) => frames.push({ color: strokeStyle, box }),
    };
    const ctx = new Proxy(context, {
      get: (target, key) => target[key as string] ?? (() => {}),
      set(_, key, value) {
        if (key === 'strokeStyle') strokeStyle = value;
        if (key === 'strokeStyle' || key === 'fillStyle') colors.add(String(value));
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    const snapshot = { workingMaze: maze, startIndex: start, exitIndex: middle, trackA, trackB } as RunnerSnapshot;
    new OverlayLayer().render(ctx, 400, 400, 1, new Camera(), snapshot, cellSize, 0, null, watched);
    const uses = (color: RegExp) => [...colors].some((used) => color.test(used));
    return { usesBlue: uses(BLUE), usesOrange: uses(ORANGE), frames };
  }

  const trackA = createTrack('A', middle, 1);
  const trackB = createTrack('B', 2 * width + 13, 11);

  it('draws both when nobody is watched', () => {
    expect(render(trackA, trackB, null)).toEqual({ usesBlue: true, usesOrange: true, frames: [] });
  });

  it('draws only the watched one, and frames the window of an AI mouse inside the maze', () => {
    expect(render(trackA, trackB, trackA)).toEqual({ usesBlue: true, usesOrange: false, frames: [] });
    const { usesBlue, usesOrange, frames } = render(trackA, trackB, trackB);
    expect([usesBlue, usesOrange]).toEqual([false, true]);
    // The 11x11 window around column 13, row 2, cut at the top and right edges
    expect(frames.map(({ box }) => box.map((side) => side / cellSize))).toEqual([[8, 0, 7, 8]]);
    expect(frames[0].color).toMatch(ORANGE);
  });
});

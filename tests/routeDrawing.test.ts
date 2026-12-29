import { describe, expect, it } from 'vitest';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { MAZE_SIZE_PRESETS } from '../src/core/maze';
import { ROUTE_LOOKS, type RouteCount, findRoutes } from '../src/core/routes';
import { Camera } from '../src/engine/camera';
import type { MouseTrackState, RunnerSnapshot } from '../src/engine/runner';
import { getCellWorldSize } from '../src/render/mazeLayer';
import { OverlayLayer } from '../src/render/overlayLayer';

const [GREEN, ORANGE, RED] = ROUTE_LOOKS[3].map(({ color }) => color);
const TRAIL = 'rgba(56, 189, 248, 0.90)';
const cellSize = getCellWorldSize(15, 15);

interface Line {
  color: string;
  alpha: number;
  cells: number[];
  dash: number[];
  dashOffset: number;
}

/** Draws a Small maze with `count` routes, and says which lines went through which cells. */
function draw(count: RouteCount, options: { cursor?: number; seen?: Uint8Array; phase?: string } = {}) {
  const { maze, start, exit, routeLengths } = buildSeededRoutes('another', MAZE_SIZE_PRESETS.small, count);
  const routes = findRoutes(maze, start, exit, routeLengths);
  const lines: Line[] = [];
  const state = { strokeStyle: '', globalAlpha: 1, lineDashOffset: 0 };
  const saved: (typeof state)[] = [];
  let dash: number[] = [];
  let cells: number[] = [];
  const addPoint = (x: number, y: number) => cells.push(Math.floor(y / cellSize) * maze.width + Math.floor(x / cellSize));
  const context: Record<string, unknown> = {
    save: () => saved.push({ ...state }),
    restore: () => Object.assign(state, saved.pop()),
    beginPath: () => (cells = []),
    moveTo: addPoint,
    lineTo: addPoint,
    setLineDash: (pattern: number[]) => (dash = pattern),
    stroke: () => lines.push({ color: state.strokeStyle, alpha: state.globalAlpha, cells, dash, dashOffset: state.lineDashOffset }),
  };
  const ctx = new Proxy(context, {
    get: (target, key) => target[key as string] ?? (() => {}),
    set: (_, key, value) => Object.assign(state, { [key]: value }) !== null,
  }) as unknown as CanvasRenderingContext2D;

  const none = new Uint8Array(maze.walls.length);
  const { cursor = 0, seen, phase = 'ready' } = options;
  const trackA = { slot: 'A', currentCell: start, viewSize: 1, explored: none, frontier: none, facing: 1, cursor, activeTrail: routes[0], seen };
  const snapshot = { phase, carveHeadCell: -1, workingMaze: maze, startIndex: start, exitIndex: exit, trackA, trackB: null };
  const layer = new OverlayLayer();
  layer.setRoutes(routes);
  const watched = seen ? (trackA as unknown as MouseTrackState) : null;
  layer.render(ctx, 400, 400, 1, new Camera(), snapshot as unknown as RunnerSnapshot, cellSize, 0, null, watched);

  const linesOf = (color: string) => lines.filter((line) => line.color === color);
  const passagesOf = (color: string) => new Set(linesOf(color).flatMap((line) => passagesAlong(line.cells)));
  return { lines, linesOf, passagesOf, routes };
}

function passagesAlong(cells: readonly number[]): string[] {
  return cells.slice(1).map((cell, i) => [cells[i], cell].sort((a, b) => a - b).join('-'));
}

describe('The routes on top of the maze', () => {
  it.each([
    [1, [GREEN]],
    [2, [GREEN, RED]],
    [3, [GREEN, ORANGE, RED]],
  ] as const)('draws %i of them before a mouse moves, green for the shortest and red for the longest', (count, colors) => {
    const { linesOf, passagesOf, routes } = draw(count);
    expect(routes).toHaveLength(count);
    colors.forEach((color, i) => {
      expect(passagesOf(color)).toEqual(new Set(passagesAlong(routes[i])));
      expect(linesOf(color).every(({ alpha }) => alpha === 1)).toBe(true);
    });
    for (const color of [GREEN, ORANGE, RED].filter((other) => !(colors as readonly string[]).includes(other))) {
      expect(linesOf(color)).toEqual([]);
    }
  });

  it('gives a passage that routes share dashes of each color in turn', () => {
    const { lines, passagesOf } = draw(3);
    for (const line of lines.filter(({ color }) => [GREEN, ORANGE, RED].includes(color))) {
      const [passage] = passagesAlong(line.cells);
      const sharing = [GREEN, ORANGE, RED].filter((color) => passagesOf(color).has(passage));
      if (sharing.length === 1) {
        expect(line.dash).toEqual([]);
        continue;
      }
      const [on, off] = line.dash;
      expect(off).toBe(on * (sharing.length - 1));
      const first = lines.find(({ cells, color }) => cells === line.cells && color === sharing[0])!;
      expect(first.dashOffset - line.dashOffset).toBe(on * sharing.indexOf(line.color));
    }
  });

  it('fades them once a mouse runs, and draws its trail on top', () => {
    const { lines, linesOf } = draw(3, { cursor: 5 });
    const routeLines = [GREEN, ORANGE, RED].flatMap(linesOf);
    expect(routeLines.every(({ alpha }) => alpha === 0.5)).toBe(true);
    const [trail] = linesOf(TRAIL);
    expect(trail.alpha).toBe(1);
    expect(lines.indexOf(trail)).toBeGreaterThan(Math.max(...routeLines.map((line) => lines.indexOf(line))));
  });

  it('shows only the parts that a watched mouse has seen', () => {
    const { routes } = draw(3);
    const seen = new Uint8Array(225);
    for (const cell of [...routes[0].slice(0, 6), ...routes[0].slice(9, 14)]) seen[cell] = 1;
    const partial = draw(3, { seen });
    const known = passagesAlong(routes[0]).filter((passage) => passage.split('-').every((cell) => seen[Number(cell)] === 1));
    expect(partial.passagesOf(GREEN)).toEqual(new Set(known));

    // The dashes stay where they are when more of the maze comes into view.
    const whole = draw(3);
    const phaseAt = ({ dash, dashOffset, cells }: Line, cell: number) => (dashOffset + cells.indexOf(cell) * cellSize) % (dash[0] + dash[1]);
    const cell = routes[0][10];
    const [part, all] = [partial, whole].map(({ linesOf }) => linesOf(GREEN).find(({ cells }) => cells.includes(cell))!);
    expect(part.dash).toEqual(all.dash);
    if (all.dash.length > 0) expect(phaseAt(part, cell)).toBeCloseTo(phaseAt(all, cell));
  });

  it('waits until the maze is carved', () => {
    expect(draw(3, { phase: 'carving' }).lines).toEqual([]);
  });
});

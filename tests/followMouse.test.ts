import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { MAZE_SIZE_PRESETS, type MazeSizeKey, computeBfsDistances, directionBetween, hasWallByIndex } from '../src/core/maze';
import { BUILT_IN_MODELS } from '../src/core/solvers/builtInSolver';
import { createModelSolver } from '../src/core/solvers/modelSolver';
import { type SolverRunOutput, solverRegistry } from '../src/core/solvers/registry';
import { Camera } from '../src/engine/camera';
import { CameraFollower } from '../src/engine/cameraFollower';
import { FOLLOW_SPEED_INDEX, Runner } from '../src/engine/runner';
import { getCellWorldSize } from '../src/render/mazeLayer';
import { MouseGlide, type Point, type Pose, middleOf, poseOf, trailOf } from '../src/render/mousePose';

const astar = solverRegistry.get('astar');
const bfs = solverRegistry.get('bfs');
function aiMouse(name: string) {
  const { filename, solverId } = BUILT_IN_MODELS.find(({ codename }) => codename === name)!;
  return createModelSolver({ bytes: readFileSync(`public/models/${filename}`), filename, options: { solverId } });
}

const FRAME_MS = 1000 / 60;
const CELLS_PER_FRAME = 12 / 60; // At 1x
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

let clock = 0;
let frames: FrameRequestCallback[] = [];

beforeEach(() => {
  clock = 1000;
  frames = [];
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', () => (frames = []));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function load(size: MazeSizeKey, solve: (typeof astar)['solve']) {
  const input = buildSeededRoutes('follow', MAZE_SIZE_PRESETS[size], 3);
  const { maze, start, exit, shortestPathLength } = input;
  const solverA: SolverRunOutput = solve(input);
  const runner = new Runner();
  runner.setSpeedIndex(FOLLOW_SPEED_INDEX);
  runner.loadSession({
    finalMaze: maze,
    carveEvents: [],
    startIndex: start,
    exitIndex: exit,
    shortestPathLength,
    distancesFromStart: computeBfsDistances(maze, start).distances,
    solverA,
    solverB: null,
  });
  const glide = new MouseGlide();
  /** Let one frame pass, and say where the mouse is drawn in it. */
  const nextFrame = (ms = FRAME_MS): Pose => {
    clock += ms;
    for (const callback of frames.splice(0)) callback(clock);
    const { trackA, steppedAtMs } = runner.getSnapshot();
    return glide.update(trackA, maze, steppedAtMs, clock);
  };
  nextFrame(0);
  return { maze, runner, nextFrame };
}

describe('A mouse that glides from step to step', () => {
  it('walks at one speed, whatever the frame rate', () => {
    const { maze, runner, nextFrame } = load('small', aiMouse('Cypher').solve);
    runner.releaseMice();
    let last = nextFrame();
    let walked = 0;
    let turns = 0;
    let isWalking = false;
    while (runner.getSnapshot().phase !== 'finished') {
      const ms = [8, 17, 16, 33, 25, 7][walked++ % 6];
      const pose = nextFrame(ms);
      const cells = Math.abs(pose.x - last.x) + Math.abs(pose.y - last.y); // Around a corner too
      isWalking ||= cells > 0;
      if (isWalking && runner.getSnapshot().phase !== 'finished') {
        // On a frame in which it turns round it covers a part of its way twice.
        if (Math.abs(cells - (ms * 12) / 1000) > 1e-6) turns++;
        expect(cells).toBeLessThan((ms * 12) / 1000 + 1e-6);
      }
      last = pose;
    }
    expect(walked).toBeGreaterThan(100);
    expect(turns).toBeLessThan(walked * 0.05);
    for (let i = 0; i < 10; i++) last = nextFrame();
    expect(last).toEqual(poseOf(runner.getSnapshot().trackA, maze.width));
  });

  it.each(['Cypher', 'Echelon'])('never leaves the way that %s walked, with its trail behind it', (name) => {
    const { maze, runner, nextFrame } = load('small', aiMouse(name).solve);
    runner.releaseMice();
    let previous = nextFrame();
    let framesDrawn = 0;
    while (runner.getSnapshot().phase !== 'finished') {
      const pose = nextFrame();
      expect(distance(previous, pose)).toBeLessThanOrEqual(CELLS_PER_FRAME + 1e-9);
      previous = pose;

      const { trackA } = runner.getSnapshot();
      const { currentCell, prevCell } = trackA;
      const direction = directionBetween(maze.width, prevCell, currentCell);
      if (direction !== null) expect(hasWallByIndex(maze, prevCell, direction)).toBe(false);
      const isIn = (cell: number) => {
        const middle = middleOf(cell, maze.width);
        return Math.max(Math.abs(pose.x - middle.x), Math.abs(pose.y - middle.y)) < 0.5 + 1e-9;
      };
      expect(isIn(currentCell) || isIn(prevCell)).toBe(true);

      // Every part of the trail is at most a cell long, so the mouse is at the end of a trail without gaps.
      const trail = trailOf(trackA, maze.width, pose);
      expect(trail.at(-1)).toEqual({ x: pose.x, y: pose.y });
      for (let i = 1; i < trail.length; i++) expect(distance(trail[i - 1], trail[i])).toBeLessThan(1 + 1e-9);
      framesDrawn++;
    }
    expect(framesDrawn).toBeGreaterThan(150);
  });

  it('turns the shorter way round', () => {
    const { runner, nextFrame } = load('small', aiMouse('Dexis').solve);
    runner.releaseMice();
    let last = nextFrame();
    while (runner.getSnapshot().phase !== 'finished') {
      const pose = nextFrame();
      const turn = Math.abs(Math.atan2(Math.sin(pose.angle - last.angle), Math.cos(pose.angle - last.angle)));
      expect(turn).toBeLessThan(Math.PI * 0.45);
      last = pose;
    }
  });

  it('goes on to its cell when the run is paused, and glides for Step +1 and Step −1 too', () => {
    const { maze, runner, nextFrame } = load('small', aiMouse('Cypher').solve);
    const settled = () => poseOf(runner.getSnapshot().trackA, maze.width);
    runner.releaseMice();
    while (runner.getSnapshot().solveStepCurrent < 12) nextFrame();
    const moving = nextFrame();
    expect(moving).not.toEqual(settled());
    runner.pause();
    for (const press of [() => {}, () => runner.stepForward(), () => runner.stepBackward()]) {
      press();
      let last = nextFrame(0);
      for (let i = 0; i < 8; i++) {
        const pose = nextFrame();
        expect(distance(last, pose)).toBeLessThanOrEqual(CELLS_PER_FRAME + 1e-9);
        last = pose;
      }
      expect(last).toEqual(settled());
    }
  });

  it('is drawn at once where it jumps to: another branch, the start or the end', () => {
    const { maze, runner, nextFrame } = load('medium', bfs.solve);
    const settled = () => poseOf(runner.getSnapshot().trackA, maze.width);
    let jumps = 0;
    for (let i = 0; i < 100; i++) {
      const before = runner.getSnapshot().trackA.currentCell;
      runner.stepForward();
      const pose = nextFrame(1);
      if (directionBetween(maze.width, before, runner.getSnapshot().trackA.currentCell) === null) {
        if (i > 0) jumps++;
        expect(pose).toEqual(settled());
      }
      nextFrame(200);
    }
    expect(jumps).toBeGreaterThan(20);
    runner.skipToEnd();
    expect(nextFrame(1)).toEqual(settled());
    runner.restart();
    expect(nextFrame(1)).toEqual(settled());
  });
});

describe('The view that follows a mouse', () => {
  const views = [
    { device: 'a computer', width: 1000, height: 800 },
    { device: 'a phone', width: 390, height: 320 },
  ];

  /** Follow a run from its start with the whole maze in view, and give what the view shows on every frame. */
  function follow(size: MazeSizeKey, solve: (typeof astar)['solve'], view = views[0], mayGlide = true) {
    const { maze, runner, nextFrame } = load(size, solve);
    const cellSize = getCellWorldSize(maze.width, maze.height);
    const camera = new Camera();
    camera.setViewport(view.width, view.height);
    camera.fitToWorld(maze.width * cellSize, maze.height * cellSize);
    const follower = new CameraFollower(camera);
    follower.start(solve === astar.solve || solve === bfs.solve);
    const drawFrame = () => {
      const pose = nextFrame();
      follower.update({ x: pose.x * cellSize, y: pose.y * cellSize }, cellSize, clock, mayGlide);
      const { x, y } = camera.getCenter();
      const mouse = camera.worldToScreen(pose.x * cellSize, pose.y * cellSize);
      return { center: { x: x / cellSize, y: y / cellSize }, mouse, pixelsPerCell: camera.getState().zoom * cellSize };
    };
    return { maze, camera, runner, drawFrame };
  }

  const sizes = ['small', 'medium', 'big', 'massive'] as const;
  it.each(views.flatMap((view) => sizes.map((size) => ({ ...view, size }))))(
    'keeps a walking mouse in sight on $device, from a $size maze in full to a close view of it',
    ({ size, ...view }) => {
      const { runner, drawFrame } = follow(size, aiMouse('Echelon').solve, view);
      runner.releaseMice();
      let zoom = 0;
      for (let i = 0; i < 60 * 40 && runner.getSnapshot().phase !== 'finished'; i++) {
        const { mouse, pixelsPerCell } = drawFrame();
        expect(mouse.x > 0 && mouse.x < view.width && mouse.y > 0 && mouse.y < view.height).toBe(true);
        expect(pixelsPerCell).toBeGreaterThanOrEqual(zoom - 1e-9);
        zoom = pixelsPerCell;
      }
      expect(zoom).toBeCloseTo(view.height / 13);
    },
  );

  it('moves smoothly: no jerk from one frame to the next, not even at a corner', () => {
    const { runner, drawFrame } = follow('big', aiMouse('Cypher').solve);
    for (let i = 0; i < 120; i++) drawFrame(); // The way there
    runner.releaseMice();
    let last = drawFrame().center;
    let lastStep = { x: 0, y: 0 };
    let fastest = 0;
    for (let i = 0; i < 60 * 30 && runner.getSnapshot().phase !== 'finished'; i++) {
      const { center } = drawFrame();
      const step = { x: center.x - last.x, y: center.y - last.y };
      fastest = Math.max(fastest, Math.hypot(step.x, step.y));
      expect(distance(step, lastStep)).toBeLessThan(CELLS_PER_FRAME * 0.12);
      [last, lastStep] = [center, step];
    }
    expect(fastest).toBeGreaterThan(CELLS_PER_FRAME * 0.5);
    expect(fastest).toBeLessThan(CELLS_PER_FRAME * 1.05);
  });

  it('comes to rest with a paused mouse, and then has nothing to draw again', () => {
    const { camera, drawFrame } = follow('medium', aiMouse('Cypher').solve);
    for (let i = 0; i < 300; i++) drawFrame();
    const onChange = vi.fn();
    camera.onChange(onChange);
    for (let i = 0; i < 60; i++) drawFrame();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows no more than two cells beyond the edge of the maze, and a maze that fits in full', () => {
    for (const size of ['small', 'massive'] as const) {
      const { maze, camera, runner, drawFrame } = follow(size, aiMouse('Echelon').solve, { ...views[0], height: 500 });
      runner.releaseMice();
      const cellSize = getCellWorldSize(maze.width, maze.height);
      for (let i = 0; i < 120; i++) drawFrame();
      for (let i = 0; i < 600; i++) {
        drawFrame();
        const top = camera.screenToWorld(0, 0).y / cellSize;
        const { x, y } = camera.screenToWorld(1000, 500);
        expect(top).toBeGreaterThan(-2.01);
        expect(y / cellSize).toBeLessThan(maze.height + 2.01);
        if (size === 'small') expect(x / cellSize - maze.width / 2).toBeCloseTo(13); // 26 cells across: all 15 in the middle
      }
    }
  });

  it('keeps the zoom that someone chose by hand, and stays with the mouse', () => {
    for (const [pressAfter, factor] of [[5, 0.8], [200, 1.8]]) {
      const { camera, runner, drawFrame } = follow('massive', aiMouse('Echelon').solve);
      runner.releaseMice();
      for (let i = 0; i < pressAfter; i++) drawFrame();
      camera.zoomAt(900, 100, factor);
      const { zoom } = camera.getState();
      for (let i = 0; i < 400; i++) {
        const { mouse } = drawFrame();
        if (i > 60) expect(mouse.x > 0 && mouse.x < 1000 && mouse.y > 0 && mouse.y < 800).toBe(true);
      }
      expect(camera.getState().zoom).toBe(zoom);
    }
  });

  it('stays wider for a mouse that jumps between branches, and does not shake', () => {
    const { runner, drawFrame } = follow('massive', bfs.solve);
    runner.releaseMice();
    for (let i = 0; i < 180; i++) drawFrame();
    let last = drawFrame().center;
    let path = 0;
    const from = last;
    for (let i = 0; i < 60 * 20; i++) {
      const { center, pixelsPerCell } = drawFrame();
      expect(pixelsPerCell).toBeCloseTo(800 / 25);
      expect(distance(last, center)).toBeLessThan(0.6);
      path += distance(last, center);
      last = center;
    }
    expect(distance(from, last)).toBeGreaterThan(1);
    expect(path).toBeLessThan(20 * 6); // 6 cells a second, with a mouse that jumps up to 100 cells 12 times a second
  });

  it('only jumps, and seldom, for someone who asked for less motion', () => {
    const { runner, drawFrame } = follow('massive', aiMouse('Echelon').solve, views[0], false);
    runner.releaseMice();
    let last = drawFrame();
    expect(last.pixelsPerCell).toBeCloseTo(800 / 13);
    let jumps = 0;
    for (let i = 0; i < 60 * 30; i++) {
      const frame = drawFrame();
      if (distance(frame.center, last.center) > 0) jumps++;
      expect(frame.mouse.x > 0 && frame.mouse.x < 1000 && frame.mouse.y > 0 && frame.mouse.y < 800).toBe(true);
      last = frame;
    }
    expect(jumps).toBeGreaterThan(3);
    expect(jumps).toBeLessThan(60);
  });
});

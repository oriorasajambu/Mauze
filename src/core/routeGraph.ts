import { E, type MazeGrid, S, computeBfsDistances, getAccessibleNeighbors, hasWallByIndex, neighborIndex } from './maze';
import type { Rng } from './rng';

/** A wall whose opening adds one route from start to exit, `length` steps long */
export interface Detour {
  from: number;
  to: number;
  length: number;
}

/** 1 for every cell that is left after closing the dead ends one by one, except for the start and the exit. */
export function closeDeadEnds(maze: MazeGrid, start: number, exit: number): Uint8Array {
  const open = new Uint8Array(maze.walls.length).fill(1);
  for (let cell = 0; cell < open.length; cell++) {
    let at = cell;
    while (open[at] === 1 && at !== start && at !== exit) {
      const neighbors = neighborsIn(maze, open, at);
      if (neighbors.length > 1) break;
      open[at] = 0;
      if (neighbors.length === 1) at = neighbors[0];
    }
  }
  return open;
}

export function neighborsIn(maze: MazeGrid, open: Uint8Array, cell: number): number[] {
  return getAccessibleNeighbors(maze, cell).filter((neighbor) => open[neighbor] === 1);
}

/**
 * Every wall that would add exactly one route of at most `longest` steps to a maze that has some already, in random order.
 *
 * The cells off the routes are dead-end branches, each hanging off a single cell of a route. Opening a wall between two
 * branches therefore links the two cells they hang off, and only the few cells where routes part or meet matter for
 * counting the new ways.
 */
export function* findSingleDetours(
  maze: MazeGrid,
  start: number,
  exit: number,
  longest: number,
  rng: Rng,
): Generator<Detour> {
  const onRoutes = closeDeadEnds(maze, start, exit);
  const stretches = findStretches(maze, onRoutes, start, exit);
  const places = new Map<number, [stretch: number, index: number]>();
  stretches.forEach((cells, stretch) => {
    for (let i = 1; i < cells.length - 1; i++) places.set(cells[i], [stretch, i]);
  });
  const { hangsOff, depth } = hangBranches(maze, onRoutes);

  const walls: [from: number, to: number][] = [];
  for (let from = 0; from < onRoutes.length; from++) {
    for (const dir of [E, S] as const) {
      const to = neighborIndex(maze, from, dir);
      if (to === -1 || from === exit || to === exit || !hasWallByIndex(maze, from, dir)) continue;
      if (hangsOff[from] !== hangsOff[to]) walls.push([from, to]);
    }
  }

  const { distances: fromStart } = computeBfsDistances(maze, start);
  const { distances: toExit } = computeBfsDistances(maze, exit);
  const waysThrough = new Map<string, number | null>();
  for (const [from, to] of rng.shuffle(walls)) {
    const ends = [hangsOff[from], hangsOff[to]].sort((a, b) => a - b) as [number, number];
    const link = depth[from] + depth[to] + 1;
    const least = Math.min(fromStart[ends[0]] + toExit[ends[1]], fromStart[ends[1]] + toExit[ends[0]]);
    if (least + link > longest) continue;

    const key = ends.join();
    if (!waysThrough.has(key)) waysThrough.set(key, onlyWayThrough(stretches, places, start, exit, ends));
    const rest = waysThrough.get(key);
    if (typeof rest === 'number' && rest + link <= longest) yield { from, to, length: rest + link };
  }
}

/** A part of the routes without a fork: its cells from one end to the other, both included */
type Stretch = readonly number[];

/** The routes, cut at the start, the exit and every cell where they part or meet. */
function findStretches(maze: MazeGrid, onRoutes: Uint8Array, start: number, exit: number): Stretch[] {
  const isEnd = (cell: number) => cell === start || cell === exit || neighborsIn(maze, onRoutes, cell).length > 2;
  const stretches: Stretch[] = [];
  onRoutes.forEach((isOnRoute, end) => {
    if (!isOnRoute || !isEnd(end)) return;
    for (const first of neighborsIn(maze, onRoutes, end)) {
      let before = end;
      let at = first;
      const cells = [end, first];
      while (!isEnd(at)) {
        const next = neighborsIn(maze, onRoutes, at).find((cell) => cell !== before)!;
        before = at;
        at = next;
        cells.push(at);
      }
      if (end < at) stretches.push(cells); // From its other end it is found a second time.
    }
  });
  return stretches;
}

/** For every cell, which cell of the routes its branch hangs off, and how many steps away that is. */
function hangBranches(maze: MazeGrid, onRoutes: Uint8Array): { hangsOff: Int32Array; depth: Int32Array } {
  const hangsOff = new Int32Array(onRoutes.length).fill(-1);
  const depth = new Int32Array(onRoutes.length);
  const queue: number[] = [];
  onRoutes.forEach((isOnRoute, cell) => {
    if (!isOnRoute) return;
    hangsOff[cell] = cell;
    queue.push(cell);
  });
  for (const cell of queue) {
    for (const next of getAccessibleNeighbors(maze, cell)) {
      if (hangsOff[next] !== -1) continue;
      hangsOff[next] = hangsOff[cell];
      depth[next] = depth[cell] + 1;
      queue.push(next);
    }
  }
  return { hangsOff, depth };
}

/**
 * If a link between two cells of the routes gave exactly one more route, how long that route is without the link.
 * Null if it gave none or several.
 */
function onlyWayThrough(
  stretches: readonly Stretch[],
  /** Where the cells between the ends of each stretch are */
  places: ReadonlyMap<number, readonly [stretch: number, index: number]>,
  start: number,
  exit: number,
  [a, b]: readonly [number, number],
): number | null {
  const steps = new Map<number, { to: number; length: number }[]>();
  const connect = (from: number, to: number, length: number) => {
    steps.set(from, [...(steps.get(from) ?? []), { to, length }]);
    steps.set(to, [...(steps.get(to) ?? []), { to: from, length }]);
  };
  const [placeOfA, placeOfB] = [places.get(a), places.get(b)];
  stretches.forEach((cells, stretch) => {
    const cuts = [0, cells.length - 1];
    if (placeOfA?.[0] === stretch) cuts.push(placeOfA[1]);
    if (placeOfB?.[0] === stretch) cuts.push(placeOfB[1]);
    cuts.sort((one, other) => one - other);
    for (let i = 1; i < cuts.length; i++) connect(cells[cuts[i - 1]], cells[cuts[i]], cuts[i] - cuts[i - 1]);
  });

  const found: number[] = [];
  const visited = new Set<number>();
  const walk = (cell: number, length: number, hasUsedLink: boolean) => {
    if (cell === exit) {
      if (hasUsedLink) found.push(length);
      return;
    }
    if (found.length > 1) return;
    visited.add(cell);
    for (const step of steps.get(cell) ?? []) {
      if (!visited.has(step.to)) walk(step.to, length + step.length, hasUsedLink);
    }
    const across = cell === a ? b : cell === b ? a : -1;
    if (across !== -1 && !visited.has(across)) walk(across, length, true);
    visited.delete(cell);
  };
  walk(start, 0, false);
  return found.length === 1 ? found[0] : null;
}

import type { CarveEvent } from './events';
import {
  DIRECTIONS,
  E,
  type MazeGrid,
  S,
  carveBetween,
  computeBfsDistances,
  directionBetween,
  getAccessibleNeighbors,
  hasWallByIndex,
  isDeadEnd,
  neighborIndex,
  pickRandomStart,
  reconstructPath,
} from './maze';
import type { Rng } from './rng';

/** How many ways lead from the start to the exit. A generated maze has one. */
export type RouteCount = 1 | 2 | 3;

export const ROUTE_COUNTS: readonly RouteCount[] = [1, 2, 3];
export const DEFAULT_ROUTE_COUNT: RouteCount = 1;

export interface RouteLook {
  name: string;
  color: string;
}

const SHORTEST: RouteLook = { name: 'Shortest', color: '#22c55e' };
const MIDDLE: RouteLook = { name: 'Middle', color: '#f97316' };
const LONGEST: RouteLook = { name: 'Longest', color: '#ef4444' };

/** What the routes of a maze are called and drawn in, fastest first. */
export const ROUTE_LOOKS: Record<RouteCount, readonly RouteLook[]> = {
  1: [SHORTEST],
  2: [SHORTEST, LONGEST],
  3: [SHORTEST, MIDDLE, LONGEST],
};

/** Every route is at least this many times as long as the next faster one. */
export const MIN_ROUTE_GAP = 1.15;
/** The slowest route is at most this many times as long as the fastest. */
export const MAX_ROUTE_SPREAD = 1.5;
/** The two ways into the exit part within this share of the faster one. */
export const MAX_SHARED_START = 0.5;

/** Exits come from the best tenth, those whose faster way in is longest. */
const TOP_EXIT_FRACTION = 0.1;
const EXITS_PER_START = 5;
/** Far above need: 20 starts were the most that 3,260 test mazes took. A spread of 1.35 would need far more. */
const MAX_STARTS = 500;

export interface AddedRoutes {
  start: number;
  exit: number;
  /** The length of every route in steps, fastest first. No two are equal. */
  routeLengths: number[];
  /** The openings made in the walls, as pairs of cells, in the order they were made */
  opened: [from: number, to: number][];
}

/** A dead end with a second door. `ways` are the cells before it on the two routes in, which part at `fork`. */
interface ExitChoice {
  exit: number;
  ways: [own: number, added: number];
  lengths: [own: number, added: number];
  fork: number;
}

/** A wall whose opening gives one of the two routes a detour of `length` steps from start to exit */
interface Detour {
  from: number;
  to: number;
  length: number;
}

/**
 * Open walls in a maze without loops until exactly `count` routes lead from the start to the exit.
 *
 * The exit moves to a dead end that gets a second door. Two routes reach it and there is no third, because
 * without its exit the maze is still a tree. A third route comes from one more opening, between side branches of
 * one of the two. It is always looked for, so the maze with two routes is the one with three, less that opening.
 *
 * `start` is kept if any exit suits it, and drawn again from `rng` if none does.
 */
export function addRoutes(maze: MazeGrid, start: number, count: 2 | 3, rng: Rng): AddedRoutes {
  for (let attempt = 0; attempt < MAX_STARTS; attempt++) {
    const origin = attempt === 0 ? start : pickRandomStart(maze, rng);
    const { distances, parents } = computeBfsDistances(maze, origin);
    const exits = findExits(maze, origin, distances, parents);

    for (let i = 0; i < EXITS_PER_START && exits.length > 0; i++) {
      const best = Math.ceil(exits.length * TOP_EXIT_FRACTION);
      const [choice] = exits.splice(rng.nextInt(best), 1);
      const detours = findDetours(maze, choice, distances, parents);
      if (detours.length === 0) continue;

      const opened: AddedRoutes['opened'] = [[choice.exit, choice.ways[1]]];
      const routeLengths = [...choice.lengths];
      const detour = rng.pick(detours);
      if (count === 3) {
        opened.push([detour.from, detour.to]);
        routeLengths.push(detour.length);
      }
      for (const [from, to] of opened) carveBetween(maze, from, to);
      return { start: origin, exit: choice.exit, routeLengths: routeLengths.sort((a, b) => a - b), opened };
    }
  }
  throw new Error(`No start in this ${maze.width}x${maze.height} maze has an exit with several routes.`);
}

/**
 * The cells of every route from the start to the exit, fastest first, for drawing them. No solver gets these.
 * A file made by hand can hold a maze whose routes differ from `routeLengths`. Then it is only the fastest one.
 */
export function findRoutes(maze: MazeGrid, start: number, exit: number, routeLengths: readonly number[]): number[][] {
  const open = closeDeadEnds(maze, start, exit);
  const maxVisits = open.length * 8; // Far above need, for loops that lead nowhere in a maze made by hand
  const onPath = new Uint8Array(open.length);
  const routes: number[][] = [];
  const path = [start];
  const waiting = [neighborsIn(maze, open, start)];
  onPath[start] = 1;

  for (let visits = 0; path.length > 0 && visits < maxVisits && routes.length <= routeLengths.length; visits++) {
    const next = waiting[waiting.length - 1].pop();
    if (next === undefined) {
      waiting.pop();
      onPath[path.pop()!] = 0;
    } else if (next === exit) {
      routes.push([...path, exit]);
    } else if (onPath[next] === 0) {
      onPath[next] = 1;
      path.push(next);
      waiting.push(neighborsIn(maze, open, next));
    }
  }

  routes.sort((a, b) => a.length - b.length);
  const isAsExpected = routes.length === routeLengths.length && routes.every((route, i) => route.length - 1 === routeLengths[i]);
  return isAsExpected ? routes : [reconstructPath(computeBfsDistances(maze, start).parents, start, exit)];
}

/** 1 for every cell that is left after closing the dead ends one by one, except for the start and the exit. */
function closeDeadEnds(maze: MazeGrid, start: number, exit: number): Uint8Array {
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

function neighborsIn(maze: MazeGrid, open: Uint8Array, cell: number): number[] {
  return getAccessibleNeighbors(maze, cell).filter((neighbor) => open[neighbor] === 1);
}

/** Which route `path` is, 1 for the fastest, or null if it is none of them. No two routes are equally long. */
export function routeTaken(path: readonly number[], routeLengths: readonly number[]): number | null {
  const index = routeLengths.indexOf(path.length - 1);
  return index === -1 ? null : index + 1;
}

/** The recording of a maze being carved, with the openings that `addRoutes` made as its last steps. */
export function withOpenings(events: readonly CarveEvent[], width: number, opened: AddedRoutes['opened']): CarveEvent[] {
  const openings = opened.map(([from, to]): CarveEvent => ({ type: 'carve', from, to, dir: directionBetween(width, from, to)! }));
  return events.flatMap((event) =>
    event.type === 'complete' ? [...openings, { ...event, carvedEdges: event.carvedEdges + openings.length }] : [event],
  );
}

function areWellSpread(lengths: readonly number[]): boolean {
  const sorted = [...lengths].sort((a, b) => a - b);
  const isApart = sorted.every((length, i) => i === 0 || length >= sorted[i - 1] * MIN_ROUTE_GAP);
  return isApart && sorted[sorted.length - 1] <= sorted[0] * MAX_ROUTE_SPREAD;
}

/** Every dead end that a second door would suit, the one with the longest faster way first. */
function findExits(maze: MazeGrid, start: number, distances: Int32Array, parents: Int32Array): ExitChoice[] {
  const minLength = (maze.width + maze.height) / 2;
  const found: (ExitChoice & { fastest: number })[] = [];

  for (let exit = 0; exit < distances.length; exit++) {
    if (exit === start || !isDeadEnd(maze, exit)) continue;
    const own = parents[exit];
    for (const dir of DIRECTIONS) {
      const added = neighborIndex(maze, exit, dir);
      if (added === -1 || added === own || added === start) continue;

      const lengths: ExitChoice['lengths'] = [distances[own] + 1, distances[added] + 1];
      const fastest = Math.min(...lengths);
      if (fastest < minLength || !areWellSpread(lengths)) continue;

      const fork = findFork(own, added, distances, parents);
      if (distances[fork] > fastest * MAX_SHARED_START) continue;
      found.push({ exit, ways: [own, added], lengths, fork, fastest });
    }
  }
  return found.sort((a, b) => b.fastest - a.fastest);
}

/** The last cell that the routes from the start to `a` and to `b` share. */
function findFork(a: number, b: number, distances: Int32Array, parents: Int32Array): number {
  while (a !== b) {
    if (distances[a] >= distances[b]) a = parents[a];
    else b = parents[b];
  }
  return a;
}

/**
 * Every wall that would add exactly one route. Both sides hang off the same way in, at different cells between the
 * fork and the exit, the fork included. A wall between the two ways would let a mouse cross over and add more.
 */
function findDetours(
  maze: MazeGrid,
  { exit, ways, lengths, fork }: ExitChoice,
  distances: Int32Array,
  parents: Int32Array,
): Detour[] {
  const NOT_ON_A_WAY = -1;
  const wayOf = new Int8Array(distances.length).fill(NOT_ON_A_WAY);
  ways.forEach((end, way) => {
    for (let cell = end; cell !== fork; cell = parents[cell]) wayOf[cell] = way;
  });

  // Per cell, where its own branch leaves the ways or the fork, or -1 if it leaves the route before the fork
  const UNKNOWN = -2;
  const branchPoints = new Int32Array(distances.length).fill(UNKNOWN);
  const branchPointOf = (cell: number): number => {
    let at = cell;
    while (at !== -1 && at !== fork && wayOf[at] === NOT_ON_A_WAY && branchPoints[at] === UNKNOWN) at = parents[at];
    const point = at !== -1 && branchPoints[at] !== UNKNOWN ? branchPoints[at] : at;
    for (let on = cell; on !== at; on = parents[on]) branchPoints[on] = point;
    return point;
  };

  const found: Detour[] = [];
  for (let from = 0; from < distances.length; from++) {
    for (const dir of [E, S] as const) {
      const to = neighborIndex(maze, from, dir);
      if (to === -1 || from === exit || to === exit || !hasWallByIndex(maze, from, dir)) continue;

      const leaves = branchPointOf(from);
      const joins = branchPointOf(to);
      if (leaves === -1 || joins === -1 || leaves === joins) continue;
      if (leaves !== fork && joins !== fork && wayOf[leaves] !== wayOf[joins]) continue;

      const way = wayOf[leaves === fork ? joins : leaves];
      const skipped = Math.abs(distances[leaves] - distances[joins]);
      const branches = distances[from] - distances[leaves] + (distances[to] - distances[joins]);
      const length = lengths[way] - skipped + branches + 1;
      if (areWellSpread([...lengths, length])) found.push({ from, to, length });
    }
  }
  return found;
}

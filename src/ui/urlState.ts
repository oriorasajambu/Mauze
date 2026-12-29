import { generatorRegistry } from '../core/generators/registry';
import { DEFAULT_MAZE_SIZE, MAZE_SIZE_PRESETS, type MazeSizeKey } from '../core/maze';
import { generateRandomSeed } from '../core/rng';
import { DEFAULT_ROUTE_COUNT, ROUTE_COUNTS, type RouteCount } from '../core/routes';
import {
  DEFAULT_SOLVER_A_ID,
  DEFAULT_SOLVER_B_ID,
  solverRegistry,
} from '../core/solvers/registry';

export interface UrlSandboxState {
  seed: string;
  size: MazeSizeKey;
  gen: string;
  routes: RouteCount;
  solverA: string;
  solverB: string;
}

function resolveMazeSize(raw: string | null): MazeSizeKey {
  if (!raw) return DEFAULT_MAZE_SIZE;
  const key = raw.trim().toLowerCase() as MazeSizeKey;
  return key in MAZE_SIZE_PRESETS ? key : DEFAULT_MAZE_SIZE;
}

function resolveRouteCount(raw: string | null): RouteCount {
  return ROUTE_COUNTS.find((count) => String(count) === raw?.trim()) ?? DEFAULT_ROUTE_COUNT;
}

/**
 * Parse a location.hash string into a validated UrlSandboxState.
 */
export function parseHashString(hash: string, fallbackSeed?: string): UrlSandboxState {
  const cleaned = hash.startsWith('#') ? hash.slice(1) : hash;
  const params = new URLSearchParams(cleaned);

  const rawSeed = params.get('seed')?.trim();
  const seed = rawSeed && rawSeed.length > 0 ? rawSeed.slice(0, 64) : (fallbackSeed ?? generateRandomSeed());
  const size = resolveMazeSize(params.get('size'));
  const gen = generatorRegistry.resolveId(params.get('gen') ?? params.get('generator'));
  const routes = resolveRouteCount(params.get('routes'));
  const solverA = solverRegistry.resolveId(params.get('solverA'), false, DEFAULT_SOLVER_A_ID);
  const solverB = solverRegistry.resolveId(params.get('solverB'), true, DEFAULT_SOLVER_B_ID);

  return {
    seed,
    size,
    gen,
    routes,
    solverA,
    solverB,
  };
}

/**
 * Serialize UrlSandboxState into a clean hash string (including leading '#').
 */
export function serializeHashState(state: UrlSandboxState): string {
  const params = new URLSearchParams();
  params.set('seed', state.seed);
  params.set('size', state.size);
  params.set('gen', state.gen);
  // Links to mazes with one route stay as they were before mazes could have more.
  if (state.routes !== DEFAULT_ROUTE_COUNT) params.set('routes', String(state.routes));
  params.set('solverA', state.solverA);
  params.set('solverB', state.solverB);
  return `#${params.toString()}`;
}

let lastWrittenHash = '';

export function readUrlState(): UrlSandboxState {
  if (typeof window === 'undefined') {
    return parseHashString('');
  }
  return parseHashString(window.location.hash);
}

export function writeUrlState(state: UrlSandboxState): void {
  if (typeof window === 'undefined') return;
  const nextHash = serializeHashState(state);
  lastWrittenHash = nextHash;
  if (window.location.hash !== nextHash) {
    const nextUrl = `${window.location.pathname}${window.location.search}${nextHash}`;
    window.history.replaceState(null, '', nextUrl);
  }
}

export function buildShareableUrl(state: UrlSandboxState): string {
  if (typeof window === 'undefined') {
    return serializeHashState(state);
  }
  const hash = serializeHashState(state);
  return `${window.location.origin}${window.location.pathname}${window.location.search}${hash}`;
}

export function subscribeHashChange(onExternalChange: (state: UrlSandboxState) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const handler = () => {
    if (window.location.hash === lastWrittenHash) return;
    lastWrittenHash = window.location.hash;
    onExternalChange(parseHashString(window.location.hash));
  };

  window.addEventListener('hashchange', handler);
  return () => window.removeEventListener('hashchange', handler);
}

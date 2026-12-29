import {
  type MazeSolverPlugin,
  type SolverMetrics,
  type SolverRunInput,
  type SolverRunOutput,
  astarSolver,
} from './astar';
import { bfsSolver } from './bfs';
import { BUILT_IN_MODELS, createBuiltInSolver } from './builtInSolver';

export type { MazeSolverPlugin, SolverMetrics, SolverRunInput, SolverRunOutput };

export const NONE_SOLVER_ID = 'none' as const;
export const DEFAULT_SOLVER_A_ID = astarSolver.id;
export const DEFAULT_SOLVER_B_ID = bfsSolver.id;

const SOLVER_ALIASES: Record<string, string> = {
  'a*': astarSolver.id,
  'a-star': astarSolver.id,
  astar: astarSolver.id,
  bfs: bfsSolver.id,
  none: NONE_SOLVER_ID,
};

class SolverRegistry {
  private readonly plugins = new Map<string, MazeSolverPlugin>();

  register(plugin: MazeSolverPlugin): void {
    this.plugins.set(plugin.id, plugin);
  }

  unregister(id: string): boolean {
    return this.plugins.delete(id);
  }

  resolveId(id: string | null | undefined, allowNone = false, fallback = DEFAULT_SOLVER_A_ID): string {
    if (!id) return fallback;
    const normalized = id.trim().toLowerCase();
    const aliased = SOLVER_ALIASES[normalized] ?? normalized;
    if (allowNone && aliased === NONE_SOLVER_ID) {
      return NONE_SOLVER_ID;
    }
    return this.plugins.has(aliased) ? aliased : fallback;
  }

  get(id: string): MazeSolverPlugin {
    const resolved = this.resolveId(id, false);
    const plugin = this.plugins.get(resolved);
    if (!plugin) {
      throw new Error(`Solver "${id}" is not registered.`);
    }
    return plugin;
  }

  has(id: string): boolean {
    const normalized = id.trim().toLowerCase();
    const aliased = SOLVER_ALIASES[normalized] ?? normalized;
    return this.plugins.has(aliased);
  }

  list(): MazeSolverPlugin[] {
    return Array.from(this.plugins.values());
  }
}

export const solverRegistry = new SolverRegistry();
solverRegistry.register(astarSolver);
solverRegistry.register(bfsSolver);
for (const model of BUILT_IN_MODELS) solverRegistry.register(createBuiltInSolver(model));

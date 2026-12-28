import { type CompiledMauzeModel, compileMauzeAiModel } from '../ai/inference';
import { parseSafetensors } from '../ai/safetensors';
import type { MazeSolverPlugin, SolverRunInput, SolverRunOutput } from './astar';
import { createSafetensorsSolverPlugin } from './safetensorsSolver';

export const BUILT_IN_SOLVER_ID = 'mauze-ai';
/** Each shipped model takes the next codename in the list in `training/README.md`. */
export const BUILT_IN_MODEL_CODENAME = 'Axion';
export const BUILT_IN_MODEL_FILENAME = 'mauze-ai-axion.safetensors';

const NAME = `Mauze AI (${BUILT_IN_MODEL_CODENAME})`;

/** A solver whose weights are fetched the first time someone picks it. */
export interface LazySolverPlugin extends MazeSolverPlugin {
  readonly isReady: boolean;
  /** Fetch and compile the model once. Later calls share the result; a failed fetch can be retried. */
  load(): Promise<void>;
}

export function isLazySolver(plugin: MazeSolverPlugin): plugin is LazySolverPlugin {
  return 'load' in plugin;
}

export async function fetchBuiltInModel(
  url = `${import.meta.env.BASE_URL}models/${BUILT_IN_MODEL_FILENAME}`,
): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`The ${NAME} model could not be downloaded (HTTP ${response.status}).`);
  }
  return response.arrayBuffer();
}

export function createBuiltInSolver(
  fetchModel: () => Promise<ArrayBuffer | Uint8Array> = fetchBuiltInModel,
): LazySolverPlugin {
  let solver: MazeSolverPlugin | null = null;
  let loading: Promise<void> | null = null;

  async function loadModel(): Promise<void> {
    const bytes = await fetchModel();
    const model: CompiledMauzeModel = compileMauzeAiModel(
      parseSafetensors(bytes, BUILT_IN_MODEL_FILENAME),
    );
    solver = createSafetensorsSolverPlugin(model, {
      solverId: BUILT_IN_SOLVER_ID,
      displayName: NAME,
      shortName: 'Mauze AI',
    });
  }

  return {
    id: BUILT_IN_SOLVER_ID,
    name: NAME,
    shortName: 'Mauze AI',
    category: 'ai',
    description: 'The first-party neural mouse, trained on mazes like these. Sees only a 7×7 window.',

    get config() {
      return solver?.config;
    },

    get isReady() {
      return solver !== null;
    },

    load(): Promise<void> {
      loading ??= loadModel().catch((error: unknown) => {
        loading = null;
        throw error;
      });
      return loading;
    },

    solve(input: SolverRunInput): SolverRunOutput {
      if (!solver) {
        throw new Error(`${NAME} was asked to solve a maze before its model finished loading.`);
      }
      return solver.solve(input);
    },
  };
}

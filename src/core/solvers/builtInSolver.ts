import { type CompiledMauzeModel, compileMauzeAiModel } from '../ai/inference';
import { parseSafetensors } from '../ai/safetensors';
import type { MazeSolverPlugin, SolverRunInput, SolverRunOutput } from './astar';
import { createSafetensorsSolverPlugin } from './safetensorsSolver';

export interface BuiltInModel {
  /** Links and exported runs contain it, so it never changes. */
  readonly solverId: string;
  /** Each shipped model takes the next one in the list in `training/README.md`. */
  readonly codename: string;
  readonly name: string;
  readonly filename: string;
  readonly description: string;
}

/** The shipped models, oldest first. Every one stays, so that old links keep working. */
export const BUILT_IN_MODELS: readonly BuiltInModel[] = [
  {
    solverId: 'mauze-ai', // from when Axion was the only one
    codename: 'Axion',
    name: 'Mauze AI (Axion)',
    filename: 'mauze-ai-axion.safetensors',
    description: 'The first Mauze AI, trained on mazes like these. Sees only a 7×7 window.',
  },
  {
    solverId: 'mauze-ai-baryon',
    codename: 'Baryon',
    name: 'Mauze AI (Baryon)',
    filename: 'mauze-ai-baryon.safetensors',
    description: 'Sees an 11×11 window and also learned from whole runs. Wastes fewer steps than Axion on average.',
  },
  {
    solverId: 'mauze-ai-cypher',
    codename: 'Cypher',
    name: 'Mauze AI (Cypher)',
    filename: 'mauze-ai-cypher.safetensors',
    description:
      "Baryon's network with a map. It remembers every cell it has seen, and a fixed rule keeps it out of proven dead ends.",
  },
];

/** A solver whose weights are fetched the first time someone picks it. */
export interface LazySolverPlugin extends MazeSolverPlugin {
  readonly isReady: boolean;
  /** Fetch and compile the model once. Later calls share the result; a failed fetch can be retried. */
  load(): Promise<void>;
}

export function isLazySolver(plugin: MazeSolverPlugin): plugin is LazySolverPlugin {
  return 'load' in plugin;
}

async function fetchBuiltInModel({ name, filename }: BuiltInModel): Promise<ArrayBuffer> {
  const response = await fetch(`${import.meta.env.BASE_URL}models/${filename}`);
  if (!response.ok) {
    throw new Error(`The ${name} model could not be downloaded (HTTP ${response.status}).`);
  }
  return response.arrayBuffer();
}

export function createBuiltInSolver(
  builtIn: BuiltInModel,
  fetchModel: () => Promise<ArrayBuffer | Uint8Array> = () => fetchBuiltInModel(builtIn),
): LazySolverPlugin {
  const { solverId, codename, name, filename, description } = builtIn;
  let solver: MazeSolverPlugin | null = null;
  let loading: Promise<void> | null = null;

  async function loadModel(): Promise<void> {
    const bytes = await fetchModel();
    const model: CompiledMauzeModel = compileMauzeAiModel(
      parseSafetensors(bytes, filename),
    );
    solver = createSafetensorsSolverPlugin(model, {
      solverId,
      displayName: name,
      shortName: codename,
    });
  }

  return {
    id: solverId,
    name,
    shortName: codename,
    category: 'ai',
    description,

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
        throw new Error(`${name} was asked to solve a maze before its model finished loading.`);
      }
      return solver.solve(input);
    },
  };
}

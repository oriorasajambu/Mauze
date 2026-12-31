import type { MazeSolverPlugin, SolverRunInput, SolverRunOutput } from './astar';
import { createModelSolver } from './modelSolver';

export interface BuiltInModel {
  /** Links and exported runs contain it, so it never changes. */
  readonly solverId: string;
  /** Each shipped model takes the next one in the list in `training/README.md`. */
  readonly codename: string;
  readonly name: string;
  readonly filename: string;
  /** How the algorithm works, for the players: 3 to 4 lines in the app's AI pop-up, where every new model needs its own. */
  readonly description: string;
}

/** The shipped models, oldest first. Every one stays, so that old links keep working. */
export const BUILT_IN_MODELS: readonly BuiltInModel[] = [
  {
    solverId: 'mauze-ai', // from when Axion was the only one
    codename: 'Axion',
    name: 'Mauze AI (Axion)',
    filename: 'mauze-ai-axion.safetensors',
    description:
      "A small neural network that learned by copying a teacher who knows the whole maze (imitation learning). It sees the 7×7 cells around it and the exit's direction, and scores all four moves.",
  },
  {
    solverId: 'mauze-ai-baryon',
    codename: 'Baryon',
    name: 'Mauze AI (Baryon)',
    filename: 'mauze-ai-baryon.safetensors',
    description:
      'The same kind of network with a wider view, 11×11 cells. After imitation, it practiced on whole runs and was rewarded for wasting fewer steps (reinforcement learning, PPO). It still has no map.',
  },
  {
    solverId: 'mauze-ai-cypher',
    codename: 'Cypher',
    name: 'Mauze AI (Cypher)',
    filename: 'mauze-ai-cypher.safetensors',
    description:
      "Baryon's network, unchanged, plus a map of every cell it has seen. A fixed rule closes each branch that the map proves doesn't hold the exit. The network is only asked when more than one way is left.",
  },
  {
    solverId: 'mauze-ai-dexis',
    codename: 'Dexis',
    name: 'Mauze AI (Dexis)',
    filename: 'mauze-ai-dexis.safetensors',
    description:
      'Plays like a contest robot: it sees only the walls of its own cell. A small network picks where to explore, flood fill proves which route is the shortest, then it walks back and runs that route.',
  },
  {
    solverId: 'mauze-ai-echelon',
    codename: 'Echelon',
    name: 'Mauze AI (Echelon)',
    filename: 'mauze-ai-echelon.safetensors',
    description:
      'It looks ahead along straights and diagonals, like a contest robot. A tiny network picks where to explore. Once no quicker run is possible, it walks back and drives the best route, cutting corners.',
  },
  {
    solverId: 'mauze-ai-fluxion',
    codename: 'Fluxion',
    name: 'Mauze AI (Fluxion)',
    filename: 'mauze-ai-fluxion.safetensors',
    description:
      "Plays like Echelon, but questions its own path. It tries the finish's other way in backward, compares the two, then looks for shortcuts on the first path. It thinks out loud and runs the quickest path.",
  },
  {
    solverId: 'mauze-ai-genos',
    codename: 'Genos',
    name: 'Mauze AI (Genos)',
    filename: 'mauze-ai-genos.safetensors',
    description:
      'Echelon with habits for each part of its search: one to find the exit, others to prove which path is quickest. On Small and Medium that saves a little time. On larger mazes it plays exactly like Echelon.',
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
    solver = createModelSolver({
      bytes,
      filename,
      options: { solverId, displayName: name, shortName: codename },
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

    get modelSource() {
      return solver?.modelSource;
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

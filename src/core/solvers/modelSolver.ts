import { type AiModelMetadata, compileMauzeAiModel } from '../ai/inference';
import { parseSafetensors } from '../ai/safetensors';
import type { MazeSolverPlugin } from './astar';
import { type SafetensorsSolverOptions, createSafetensorsSolverPlugin } from './safetensorsSolver';

/** Everything it takes to build a model's solver, so that a background worker can build the same one */
export interface ModelSource {
  readonly bytes: ArrayBuffer | Uint8Array;
  readonly filename: string;
  readonly options: SafetensorsSolverOptions;
}

export interface ModelSolverPlugin extends MazeSolverPlugin {
  readonly modelSource: ModelSource;
  readonly metadata: AiModelMetadata;
}

/** Read a `.safetensors` file and build the solver that plays it. Throws if the file does not fit a contract. */
export function createModelSolver(modelSource: ModelSource): ModelSolverPlugin {
  const model = compileMauzeAiModel(parseSafetensors(modelSource.bytes, modelSource.filename));
  return {
    ...createSafetensorsSolverPlugin(model, modelSource.options),
    modelSource,
    metadata: model.metadata,
  };
}

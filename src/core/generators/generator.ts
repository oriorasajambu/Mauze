import type { CarveEvent } from '../events';
import type { MazeGrid } from '../maze';
import type { Rng } from '../rng';

export interface GeneratorContext {
  width: number;
  height: number;
  rng: Rng;
  startIndex?: number;
}

export interface GenerationOutput {
  generatorId: string;
  generatorName: string;
  maze: MazeGrid;
  events: CarveEvent[];
  generationTimeMs: number;
}

export interface MazeGeneratorPlugin {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  generate(ctx: GeneratorContext): GenerationOutput;
}

/** The cell to start carving from: the one asked for, or a random one. */
export function pickOrigin({ width, height, rng, startIndex }: GeneratorContext): number {
  const total = width * height;
  return startIndex !== undefined && startIndex >= 0 && startIndex < total ? startIndex : rng.nextInt(total);
}

import type { DirectionBit } from '../maze';
import type { ExploreMap, Opening } from './exploreMap';
import type { CompiledMauzeModel } from './inference';
import { describeOpenings } from './openingFeatures';

/** The mouse as it picks its next opening */
export interface MousePosition {
  cell: number;
  /** The direction of its last step, or null before the first one */
  heading: DirectionBit | null;
  /** Steps walked so far */
  steps: number;
}

export interface OpeningChoice {
  opening: Opening;
  /** The model's score, lower than that of every other opening */
  score?: number;
}

/** Picks the opening to walk through next. `openings` has at least two. */
export type OpeningChooser = (openings: readonly Opening[], mouse: MousePosition, map: ExploreMap) => OpeningChoice;

const isStraightAhead = ({ cell, dir }: Opening, mouse: MousePosition) => cell === mouse.cell && dir === mouse.heading;

/**
 * The classic rule of Micromouse contests: walk towards the exit as if every unseen wall were open. Between equally
 * short ways it takes the opening nearest to the mouse, then the one straight ahead, then the one it came across first.
 */
export const chooseByFloodFill: OpeningChooser = (openings, mouse) => {
  const hopefulSteps = (opening: Opening) => opening.stepsFromMouse + opening.hopefulStepsToExit;
  const opening = openings.reduce((best, candidate) => {
    const difference =
      hopefulSteps(candidate) - hopefulSteps(best) ||
      candidate.stepsFromMouse - best.stepsFromMouse ||
      Number(isStraightAhead(best, mouse)) - Number(isStraightAhead(candidate, mouse));
    return difference < 0 ? candidate : best;
  });
  return { opening };
};

/** Asks a `mauze-ai-v4` model to score every opening and takes the lowest. Between equals, the one found first. */
export function createModelChooser(model: CompiledMauzeModel): OpeningChooser {
  const answer = new Float32Array(1);
  return (openings, mouse, map) => {
    let best = openings[0];
    let score = Infinity;
    describeOpenings(openings, mouse, map, (features, opening) => {
      const [value] = model.forward(features, answer);
      if (!(value < score)) return;
      score = value;
      best = opening;
    });
    return { opening: best, score };
  };
}

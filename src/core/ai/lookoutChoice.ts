import type { CompiledMauzeModel } from './inference';
import { describeLookouts } from './lookoutFeatures';
import type { Lookout, RaceMap } from './raceMap';

export interface LookoutChoice {
  lookout: Lookout;
  /** The model's score, lower than that of every other lookout */
  score?: number;
}

/** Picks where the mouse looks next. `lookouts` has at least two. */
export type LookoutChooser = (lookouts: readonly Lookout[], map: RaceMap) => LookoutChoice;

/** About what a step takes on a way with many turns, times a tenth, which came out best in trials */
const SECONDS_PER_HOPEFUL_STEP = 0.038;

/**
 * Take what is close first, and lean a little towards the exit. Cells the mouse knows are quick to cross and a look costs
 * a stop, so by time this beats the contest rule of heading for the exit, which leaves many a corner to come back for.
 */
export const chooseCloseFirst: LookoutChooser = (lookouts) => {
  const cost = ({ secondsFromMouse, hopefulStepsToExit }: Lookout) =>
    secondsFromMouse + SECONDS_PER_HOPEFUL_STEP * hopefulStepsToExit;
  return { lookout: lookouts.reduce((best, candidate) => (cost(candidate) < cost(best) ? candidate : best)) };
};

/** Asks a `mauze-ai-v5` model to score every lookout and takes the lowest. Between equals, the one it is at soonest. */
export function createLookoutModelChooser(model: CompiledMauzeModel): LookoutChooser {
  const answer = new Float32Array(1);
  return (lookouts, map) => {
    let best = lookouts[0];
    let score = Infinity;
    describeLookouts(lookouts, map, (features, lookout) => {
      const [value] = model.forward(features, answer);
      if (!(value < score)) return;
      score = value;
      best = lookout;
    });
    return { lookout: best, score };
  };
}

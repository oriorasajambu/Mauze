import { manhattanDistance } from '../maze';
import { LOOKOUT_DIM } from './contract';
import type { Lookout, RaceMap } from './raceMap';

/** About what a step takes on a way that is new to the mouse. It turns seconds into steps, so that both compare. */
export const STEP_SECONDS = 0.38;
/** `hiddenCellsBehind` stops counting here. */
const MOST_HIDDEN = 24;
/** Lookouts so many rows plus columns away count as near each other. */
const NEARBY = 3;
/** Farther than this is all the same. */
const FARTHEST_NEIGHBOUR = 10;

/**
 * What a `mauze-ai-v5` model reads about one lookout, as a `Float32Array` of length 24. It scores each of the lookouts the
 * mouse chooses from, and the mouse drives towards the one with the lowest score.
 *
 * Steps are divided by `length`, which is width + height. The drive to a lookout is given in steps of 0.38 seconds. A
 * "hopeful" way passes through every wall the mouse has not seen.
 *
 *    0  The drive to the lookout / length
 *    1  Hopeful steps from the lookout to the exit / length
 *    2  Steps from the start to the lookout, by the shortest way the mouse knows / length
 *    3  How much longer 0 + 1 is than for the best lookout
 *    4  How much longer 0 is than for the nearest lookout
 *    5  How much longer 1 is than for the lookout closest to the exit
 *    6  ln(seconds to the lookout + 0.05) / 3
 *    7  ln(hopeful steps to the exit + 1) / 5
 *    8  Rows plus columns from the lookout to the exit / length
 *    9  ln(steps that 0 + 1 is longer than for the best lookout + 1) / 5
 *   10  Unseen sides / 3
 *   11  Unseen sides with a cell behind them that the mouse knows no way to / 3
 *   12  1 if the hopeful way to the far end gets shorter through an unseen side
 *   13  Share of cells with all walls seen, out of those at most 3 rows and 3 columns away
 *   14  Cells without a known way that are joined to the unseen sides, up to 24 / 24
 *   15  Other lookouts at most 3 rows plus columns away / 5
 *   16  Rows plus columns to the nearest other lookout, up to 10 / 10
 *   17  1 once the mouse knows a way to the exit
 *   18  How much shorter than the best known route one could be that leaves the known openings here / length, or 0 before
 *       that
 *   19  Share of the maze that the exit could still be reached through, or 0 once the mouse knows a way
 *   20  ln(number of cells worth a look, also those the mouse doesn't choose from) / 5
 *   21  ln(side of the maze / 15) / 2
 *   22  1 if the lookout is less than a step away
 *   23  1 if the mouse rules out shorter routes from the exit, so that the start is the far end. Before, it is the exit.
 */
export function describeLookouts(
  lookouts: readonly Lookout[],
  map: RaceMap,
  write: (features: Float32Array, lookout: Lookout) => void,
): void {
  const { width, height, exit, exitFound } = map;
  const length = width + height;
  let shortest = Infinity;
  let nearest = Infinity;
  let closest = Infinity;
  for (const { secondsFromMouse, hopefulStepsToExit } of lookouts) {
    const drive = secondsFromMouse / STEP_SECONDS;
    shortest = Math.min(shortest, drive + hopefulStepsToExit);
    nearest = Math.min(nearest, drive);
    closest = Math.min(closest, hopefulStepsToExit);
  }

  const out = new Float32Array(LOOKOUT_DIM);
  for (const lookout of lookouts) {
    const { cell, secondsFromMouse, hopefulStepsToExit } = lookout;
    const drive = secondsFromMouse / STEP_SECONDS;
    const longer = drive + hopefulStepsToExit - shortest;
    const { unseen, intoUnknown, leadsOn, possibleSaving } = map.unseenSidesOf(cell);
    let neighbours = 0;
    let toNeighbour = FARTHEST_NEIGHBOUR;
    for (const other of lookouts) {
      if (other === lookout) continue;
      const steps = manhattanDistance(width, cell, other.cell);
      if (steps <= NEARBY) neighbours++;
      toNeighbour = Math.min(toNeighbour, steps);
    }

    out[0] = drive / length;
    out[1] = hopefulStepsToExit / length;
    out[2] = map.stepsFromStart(cell) / length;
    out[3] = longer / length;
    out[4] = (drive - nearest) / length;
    out[5] = (hopefulStepsToExit - closest) / length;
    out[6] = Math.log(secondsFromMouse + 0.05) / 3;
    out[7] = Math.log(hopefulStepsToExit + 1) / 5;
    out[8] = manhattanDistance(width, cell, exit) / length;
    out[9] = Math.log(longer + 1) / 5;
    out[10] = unseen / 3;
    out[11] = intoUnknown / 3;
    out[12] = leadsOn ? 1 : 0;
    out[13] = map.seenShareNear(cell);
    out[14] = map.hiddenCellsBehind(cell, MOST_HIDDEN) / MOST_HIDDEN;
    out[15] = neighbours / 5;
    out[16] = toNeighbour / FARTHEST_NEIGHBOUR;
    out[17] = exitFound ? 1 : 0;
    out[18] = possibleSaving / length;
    out[19] = map.exitAreaShare;
    out[20] = Math.log(map.lookoutCount) / 5;
    out[21] = Math.log(Math.sqrt(width * height) / 15) / 2;
    out[22] = secondsFromMouse < STEP_SECONDS ? 1 : 0;
    out[23] = map.isProvingFromExit ? 1 : 0;
    write(out, lookout);
  }
}

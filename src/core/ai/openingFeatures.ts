import { E, N, S } from '../maze';
import { OPENING_DIM } from './contract';
import type { ExploreMap, Opening } from './exploreMap';
import type { MousePosition } from './openingChoice';

/**
 * What a `mauze-ai-v4` model reads about one opening, as a `Float32Array` of length 22. It scores every opening worth
 * trying, and the mouse walks to the one with the lowest score.
 *
 * Steps are divided by `length`, which is width + height. A "hopeful" way passes through every wall the mouse has not
 * seen. The cell on the far side of the opening is called "beyond".
 *
 *    0  Steps from the mouse to beyond / length
 *    1  Hopeful steps from beyond to the exit / length
 *    2  Steps from the start to beyond, by the shortest way the mouse knows / length
 *    3  How much longer 0 + 1 is than for the best opening
 *    4  How much longer 0 is than for the nearest opening
 *    5  How much longer 1 is than for the opening closest to the exit
 *    6  1 if beyond is one step away
 *    7  1 if the opening is straight ahead of the mouse
 *    8  ln(steps from the mouse) / 5
 *    9  ln(hopeful steps to the exit + 1) / 5
 *   10  Rows plus columns from beyond to the exit / length
 *   11  How much longer 1 is than 10: the detour that known walls force
 *   12  Sides of beyond not known to be walls / 3
 *   13  Share of cells visited, out of those at most 3 rows and 3 columns from beyond
 *   14  1 once the mouse has found the exit
 *   15  How much shorter than the best known route one through here could be / length, or 0 before that
 *   16  How well the opening points at the exit: 1 straight towards it, -1 straight away
 *   17  ln(steps since the mouse first stood at the opening + 1) / 8
 *   18  Share of the maze that the exit could still be reached through, or 0 once it is found
 *   19  ln(number of openings) / 5
 *   20  ln(side of the maze / 15) / 2
 *   21  ln(steps that 0 + 1 is longer than for the best opening + 1) / 5
 */
export function describeOpenings(
  openings: readonly Opening[],
  mouse: MousePosition,
  map: ExploreMap,
  write: (features: Float32Array, opening: Opening) => void,
): void {
  const { width, height, exit } = map;
  const length = width + height;
  const exitX = exit % width;
  const exitY = (exit - exitX) / width;
  let shortest = Infinity;
  let nearest = Infinity;
  let closest = Infinity;
  for (const { stepsFromMouse, hopefulStepsToExit } of openings) {
    shortest = Math.min(shortest, stepsFromMouse + hopefulStepsToExit);
    nearest = Math.min(nearest, stepsFromMouse);
    closest = Math.min(closest, hopefulStepsToExit);
  }

  const out = new Float32Array(OPENING_DIM);
  for (const opening of openings) {
    const { cell, dir, beyond, stepsFromMouse, stepsFromStart, hopefulStepsToExit, possibleSaving } = opening;
    const x = beyond % width;
    const y = (beyond - x) / width;
    const longer = stepsFromMouse + hopefulStepsToExit - shortest;
    const manhattan = Math.abs(exitX - x) + Math.abs(exitY - y);
    const straight = Math.sqrt((exitX - x) ** 2 + (exitY - y) ** 2);
    const towards = dir === N ? y - exitY : dir === E ? exitX - x : dir === S ? exitY - y : x - exitX;

    out[0] = stepsFromMouse / length;
    out[1] = hopefulStepsToExit / length;
    out[2] = stepsFromStart / length;
    out[3] = longer / length;
    out[4] = (stepsFromMouse - nearest) / length;
    out[5] = (hopefulStepsToExit - closest) / length;
    out[6] = stepsFromMouse === 1 ? 1 : 0;
    out[7] = cell === mouse.cell && dir === mouse.heading ? 1 : 0;
    out[8] = Math.log(stepsFromMouse) / 5;
    out[9] = Math.log(hopefulStepsToExit + 1) / 5;
    out[10] = manhattan / length;
    out[11] = (hopefulStepsToExit - manhattan) / length;
    out[12] = map.openSides(beyond) / 3;
    out[13] = map.visitedShareNear(beyond);
    out[14] = map.exitFound ? 1 : 0;
    out[15] = possibleSaving / length;
    out[16] = straight > 0 ? towards / straight : 0;
    out[17] = Math.log(mouse.steps - map.stepEntered(cell) + 1) / 8;
    out[18] = map.exitAreaShare;
    out[19] = Math.log(openings.length) / 5;
    out[20] = Math.log(Math.sqrt(width * height) / 15) / 2;
    out[21] = Math.log(longer + 1) / 5;
    write(out, opening);
  }
}

/**
 * Games of the mouse that races the clock, recorded from the app's own engine, so `training/test_race.py` can prove that
 * the Python copy used for training knows the same, sees the same, makes the same choices and takes the same time.
 * `npm run fixtures` writes them, and `tests/parity.test.ts` fails if they fall behind the engine.
 */
import { LOOKOUT_DIM, MAUZE_AI_V5 } from '../src/core/ai/contract';
import { type LookoutChooser, chooseCloseFirst, createLookoutModelChooser } from '../src/core/ai/lookoutChoice';
import { describeLookouts } from '../src/core/ai/lookoutFeatures';
import { timeRun } from '../src/core/driving';
import { MAZE_SIZE_PRESETS } from '../src/core/maze';
import { ROUTE_COUNTS } from '../src/core/routes';
import { createRaceSolverPlugin } from '../src/core/solvers/raceSolver';
import { uint8ArrayToBase64 } from '../src/ui/exportRun';
import { buildUntrainedNetwork, compileNetwork } from './huntFixture';
import { buildSeededRoutes } from './seededMaze';

export const RACE_FIXTURE_FILE = 'training/fixtures/race.json';

/** Features of all lookouts are recorded at this many choices of each game, spread evenly. */
const CHOICES_DESCRIBED = 4;

export function buildRaceFixture() {
  const network = buildUntrainedNetwork(LOOKOUT_DIM);
  const choosers: Array<[string, LookoutChooser]> = [
    ['close first', chooseCloseFirst],
    ['network', createLookoutModelChooser(compileNetwork(network, MAUZE_AI_V5))],
  ];

  const { small, medium, big } = MAZE_SIZE_PRESETS;
  const mazes = [
    { preset: small, counts: ROUTE_COUNTS },
    { preset: medium, counts: ROUTE_COUNTS },
    { preset: big, counts: [1, 4] as const },
  ];
  const games = mazes.flatMap(({ preset, counts }) =>
    counts.flatMap((routes) => {
      const input = buildSeededRoutes(`parity-race-${preset.key}`, preset, routes);
      return choosers.map(([chooser, choose]) => {
        const seen: Array<{ choice: number; features: number[][] }> = [];
        const record: LookoutChooser = (lookouts, map) => {
          const result = choose(lookouts, map);
          const features: number[][] = [];
          describeLookouts(lookouts, map, (values) => features.push(Array.from(values)));
          seen.push({ choice: lookouts.indexOf(result.lookout), features });
          return result;
        };
        const solver = createRaceSolverPlugin({
          id: chooser,
          name: chooser,
          shortName: chooser,
          category: 'classic',
          description: '',
          chooseLookout: record,
        });
        const { search, run } = timeRun(solver.solve(input), 'diagonal');
        const every = Math.ceil(seen.length / CHOICES_DESCRIBED);
        return {
          chooser,
          width: preset.width,
          routes,
          wallsBase64: uint8ArrayToBase64(input.maze.walls),
          start: input.start,
          exit: input.exit,
          seconds: { search, run },
          /** The position in the list of lookouts of each one it picked, where there was more than one */
          choices: seen.map(({ choice }) => choice),
          described: seen.flatMap(({ features }, choice) => (choice % every === 0 ? [{ choice, features }] : [])),
        };
      });
    }),
  );
  return { network, games };
}

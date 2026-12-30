/**
 * Games of the mouse that explores first, recorded from the app's own engine, so `training/test_hunt.py` can prove that
 * the Python copy used for training knows the same, sees the same and makes the same choices. `npm run fixtures` writes
 * them, and `tests/parity.test.ts` fails if they fall behind the engine.
 */
import { MAUZE_AI_V4, type ModelContract, OPENING_DIM } from '../src/core/ai/contract';
import { compileMauzeAiModel } from '../src/core/ai/inference';
import { type OpeningChooser, chooseByFloodFill, createModelChooser } from '../src/core/ai/openingChoice';
import { describeOpenings } from '../src/core/ai/openingFeatures';
import { parseSafetensors, serializeSafetensors } from '../src/core/ai/safetensors';
import { MAZE_SIZE_PRESETS } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { createHuntSolverPlugin } from '../src/core/solvers/huntSolver';
import { uint8ArrayToBase64 } from '../src/ui/exportRun';
import { buildSeededRoutes } from './seededMaze';

export const HUNT_FIXTURE_FILE = 'training/fixtures/hunt.json';

const HIDDEN = 8;
/** Features of all openings are recorded at this many choices of each game, spread evenly. */
const CHOICES_DESCRIBED = 4;

/** A network nobody trained. Its choices are as good as random, but they hang on every one of its inputs. */
export function buildUntrainedNetwork(inputs: number) {
  const rng = createRng('untrained');
  const values = (count: number) => Array.from({ length: count }, () => rng.nextInt(2001) / 1000 - 1);
  return [
    { name: 'net.0.weight', shape: [HIDDEN, inputs], values: values(HIDDEN * inputs) },
    { name: 'net.0.bias', shape: [HIDDEN], values: values(HIDDEN) },
    { name: 'net.2.weight', shape: [1, HIDDEN], values: values(HIDDEN) },
    { name: 'net.2.bias', shape: [1], values: values(1) },
  ];
}

export function compileNetwork(network: ReturnType<typeof buildUntrainedNetwork>, { version }: ModelContract) {
  const file = serializeSafetensors(
    network.map(({ name, shape, values }) => ({ name, shape, data: Float32Array.from(values) })),
    { contract: version, activation: 'relu' },
  );
  return compileMauzeAiModel(parseSafetensors(file));
}

export function buildHuntFixture() {
  const network = buildUntrainedNetwork(OPENING_DIM);
  const choosers: Array<[string, OpeningChooser]> = [
    ['flood fill', chooseByFloodFill],
    ['network', createModelChooser(compileNetwork(network, MAUZE_AI_V4))],
  ];

  const { small, medium, big } = MAZE_SIZE_PRESETS;
  const games = [small, medium, big].flatMap((preset) =>
    ([1, 2, 3] as const).flatMap((routes) => {
      const seed = `parity-hunt-${preset.key}`;
      const input = buildSeededRoutes(seed, preset, routes);
      return choosers.map(([chooser, choose]) => {
        const seen: Array<{ choice: number; features: number[][] }> = [];
        const record: OpeningChooser = (openings, mouse, map) => {
          const result = choose(openings, mouse, map);
          const features: number[][] = [];
          describeOpenings(openings, mouse, map, (values) => features.push(Array.from(values)));
          seen.push({ choice: openings.indexOf(result.opening), features });
          return result;
        };
        const solver = createHuntSolverPlugin({
          id: chooser,
          name: chooser,
          shortName: chooser,
          category: 'classic',
          description: '',
          chooseOpening: record,
        });
        const { metrics } = solver.solve(input);
        const every = Math.ceil(seen.length / CHOICES_DESCRIBED);
        return {
          chooser,
          width: preset.width,
          routes,
          wallsBase64: uint8ArrayToBase64(input.maze.walls),
          start: input.start,
          exit: input.exit,
          legSteps: metrics.legSteps!,
          /** The position in the list of openings of each one it picked, where there was more than one */
          choices: seen.map(({ choice }) => choice),
          described: seen.flatMap(({ features }, choice) => (choice % every === 0 ? [{ choice, features }] : [])),
        };
      });
    }),
  );
  return { network, games };
}

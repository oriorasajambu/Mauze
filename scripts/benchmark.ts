/**
 * Races the built-in models against A* and BFS on mazes it was never trained on, using the same code
 * the app runs, and writes the tables in `training/RESULTS.md`.
 *
 *   npm run benchmark                 # the full run
 *   npm run benchmark -- --routes 2   # mazes with 2 routes to the exit, written to training/RESULTS-2-ROUTES.md
 *   npm run benchmark -- --mazes 20   # a quick look, nothing written
 *   npm run benchmark -- --model try.safetensors   # score another file instead, nothing written
 */
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { compileMauzeAiModel } from '../src/core/ai/inference';
import { parseSafetensors } from '../src/core/ai/safetensors';
import { buildSampleSafetensorsBytes } from '../src/core/ai/sampleModel';
import { type DriveTimes, timeRun } from '../src/core/driving';
import { MAZE_SIZE_PRESETS } from '../src/core/maze';
import { BUILT_IN_MODELS } from '../src/core/solvers/builtInSolver';
import { type MazeSolverPlugin, type SolverRunOutput, solverRegistry } from '../src/core/solvers/registry';
import { routeTaken } from '../src/core/routes';
import { createSafetensorsSolverPlugin } from '../src/core/solvers/safetensorsSolver';
import { mean, routeCount } from './comparison';
import { buildSeededRoutes } from './seededMaze';

const MAZES_PER_SIZE = 500;

const { values: options } = parseArgs({
  options: { mazes: { type: 'string' }, routes: { type: 'string', default: '1' }, model: { type: 'string' } },
});
const mazeCount = options.mazes === undefined ? MAZES_PER_SIZE : Number(options.mazes);
if (!Number.isInteger(mazeCount) || mazeCount < 1) {
  throw new Error('--mazes needs a whole number above zero.');
}

const routes = routeCount(options.routes);
const resultsFile = routes === 1 ? 'training/RESULTS.md' : `training/RESULTS-${routes}-ROUTES.md`;

function modelContender(label: string, bytes: Uint8Array): { label: string; plugin: MazeSolverPlugin } {
  const model = compileMauzeAiModel(parseSafetensors(bytes, label));
  return { label, plugin: createSafetensorsSolverPlugin(model, { solverId: label }) };
}

const models = options.model
  ? [{ name: options.model, path: options.model }]
  : BUILT_IN_MODELS.map(({ name, filename }) => ({ name, path: `public/models/${filename}` }));

const contenders = [
  ...(await Promise.all(models.map(async ({ name, path }) => modelContender(name, await readFile(path))))),
  modelContender('Demo model', buildSampleSafetensorsBytes()),
  { label: 'A*', plugin: solverRegistry.get('astar') },
  { label: 'BFS', plugin: solverRegistry.get('bfs') },
];

type ScoredRun = SolverRunOutput & { times: DriveTimes };

const whole = (value: number) => Math.round(value).toLocaleString('en-US');

/** The steps of the search and of the fast run, for a mouse that makes both. Any other mouse makes a single run. */
function legCells(solved: SolverRunOutput[]): string[] {
  const legs = solved.flatMap(({ metrics }) => metrics.legSteps ?? []);
  if (legs.length === 0) return ['—', '—'];
  return [mean(legs.map((leg) => leg.explore + leg.return)), mean(legs.map((leg) => leg.run))].map(whole);
}

/** What the walk would take in a real maze, on average */
function timeCells(solved: ScoredRun[]): string[] {
  return (['search', 'run'] as const).map((leg) => {
    const seconds = solved.flatMap(({ times }) => times[leg] ?? []);
    return seconds.length === 0 ? '—' : `${mean(seconds).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
  });
}

function summarise(label: string, runs: ScoredRun[], tookShortest: number, hasSearcher: boolean): string {
  const solved = runs.filter((run) => run.metrics.solved);
  const stoppedBy = (reason: string) =>
    runs.filter((run) => run.modelMeta?.terminationReason === reason).length;
  const cells = [
    label,
    `${solved.length} / ${runs.length}`,
    String(stoppedBy('loop-detected')),
    String(stoppedBy('step-limit')),
    solved.length > 0 ? whole(mean(solved.map((run) => run.metrics.stepsTaken))) : 'none',
    ...(hasSearcher ? legCells(solved) : []),
    ...timeCells(solved),
    whole(mean(runs.map((run) => run.metrics.cellsExplored))),
    `${(100 * mean(runs.map((run) => run.metrics.optimalPathRatio))).toFixed(1)}%`,
    ...(routes === 1 ? [] : [`${((100 * tookShortest) / runs.length).toFixed(1)}%`]),
    `${mean(runs.map((run) => run.metrics.solveTimeMs)).toFixed(1)} ms`,
  ];
  return `| ${cells.join(' | ')} |`;
}

const columnsFor = (hasSearcher: boolean) => [
  'Mouse',
  'Solved',
  'Stopped by loop guard',
  'Stopped by step cap',
  'Steps when solved',
  ...(hasSearcher ? ['Search steps', 'Fast run steps'] : []),
  'Search time',
  'Run time',
  'Cells explored',
  'Optimal ratio',
  ...(routes === 1 ? [] : ['Took the shortest route']),
  'Solve time',
];
const sections: string[] = [];
for (const preset of Object.values(MAZE_SIZE_PRESETS)) {
  const runs = contenders.map((): ScoredRun[] => []);
  const tookShortest = contenders.map(() => 0);
  const lengths: number[][] = [];

  for (let i = 0; i < mazeCount; i++) {
    // Training seeds start with "train-".
    const { routeLengths, ...input } = buildSeededRoutes(`benchmark-${preset.key}-${i}`, preset, routes);
    lengths.push(routeLengths);

    contenders.forEach(({ plugin }, c) => {
      const run = plugin.solve(input);
      const { search, run: fastRun } = timeRun(run);
      if (routeTaken(run.finalPath, routeLengths) === 1) tookShortest[c]++;
      runs[c].push({ ...run, times: { search, run: fastRun }, events: [], finalPath: [] });
    });
  }

  const hasSearcher = runs.some(([first]) => first.metrics.legSteps);
  const columns = columnsFor(hasSearcher);
  const averages = Array.from({ length: routes }, (_, i) => whole(mean(lengths.map((each) => each[i]))));
  const described = routes === 1 ? `shortest route ${averages[0]}` : `routes of ${averages.join(' · ')}`;
  sections.push(
    [
      `## ${preset.label} (${preset.width}×${preset.height})`,
      '',
      `${mazeCount} mazes, ${described} steps on average.`,
      '',
      `| ${columns.join(' | ')} |`,
      `|${' --- |'.repeat(columns.length)}`,
      ...contenders.map(({ label }, c) => summarise(label, runs[c], tookShortest[c], hasSearcher)),
    ].join('\n'),
  );
  console.log(`${sections.at(-1)}\n`);
}

if (options.mazes === undefined && options.model === undefined) {
  const intro =
    routes === 1
      ? `# Mauze AI results

Written by \`npm run benchmark\`. No maze here was used in training.

**Reading the numbers:** the mice do not play the same game. A* and BFS read the whole maze and jump
from one branch to another for a single counted step, and their final route is always the shortest one.
An AI mouse sees only the cells around it, 7×7 for Axion and the demo model and 11×11 for Baryon and Cypher.
It walks every step, dead ends and the way back out included. Cypher has Baryon's network, and it also remembers
every cell it has seen: a fixed rule keeps it out of branches that provably don't hold the exit.

Dexis, Echelon, Fluxion and Genos play yet another game. They explore until they have proven the best route, walk back to the
start and run it. Dexis sees only the walls of its own cell and goes for the shortest route. Echelon also sees ahead, cuts
corners and goes for the quickest one. Fluxion is Echelon with another order of looking: it goes back through the exit's
other way in first. Genos is Echelon with other weights on Small and Medium. "Steps when solved" counts all three parts.
"Search steps" is exploring plus the walk back, and "Fast run steps" is the run alone. The mice to compare their search with
are not in the app: [NOTES.md](NOTES.md) has those comparisons.

"Search time" and "Run time" are what the walk would take a robot in a real maze. The README says how they are worked out.

"Optimal ratio" compares each mouse's effort with the shortest route, not the route it ends up drawing. An
unsolved maze counts as a ratio of 0. Solve time depends on the machine.
`
      : `# Mauze AI results with ${routes} routes to the exit

Written by \`npm run benchmark -- --routes ${routes}\`. [RESULTS.md](RESULTS.md) says how to read the numbers. The mazes have the
same seeds as there, with walls opened until ${routes} routes lead to the exit. Only Dexis, Echelon and Genos were trained on such mazes.

"Optimal ratio" compares with the shortest route. The routes of a maze are listed by length, averaged over the mazes.
A mouse that didn't reach the exit counts as one that didn't take the shortest route.
`;
  await writeFile(resultsFile, `${intro}\n${sections.join('\n\n')}\n`);
  console.log(`Wrote ${resultsFile}`);
}

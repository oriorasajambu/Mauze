/**
 * Races the built-in models against A* and BFS on mazes it was never trained on, using the same code
 * the app runs, and writes the table in `training/RESULTS.md`.
 *
 *   npm run benchmark                 # the full run
 *   npm run benchmark -- --mazes 20   # a quick look, nothing written
 *   npm run benchmark -- --model try.safetensors   # score another file instead, nothing written
 */
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { compileMauzeAiModel } from '../src/core/ai/inference';
import { parseSafetensors } from '../src/core/ai/safetensors';
import { buildSampleSafetensorsBytes } from '../src/core/ai/sampleModel';
import { MAZE_SIZE_PRESETS } from '../src/core/maze';
import { BUILT_IN_MODELS } from '../src/core/solvers/builtInSolver';
import { type MazeSolverPlugin, type SolverRunOutput, solverRegistry } from '../src/core/solvers/registry';
import { createSafetensorsSolverPlugin } from '../src/core/solvers/safetensorsSolver';
import { mean } from './comparison';
import { buildSeededMaze } from './seededMaze';

const MAZES_PER_SIZE = 500;
const RESULTS_FILE = 'training/RESULTS.md';

const { values: options } = parseArgs({
  options: { mazes: { type: 'string' }, model: { type: 'string' } },
});
const mazeCount = options.mazes === undefined ? MAZES_PER_SIZE : Number(options.mazes);
if (!Number.isInteger(mazeCount) || mazeCount < 1) {
  throw new Error('--mazes needs a whole number above zero.');
}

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

const whole = (value: number) => Math.round(value).toLocaleString('en-US');

function summarise(label: string, runs: SolverRunOutput[]): string {
  const solved = runs.filter((run) => run.metrics.solved);
  const stoppedBy = (reason: string) =>
    runs.filter((run) => run.modelMeta?.terminationReason === reason).length;
  const cells = [
    label,
    `${solved.length} / ${runs.length}`,
    String(stoppedBy('loop-detected')),
    String(stoppedBy('step-limit')),
    solved.length > 0 ? whole(mean(solved.map((run) => run.metrics.stepsTaken))) : 'none',
    whole(mean(runs.map((run) => run.metrics.cellsExplored))),
    `${(100 * mean(runs.map((run) => run.metrics.optimalPathRatio))).toFixed(1)}%`,
    `${mean(runs.map((run) => run.metrics.solveTimeMs)).toFixed(1)} ms`,
  ];
  return `| ${cells.join(' | ')} |`;
}

const sections: string[] = [];
for (const preset of Object.values(MAZE_SIZE_PRESETS)) {
  const runs = contenders.map((): SolverRunOutput[] => []);
  const shortest: number[] = [];

  for (let i = 0; i < mazeCount; i++) {
    // Training seeds start with "train-".
    const input = buildSeededMaze(`benchmark-${preset.key}-${i}`, preset);
    shortest.push(input.shortestPathLength);

    contenders.forEach(({ plugin }, c) => {
      const { metrics, modelMeta, ...run } = plugin.solve(input);
      runs[c].push({ ...run, metrics, modelMeta, events: [], finalPath: [] });
    });
  }

  sections.push(
    [
      `## ${preset.label} (${preset.width}×${preset.height})`,
      '',
      `${mazeCount} mazes, shortest route ${whole(mean(shortest))} steps on average.`,
      '',
      '| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Cells explored | Optimal ratio | Solve time |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
      ...contenders.map(({ label }, c) => summarise(label, runs[c])),
    ].join('\n'),
  );
  console.log(`${sections.at(-1)}\n`);
}

if (options.mazes === undefined && options.model === undefined) {
  const intro = `# Mauze AI results

Written by \`npm run benchmark\`. No maze here was used in training.

**Reading the numbers:** the mice do not play the same game. A* and BFS read the whole maze and jump
from one branch to another for a single counted step, and their final route is always the shortest one.
An AI mouse sees only the cells around it, 7×7 for Axion and the demo model and 11×11 for Baryon and Cypher.
It walks every step, dead ends and the way back out included. Cypher has Baryon's network, and it also remembers
every cell it has seen: a fixed rule keeps it out of branches that provably don't hold the exit.

"Optimal ratio" compares each mouse's effort with the shortest route, not the route it ends up drawing. An
unsolved maze counts as a ratio of 0. Solve time depends on the machine.
`;
  await writeFile(RESULTS_FILE, `${intro}\n${sections.join('\n\n')}\n`);
  console.log(`Wrote ${RESULTS_FILE}`);
}

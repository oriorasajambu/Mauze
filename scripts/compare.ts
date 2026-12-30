/**
 * Plays models on the same mazes with the app's own solver, so under its step cap and loop guard, and
 * reports how each one differs from the first.
 *
 *   npm run compare -- axion.safetensors try.safetensors               # the validation- mazes, for tuning
 *   npm run compare -- axion.safetensors try.safetensors --mazes 200   # a quicker look
 *   npm run compare -- axion.safetensors try.safetensors --routes 3    # mazes with 3 routes to the exit
 *   npm run compare -- axion.safetensors final.safetensors --prefix compare
 *
 * Models that explore first and then run are compared by their search, and only with each other. That goes by steps for
 * `mauze-ai-v4`, and by seconds as soon as one of them is a `mauze-ai-v5` model. All of them cut corners then, so that
 * only what they see and where they go make a difference. The names `flood-fill` and `close-first` stand for the mice
 * without a model that they have to beat:
 *
 *   npm run compare -- flood-fill dexis.safetensors --routes 2
 *   npm run compare -- close-first dexis.safetensors echelon.safetensors --routes 5
 *
 * The `compare-` mazes are for the final decision only. Tuning on them would make them useless for it.
 */
import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { MAZE_SIZE_PRESETS, type MazeSizeKey } from '../src/core/maze';
import {
  type CompareJob,
  type CompareResult,
  type MazeOutcome,
  bootstrapChange,
  bootstrapInterval,
  loadModel,
  mean,
  racesTheClock,
  routeCount,
} from './comparison';
import { buildSeededRoutes } from './seededMaze';

const MAZES: Record<MazeSizeKey, number> = { small: 4000, medium: 4000, big: 2000, massive: 2000 };
/** For mice that search first. They take longer, and a run of theirs is made for each number of routes. */
const SEARCH_MAZES: Record<MazeSizeKey, number> = { small: 1000, medium: 1000, big: 500, massive: 200 };
const MAZES_PER_JOB = 20;
/** One of these, alone or with a name of its own behind it, such as `compare-dexis` for mazes nothing has used yet */
const PREFIX = /^(validation|benchmark|compare)(-[a-z0-9]+)?$/;

const { values: options, positionals: files } = parseArgs({
  allowPositionals: true,
  options: {
    prefix: { type: 'string', default: 'validation' },
    mazes: { type: 'string' },
    routes: { type: 'string', default: '1' },
    // Solve time is measured apart from the rest, one maze at a time, because busy workers slow each other.
    timed: { type: 'string', default: '30' },
    workers: { type: 'string', default: String(Math.max(1, Math.floor(availableParallelism() / 2))) },
  },
});

function wholeNumber(name: string, value: string): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw new Error(`--${name} needs a whole number above zero.`);
  return number;
}

if (files.length === 0) throw new Error('Name at least one .safetensors file. The first is the baseline.');
const models = await Promise.all(files.map(loadModel));
const sampleMaze = buildSeededRoutes('sample', MAZE_SIZE_PRESETS.small, 1);
const samples = models.map((model) => model.solve(sampleMaze));
const searchers = samples.filter(({ metrics }) => metrics.legSteps);
const isBySeconds = samples.some(racesTheClock);
if (searchers.length > 0 && searchers.length < models.length) {
  throw new Error('Mice that search first and then run can only be compared with each other.');
}
if (!PREFIX.test(options.prefix)) throw new Error('--prefix must start with validation, benchmark or compare.');
const { prefix } = options;
const routes = routeCount(options.routes);
const workerCount = wholeNumber('workers', options.workers);
const timedMazes = wholeNumber('timed', options.timed);
const presets = Object.values(MAZE_SIZE_PRESETS);
const mazeCount = (size: MazeSizeKey) =>
  options.mazes === undefined ? (searchers.length > 0 ? SEARCH_MAZES : MAZES)[size] : wholeNumber('mazes', options.mazes);

function runWorkers(jobs: CompareJob[], onResult: (result: CompareResult) => void): Promise<void[]> {
  return Promise.all(
    Array.from({ length: Math.min(workerCount, jobs.length) }, () => {
      const worker = fork('node_modules/vite-node/vite-node.mjs', ['scripts/compareWorker.ts', ...files]);
      return new Promise<void>((resolve, reject) => {
        let finished = false;
        worker.on('message', (message: CompareResult | 'ready') => {
          if (message !== 'ready') onResult(message);
          const job = jobs.pop();
          if (job) {
            worker.send(job);
          } else {
            finished = true;
            worker.disconnect();
          }
        });
        worker.on('error', reject);
        worker.on('exit', (code) => {
          if (finished) resolve();
          else reject(new Error(`A worker stopped early (exit code ${code}).`));
        });
      });
    }),
  );
}

/** Mean solve time per model in milliseconds. The models take turns to go first. */
function timeModels(models: Awaited<ReturnType<typeof loadModel>>[], size: MazeSizeKey): number[] {
  const totals = models.map(() => 0);
  for (let i = -1; i < timedMazes; i++) {
    const input = buildSeededRoutes(`${prefix}-${size}-${Math.max(0, i)}`, MAZE_SIZE_PRESETS[size], routes);
    models.forEach((_, turn) => {
      const m = (turn + i + 1) % models.length;
      const { solveTimeMs } = models[m].solve(input).metrics;
      if (i >= 0) totals[m] += solveTimeMs; // the first maze is played twice, once to warm up
    });
  }
  return totals.map((total) => total / timedMazes);
}

const outcomes = Object.fromEntries(
  presets.map(({ key }) => [key, files.map((): MazeOutcome[] => [])]),
) as Record<MazeSizeKey, MazeOutcome[][]>;
const jobs: CompareJob[] = [];
for (const { key: size } of presets) {
  for (let from = 0; from < mazeCount(size); from += MAZES_PER_JOB) {
    jobs.push({ prefix, size, routes, from, to: Math.min(from + MAZES_PER_JOB, mazeCount(size)) });
  }
}

// Workers take jobs from the end of the list, so the slow Massive mazes come first and none is left to
// run alone at the finish.
await runWorkers(jobs, ({ job, outcomes: played }) => {
  played.forEach((list, m) => list.forEach((outcome, i) => (outcomes[job.size][m][job.from + i] = outcome)));
});

const labels = files.map((file) => basename(file, '.safetensors'));
const points = (value: number) => (100 * value).toFixed(2);
const signed = (value: number) => `${value > 0 ? '+' : ''}${points(value)}`;
const averageDifference = files.map(() => 0);

const COLUMNS = searchers.length
  ? [
      'Model',
      'Solved',
      isBySeconds ? 'Best fast run' : 'Shortest fast run',
      isBySeconds ? 'Explored (s)' : 'Explored',
      'Walked back',
      'Both',
      'Change (95% interval)',
      'Solve time',
    ]
  : [
      'Model',
      'Solved',
      'Stopped by loop guard',
      'Stopped by step cap',
      'Steps when solved',
      'Optimal ratio',
      'Difference in points (95% interval)',
      'Solve time',
    ];
const whole = (value: number) => Math.round(value).toLocaleString('en-US');

/** The rows for mice that search first and then run */
function searchRows(played: MazeOutcome[][], times: number[]) {
  const searches = played.map((runs) => runs.map(({ search }) => search!));
  const legs = searches.map((runs) => runs.map(({ seconds, steps }) => (isBySeconds ? seconds : steps)));
  const both = legs.map((runs) => runs.map(({ explored, walkedBack }) => explored + walkedBack));
  const shown = (value: number) => (isBySeconds ? value.toFixed(1) : whole(value));
  return searches.map((runs, m) => {
    const change = bootstrapChange(both[m], both[0]);
    averageDifference[m] += change.mean / presets.length;
    return [
      labels[m],
      `${played[m].filter((run) => run.reason === 'solved').length} / ${runs.length}`,
      runs.filter(({ isBest }) => isBest).length,
      shown(mean(legs[m].map(({ explored }) => explored))),
      shown(mean(legs[m].map(({ walkedBack }) => walkedBack))),
      shown(mean(both[m])),
      m === 0 ? 'baseline' : `${signed(change.mean)}% (${signed(change.low)}% to ${signed(change.high)}%)`,
      `${times[m].toFixed(1)} ms`,
    ];
  });
}

/** The rows for mice that make a single run */
function runRows(played: MazeOutcome[][], times: number[]) {
  return played.map((runs, m) => {
    const solved = runs.filter((run) => run.reason === 'solved');
    const stoppedBy = (reason: string) => runs.filter((run) => run.reason === reason).length;
    const difference = bootstrapInterval(runs.map((run, i) => run.ratio - played[0][i].ratio));
    averageDifference[m] += difference.mean / presets.length;
    return [
      labels[m],
      `${solved.length} / ${runs.length}`,
      stoppedBy('loop-detected'),
      stoppedBy('step-limit'),
      solved.length > 0 ? whole(mean(solved.map((run) => run.steps))) : 'none',
      `${points(mean(runs.map((run) => run.ratio)))}%`,
      m === 0 ? 'baseline' : `${signed(difference.mean)} (${signed(difference.low)} to ${signed(difference.high)})`,
      `${times[m].toFixed(1)} ms`,
    ];
  });
}

for (const { key: size, label, width, height } of presets) {
  const times = timeModels(models, size);
  const rows = (searchers.length ? searchRows : runRows)(outcomes[size], times);
  console.log(
    [
      `## ${label} (${width}×${height})`,
      '',
      `| ${COLUMNS.join(' | ')} |`,
      `|${' --- |'.repeat(COLUMNS.length)}`,
      ...rows.map((row) => `| ${row.join(' | ')} |`),
      '',
    ].join('\n'),
  );
}
labels.slice(1).forEach((label, i) => {
  const unit = searchers.length ? `% search ${isBySeconds ? 'seconds' : 'steps'}` : ' points';
  console.log(`${label}: ${signed(averageDifference[i + 1])}${unit} on average over the four sizes.`);
});

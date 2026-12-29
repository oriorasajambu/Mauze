/** One worker process of `npm run compare`. Its arguments are the model files. */
import { MAZE_SIZE_PRESETS } from '../src/core/maze';
import { type CompareJob, type CompareResult, loadModel, toOutcome } from './comparison';
import { buildSeededMaze } from './seededMaze';

const models = await Promise.all(process.argv.slice(2).map(loadModel));

process.on('message', (job: CompareJob) => {
  const outcomes: CompareResult['outcomes'] = models.map(() => []);
  for (let i = job.from; i < job.to; i++) {
    const input = buildSeededMaze(`${job.prefix}-${job.size}-${i}`, MAZE_SIZE_PRESETS[job.size]);
    models.forEach((model, m) => outcomes[m].push(toOutcome(model.solve(input))));
  }
  process.send!({ job, outcomes } satisfies CompareResult);
});
process.send!('ready');

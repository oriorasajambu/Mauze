import { describe, expect, it } from 'vitest';
import { FLOOD_FILL, bootstrapChange, bootstrapInterval, loadModel, toOutcome } from '../scripts/comparison';
import { buildSeededMaze } from '../scripts/seededMaze';
import { compileMauzeAiModel } from '../src/core/ai/inference';
import { parseSafetensors } from '../src/core/ai/safetensors';
import { buildSampleSafetensorsBytes } from '../src/core/ai/sampleModel';
import { MAZE_SIZE_PRESETS } from '../src/core/maze';
import { createSafetensorsSolverPlugin } from '../src/core/solvers/safetensorsSolver';

describe('Model comparison', () => {
  it('puts the 95% interval where the normal approximation does, the same every time', () => {
    // 1,000 differences with mean 0.5 and standard deviation 0.5: the interval is 0.5 ± 1.96 × 0.5 / √1000.
    const differences = Array.from({ length: 1000 }, (_, i) => i % 2);
    const interval = bootstrapInterval(differences);
    expect(interval.mean).toBe(0.5);
    expect(interval.low).toBeCloseTo(0.469, 2);
    expect(interval.high).toBeCloseTo(0.531, 2);
    expect(bootstrapInterval(differences)).toEqual(interval);
  });

  it('has no spread when every maze differs by the same amount', () => {
    expect(bootstrapInterval([0.25, 0.25, 0.25])).toEqual({ mean: 0.25, low: 0.25, high: 0.25 });
  });

  it('weighs each maze by its steps when it compares totals', () => {
    // 10% fewer on every maze, whatever its size, so no spread either
    const baseline = [100, 1000, 50];
    const { mean, low, high } = bootstrapChange([90, 900, 45], baseline);
    for (const change of [mean, low, high]) expect(change).toBeCloseTo(-0.1, 10);
    // 100 fewer on the largest one out of 1,150
    expect(bootstrapChange([100, 900, 50], baseline).mean).toBeCloseTo(-100 / 1150, 10);
  });

  it('counts the search apart for a mouse that makes one', async () => {
    const input = buildSeededMaze('compare-search', MAZE_SIZE_PRESETS.small);
    const run = (await loadModel(FLOOD_FILL)).solve(input);
    const { explore, return: walkedBack } = run.metrics.legSteps!;
    expect(toOutcome(run)).toMatchObject({
      reason: 'solved',
      steps: explore + walkedBack + input.shortestPathLength,
      search: { explored: explore, walkedBack, isShortest: true },
    });
  });

  it('counts a maze that was not solved as a ratio of 0', () => {
    const model = compileMauzeAiModel(parseSafetensors(buildSampleSafetensorsBytes(), 'demo.safetensors'));
    const input = buildSeededMaze('compare-test', MAZE_SIZE_PRESETS.small);
    const play = (maxStepsCap?: number) =>
      toOutcome(createSafetensorsSolverPlugin(model, { solverId: 'demo', maxStepsCap }).solve(input));

    const solved = play();
    expect(solved.reason).toBe('solved');
    expect(solved.ratio).toBeCloseTo(input.shortestPathLength / solved.steps, 10);
    expect(play(5)).toEqual({ reason: 'step-limit', steps: 5, ratio: 0 });
  });
});

import { describe, expect, it } from 'vitest';
import {
  ACTION_DIM,
  MAUZE_AI_V1,
  MAUZE_AI_V2,
  MAUZE_AI_V3,
  MAUZE_AI_V4,
  MODEL_CONTRACTS,
  type ModelContract,
  OBS_HEADER_DIM,
  OBS_PATCH_CHANNELS,
  encodeMauzeObservation,
  selectMaskedAction,
} from '../src/core/ai/contract';
import { ModelContractError, compileMauzeAiModel } from '../src/core/ai/inference';
import {
  SafetensorsError,
  float16ToFloat32,
  float32ToFloat16Bits,
  parseSafetensors,
  serializeSafetensors,
} from '../src/core/ai/safetensors';
import { SAMPLE_MODEL_FILENAME, buildSampleSafetensorsBytes } from '../src/core/ai/sampleModel';
import { generatorRegistry } from '../src/core/generators/registry';
import { E, N, S, W, carveWall, createMazeGrid, pickFarthestDeadEndExit, pickRandomStart } from '../src/core/maze';
import { createRng } from '../src/core/rng';
import { solverRegistry } from '../src/core/solvers/registry';
import { createSafetensorsSolverPlugin } from '../src/core/solvers/safetensorsSolver';
import { Runner } from '../src/engine/runner';
import { createDebugRunExport, parseDebugRunJson, serializeDebugRun } from '../src/ui/exportRun';

const { observationDim, windowSize } = MAUZE_AI_V1;

describe('SafeTensors binary parser & dtype decoders (F32, F16, I8)', () => {
  it('round-trips F32, F16, and quantized I8 tensors with __metadata__', () => {
    expect(float16ToFloat32(float32ToFloat16Bits(0))).toBe(0);
    expect(float16ToFloat32(float32ToFloat16Bits(-1.5))).toBeCloseTo(-1.5, 3);
    expect(float16ToFloat32(float32ToFloat16Bits(0.25))).toBeCloseTo(0.25, 4);

    const bytes = serializeSafetensors(
      [
        { name: 'a.weight', dtype: 'F32', shape: [2, 3], data: [0.1, -0.2, 0.3, 1.5, -2.5, 3.25] },
        { name: 'b.weight', dtype: 'F16', shape: [2, 2], data: [0.5, -1.25, 2.0, -0.75] },
        { name: 'c.weight', dtype: 'I8', shape: [4], data: [-100, -10, 10, 100] },
      ],
      {
        contract: MAUZE_AI_V1.version,
        'c.weight.scale': '0.01',
      },
    );

    // Also test unaligned subarray view safety (offset by 3 bytes)
    const padded = new Uint8Array(bytes.length + 3);
    padded.set(bytes, 3);
    const unalignedView = padded.subarray(3);

    const parsed = parseSafetensors(unalignedView, 'dtypes_test.safetensors');
    expect(parsed.metadata.contract).toBe(MAUZE_AI_V1.version);
    expect(parsed.totalParameters).toBe(6 + 4 + 4);

    const a = parsed.tensors.get('a.weight')!;
    expect(a.dtype).toBe('F32');
    expect(a.data[3]).toBeCloseTo(1.5, 5);

    const b = parsed.tensors.get('b.weight')!;
    expect(b.dtype).toBe('F16');
    expect(b.data[1]).toBeCloseTo(-1.25, 3);

    const c = parsed.tensors.get('c.weight')!;
    expect(c.dtype).toBe('I8');
    expect(c.data[0]).toBeCloseTo(-1.0, 5);
    expect(c.data[3]).toBeCloseTo(1.0, 5);
  });

  it('rejects truncated or corrupted headers with clear SafetensorsError', () => {
    expect(() => parseSafetensors(new Uint8Array([1, 2, 3]), 'tiny.safetensors')).toThrow(
      SafetensorsError,
    );

    const bad = new Uint8Array(24);
    new DataView(bad.buffer).setUint32(0, 9999, true);
    expect(() => parseSafetensors(bad, 'truncated.safetensors')).toThrow(/Truncated/);
  });
});

describe('mauze-ai-v1 Observation/Action Contract & Model Compiler', () => {
  it('encodes 257-dim observations and masks invalid walls during action selection', () => {
    const grid = createMazeGrid(5, 5);
    // Open ONLY East from (1, 1) -> (2, 1)
    carveWall(grid, 1, 1, E);

    const curr = 1 * 5 + 1;
    const exit = 3 * 5 + 4;
    const visits = new Uint16Array(25);
    visits[curr] = 1;

    const state = { maze: grid, currentCell: curr, prevCell: -1, exitCell: exit, visitCounts: visits };
    const obs = encodeMauzeObservation(state, MAUZE_AI_V1);

    expect(obs.length).toBe(observationDim);
    expect(obs[0]).toBe(1); // N wall present
    expect(obs[1]).toBe(0); // E passage open!
    expect(obs[2]).toBe(1); // S wall present
    expect(obs[3]).toBe(1); // W wall present
    expect(obs[4]).toBeCloseTo((4 - 1) / 4, 5); // dxNorm
    expect(obs[5]).toBeCloseTo((3 - 1) / 4, 5); // dyNorm

    // Even if raw logits strongly favor walled directions N/S/W (+999), invalid-wall masking picks East!
    const masked = selectMaskedAction(grid, curr, [999, -5.5, 888, 777]);
    expect(masked).not.toBeNull();
    expect(masked!.dir).toBe(E);
    expect(masked!.actionIndex).toBe(1);
    expect(masked!.roundedLogits).toEqual([999, -5.5, 888, 777]);

    // It also keeps to the ways it is given
    expect(selectMaskedAction(grid, curr, [0, 0, 0, 0], E | S)!.dir).toBe(E);
    expect(selectMaskedAction(grid, curr, [0, 0, 0, 0], S | W)).toBeNull();

    // Sanity check constants
    expect([N, E, S, W]).toEqual([1, 2, 4, 8]);
  });

  it('produces clear actionable errors when tensor shapes violate mauze-ai-v1', () => {
    // 1. Wrong input features (64 instead of 257)
    const badInput = serializeSafetensors([
      { name: 'layers.0.weight', shape: [32, 64], data: new Float32Array(32 * 64) },
      { name: 'layers.1.weight', shape: [4, 32], data: new Float32Array(4 * 32) },
    ]);
    expect(() => compileMauzeAiModel(parseSafetensors(badInput, 'bad_in.safetensors'))).toThrow(
      new RegExp(`expects 64 features.*${observationDim}`),
    );

    // 2. Broken hidden dimension chain
    const badHidden = serializeSafetensors([
      { name: 'layers.0.weight', shape: [32, observationDim], data: new Float32Array(32 * observationDim) },
      { name: 'layers.1.weight', shape: [4, 16], data: new Float32Array(4 * 16) },
    ]);
    expect(() => compileMauzeAiModel(parseSafetensors(badHidden, 'bad_hidden.safetensors'))).toThrow(
      ModelContractError,
    );

    // 3. Wrong action head dimension (5 instead of 4)
    const badAction = serializeSafetensors([
      { name: 'layers.0.weight', shape: [16, observationDim], data: new Float32Array(16 * observationDim) },
      { name: 'layers.1.weight', shape: [5, 16], data: new Float32Array(5 * 16) },
    ]);
    expect(() => compileMauzeAiModel(parseSafetensors(badAction, 'bad_out.safetensors'))).toThrow(
      /expected 4 logits/,
    );
  });

  it('compiles Conv2d + MLP and PPO Actor-Critic (with value_head) models cleanly', () => {
    const convChannels = 8;
    const flatDim = convChannels * windowSize * windowSize + OBS_HEADER_DIM;
    const cnnBytes = serializeSafetensors(
      [
        {
          name: 'conv1.weight',
          dtype: 'F16',
          shape: [convChannels, OBS_PATCH_CHANNELS, 3, 3],
          data: new Float32Array(convChannels * OBS_PATCH_CHANNELS * 9).fill(0.02),
        },
        { name: 'conv1.bias', dtype: 'F16', shape: [convChannels], data: new Float32Array(convChannels) },
        {
          name: 'trunk.0.weight',
          dtype: 'F16',
          shape: [24, flatDim],
          data: new Float32Array(24 * flatDim).fill(0.01),
        },
        {
          name: 'policy_head.weight',
          dtype: 'F16',
          shape: [ACTION_DIM, 24],
          data: new Float32Array(ACTION_DIM * 24).fill(0.05),
        },
        {
          name: 'value_head.weight',
          dtype: 'F16',
          shape: [1, 24],
          data: new Float32Array(24).fill(0.01),
        },
      ],
      { contract: MAUZE_AI_V1.version, activation: 'gelu' },
    );

    const compiled = compileMauzeAiModel(parseSafetensors(cnnBytes, 'ppo_cnn.safetensors'));
    expect(compiled.metadata.architecture).toContain('Conv(5→8,3×3)');
    expect(compiled.metadata.ignoredAuxiliaryTensors).toEqual(['value_head.weight']);

    const logits = compiled.forward(new Float32Array(observationDim));
    expect(logits.length).toBe(4);
  });
});

describe('Choosing a contract', () => {
  const build = (inputs: number, metadata?: Record<string, string>, answers = 4) =>
    parseSafetensors(
      serializeSafetensors(
        [
          { name: 'fc1.weight', shape: [8, inputs], data: new Float32Array(8 * inputs) },
          { name: 'fc2.weight', shape: [answers, 8], data: new Float32Array(answers * 8) },
        ],
        metadata,
      ),
    );

  it('widens the window in mauze-ai-v2 and adds the map in mauze-ai-v3', () => {
    const direction = { answerDim: 4, scores: 'directions', questionsItsRoute: false };
    const narrow = { windowSize: 7, patchCells: 49, observationDim: 257, ...direction };
    const wide = { windowSize: 11, patchCells: 121, observationDim: 617, ...direction };
    expect(MAUZE_AI_V1).toEqual({ version: 'mauze-ai-v1', ...narrow, usesMap: false });
    expect(MAUZE_AI_V2).toEqual({ version: 'mauze-ai-v2', ...wide, usesMap: false });
    expect(MAUZE_AI_V3).toEqual({ version: 'mauze-ai-v3', ...wide, usesMap: true });
  });

  it('shows the same middle in both windows', () => {
    const rng = createRng('contracts');
    const { maze } = generatorRegistry.get('recursive-dfs').generate({ width: 15, height: 15, rng });
    const visitCounts = Uint16Array.from({ length: 225 }, () => rng.nextInt(7));
    const cellOf = (contract: ModelContract, plane: number, dx: number, dy: number) => {
      const middle = (contract.windowSize - 1) / 2;
      return OBS_HEADER_DIM + plane * contract.patchCells + (middle + dy) * contract.windowSize + middle + dx;
    };

    for (const currentCell of [0, 14, 112, 224]) {
      const state = { maze, currentCell, prevCell: -1, exitCell: 60, visitCounts };
      const narrow = encodeMauzeObservation(state, MAUZE_AI_V1);
      const wide = encodeMauzeObservation(state, MAUZE_AI_V2);
      expect(wide.length).toBe(MAUZE_AI_V2.observationDim);
      expect(wide.slice(0, OBS_HEADER_DIM)).toEqual(narrow.slice(0, OBS_HEADER_DIM));
      for (let plane = 0; plane < OBS_PATCH_CHANNELS; plane++) {
        for (let dy = -3; dy <= 3; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            expect(wide[cellOf(MAUZE_AI_V2, plane, dx, dy)]).toBe(narrow[cellOf(MAUZE_AI_V1, plane, dx, dy)]);
          }
        }
      }
    }
  });

  it('takes the contract from the metadata, and v1 when none is named', () => {
    for (const contract of MODEL_CONTRACTS) {
      const model = compileMauzeAiModel(build(contract.observationDim, { contract: contract.version }, contract.answerDim));
      expect(model.contract).toBe(contract);
      expect(model.metadata.contractVersion).toBe(contract.version);
    }
    expect(compileMauzeAiModel(build(MAUZE_AI_V1.observationDim)).contract).toBe(MAUZE_AI_V1);
    expect(() => compileMauzeAiModel(build(257, { contract: 'mauze-ai-v9' }))).toThrow(
      /Unsupported model contract "mauze-ai-v9".*"mauze-ai-v1" or "mauze-ai-v2" or "mauze-ai-v3" or "mauze-ai-v4" or "mauze-ai-v5" or "mauze-ai-v6"/,
    );
  });

  it('wants 22 numbers in, one score out and no convolution for mauze-ai-v4', () => {
    const { version } = MAUZE_AI_V4;
    expect(MAUZE_AI_V4).toMatchObject({ observationDim: 22, answerDim: 1, windowSize: 1, scores: 'opening' });
    expect(() => compileMauzeAiModel(build(257, { contract: version }, 1))).toThrow(
      /"fc1\.weight" expects 257 features.*mauze-ai-v4 provides 22.*would fit mauze-ai-v1/,
    );
    expect(() => compileMauzeAiModel(build(22, { contract: version }))).toThrow(
      /"fc2\.weight" outputs 4 values.*expected a single score for the opening/,
    );
    const conv = serializeSafetensors(
      [
        { name: 'conv1.weight', shape: [2, OBS_PATCH_CHANNELS, 3, 3], data: new Float32Array(90) },
        { name: 'head.weight', shape: [1, 22], data: new Float32Array(22) },
      ],
      { contract: version },
    );
    expect(() => compileMauzeAiModel(parseSafetensors(conv))).toThrow(/"conv1\.weight" has no window to read/);
  });

  it('names the tensor and the contract when a shape is wrong', () => {
    expect(() => compileMauzeAiModel(build(257, { contract: 'mauze-ai-v2' }))).toThrow(
      /"fc1\.weight" expects 257 features.*mauze-ai-v2 provides 617.*would fit mauze-ai-v1/,
    );
    expect(() => compileMauzeAiModel(build(617))).toThrow(
      /"fc1\.weight" expects 617 features.*mauze-ai-v1 provides 257.*would fit mauze-ai-v2 or mauze-ai-v3/,
    );
    expect(() => compileMauzeAiModel(build(257, { contract: 'mauze-ai-v3' }))).toThrow(
      /"fc1\.weight" expects 257 features.*mauze-ai-v3 provides 617.*would fit mauze-ai-v1/,
    );
    const badHead = serializeSafetensors(
      [{ name: 'fc1.weight', shape: [5, 617], data: new Float32Array(5 * 617) }],
      { contract: 'mauze-ai-v2' },
    );
    expect(() => compileMauzeAiModel(parseSafetensors(badHead))).toThrow(/"fc1\.weight".*mauze-ai-v2/);
  });

  it('runs a convolutional mauze-ai-v2 model through the solver', () => {
    const flat = 2 * MAUZE_AI_V2.patchCells + OBS_HEADER_DIM;
    const bytes = serializeSafetensors(
      [
        { name: 'conv1.weight', shape: [2, OBS_PATCH_CHANNELS, 3, 3], data: new Float32Array(90).fill(0.1) },
        { name: 'policy_head.weight', shape: [4, flat], data: new Float32Array(4 * flat).fill(0.01) },
      ],
      { contract: 'mauze-ai-v2' },
    );
    const solver = createSafetensorsSolverPlugin(compileMauzeAiModel(parseSafetensors(bytes)), { solverId: 'v2' });
    const rng = createRng('v2-conv');
    const { maze } = generatorRegistry.get('recursive-dfs').generate({ width: 15, height: 15, rng });
    const run = solver.solve({ maze, start: 0, exit: 224, shortestPathLength: 1, rng });
    expect(run.metrics.stepsTaken).toBeGreaterThan(0);
    expect(run.modelMeta?.contractVersion).toBe('mauze-ai-v2');
  });
});

describe('AI vs. Default Solver Arena, Guardrails & JSON Debug Export', () => {
  it('halts oscillating models via loop detection instead of wandering infinitely', () => {
    // Zero-weight model with static North/South bias -> bounces between 2 cells
    const w0 = new Float32Array(8 * observationDim);
    const w1 = new Float32Array(4 * 8);
    const b1 = new Float32Array([10, -10, 9, -10]); // Always prefers N then S, ignoring visit counts
    const loopingBytes = serializeSafetensors([
      { name: 'fc1.weight', shape: [8, observationDim], data: w0 },
      { name: 'fc2.weight', shape: [4, 8], data: w1 },
      { name: 'fc2.bias', shape: [4], data: b1 },
    ]);

    const compiled = compileMauzeAiModel(parseSafetensors(loopingBytes, 'looper.safetensors'));
    const plugin = createSafetensorsSolverPlugin(compiled, { solverId: 'byo-looper' });

    const rng = createRng('loop-guard-seed');
    const { maze } = generatorRegistry.get('recursive-dfs').generate({ width: 15, height: 15, rng });
    const start = pickRandomStart(maze, rng);
    const exit = pickFarthestDeadEndExit(maze, start, rng);

    const out = plugin.solve({
      maze,
      start,
      exit: exit.exitIndex,
      shortestPathLength: exit.shortestPathLength,
      rng,
    });

    expect(out.metrics.solved).toBe(false);
    expect(out.modelMeta?.terminationReason).toBe('loop-detected');
    expect(out.metrics.stepsTaken).toBeLessThan(40);
  });

  it('runs demo .safetensors mouse vs A*, exports modelMeta + per-step logits (no raw weights), and replays JSON', () => {
    const demoBytes = buildSampleSafetensorsBytes();
    const compiled = compileMauzeAiModel(parseSafetensors(demoBytes, SAMPLE_MODEL_FILENAME));
    const aiPlugin = createSafetensorsSolverPlugin(compiled, { solverId: 'byo-demo-1' });

    const rng = createRng('arena-seed-2026');
    const { maze, events: carveEvents } = generatorRegistry
      .get('recursive-dfs')
      .generate({ width: 31, height: 31, rng: rng.fork('gen') });
    const start = pickRandomStart(maze, rng);
    const exit = pickFarthestDeadEndExit(maze, start, rng);

    const aiRun = aiPlugin.solve({
      maze,
      start,
      exit: exit.exitIndex,
      shortestPathLength: exit.shortestPathLength,
      rng: rng.fork('ai'),
    });
    const astarRun = solverRegistry.get('astar').solve({
      maze,
      start,
      exit: exit.exitIndex,
      shortestPathLength: exit.shortestPathLength,
      rng: rng.fork('astar'),
    });

    expect(aiRun.metrics.solved).toBe(true);
    expect(astarRun.metrics.solved).toBe(true);
    expect(aiRun.modelMeta?.filename).toBe(SAMPLE_MODEL_FILENAME);
    expect(aiRun.modelMeta?.parameterCount).toBe(257 * 64 + 64 + 64 * 4 + 4);

    // Every move event carries [N, E, S, W] logits
    const moveEvents = aiRun.events.filter((e) => e.type === 'move');
    expect(moveEvents.length).toBeGreaterThan(0);
    expect(moveEvents[0].type === 'move' && moveEvents[0].logits?.length).toBe(4);

    // Export JSON and confirm raw weights are NOT bundled while modelMeta & logits ARE included
    const exported = createDebugRunExport({
      seed: 'arena-seed-2026',
      sizePreset: 'medium',
      generatorId: 'recursive-dfs',
      generatorName: 'Recursive Backtracking (DFS)',
      maze,
      startIndex: start,
      exitIndex: exit.exitIndex,
      shortestPathLength: exit.shortestPathLength,
      routeLengths: [exit.shortestPathLength],
      solverA: aiRun,
      solverB: astarRun,
    });

    const jsonText = serializeDebugRun(exported);
    expect(jsonText).toContain(SAMPLE_MODEL_FILENAME);
    expect(jsonText).toContain('"tensorShapes"');
    expect(jsonText).toContain('"logits"');

    // Re-import into Runner and step through to verify live logits & final metrics
    const reimported = parseDebugRunJson(jsonText);
    const runner = new Runner();
    runner.loadSession({
      finalMaze: reimported.maze,
      carveEvents,
      startIndex: reimported.startIndex,
      exitIndex: reimported.exitIndex,
      shortestPathLength: reimported.shortestPathLength,
      distancesFromStart: reimported.distancesFromStart,
      solverA: reimported.solverA,
      solverB: reimported.solverB,
    });

    runner.stepForward(); // step 1: initial start explore
    runner.stepForward(); // step 2: first move with logits
    expect(runner.getSnapshot().trackA.lastLogits).not.toBeNull();
    expect(runner.getSnapshot().trackA.lastLogits?.length).toBe(4);

    runner.skipToEnd();
    expect(runner.getSnapshot().trackA.liveMetrics.stepsTaken).toBe(aiRun.metrics.stepsTaken);
  });
});

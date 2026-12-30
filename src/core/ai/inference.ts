import {
  MAUZE_AI_V1,
  MODEL_CONTRACTS,
  type ModelContract,
  OBS_HEADER_DIM,
  OBS_PATCH_CHANNELS,
} from './contract';
import type { ParsedSafetensorsFile, ParsedTensor, SafetensorsDtype } from './safetensors';

export type ActivationKind = 'relu' | 'gelu' | 'tanh' | 'silu' | 'leaky_relu';

export class ModelContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelContractError';
  }
}

export interface AiModelMetadata {
  contractVersion: string;
  filename: string;
  byteSize: number;
  architecture: string;
  activation: ActivationKind;
  dtypes: SafetensorsDtype[];
  parameterCount: number;
  policyParameterCount: number;
  tensorShapes: Record<string, { dtype: SafetensorsDtype; shape: number[] }>;
  ignoredAuxiliaryTensors?: string[];
  headerMetadata?: Record<string, string>;
}

export interface CompiledMauzeModel {
  readonly metadata: AiModelMetadata;
  readonly contract: ModelContract;
  /**
   * Run a forward pass on an observation of `contract` and return its `answerDim` raw values: the [N, E, S, W] logits,
   * or the score of an opening.
   */
  forward(obs: Float32Array, outLogits?: Float32Array): Float32Array;
}

interface Conv2dLayerSpec {
  name: string;
  outChannels: number;
  inChannels: number;
  kernelH: number;
  kernelW: number;
  paddingH: number;
  paddingW: number;
  weight: Float32Array;
  bias: Float32Array | null;
}

interface LinearLayerSpec {
  name: string;
  outFeatures: number;
  inFeatures: number;
  /** Weights grouped by input, so an input of zero can be skipped in one go */
  weightByInput: Float32Array;
  /** Scratch space: running output sums, and the indices of the inputs that are not zero */
  sums: Float64Array;
  activeInputs: Int32Array;
  bias: Float32Array | null;
  normWeight: Float32Array | null;
  normBias: Float32Array | null;
}

const AUXILIARY_PREFIX_PATTERNS = [
  /(^|[._/])(value_head|v_head|critic|critic_head|value_net)([._/]|$)/i,
  /\.(running_mean|running_var|num_batches_tracked)$/i,
];

const POLICY_HEAD_PATTERNS = [
  /(^|[._/])(policy_head|action_head|actor_head|logits_head|logits|out_proj|head|out)$/i,
];

function isAuxiliaryTensor(name: string): boolean {
  return AUXILIARY_PREFIX_PATTERNS.some((re) => re.test(name));
}

function isExplicitPolicyHead(prefix: string): boolean {
  return POLICY_HEAD_PATTERNS.some((re) => re.test(prefix));
}

function parseActivation(raw: string | undefined): ActivationKind {
  if (!raw) return 'relu';
  const norm = raw.trim().toLowerCase();
  if (norm === 'relu') return 'relu';
  if (norm === 'gelu') return 'gelu';
  if (norm === 'tanh') return 'tanh';
  if (norm === 'silu' || norm === 'swish') return 'silu';
  if (norm === 'leaky_relu' || norm === 'leakyrelu') return 'leaky_relu';
  throw new ModelContractError(
    `Unsupported activation "${raw}" in __metadata__. Supported activations: relu, gelu, tanh, silu, leaky_relu.`,
  );
}

function applyActivationInPlace(buf: Float32Array, kind: ActivationKind): void {
  const n = buf.length;
  switch (kind) {
    case 'relu':
      for (let i = 0; i < n; i++) {
        if (buf[i] < 0) buf[i] = 0;
      }
      break;
    case 'leaky_relu':
      for (let i = 0; i < n; i++) {
        if (buf[i] < 0) buf[i] *= 0.01;
      }
      break;
    case 'tanh':
      for (let i = 0; i < n; i++) {
        buf[i] = Math.tanh(buf[i]);
      }
      break;
    case 'silu':
      for (let i = 0; i < n; i++) {
        const x = buf[i];
        buf[i] = x / (1 + Math.exp(-x));
      }
      break;
    case 'gelu': {
      const c = Math.sqrt(2 / Math.PI);
      for (let i = 0; i < n; i++) {
        const x = buf[i];
        buf[i] = 0.5 * x * (1 + Math.tanh(c * (x + 0.044715 * x * x * x)));
      }
      break;
    }
  }
}

function applyLayerNormInPlace(
  buf: Float32Array,
  weight: Float32Array,
  bias: Float32Array | null,
): void {
  const n = buf.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += buf[i];
  mean /= n;

  let variance = 0;
  for (let i = 0; i < n; i++) {
    const d = buf[i] - mean;
    variance += d * d;
  }
  const invStd = 1 / Math.sqrt(variance / n + 1e-5);

  for (let i = 0; i < n; i++) {
    const norm = (buf[i] - mean) * invStd * weight[i];
    buf[i] = bias ? norm + bias[i] : norm;
  }
}

function groupByInput(weight: Float32Array, outFeatures: number, inFeatures: number): Float32Array {
  const grouped = new Float32Array(weight.length);
  for (let o = 0; o < outFeatures; o++) {
    for (let i = 0; i < inFeatures; i++) {
      grouped[i * outFeatures + o] = weight[o * inFeatures + i];
    }
  }
  return grouped;
}

function executeLinear(
  input: Float32Array,
  layer: LinearLayerSpec,
  output: Float32Array,
): void {
  const { outFeatures, inFeatures, weightByInput: w, sums, activeInputs, bias } = layer;
  if (bias) sums.set(bias);
  else sums.fill(0);

  // Most wall bits, visit counts and ReLU outputs are zero, so skip those. Taking the rest four at a time
  // saves reading and writing the running sums, and adds in the same order as one at a time would.
  let active = 0;
  for (let i = 0; i < inFeatures; i++) {
    if (input[i] !== 0) activeInputs[active++] = i;
  }
  let k = 0;
  for (; k + 3 < active; k += 4) {
    const [i0, i1, i2, i3] = [activeInputs[k], activeInputs[k + 1], activeInputs[k + 2], activeInputs[k + 3]];
    const [x0, x1, x2, x3] = [input[i0], input[i1], input[i2], input[i3]];
    const [r0, r1, r2, r3] = [i0 * outFeatures, i1 * outFeatures, i2 * outFeatures, i3 * outFeatures];
    for (let o = 0; o < outFeatures; o++) {
      sums[o] = sums[o] + w[r0 + o] * x0 + w[r1 + o] * x1 + w[r2 + o] * x2 + w[r3 + o] * x3;
    }
  }
  for (; k < active; k++) {
    const value = input[activeInputs[k]];
    const row = activeInputs[k] * outFeatures;
    for (let o = 0; o < outFeatures; o++) {
      sums[o] += w[row + o] * value;
    }
  }
  output.set(sums);
  if (layer.normWeight) {
    applyLayerNormInPlace(output, layer.normWeight, layer.normBias);
  }
}

function executeConv2d(
  input: Float32Array,
  inH: number,
  inW: number,
  layer: Conv2dLayerSpec,
  output: Float32Array,
): { outH: number; outW: number } {
  const { outChannels, inChannels, kernelH, kernelW, paddingH, paddingW, weight, bias } = layer;
  const outH = inH + 2 * paddingH - kernelH + 1;
  const outW = inW + 2 * paddingW - kernelW + 1;
  const inPlaneSize = inH * inW;
  const outPlaneSize = outH * outW;
  const kernelArea = kernelH * kernelW;

  for (let oc = 0; oc < outChannels; oc++) {
    const outChannelBase = oc * outPlaneSize;
    const biasVal = bias ? bias[oc] : 0;
    const ocWeightBase = oc * inChannels * kernelArea;

    for (let oy = 0; oy < outH; oy++) {
      const iyBase = oy - paddingH;
      for (let ox = 0; ox < outW; ox++) {
        const ixBase = ox - paddingW;
        let sum = biasVal;

        for (let ic = 0; ic < inChannels; ic++) {
          const inChannelBase = ic * inPlaneSize;
          const icWeightBase = ocWeightBase + ic * kernelArea;

          for (let ky = 0; ky < kernelH; ky++) {
            const iy = iyBase + ky;
            if (iy < 0 || iy >= inH) continue;
            const inRowBase = inChannelBase + iy * inW;
            const wRowBase = icWeightBase + ky * kernelW;

            for (let kx = 0; kx < kernelW; kx++) {
              const ix = ixBase + kx;
              if (ix < 0 || ix >= inW) continue;
              sum += weight[wRowBase + kx] * input[inRowBase + ix];
            }
          }
        }

        output[outChannelBase + oy * outW + ox] = sum;
      }
    }
  }

  return { outH, outW };
}

/**
 * Natural key ordering within numbered module stems (so `layers.2` precedes `layers.10`)
 * while preserving registration order across distinct module blocks (`conv1` -> `fc1` -> `policy_head`).
 */
function extractNumericStem(prefix: string): { stem: string; index: number } | null {
  const match = /^(.*?)(?:[._])(\d+)$/.exec(prefix);
  if (!match) return null;
  return { stem: match[1], index: Number(match[2]) };
}

function sortLayerPrefixes(prefixes: string[]): string[] {
  const indexed = prefixes.map((prefix, order) => ({
    prefix,
    order,
    num: extractNumericStem(prefix),
    isHead: isExplicitPolicyHead(prefix),
  }));

  indexed.sort((a, b) => {
    if (a.isHead !== b.isHead) {
      return a.isHead ? 1 : -1;
    }
    if (a.num && b.num && a.num.stem === b.num.stem) {
      return a.num.index - b.num.index;
    }
    return a.order - b.order;
  });

  return indexed.map((item) => item.prefix);
}

/** The contract a file names in its metadata, or `mauze-ai-v1` if it names none. */
function findContract({ metadata, filename }: ParsedSafetensorsFile): ModelContract {
  const declared = metadata.contract ?? metadata.format_version;
  if (!declared) return MAUZE_AI_V1;
  const contract = MODEL_CONTRACTS.find(({ version }) => version === declared);
  if (!contract) {
    const known = MODEL_CONTRACTS.map(({ version }) => `"${version}"`).join(' or ');
    throw new ModelContractError(`Unsupported model contract "${declared}" in "${filename}" (expected ${known}).`);
  }
  return contract;
}

/**
 * Validate a parsed .safetensors file against the contract it names
 * and compile a fast zero-allocation forward inference runner.
 */
export function compileMauzeAiModel(parsed: ParsedSafetensorsFile): CompiledMauzeModel {
  const contract = findContract(parsed);
  const { observationDim, windowSize, answerDim } = contract;
  const patchShape = `[${OBS_PATCH_CHANNELS}, ${windowSize}, ${windowSize}]`;
  const picksDirections = contract.scores === 'directions';
  const inputLayout = picksDirections
    ? `${OBS_HEADER_DIM} ego header + ${patchShape} local patch`
    : `the numbers that describe one ${contract.scores}`;
  const answer = picksDirections
    ? `${answerDim} logits mapped to [N, E, S, W]`
    : `a single score for the ${contract.scores}`;
  const contractError = (message: string) => new ModelContractError(`${message} Contract: ${contract.version}.`);

  const activation = parseActivation(parsed.metadata.activation);
  const ignoredAuxiliaryTensors: string[] = [];
  const weightMap = new Map<string, ParsedTensor>();
  const biasMap = new Map<string, ParsedTensor>();
  const normWeightMap = new Map<string, ParsedTensor>();
  const normBiasMap = new Map<string, ParsedTensor>();
  const orderedPrefixes: string[] = [];

  for (const [name, tensor] of parsed.tensors.entries()) {
    if (isAuxiliaryTensor(name)) {
      ignoredAuxiliaryTensors.push(name);
      continue;
    }

    if (/(^|[._])(ln|norm|layernorm)[._]?\d*\.weight$/i.test(name)) {
      const normPrefix = name.slice(0, -'.weight'.length);
      normWeightMap.set(normPrefix, tensor);
      continue;
    }
    if (/(^|[._])(ln|norm|layernorm)[._]?\d*\.bias$/i.test(name)) {
      const normPrefix = name.slice(0, -'.bias'.length);
      normBiasMap.set(normPrefix, tensor);
      continue;
    }

    if (name.endsWith('.weight')) {
      const prefix = name.slice(0, -'.weight'.length);
      weightMap.set(prefix, tensor);
      orderedPrefixes.push(prefix);
    } else if (name.endsWith('.bias')) {
      const prefix = name.slice(0, -'.bias'.length);
      biasMap.set(prefix, tensor);
    } else if (/^w\d+$/i.test(name)) {
      // Shorthand w1 / b1 naming
      const idx = name.slice(1);
      const prefix = `layer_${idx}`;
      weightMap.set(prefix, tensor);
      orderedPrefixes.push(prefix);
    } else if (/^b\d+$/i.test(name)) {
      const idx = name.slice(1);
      const prefix = `layer_${idx}`;
      biasMap.set(prefix, tensor);
    } else {
      throw contractError(
        `Unrecognized tensor "${name}" (shape [${tensor.shape.join(', ')}]). Expected "<layer>.weight" and optional "<layer>.bias".`,
      );
    }
  }

  // Verify no orphan biases without weights
  for (const [biasPrefix, biasTensor] of biasMap.entries()) {
    if (!weightMap.has(biasPrefix)) {
      throw contractError(
        `Bias tensor "${biasTensor.name}" has no matching weight tensor "${biasPrefix}.weight".`,
      );
    }
  }

  if (orderedPrefixes.length === 0) {
    throw contractError(
      `No policy weight tensors found in "${parsed.filename}". Expected Linear ([out, ${observationDim}] -> ... -> [${answerDim}, hidden])${picksDirections ? ' or Conv2d+Linear' : ''} weights.`,
    );
  }

  const sortedPrefixes = sortLayerPrefixes(orderedPrefixes);
  const rawConvPrefixes: string[] = [];
  const rawLinearPrefixes: string[] = [];
  let seenLinear = false;

  for (const prefix of sortedPrefixes) {
    const w = weightMap.get(prefix)!;
    if (w.shape.length === 4) {
      if (seenLinear) {
        throw contractError(
          `Conv2d tensor "${w.name}" appears after Linear layers; convolutional feature extractors must precede Linear layers.`,
        );
      }
      rawConvPrefixes.push(prefix);
    } else if (w.shape.length === 2) {
      seenLinear = true;
      rawLinearPrefixes.push(prefix);
    } else {
      throw contractError(
        `Tensor "${w.name}" has unsupported rank ${w.shape.length} (shape [${w.shape.join(', ')}]). Expected 2D Linear [out, in] or 4D Conv2d [outC, inC, kH, kW].`,
      );
    }
  }

  if (rawLinearPrefixes.length === 0) {
    throw contractError(
      `Model "${parsed.filename}" has Conv2d tensors but no Linear policy head outputting ${answer}.`,
    );
  }

  // Build & validate Conv2d stack (if present)
  const convLayers: Conv2dLayerSpec[] = [];
  let cnnConcatHeader = true;

  if (rawConvPrefixes.length > 0 && !picksDirections) {
    throw contractError(`Conv2d tensor "${weightMap.get(rawConvPrefixes[0])!.name}" has no window to read. Use Linear layers only.`);
  }
  if (rawConvPrefixes.length > 0) {
    const firstLinearW = weightMap.get(rawLinearPrefixes[0])!;
    const targetFirstLinearIn = firstLinearW.shape[1];

    // Candidate padding modes: 'same' (pad = floor(k/2)) vs 'valid' (pad = 0)
    const configuredPad = parsed.metadata.conv_padding?.trim().toLowerCase();
    const candidateModes: Array<'same' | 'valid'> =
      configuredPad === 'valid'
        ? ['valid']
        : configuredPad === 'same'
          ? ['same']
          : ['same', 'valid'];

    let matchedMode: 'same' | 'valid' | null = null;
    let matchedConcatHeader = true;

    for (const mode of candidateModes) {
      let h = windowSize;
      let w = windowSize;
      let prevC: number = OBS_PATCH_CHANNELS;
      let validSpatial = true;

      for (const prefix of rawConvPrefixes) {
        const wt = weightMap.get(prefix)!;
        const [outC, inC, kH, kW] = wt.shape;
        if (inC !== prevC) {
          if (prefix === rawConvPrefixes[0]) {
            throw contractError(
              `First Conv2d layer "${wt.name}" expects ${inC} input channels (shape [${wt.shape.join(', ')}]), expected ${OBS_PATCH_CHANNELS} channels for the ${patchShape} ego patch.`,
            );
          }
          throw contractError(
            `Conv2d channel mismatch: "${wt.name}" expects ${inC} input channels, but previous Conv2d output has ${prevC} channels.`,
          );
        }
        const padH = mode === 'same' ? Math.floor(kH / 2) : 0;
        const padW = mode === 'same' ? Math.floor(kW / 2) : 0;
        h = h + 2 * padH - kH + 1;
        w = w + 2 * padW - kW + 1;
        if (h <= 0 || w <= 0) {
          validSpatial = false;
          break;
        }
        prevC = outC;
      }

      if (!validSpatial) continue;
      const convFlat = prevC * h * w;
      if (targetFirstLinearIn === convFlat + OBS_HEADER_DIM) {
        matchedMode = mode;
        matchedConcatHeader = true;
        break;
      }
      if (targetFirstLinearIn === convFlat) {
        matchedMode = mode;
        matchedConcatHeader = false;
        break;
      }
    }

    if (!matchedMode) {
      const firstConv = weightMap.get(rawConvPrefixes[0])!;
      throw contractError(
        `CNN-to-Linear shape mismatch: "${firstLinearW.name}" expects ${targetFirstLinearIn} input features (shape [${firstLinearW.shape.join(', ')}]), which does not match flattened Conv2d output (+ ${OBS_HEADER_DIM} scalar header features) from "${firstConv.name}" on the ${patchShape} patch.`,
      );
    }

    cnnConcatHeader = matchedConcatHeader;

    for (const prefix of rawConvPrefixes) {
      const wt = weightMap.get(prefix)!;
      const bt = biasMap.get(prefix) ?? null;
      const [outC, inC, kH, kW] = wt.shape;
      if (bt && (bt.shape.length !== 1 || bt.shape[0] !== outC)) {
        throw contractError(
          `Conv2d bias "${bt.name}" has shape [${bt.shape.join(', ')}], expected [${outC}].`,
        );
      }
      convLayers.push({
        name: prefix,
        outChannels: outC,
        inChannels: inC,
        kernelH: kH,
        kernelW: kW,
        paddingH: matchedMode === 'same' ? Math.floor(kH / 2) : 0,
        paddingW: matchedMode === 'same' ? Math.floor(kW / 2) : 0,
        weight: wt.data,
        bias: bt ? bt.data : null,
      });
    }
  }

  // Build & validate Linear stack
  const linearLayers: LinearLayerSpec[] = [];
  const normEntries = Array.from(normWeightMap.entries());

  for (let i = 0; i < rawLinearPrefixes.length; i++) {
    const prefix = rawLinearPrefixes[i];
    const wt = weightMap.get(prefix)!;
    const bt = biasMap.get(prefix) ?? null;
    const [outFeatures, inFeatures] = wt.shape;

    if (outFeatures <= 0 || inFeatures <= 0) {
      throw contractError(
        `Linear tensor "${wt.name}" has invalid shape [${wt.shape.join(', ')}].`,
      );
    }

    if (i === 0 && convLayers.length === 0 && inFeatures !== observationDim) {
      // Detect transposed [inputs, H] mistake to give an extra-helpful message
      if (outFeatures === observationDim && bt && bt.shape[0] !== observationDim) {
        throw contractError(
          `Input layer "${wt.name}" has transposed shape [${outFeatures}, ${inFeatures}] with bias [${bt.shape.join(', ')}]. SafeTensors/PyTorch Linear weights must have shape [out_features, ${observationDim}].`,
        );
      }
      const fitting = MODEL_CONTRACTS.filter((other) => other.observationDim === inFeatures).map(({ version }) => version);
      const hint =
        fitting.length > 0
          ? ` It would fit ${fitting.join(' or ')}: name the contract it was made for in the file's metadata.`
          : '';
      throw contractError(
        `Input layer "${wt.name}" expects ${inFeatures} features (shape [${wt.shape.join(', ')}]), but ${contract.version} provides ${observationDim} observation features (${inputLayout}).${hint}`,
      );
    }

    if (i > 0) {
      const prev = linearLayers[i - 1];
      if (inFeatures !== prev.outFeatures) {
        throw contractError(
          `Hidden layer shape mismatch: "${prev.name}.weight" outputs ${prev.outFeatures} features, but "${wt.name}" expects ${inFeatures} input features (shape [${wt.shape.join(', ')}]).`,
        );
      }
    }

    if (bt && (bt.shape.length !== 1 || bt.shape[0] !== outFeatures)) {
      throw contractError(
        `Bias tensor "${bt.name}" has shape [${bt.shape.join(', ')}], expected [${outFeatures}] to match "${wt.name}".`,
      );
    }

    // Match optional LayerNorm for hidden layers if dimensions & index correspond
    let normWeight: Float32Array | null = null;
    let normBias: Float32Array | null = null;
    if (i < rawLinearPrefixes.length - 1 && i < normEntries.length) {
      const [normPrefix, nw] = normEntries[i];
      if (nw.shape.length === 1 && nw.shape[0] === outFeatures) {
        normWeight = nw.data;
        const nb = normBiasMap.get(normPrefix);
        if (nb && nb.shape.length === 1 && nb.shape[0] === outFeatures) {
          normBias = nb.data;
        }
      }
    }

    linearLayers.push({
      name: prefix,
      outFeatures,
      inFeatures,
      weightByInput: groupByInput(wt.data, outFeatures, inFeatures),
      sums: new Float64Array(outFeatures),
      activeInputs: new Int32Array(inFeatures),
      bias: bt ? bt.data : null,
      normWeight,
      normBias,
    });
  }

  const finalLayer = linearLayers[linearLayers.length - 1];
  if (finalLayer.outFeatures !== answerDim) {
    throw contractError(
      `Action head "${finalLayer.name}.weight" outputs ${finalLayer.outFeatures} values (shape [${finalLayer.outFeatures}, ${finalLayer.inFeatures}]), expected ${answer}.`,
    );
  }

  // Preallocate intermediate ping-pong Float32Array buffers for zero-GC forward passes
  const convBuffers: Float32Array[] = [];
  let spatialH = windowSize;
  let spatialW = windowSize;
  for (const conv of convLayers) {
    spatialH = spatialH + 2 * conv.paddingH - conv.kernelH + 1;
    spatialW = spatialW + 2 * conv.paddingW - conv.kernelW + 1;
    convBuffers.push(new Float32Array(conv.outChannels * spatialH * spatialW));
  }

  const cnnMergedInput =
    convLayers.length > 0 ? new Float32Array(linearLayers[0].inFeatures) : null;

  const linearBuffers = linearLayers.map((layer) => new Float32Array(layer.outFeatures));

  // Summarize architecture string & dtypes
  const dtypeSet = new Set<SafetensorsDtype>();
  let policyParameterCount = 0;
  for (const [name, tensor] of parsed.tensors.entries()) {
    dtypeSet.add(tensor.dtype);
    if (!isAuxiliaryTensor(name)) {
      policyParameterCount += tensor.elementCount;
    }
  }

  const archParts: string[] = [];
  if (convLayers.length > 0) {
    const convDesc = convLayers.map((c) => `Conv(${c.inChannels}→${c.outChannels},${c.kernelH}×${c.kernelW})`).join(' → ');
    archParts.push(convDesc);
  }
  const linearDims = [linearLayers[0].inFeatures, ...linearLayers.map((l) => l.outFeatures)];
  archParts.push(`${convLayers.length > 0 ? 'MLP' : 'MLP'}(${linearDims.join('→')})`);

  const metadata: AiModelMetadata = {
    contractVersion: contract.version,
    filename: parsed.filename,
    byteSize: parsed.byteSize,
    architecture: archParts.join(' → '),
    activation,
    dtypes: Array.from(dtypeSet),
    parameterCount: parsed.totalParameters,
    policyParameterCount,
    tensorShapes: parsed.tensorShapes,
    ...(ignoredAuxiliaryTensors.length > 0 ? { ignoredAuxiliaryTensors } : {}),
    ...(Object.keys(parsed.metadata).length > 0 ? { headerMetadata: parsed.metadata } : {}),
  };

  return {
    metadata,
    contract,
    forward(obs: Float32Array, outLogits?: Float32Array): Float32Array {
      if (obs.length !== observationDim) {
        throw contractError(
          `Forward pass received observation of length ${obs.length}, expected ${observationDim}.`,
        );
      }

      let mlpInput: Float32Array = obs;

      if (convLayers.length > 0 && cnnMergedInput) {
        let currSpatial = obs.subarray(OBS_HEADER_DIM, observationDim);
        let h = windowSize;
        let w = windowSize;

        for (let c = 0; c < convLayers.length; c++) {
          const outBuf = convBuffers[c];
          const next = executeConv2d(currSpatial, h, w, convLayers[c], outBuf);
          applyActivationInPlace(outBuf, activation);
          currSpatial = outBuf;
          h = next.outH;
          w = next.outW;
        }

        if (cnnConcatHeader) {
          cnnMergedInput.set(obs.subarray(0, OBS_HEADER_DIM), 0);
          cnnMergedInput.set(currSpatial, OBS_HEADER_DIM);
        } else {
          cnnMergedInput.set(currSpatial, 0);
        }
        mlpInput = cnnMergedInput;
      }

      let currVec = mlpInput;
      for (let i = 0; i < linearLayers.length; i++) {
        const isLast = i === linearLayers.length - 1;
        const buf = isLast && outLogits && outLogits.length === answerDim ? outBufOrCreate(outLogits) : linearBuffers[i];
        executeLinear(currVec, linearLayers[i], buf);
        if (!isLast) {
          applyActivationInPlace(buf, activation);
        }
        currVec = buf;
      }

      return currVec;
    },
  };
}

function outBufOrCreate(buf: Float32Array): Float32Array {
  return buf;
}

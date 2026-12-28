import {
  ACTION_DIM,
  MAUZE_AI_CONTRACT_VERSION,
  OBS_HEADER_DIM,
  OBS_PATCH_CELLS,
  OBS_TOTAL_DIM,
} from './contract';
import { serializeSafetensors } from './safetensors';

export const SAMPLE_MODEL_FILENAME = 'mauze-demo-navigator-v1.safetensors';

/**
 * Construct a compact, spec-compliant `mauze-ai-v1` .safetensors binary (MLP 257 -> 64 -> 4, F32)
 * encoding complete Trémaux + 7×7 dead-end perception + exit-compass navigation so developers can
 * download, inspect, or drag-and-drop test a strong SafeTensors policy in-browser.
 */
export function buildSampleSafetensorsBytes(): Uint8Array {
  const hiddenDim = 64;
  const w0 = new Float32Array(hiddenDim * OBS_TOTAL_DIM);
  const b0 = new Float32Array(hiddenDim);
  const w1 = new Float32Array(ACTION_DIM * hiddenDim);
  const b1 = new Float32Array(ACTION_DIM);

  // Spatial 7×7 patch planes (each 49 floats, center mouse at row=3, col=3):
  //   Planes 0..3: N, E, S, W wall masks
  //   Plane 4:     Normalized visit count min(1, visits * 0.25)
  const patchCellOffsets = [
    2 * 7 + 3, // North neighbor (row=2, col=3)
    3 * 7 + 4, // East neighbor  (row=3, col=4)
    4 * 7 + 3, // South neighbor (row=4, col=3)
    3 * 7 + 2, // West neighbor  (row=3, col=2)
  ];

  const visitPlaneBase = OBS_HEADER_DIM + 4 * OBS_PATCH_CELLS;

  const setW0 = (h: number, inp: number, val: number) => {
    w0[h * OBS_TOTAL_DIM + inp] = val;
  };
  const setW1 = (act: number, h: number, val: number) => {
    w1[act * hiddenDim + h] = val;
  };

  for (let d = 0; d < 4; d++) {
    const cellOffset = patchCellOffsets[d];
    const nbVisitIdx = visitPlaneBase + cellOffset;

    // 1. Linear visit count penalty: ReLU(visitNorm[nb_d]) * -14.0
    //    0 visits -> 0.0 | 1 visit (0.25) -> -3.5 | 2 visits (0.50) -> -7.0 | 3+ -> -10.5..
    const uVisitPenalty = d;
    setW0(uVisitPenalty, nbVisitIdx, 1.0);
    setW1(d, uVisitPenalty, -14.0);

    // 2. Immediate reverse-doorway penalty (obs[8 + d] = cameFrom[d]) -> -2.8
    //    Prevents bouncing right back into a 1-cell dead-end just exited
    const uCameFrom = 4 + d;
    setW0(uCameFrom, 8 + d, 1.0);
    setW1(d, uCameFrom, -2.8);

    // 3. Already-checked 1-cell dead-end detector using 7×7 wall planes (Planes 0..3):
    //    A 1-cell dead-end neighbor has 3 walls (wallSum === 3). Once visited >= 1 time
    //    (4 * visitNorm >= 1), ReLU(wallSum + 4 * visitNorm - 3.5) = ReLU(3 + 1 - 3.5) = 0.5 > 0,
    //    while any corridor/junction neighbor (wallSum <= 2) with 1 visit gives ReLU(2 + 1 - 3.5) = 0!
    const uCheckedLeaf = 8 + d;
    b0[uCheckedLeaf] = -3.5;
    for (let plane = 0; plane < 4; plane++) {
      setW0(uCheckedLeaf, OBS_HEADER_DIM + plane * OBS_PATCH_CELLS + cellOffset, 1.0);
    }
    setW0(uCheckedLeaf, nbVisitIdx, 4.0);
    setW1(d, uCheckedLeaf, -8.0); // Marks checked 1-cell leaves as exhausted (-4.0 extra, total -7.5)

    // 4. Unvisited non-dead-end corridor lookahead bonus:
    //    Prefers open continuing corridors over 1-cell alcoves unless the alcove is right at Exit
    const uOpenContinuation = 12 + d;
    b0[uOpenContinuation] = 2.5;
    for (let plane = 0; plane < 4; plane++) {
      setW0(uOpenContinuation, OBS_HEADER_DIM + plane * OBS_PATCH_CELLS + cellOffset, -1.0);
    }
    setW0(uOpenContinuation, nbVisitIdx, -4.0);
    setW1(d, uOpenContinuation, 0.35);
  }

  // 5. Exit compass alignment (obs[6] = unitDx, obs[7] = unitDy, obs[4..5] = dxNorm, dyNorm):
  //    Strictly bounded (< 0.8) so it guides fork choices toward Exit without overriding Trémaux!
  setW0(16, 7, -1.0); // North when dy < 0
  setW0(16, 5, -0.4);
  setW1(0, 16, 0.55);

  setW0(17, 6, 1.0); // East when dx > 0
  setW0(17, 4, 0.4);
  setW1(1, 17, 0.55);

  setW0(18, 7, 1.0); // South when dy > 0
  setW0(18, 5, 0.4);
  setW1(2, 18, 0.55);

  setW0(19, 6, -1.0); // West when dx < 0
  setW0(19, 4, -0.4);
  setW1(3, 19, 0.55);

  // Subtle deterministic tie-breaker bias
  b1[0] = 0.03;
  b1[1] = 0.02;
  b1[2] = 0.01;
  b1[3] = 0.0;

  return serializeSafetensors(
    [
      { name: 'layers.0.weight', dtype: 'F32', shape: [hiddenDim, OBS_TOTAL_DIM], data: w0 },
      { name: 'layers.0.bias', dtype: 'F32', shape: [hiddenDim], data: b0 },
      { name: 'layers.2.weight', dtype: 'F32', shape: [ACTION_DIM, hiddenDim], data: w1 },
      { name: 'layers.2.bias', dtype: 'F32', shape: [ACTION_DIM], data: b1 },
    ],
    {
      contract: MAUZE_AI_CONTRACT_VERSION,
      activation: 'relu',
      description: 'Mauze v2 reference starter MLP policy (257 -> 64 -> 4)',
    },
  );
}

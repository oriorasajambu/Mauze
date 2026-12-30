import { readFileSync } from 'node:fs';
import { MAUZE_AI_V6 } from '../src/core/ai/contract';
import { parseSafetensors, serializeSafetensors } from '../src/core/ai/safetensors';

const ECHELON_FILE = 'public/models/mauze-ai-echelon.safetensors';

/** Fluxion's model file: Echelon's network, tensor for tensor, under metadata that asks for a mouse that questions its route. */
export function buildFluxionModel(): Uint8Array {
  const { tensors, metadata } = parseSafetensors(readFileSync(ECHELON_FILE), ECHELON_FILE);
  // Echelon's weights are all F32, which come back bit for bit.
  const network = Array.from(tensors.values(), ({ name, shape, data }) => ({ name, shape, data }));
  return serializeSafetensors(network, {
    ...metadata,
    contract: MAUZE_AI_V6.version,
    codename: 'Fluxion',
    description: "Mauze AI (Fluxion): Echelon's network, unchanged, played by a mouse that questions its route",
  });
}

import { readFileSync } from 'node:fs';
import { MAUZE_AI_V3 } from '../src/core/ai/contract';
import { parseSafetensors, serializeSafetensors } from '../src/core/ai/safetensors';

const BARYON_FILE = 'public/models/mauze-ai-baryon.safetensors';

/** Cypher's model file: Baryon's network, tensor for tensor, under metadata that asks for the map. */
export function buildCypherModel(): Uint8Array {
  const { tensors, metadata } = parseSafetensors(readFileSync(BARYON_FILE), BARYON_FILE);
  // Baryon's weights are all F32, which come back bit for bit.
  const network = Array.from(tensors.values(), ({ name, shape, data }) => ({ name, shape, data }));
  return serializeSafetensors(network, {
    ...metadata,
    contract: MAUZE_AI_V3.version,
    codename: 'Cypher',
    description: "Mauze AI (Cypher): Baryon's network, unchanged, played with a map of every cell it has seen",
  });
}

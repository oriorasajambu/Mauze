/**
 * Writes Fluxion's model file. It is made from Echelon's, so there is nothing to train.
 *
 *   npx vite-node scripts/writeFluxionModel.ts training/runs/fluxion.safetensors
 */
import { writeFileSync } from 'node:fs';
import { buildFluxionModel } from './fluxionModel';

const [file] = process.argv.slice(2);
if (!file) throw new Error('Name the file to write.');
writeFileSync(file, buildFluxionModel());
console.log(`Wrote ${file}`);

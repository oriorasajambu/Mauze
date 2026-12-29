/**
 * Writes Cypher's model file. It is made from Baryon's, so there is nothing to train.
 *
 *   npx vite-node scripts/writeCypherModel.ts training/runs/cypher.safetensors
 */
import { writeFileSync } from 'node:fs';
import { buildCypherModel } from './cypherModel';

const [file] = process.argv.slice(2);
if (!file) throw new Error('Name the file to write.');
writeFileSync(file, buildCypherModel());
console.log(`Wrote ${file}`);

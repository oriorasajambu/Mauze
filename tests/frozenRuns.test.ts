import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { recordV1Runs, recordV2Runs } from '../scripts/frozenRuns';

// Each file was recorded before the next contract was added. If one of these fails, a frozen contract was broken:
// fix the code, not the file.
const recorded = (file: string) => JSON.parse(readFileSync(`tests/fixtures/${file}`, 'utf8'));

it('plays Axion and the demo model exactly as before mauze-ai-v2 was added', () => {
  expect(recordV1Runs()).toEqual(recorded('v1Runs.json'));
});

it('plays Baryon exactly as before mauze-ai-v3 was added', () => {
  expect(recordV2Runs()).toEqual(recorded('v2Runs.json'));
});

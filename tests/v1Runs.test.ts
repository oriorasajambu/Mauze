import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { recordV1Runs } from '../scripts/v1Runs';

it('plays Axion and the demo model exactly as before mauze-ai-v2 was added', () => {
  // Recorded before the change. If this fails, the frozen contract was broken: fix the code, not the file.
  expect(recordV1Runs()).toEqual(JSON.parse(readFileSync('tests/fixtures/v1Runs.json', 'utf8')));
});

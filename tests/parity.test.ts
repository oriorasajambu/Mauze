import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PARITY_FIXTURE_FILE, buildParityFixture } from '../scripts/parityFixture';

it('keeps the training fixtures in step with the engine (run `npm run fixtures` after a change)', () => {
  const recorded = JSON.parse(readFileSync(PARITY_FIXTURE_FILE, 'utf8'));
  expect(JSON.parse(JSON.stringify(buildParityFixture()))).toEqual(recorded);
});

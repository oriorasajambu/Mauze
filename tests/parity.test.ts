import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { HUNT_FIXTURE_FILE, buildHuntFixture } from '../scripts/huntFixture';
import { PARITY_FIXTURE_FILE, buildParityFixture } from '../scripts/parityFixture';
import { RACE_FIXTURE_FILE, buildRaceFixture } from '../scripts/raceFixture';

it.each([
  [PARITY_FIXTURE_FILE, buildParityFixture],
  [HUNT_FIXTURE_FILE, buildHuntFixture],
  [RACE_FIXTURE_FILE, buildRaceFixture],
])('keeps %s in step with the engine (run `npm run fixtures` after a change)', (file, build) => {
  const recorded = JSON.parse(readFileSync(file, 'utf8'));
  expect(JSON.parse(JSON.stringify(build()))).toEqual(recorded);
});

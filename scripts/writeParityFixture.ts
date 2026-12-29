import { writeFileSync } from 'node:fs';
import { HUNT_FIXTURE_FILE, buildHuntFixture } from './huntFixture';
import { PARITY_FIXTURE_FILE, buildParityFixture } from './parityFixture';

for (const [file, content] of [
  [PARITY_FIXTURE_FILE, buildParityFixture()],
  [HUNT_FIXTURE_FILE, buildHuntFixture()],
] as const) {
  writeFileSync(file, `${JSON.stringify(content)}\n`);
  console.log(`Wrote ${file}`);
}

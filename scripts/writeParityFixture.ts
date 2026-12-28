import { writeFileSync } from 'node:fs';
import { PARITY_FIXTURE_FILE, buildParityFixture } from './parityFixture';

writeFileSync(PARITY_FIXTURE_FILE, `${JSON.stringify(buildParityFixture())}\n`);
console.log(`Wrote ${PARITY_FIXTURE_FILE}`);

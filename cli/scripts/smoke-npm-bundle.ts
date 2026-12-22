import { parseArgs } from 'node:util';

import { NPM_BUNDLE_PATH } from '@/../scripts/npm-bundle.ts';
import { smokeCli } from '@/../scripts/smoke-cli.ts';

const { values } = parseArgs({
  options: {
    'expected-bun': { type: 'string' },
    'scaffold-only': { type: 'boolean' },
  },
});
const expectedBun = values['expected-bun'];
if (expectedBun && Bun.version !== expectedBun) {
  throw new Error(`Expected Bun ${expectedBun}; received ${Bun.version}.`);
}
await smokeCli([process.execPath, NPM_BUNDLE_PATH], {
  scaffoldOnly: values['scaffold-only'],
});
console.log(`Bun ${Bun.version}: npm bundle smoke test passed.`);

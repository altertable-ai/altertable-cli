import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { repositoryRoot, run } from '@/../scripts/process.ts';
import { smokeCli } from '@/../scripts/smoke-cli.ts';

const directory = await mkdtemp(join(tmpdir(), 'altertable-npm-consumer-'));
try {
  const archive = join(directory, 'cli.tgz');
  await run([process.execPath, 'pm', 'pack', '--filename', archive], {
    cwd: join(repositoryRoot, 'cli'),
  });
  await run(['tar', '-xzf', archive, '-C', directory]);
  const manifest = await Bun.file(
    join(directory, 'package/package.json')
  ).json();
  if (
    manifest.name !== '@altertable/cli' ||
    manifest.bin?.altertable !== './dist/cli.js'
  ) {
    throw new Error('Packed CLI name or executable entry is incorrect.');
  }
  await smokeCli([
    process.execPath,
    join(directory, 'package', manifest.bin.altertable),
  ]);
  console.log(`Bun ${Bun.version}: packed CLI smoke test passed.`);
} finally {
  await rm(directory, { recursive: true, force: true });
}

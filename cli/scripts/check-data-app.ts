import { cp, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { run } from '@/../scripts/process.ts';
import { dataAppDirectory } from '@/commands/app/lib/distribution-source.ts';

// Check outside the checkout so formatters inspect the Git-ignored generated source too.
const fixture = await mkdtemp(join(tmpdir(), 'data-app-check-'));
try {
  const starter = join(dataAppDirectory, 'starter');
  await cp(starter, fixture, {
    recursive: true,
    filter: path =>
      !['node_modules', 'dist', '.altertable'].includes(basename(path)) &&
      !basename(path).startsWith('.env'),
  });
  await symlink(join(starter, 'node_modules'), join(fixture, 'node_modules'));
  for (const project of [fixture, join(dataAppDirectory, 'tests')]) {
    const scripts = ['typecheck', 'lint', 'format:check'];
    if (project === fixture) scripts.push('build');
    for (const script of scripts) {
      await run([process.execPath, 'run', script], { cwd: project });
    }
  }
} finally {
  await rm(fixture, { recursive: true, force: true });
}

import { afterEach, beforeEach, expect, test } from 'bun:test';
import { rejects } from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { createAppFiles } from '@/commands/app/lib/distribution.ts';
import { loadDataAppPayload } from '@/commands/app/lib/payload.ts';
import { runCommandWithTestRuntime } from '@/test-utils/cli.ts';
import {
  createLakehouseTestWorkspace,
  type LakehouseTestWorkspace,
} from '@/test-utils/lakehouse.ts';
import { brightfold } from '@/test-utils/world.ts';

let workspace: LakehouseTestWorkspace;
let directory: string;
let out: string;
let previousConfigHome: string | undefined;

beforeEach(async () => {
  workspace = createLakehouseTestWorkspace('app-bundle');
  previousConfigHome = process.env.ALTERTABLE_CONFIG_HOME;
  process.env.ALTERTABLE_CONFIG_HOME = workspace.home;
  directory = workspace.createDirectory('app');
  out = join(workspace.home, 'build/index.tsx');
  const files = createAppFiles(await loadDataAppPayload(), {
    name: 'whiteboard-pulse',
    title: 'Whiteboard pulse',
    scope: {
      organization: brightfold.organization.name,
      environment: 'production',
    },
  });
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(directory, name)), { recursive: true });
    await writeFile(join(directory, name), content);
  }
});
afterEach(() => {
  workspace.cleanup();
  if (previousConfigHome === undefined)
    delete process.env.ALTERTABLE_CONFIG_HOME;
  else process.env.ALTERTABLE_CONFIG_HOME = previousConfigHome;
}, 30_000);

function bundle({ json = false, file = out } = {}) {
  return runCommandWithTestRuntime(
    ['app', 'bundle', '--dir', directory, '--out', file],
    { debug: false, json, agent: false }
  );
}

test('installs, bundles, and replaces only its own output', async () => {
  const first = await bundle();
  expect(first.stdout.join('\n')).toBe(`Bundled Whiteboard pulse to ${out}.`);
  const source = await readFile(out, 'utf8');
  expect(source).toContain('defineDataApp({');

  const second = await bundle({ json: true });
  expect(JSON.parse(second.stdout.join('\n'))).toEqual({
    title: 'Whiteboard pulse',
    directory,
    file: out,
    bytes: Buffer.byteLength(source),
  });
  expect(await readFile(out, 'utf8')).toBe(source);

  const handwritten = join(directory, 'src/main.tsx');
  const original = await readFile(handwritten, 'utf8');
  await rejects(bundle({ file: handwritten }), /already exists/);
  expect(await readFile(handwritten, 'utf8')).toBe(original);
}, 60_000);

test('rejects a second app declaration outside app.ts', async () => {
  await appendFile(
    join(directory, 'src/main.tsx'),
    `\nimport { defineDataApp } from '@altertable/data-app';
defineDataApp({ title: 'Second', scope: { organization: 'x', environment: 'y' }, queries: {} });`
  );
  await rejects(bundle(), /exactly one/);
  expect(existsSync(out)).toBe(false);
}, 60_000);

test('requires a lockfile, so that versions cannot drift', async () => {
  await rm(join(directory, 'bun.lock'));
  await rejects(bundle(), /bun\.lock/);
  expect(existsSync(join(directory, 'node_modules'))).toBe(false);
});

test('uses the lockfile of a workspace only when it lists the app', async () => {
  await rm(join(directory, 'bun.lock'));
  const root = join(directory, '..');
  await writeFile(join(root, 'bun.lock'), '{ "workspaces": { "": {} } }');
  await rejects(bundle(), /needs a bun\.lock/);

  await rm(join(root, 'bun.lock'));
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({ name: 'root', private: true, workspaces: ['app'] })
  );
  const install = Bun.spawnSync([process.execPath, 'install'], { cwd: root });
  expect(install.exitCode).toBe(0);
  await bundle();
  expect(existsSync(out)).toBe(true);
}, 60_000);

import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { readAppManifest } from '@/commands/app/lib/manifest.ts';
import { requirePublishedDataApp } from '@/commands/app/lib/package.ts';
import projectCheckScript from '@/commands/app/lib/project-check.js.txt';
import {
  appDirectory,
  appDirectoryArgs,
  appEnvironment,
  assertAppOutputMode,
  bunExecutable,
  requireAppScripts,
  runAppCommands,
} from '@/commands/app/lib/run.ts';
import { assertAppScope } from '@/commands/app/lib/scope.ts';
import { getLakehouseCredentialPair } from '@/lib/auth.ts';
import { defineCommand } from '@/lib/command.ts';
import { resolveApiBase } from '@/lib/config.ts';
import { ConfigurationError } from '@/lib/errors.ts';
import type { ExecutionContext } from '@/lib/execution-context.ts';
import { requireVerifiedPlanes } from '@/lib/profile-status.ts';

export const appLintCommand = defineCommand({
  metadata: {
    name: 'lint',
    description:
      'Lint a local data app project: format, lint rules, types, contracts, build, and client credential boundary.',
    examples: ['altertable app lint', 'altertable app lint --lakehouse'],
  },
  args: {
    ...appDirectoryArgs,
    lakehouse: {
      type: 'boolean',
      description:
        'Run each operation’s declared checks against the selected lakehouse.',
    },
  },
  async run({ args, execution, runtime, sink }) {
    assertAppOutputMode(runtime.context.json, runtime.context.agent);
    const directory = appDirectory(args.dir);
    requireAppScripts(directory, [
      'format:check',
      'lint',
      'typecheck',
      'build',
    ]);
    const manifest = await readAppManifest(directory);
    if (args.lakehouse) assertAppScope(manifest.scope, execution.profile);
    await requirePublishedDataApp(directory);
    const checksExitCode = await runAppCommands(directory, [
      'install-frozen',
      'format:check',
      'lint',
      'typecheck',
    ]);
    if (checksExitCode !== 0) return { exitCode: checksExitCode };
    await checkAppProject(directory);
    const buildExitCode = await runAppCommands(directory, ['build']);
    if (buildExitCode !== 0) return { exitCode: buildExitCode };
    await checkClientBundle(directory);
    if (args.lakehouse) await checkLakehouse(directory, execution);
    sink.writeHuman(
      `Checked ${manifest.title}: format, lint, types, operation contracts, build, and client credential scan passed${args.lakehouse ? '; lakehouse operation checks passed' : ''}.`
    );
  },
});

async function checkLakehouse(
  directory: string,
  execution: ExecutionContext
): Promise<void> {
  await requireVerifiedPlanes(['lakehouse'], execution);
  const credentials = getLakehouseCredentialPair(execution.profile);
  await checkClientBundle(directory, [credentials.password]);
  await checkAppProject(directory, {
    ALTERTABLE_API_BASE: resolveApiBase(execution.profile),
    ALTERTABLE_LAKEHOUSE_USERNAME: credentials.user,
    ALTERTABLE_LAKEHOUSE_PASSWORD: credentials.password,
  });
}

/** Validate app-owned modules in Bun, outside the compiled CLI's module graph. */
export async function checkAppProject(
  directory: string,
  lakehouseEnvironment?: Record<string, string>
): Promise<void> {
  const child = Bun.spawn(
    [
      bunExecutable(),
      '-e',
      projectCheckScript,
      '--',
      lakehouseEnvironment ? '--lakehouse' : '--contract',
    ],
    {
      cwd: directory,
      env: appEnvironment(lakehouseEnvironment),
      stdin: 'ignore',
      stdout: 'inherit',
      stderr: 'inherit',
    }
  );
  if ((await child.exited) !== 0) {
    throw new ConfigurationError('Data app validation failed.');
  }
}

const CREDENTIAL_REFERENCE =
  /ALTERTABLE_(?:API_BASE|LAKEHOUSE_USERNAME|LAKEHOUSE_PASSWORD|BASIC_AUTH_TOKEN|API_KEY|DATA_PROXY_URL|DATA_PROXY_TOKEN)/;

export async function checkClientBundle(
  directory: string,
  secrets: string[] = []
): Promise<void> {
  const dist = join(directory, 'dist');
  let files: string[];
  try {
    files = await listFiles(dist);
  } catch (cause) {
    throw new ConfigurationError('Build did not create dist/.', { cause });
  }
  if (
    !files.includes('index.html') ||
    !files.some(name => /^index(?:-[\w]+)?\.js$/.test(name))
  ) {
    throw new ConfigurationError(
      'Build needs dist/index.html and a client JavaScript bundle.'
    );
  }
  const serverFiles = ['server.js', 'server.js.map'];
  for (const name of files.filter(file => !serverFiles.includes(file))) {
    const content = await readFile(join(dist, name), 'utf8');
    if (CREDENTIAL_REFERENCE.test(content)) {
      throw new ConfigurationError(
        `Client asset ${name} contains a credential environment reference.`
      );
    }
    if (
      secrets.some(secret => secret.length >= 8 && content.includes(secret))
    ) {
      throw new ConfigurationError(
        `Client asset ${name} contains a lakehouse credential value.`
      );
    }
  }
}

/** Relative paths of every file, with `/` separators on every platform. */
async function listFiles(directory: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries
      .filter(entry => entry.isDirectory())
      .map(({ name }) => listFiles(join(directory, name), `${prefix}${name}/`))
  );
  const files = entries
    .filter(entry => entry.isFile())
    .map(({ name }) => `${prefix}${name}`);
  return [...files, ...nested.flat()];
}

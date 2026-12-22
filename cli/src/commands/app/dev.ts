import { resolve } from 'node:path';

import { startAppDevProxy } from '@/commands/app/lib/dev-proxy.ts';
import { prepareFilePreview } from '@/commands/app/lib/file-dev.ts';
import { readAppManifest } from '@/commands/app/lib/manifest.ts';
import {
  appDirectory,
  appDirectoryArgs,
  assertAppOutputMode,
  requireAppScripts,
  runAppCommands,
} from '@/commands/app/lib/run.ts';
import { assertAppScope } from '@/commands/app/lib/scope.ts';
import { defineCommand } from '@/lib/command.ts';
import { CliError } from '@/lib/errors.ts';

export const appDevCommand = defineCommand({
  metadata: {
    name: 'dev',
    description:
      'Preview a local data app directory, or a single-file data app, with lakehouse access.',
    examples: [
      'altertable app dev',
      'altertable app dev --port 3022',
      'altertable --profile staging app dev --dir ./my-app',
      'altertable app dev --file ./index.tsx',
    ],
  },
  args: {
    ...appDirectoryArgs,
    file: {
      type: 'string',
      description:
        'Path to a single-file React data app (index.tsx) to preview instead of --dir. Queries are declared in the file via defineDataApp.',
      completion: 'file',
    },
    port: {
      type: 'string',
      description:
        'Local dev server port (1–65535; default: app setting, or 25837 for --file).',
    },
  },
  async run({ args, execution, runtime }) {
    assertAppOutputMode(runtime.context.json, runtime.context.agent);
    const file = appFile(args);
    const port = appPort(args.port) ?? (file ? '25837' : undefined);
    const directory = file
      ? await prepareFilePreview(file, execution.profile)
      : await prepareAppDirectory(args.dir, execution.profile);
    if (!file) {
      const exitCode = await runAppCommands(directory, ['install']);
      if (exitCode !== 0) return { exitCode };
    }
    const proxy = startAppDevProxy(execution);
    try {
      const exitCode = await runAppCommands(directory, ['dev'], {
        ...proxy.environment,
        ...(file && { ALTERTABLE_APP_FILE: file }),
        ...(port && { PORT: port }),
      });
      return { exitCode };
    } finally {
      await proxy.stop();
    }
  },
});

function appFile({
  file,
  dir,
}: {
  file?: string;
  dir?: string;
}): string | undefined {
  if (file === undefined) return undefined;
  if (dir !== undefined) throw new CliError('Pass either --dir or --file.');
  if (file === '') throw new CliError('--file requires a file path.');
  return resolve(file);
}

function appPort(port: string | undefined): string | undefined {
  if (port === undefined) return undefined;
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) {
    throw new CliError('--port must be an integer from 1 to 65535.');
  }
  return port;
}

/** Verify the declared scope before granting the app lakehouse access. */
async function prepareAppDirectory(
  dir: string | undefined,
  profile: string
): Promise<string> {
  const directory = appDirectory(dir);
  requireAppScripts(directory, ['dev']);
  const { scope } = await readAppManifest(directory);
  assertAppScope(scope, profile);
  return directory;
}

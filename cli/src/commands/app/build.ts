import { join } from 'node:path';

import {
  appDirectory,
  appDirectoryArgs,
  assertAppOutputMode,
  requireAppScripts,
  runAppCommands,
} from '@/commands/app/lib/run.ts';
import { defineCommand } from '@/lib/command.ts';

export const appBuildCommand = defineCommand({
  metadata: {
    name: 'build',
    description:
      'Typecheck and build a local data app without Altertable credentials.',
    examples: ['altertable app build', 'altertable app build --dir ./my-app'],
  },
  args: appDirectoryArgs,
  async run({ args, runtime, sink }) {
    assertAppOutputMode(runtime.context.json, runtime.context.agent);
    const directory = appDirectory(args.dir);
    requireAppScripts(directory, ['typecheck', 'build']);
    const exitCode = await runAppCommands(directory, [
      'install',
      'typecheck',
      'build',
    ]);
    if (exitCode !== 0) return { exitCode };
    sink.writeHuman(`Built data app in ${join(directory, 'dist')}.`);
  },
});

import { appBuildCommand } from '@/commands/app/build.ts';
import { appBundleCommand } from '@/commands/app/bundle.ts';
import { appCreateCommand } from '@/commands/app/create.ts';
import { appDevCommand } from '@/commands/app/dev.ts';
import { appLintCommand } from '@/commands/app/lint.ts';
import { appPublishCommand } from '@/commands/app/publish.ts';
import { appPullCommand } from '@/commands/app/pull.ts';
import { appUpdateCommand } from '@/commands/app/update.ts';
import { appUpgradeCommand } from '@/commands/app/upgrade.ts';
import { appValidateCommand } from '@/commands/app/validate.ts';
import { defineCommand } from '@/lib/command.ts';

export const appCommand = defineCommand({
  metadata: {
    name: 'app',
    commandGroup: 'platform',
    description:
      'Create, develop, lint, build, bundle, and upgrade local data apps; validate, publish, pull, and update data apps.',
    examples: [
      'altertable app create my-app',
      'altertable app dev',
      'altertable app dev --file index.tsx',
      'altertable app lint',
      'altertable app build',
      'altertable app bundle',
      'altertable app upgrade',
      'altertable app validate --file index.tsx',
      "altertable app publish --title 'Revenue explorer' --file index.tsx",
      'altertable app pull APP-1',
      'altertable app update APP-1 --file index.tsx',
    ],
  },
  subcommands: {
    create: appCreateCommand,
    dev: appDevCommand,
    build: appBuildCommand,
    bundle: appBundleCommand,
    lint: appLintCommand,
    upgrade: appUpgradeCommand,
    validate: appValidateCommand,
    publish: appPublishCommand,
    pull: appPullCommand,
    update: appUpdateCommand,
  },
});

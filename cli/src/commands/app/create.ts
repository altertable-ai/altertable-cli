import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

import { createAppFiles } from '@/commands/app/lib/distribution.ts';
import { loadDataAppPayload } from '@/commands/app/lib/payload.ts';
import { defineCommand } from '@/lib/command.ts';
import { readEnv } from '@/lib/env.ts';
import { CliError, isErrnoError } from '@/lib/errors.ts';
import { configGet } from '@/lib/profile-store.ts';

export const appCreateCommand = defineCommand({
  metadata: {
    name: 'create',
    description:
      'Create a local data app project from the editable standalone example.',
    examples: [
      'altertable app create product-pulse',
      'altertable app create product-pulse --dir ./apps/product-pulse',
      'altertable --profile production app create product-pulse',
    ],
  },
  args: {
    name: {
      type: 'positional',
      description: 'App name in kebab-case',
      required: true,
    },
    dir: {
      type: 'string',
      description: 'Destination directory (default: ./<name>).',
    },
    'without-profile': {
      type: 'boolean',
      description:
        'Create an offline scaffold with organization and environment placeholders.',
    },
  },
  async run({ args, runtime, execution, sink }) {
    const { name } = args;
    if (name.length > 64 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)) {
      throw new CliError(
        'App name must be lowercase kebab-case, start with a letter, and be at most 64 characters.'
      );
    }
    if (args.dir === '') throw new CliError('--dir requires a directory path.');
    const directory = resolve(args.dir ?? name);
    const title = name
      .split('-')
      .map(word => word[0]!.toUpperCase() + word.slice(1))
      .join(' ');

    const withoutProfile = args['without-profile'] === true;
    const explicitProfile =
      runtime.context.profile !== undefined ||
      readEnv('ALTERTABLE_PROFILE') !== undefined;
    if (withoutProfile && explicitProfile) {
      throw new CliError(
        '--without-profile cannot be combined with --profile.'
      );
    }
    const profileName = withoutProfile ? undefined : execution.profile;
    const { organizationSlug, ...scope } =
      profileName === undefined
        ? {
            organization: 'Your organization',
            environment: 'your environment',
          }
        : readProfileScope(profileName);
    const files = createAppFiles(await loadDataAppPayload(), {
      name,
      title,
      scope,
    });
    await writeAppFiles(directory, files);

    const nextSteps = profileName
      ? ['app dev', 'app lint', 'app build'].map(
          command => `altertable --profile ${profileName} ${command}`
        )
      : [
          'Set organization and environment in app.ts.',
          'Select a matching profile, or configure one with `altertable login --org <org> --env <env>`.',
          'altertable app dev',
          'altertable app lint --lakehouse',
          'altertable app build',
        ];
    const result = {
      name,
      directory,
      scope,
      scopeSource: profileName ? 'profile' : 'placeholder',
      ...(profileName ? { profile: profileName, organizationSlug } : {}),
      files: Object.keys(files),
      nextSteps,
    };
    if (sink.json) sink.writeJson(result);
    else if (profileName)
      sink.writeHuman(
        `Created ${title} in ${directory}.\nScope: ${scope.organization} / ${scope.environment} (profile ${profileName}).\nFrom that directory, run \`${nextSteps[0]}\`.`
      );
    else
      sink.writeHuman(
        `Created ${title} in ${directory} with placeholder scope.\nBefore previewing, set the organization and environment in app.ts and select a matching profile (or run \`altertable login --org <org> --env <env>\`).\nYou can run \`altertable app build\` from that directory now.`
      );
  },
});

function readProfileScope(profile: string): {
  organizationSlug?: string;
  organization: string;
  environment: string;
} {
  const organizationSlug = configGet('organization_slug', profile).trim();
  const organizationName = configGet('organization_name', profile).trim();
  const environment = configGet('api_key_env', profile).trim();
  if (!organizationSlug || !environment) {
    throw new CliError(
      `Profile "${profile}" needs an organization and environment before it can seed a data app. Run \`altertable login --org <org> --env <env>\` to connect, or use \`--without-profile\` for an offline scaffold.`
    );
  }
  return {
    organizationSlug,
    organization: organizationName || organizationSlug,
    environment,
  };
}

/** Creates the directory with every file, or leaves nothing behind. */
async function writeAppFiles(
  directory: string,
  files: Record<string, string>
): Promise<void> {
  await mkdir(dirname(directory), { recursive: true });
  try {
    await mkdir(directory);
  } catch (cause) {
    throw isErrnoError(cause, 'EEXIST')
      ? new CliError(`Directory already exists: ${directory}`)
      : new CliError(`Could not create data app directory: ${directory}`, {
          cause,
        });
  }
  try {
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(directory, path)), { recursive: true });
      await writeFile(join(directory, path), content, { flag: 'wx' });
    }
  } catch (cause) {
    await rm(directory, { recursive: true, force: true });
    throw new CliError(`Could not create data app in ${directory}.`, { cause });
  }
}

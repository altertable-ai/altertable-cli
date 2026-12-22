import {
  AUTO_PROFILE_NAME,
  runConfigureWizard,
} from '@/commands/profile/lib/configure-wizard.ts';
import { defineArguments, type ParsedCommandArguments } from '@/lib/command.ts';
import { CliError } from '@/lib/errors.ts';
import { configureProfile } from '@/lib/profile-configure.ts';
import type { OutputSink } from '@/lib/runtime.ts';

/** Credential and endpoint flags owned by `profile configure`. */
export const configureArgs = defineArguments({
  user: { type: 'string', description: 'Lakehouse username (global)' },
  password: { type: 'string', description: 'Lakehouse password (global)' },
  'basic-token': {
    type: 'string',
    description: 'Pre-encoded HTTP Basic token',
  },
  'api-key': {
    type: 'string',
    description: 'Management API key for the --env environment',
  },
  env: {
    type: 'string',
    description: 'Target environment (management API keys are per-environment)',
  },
  'password-stdin': {
    type: 'boolean',
    description: 'Read the lakehouse password from stdin',
  },
  'api-key-stdin': {
    type: 'boolean',
    description: 'Read the management API key from stdin',
  },
  'data-plane-url': {
    type: 'string',
    description:
      'Data-plane base URL; can be set alone or with a credential (default: https://api.altertable.ai)',
  },
  'control-plane-url': {
    type: 'string',
    description:
      'Control-plane server root; the CLI appends /rest/v1 (default: https://app.altertable.ai)',
  },
  'allow-insecure-http': {
    type: 'boolean',
    description: 'Allow http:// URLs other than localhost (not recommended)',
  },
  scope: {
    type: 'enum',
    options: ['management', 'lakehouse'],
    description: 'Limit the interactive wizard to one plane (default: both)',
  },
});

type ConfigureCommandArgs = ParsedCommandArguments<typeof configureArgs>;

/**
 * Apply `profile configure`: non-interactive when credential/endpoint flags are
 * present, otherwise the interactive wizard (optionally scoped to one plane).
 * Verification is not part of configure; use `altertable profile status`.
 */
export async function runProfileConfigure(
  args: ConfigureCommandArgs,
  sink: OutputSink,
  profile?: string
): Promise<void> {
  const allowInsecureHttp = args['allow-insecure-http'];
  const settings = {
    user: args.user,
    password: args.password,
    basicToken: args['basic-token'],
    apiKey: args['api-key'],
    env: args.env,
    passwordStdin: args['password-stdin'],
    apiKeyStdin: args['api-key-stdin'],
    dataPlaneUrl: args['data-plane-url'],
    controlPlaneUrl: args['control-plane-url'],
  };
  if (!Object.values(settings).some(Boolean)) {
    await runConfigureWizard({
      scope: args.scope,
      profile,
      allowInsecureHttp,
      sink,
    });
    return;
  }

  if (args.scope) {
    throw new CliError(
      '--scope only applies to the interactive wizard, not flag-based configure.'
    );
  }
  if (profile === AUTO_PROFILE_NAME) {
    throw new CliError(
      '--profile auto is only supported by interactive configure.'
    );
  }
  await configureProfile({ ...settings, profile, allowInsecureHttp }, sink);
}

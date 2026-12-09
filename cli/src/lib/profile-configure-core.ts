import { unlinkSync, rmSync, existsSync, readFileSync } from 'node:fs';

import { getCliContext } from '@/context.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import {
  configFile,
  configGet,
  configSet,
  credentialsFile,
  kvUnset,
} from '@/lib/config.ts';
import { CliError, ConfigurationError } from '@/lib/errors.ts';
import { pluralizeLabel } from '@/lib/pluralize.ts';
import {
  ensureProfileExists,
  getActiveProfileName,
  listProfileNames,
  profileConfigFile,
  profilesDir,
  resolveWorkingProfile,
  setActiveProfile,
} from '@/lib/profile-store.ts';
import {
  deleteProfile,
  deriveProfileName,
  listProfiles,
} from '@/lib/profile/model.ts';
import {
  getCliRuntime,
  getOutputSink,
  type OutputSink,
} from '@/lib/runtime.ts';
import { secretDelete, secretSet } from '@/lib/secrets.ts';
import { assertAllowedApiBase } from '@/lib/url-policy.ts';
import { writeCliWarning } from '@/lib/warnings.ts';
import { span } from '@/ui/document.ts';
import { renderDisplayText } from '@/ui/terminal/styles.ts';

const ARGV_SECRET_WARNING =
  'Secrets passed on the command line are visible in process listings. Prefer --password-stdin or --api-key-stdin.';

export type ConfigureOptions = {
  user?: string;
  password?: string;
  basicToken?: string;
  apiKey?: string;
  env?: string;
  passwordStdin?: boolean;
  apiKeyStdin?: boolean;
  dataPlaneUrl?: string;
  controlPlaneUrl?: string;
  profile?: string;
  show?: boolean;
  clear?: boolean;
  allowInsecureHttp?: boolean;
  /** Secrets collected via the interactive wizard (not CLI flags). */
  interactive?: boolean;
};

const AUTO_PROFILE_NAME = 'auto';

function markCurrentProfileUpdated(profileName: string): void {
  const timestamp = new Date().toISOString();
  if (!configGet('created_at', profileName)) {
    configSet('created_at', timestamp, profileName);
  }
  configSet('updated_at', timestamp, profileName);
}

function clearProfileEndpoint(
  key: 'api_base' | 'management_api_base',
  profileName: string
): void {
  kvUnset(profileConfigFile(profileName), key);
}

function resolveConfigureProfile(
  options: ConfigureOptions,
  org: string
): string {
  const explicitProfile = options.profile;
  const env = options.env ?? '';

  if (explicitProfile && explicitProfile !== AUTO_PROFILE_NAME) {
    return explicitProfile;
  }
  if (
    explicitProfile === AUTO_PROFILE_NAME &&
    options.interactive &&
    org &&
    env
  ) {
    return deriveProfileName(org, env);
  }
  if (explicitProfile === AUTO_PROFILE_NAME) {
    throw new CliError(
      '--profile auto is only supported by interactive configure.'
    );
  }
  return resolveWorkingProfile(getCliContext().profile);
}

export async function withConfigureProfileContext<T>(
  profileName: string,
  run: (profileName: string) => Promise<T> | T
): Promise<T> {
  ensureProfileExists(profileName);
  return await run(profileName);
}

function configureClearLakehouseCredentials(profileName: string): void {
  secretDelete('lakehouse/password', profileName);
  secretDelete('lakehouse/basic-token', profileName);
  configSet('user', '', profileName);
  configSet('lakehouse_credential_expiry', '', profileName);
}

function configureClearManagementCredentials(profileName: string): void {
  secretDelete('api-key', profileName);
  secretDelete('oauth/access-token', profileName);
  secretDelete('oauth/refresh-token', profileName);
  configSet('api_key_env', '', profileName);
  configSet('oauth_expiry', '', profileName);
}

export async function configureRunSet(
  options: ConfigureOptions,
  sink: OutputSink = getOutputSink(),
  org = ''
): Promise<void> {
  return withConfigureProfileContext(
    resolveConfigureProfile(options, org),
    async profileName => {
      let user = options.user ?? '';
      let password = options.password ?? '';
      let apiKey = options.apiKey ?? '';
      const basicToken = options.basicToken ?? '';
      const env = options.env ?? '';
      const dataPlaneUrl = options.dataPlaneUrl ?? '';
      const controlPlaneUrl = options.controlPlaneUrl ?? '';
      const allowInsecureHttp = options.allowInsecureHttp ?? false;

      const passwordFromArgv =
        Boolean(options.password) &&
        !options.passwordStdin &&
        !options.interactive;
      const apiKeyFromArgv =
        Boolean(options.apiKey) && !options.apiKeyStdin && !options.interactive;
      if (passwordFromArgv || apiKeyFromArgv) {
        writeCliWarning(
          { code: 'secret_in_argv', message: ARGV_SECRET_WARNING },
          sink
        );
      }

      const hasAnyInput =
        user ||
        password ||
        basicToken ||
        apiKey ||
        env ||
        options.passwordStdin ||
        options.apiKeyStdin ||
        dataPlaneUrl ||
        controlPlaneUrl;

      if (!hasAnyInput) {
        throw new CliError(
          'Nothing to configure. Use --user/--password, --basic-token, or --api-key --env <name>.'
        );
      }

      // Bun's asynchronous stdin read can let Windows exit before credentials are saved.
      if (options.passwordStdin) {
        password = readFileSync(0, 'utf8').replace(/\n$/, '');
      }
      if (options.apiKeyStdin) {
        apiKey = readFileSync(0, 'utf8').replace(/\n$/, '');
      }

      const hasLakehouseCredentials = Boolean(user || password);
      const hasLakehouseBasicToken = Boolean(basicToken);
      const hasApiKey = Boolean(apiKey);
      const lakehouseMechanismCount =
        Number(hasLakehouseCredentials) + Number(hasLakehouseBasicToken);
      const hasAnyCredential =
        hasLakehouseCredentials || hasLakehouseBasicToken || hasApiKey;

      if (lakehouseMechanismCount > 1) {
        throw new CliError(
          'Choose a single lakehouse authentication mechanism: --user/--password or --basic-token.'
        );
      }
      if (hasApiKey && (hasLakehouseCredentials || hasLakehouseBasicToken)) {
        throw new CliError(
          'Choose a single authentication mechanism per configure invocation: lakehouse credentials or --api-key.'
        );
      }
      if (controlPlaneUrl && !hasAnyCredential) {
        throw new CliError(
          '--control-plane-url must be set together with a credential.'
        );
      }
      if (env && !hasApiKey) {
        throw new CliError('--env applies only to --api-key.');
      }
      if (!hasAnyCredential && !dataPlaneUrl) {
        throw new CliError(
          'Nothing to configure. Use --user/--password, --basic-token, or --api-key --env <name>.'
        );
      }
      if (hasLakehouseCredentials && (!user || !password)) {
        throw new CliError('--user and --password must be provided together.');
      }
      if (hasApiKey && !env) {
        throw new CliError('--api-key requires --env <name>.');
      }

      if (hasApiKey) {
        configureClearManagementCredentials(profileName);
        secretSet('api-key', apiKey, profileName, { fromArgv: apiKeyFromArgv });
        configSet('api_key_env', env, profileName);
        if (org) {
          configSet('organization_slug', org, profileName);
        }
      }
      if (hasLakehouseBasicToken) {
        configureClearLakehouseCredentials(profileName);
        secretSet('lakehouse/basic-token', basicToken, profileName);
      } else if (hasLakehouseCredentials) {
        configureClearLakehouseCredentials(profileName);
        configSet('user', user, profileName);
        secretSet('lakehouse/password', password, profileName, {
          fromArgv: passwordFromArgv,
        });
      }

      if (dataPlaneUrl) {
        assertAllowedApiBase(dataPlaneUrl, { allowInsecureHttp });
        configSet('api_base', dataPlaneUrl, profileName);
      } else if (hasAnyCredential) {
        clearProfileEndpoint('api_base', profileName);
      }
      if (controlPlaneUrl) {
        assertAllowedApiBase(controlPlaneUrl, { allowInsecureHttp });
        configSet('management_api_base', controlPlaneUrl, profileName);
      } else if (hasAnyCredential) {
        clearProfileEndpoint('management_api_base', profileName);
      }

      markCurrentProfileUpdated(profileName);

      const saved: ConfiguredSetting[] = [
        ...(hasApiKey ? (['management_api_key'] as const) : []),
        ...(hasLakehouseBasicToken ? (['lakehouse_basic_token'] as const) : []),
        ...(hasLakehouseCredentials
          ? (['lakehouse_credentials'] as const)
          : []),
        ...(dataPlaneUrl ? (['data_plane_url'] as const) : []),
        ...(controlPlaneUrl ? (['control_plane_url'] as const) : []),
      ];
      const summary = hasApiKey
        ? `Saved management API key for environment ${env}.`
        : hasLakehouseBasicToken
          ? 'Saved lakehouse Basic token.'
          : hasLakehouseCredentials
            ? `Saved lakehouse credentials for user ${user}.`
            : `Saved data plane URL ${dataPlaneUrl}.`;
      await writeCommandOutput(
        {
          kind: 'normalized',
          data: {
            configured: true,
            profile: profileName,
            saved,
            ...(hasApiKey ? { environment: env } : {}),
            ...(hasLakehouseCredentials ? { user } : {}),
          },
          humanText: renderDisplayText([span(summary, 'subtle')]),
        },
        sink
      );
    }
  );
}

type ConfiguredSetting =
  | 'management_api_key'
  | 'lakehouse_basic_token'
  | 'lakehouse_credentials'
  | 'data_plane_url'
  | 'control_plane_url';

export type ConfigureClearOptions = {
  exceptCurrent?: boolean;
};

async function configureClearExceptCurrent(sink: OutputSink): Promise<void> {
  const keptProfile = resolveWorkingProfile(getCliContext().profile);
  ensureProfileExists(keptProfile);
  if (getActiveProfileName() !== keptProfile) {
    setActiveProfile(keptProfile);
  }

  const removed = listProfileNames().filter(name => name !== keptProfile);
  for (const name of removed) {
    deleteProfile(name);
  }

  getCliRuntime().session = undefined;
  const summary =
    removed.length === 0
      ? `No other profiles to clear; kept "${keptProfile}".`
      : `Cleared ${pluralizeLabel(removed.length, 'profile')}; kept "${keptProfile}".`;
  await writeCommandOutput(
    {
      kind: 'normalized',
      data: {
        cleared: true,
        kept_profile: keptProfile,
        removed_profiles: removed,
      },
      humanText: renderDisplayText([span(summary, 'subtle')]),
    },
    sink
  );
}

export async function configureRunClear(
  sink: OutputSink = getOutputSink(),
  options: ConfigureClearOptions = {}
): Promise<void> {
  if (options.exceptCurrent) {
    await configureClearExceptCurrent(sink);
    return;
  }

  const profiles = existsSync(profilesDir()) ? listProfiles() : [];
  for (const profile of profiles) {
    configureClearLakehouseCredentials(profile.name);
    configureClearManagementCredentials(profile.name);
  }
  for (const filePath of [configFile(), credentialsFile()]) {
    try {
      unlinkSync(filePath);
    } catch (error) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        (error as { code?: unknown }).code !== 'ENOENT'
      ) {
        throw new ConfigurationError(
          `Unable to remove configuration file: ${filePath}`,
          {
            cause: error,
          }
        );
      }
    }
  }
  try {
    rmSync(profilesDir(), { recursive: true, force: true });
  } catch (error) {
    throw new ConfigurationError(
      `Unable to remove profiles directory: ${profilesDir()}`,
      {
        cause: error,
      }
    );
  }
  getCliRuntime().session = undefined;
  await writeCommandOutput(
    {
      kind: 'normalized',
      data: {
        cleared: true,
        removed_profiles: profiles.map(profile => profile.name),
      },
      humanText: renderDisplayText([
        span('Cleared all altertable configuration.', 'subtle'),
      ]),
    },
    sink
  );
}

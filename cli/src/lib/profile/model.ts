import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';

import {
  envLakehouseCredential,
  type LakehouseCredential,
} from '@/lib/auth.ts';
import { readEnv } from '@/lib/env.ts';
import { ConfigurationError, errorMessage } from '@/lib/errors.ts';
import {
  assertProfileExists,
  assertSafeProfileName,
  configSet,
  DEFAULT_PROFILE_NAME,
  ensureProfileExists,
  ensureProfilesLayout,
  FROM_ENV_PSEUDOPROFILE_NAME,
  getActiveProfileName,
  isFromEnvProfile,
  listProfileNames,
  profileConfigFile,
  profileDir,
  profileExists,
  readProfileConfig,
  setActiveProfile,
  type ProfileConfig,
  type ProfileConfigKey,
} from '@/lib/profile-store.ts';
import {
  SECRET_KEYS,
  secretExists,
  secretStore,
  type SecretStore,
} from '@/lib/secrets.ts';

export type ProfileConfiguration = {
  name: string;
  active: boolean;
  config_file: string;
  organization: {
    slug?: string;
    name?: string;
  };
  principal: {
    type?: string;
    name?: string;
    email?: string;
    slug?: string;
  };
  environment?: string;
  endpoints: {
    data_plane?: string;
    control_plane?: string;
  };
  timestamps: {
    created_at?: string;
    updated_at?: string;
    last_verified_at?: string;
    oauth_expires_at?: string;
    lakehouse_expires_at?: string;
  };
};

/** Reads a profile's settings without its credentials and without writing to disk. */
export function readProfileConfiguration(name: string): ProfileConfiguration {
  if (isFromEnvProfile(name)) {
    return {
      name: FROM_ENV_PSEUDOPROFILE_NAME,
      active: true,
      config_file: 'environment variables',
      organization: {},
      principal: {},
      environment: readEnv('ALTERTABLE_ENV'),
      endpoints: {
        data_plane: readEnv('ALTERTABLE_API_BASE'),
        control_plane: readEnv('ALTERTABLE_MANAGEMENT_API_BASE'),
      },
      timestamps: {},
    };
  }

  if (name !== DEFAULT_PROFILE_NAME) assertProfileExists(name);
  const config = readProfileConfig(name);
  return {
    name,
    active: getActiveProfileName() === name,
    config_file: profileConfigFile(name),
    organization: {
      slug: config.organization_slug,
      name: config.organization_name,
    },
    principal: {
      type: config.principal_type,
      name: config.principal_name,
      email: config.principal_email,
      slug: config.principal_slug,
    },
    environment: config.api_key_env,
    endpoints: {
      data_plane: config.api_base,
      control_plane: config.management_api_base,
    },
    timestamps: {
      created_at: config.created_at,
      updated_at: config.updated_at,
      last_verified_at: config.last_verified_at,
      oauth_expires_at: expiryTimestamp(config.oauth_expiry),
      lakehouse_expires_at: expiryTimestamp(config.lakehouse_credential_expiry),
    },
  };
}

function expiryTimestamp(raw: string | undefined): string | undefined {
  if (!raw || !/^-?\d+$/.test(raw)) return undefined;
  const date = new Date(Number(raw));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export type ProfileInspect = ProfileConfiguration & {
  auth: ProfileAuth;
  status: ProfileStatus;
};

type ProfileStatus = 'configured' | 'partial' | 'empty';

export function inspectProfile(name: string): ProfileInspect {
  const auth = detectConfiguredProfileAuth(name);
  return {
    ...readProfileConfiguration(name),
    auth,
    status: profileStatus(
      auth,
      isFromEnvProfile(name) ? {} : readProfileConfig(name)
    ),
  };
}

function profileStatus(
  auth: ProfileAuth,
  config: ProfileConfig
): ProfileStatus {
  if (hasAnyAuth(auth)) return 'configured';
  return Object.keys(config).length > 0 ? 'partial' : 'empty';
}

export type ProfileAuth = {
  management: 'oauth' | 'api_key' | 'none';
  lakehouse: LakehouseCredential['kind'] | 'none';
};

/** Which credential each plane would use. */
export function detectConfiguredProfileAuth(name: string): ProfileAuth {
  if (isFromEnvProfile(name)) {
    return {
      management: readEnv('ALTERTABLE_API_KEY') ? 'api_key' : 'none',
      lakehouse: envLakehouseCredential()?.kind ?? 'none',
    };
  }
  return {
    management: secretExists('oauth/access-token', name)
      ? 'oauth'
      : secretExists('api-key', name)
        ? 'api_key'
        : 'none',
    lakehouse: secretExists('lakehouse/basic-token', name)
      ? 'basic_token'
      : secretExists('lakehouse/password', name)
        ? 'username_password'
        : 'none',
  };
}

export function profileHasAnyAuthConfigured(name: string): boolean {
  return hasAnyAuth(detectConfiguredProfileAuth(name));
}

function hasAnyAuth(auth: ProfileAuth): boolean {
  return auth.management !== 'none' || auth.lakehouse !== 'none';
}

export type ProfileSummary = {
  name: string;
  active: boolean;
  organization?: string;
  management_env?: string;
  principal?: string;
  management_auth: string;
  lakehouse_auth: string;
  oauth_expires_at?: string;
  status: ProfileStatus;
  data_plane?: string;
  control_plane?: string;
};

const MANAGEMENT_AUTH_LABELS = {
  oauth: 'oauth',
  api_key: 'api-key',
  none: 'none',
} as const satisfies Record<ProfileAuth['management'], string>;

const LAKEHOUSE_AUTH_LABELS = {
  basic_token: 'basic',
  username_password: 'user/pass',
  none: 'none',
} as const satisfies Record<ProfileAuth['lakehouse'], string>;

export function listProfiles(): ProfileSummary[] {
  const names = listProfileNames();
  const active = getActiveProfileName();
  return names.map(name => {
    const config = readProfileConfig(name);
    const auth = detectConfiguredProfileAuth(name);
    return {
      name,
      active: name === active,
      organization: config.organization_slug,
      management_env: config.api_key_env,
      principal:
        config.principal_email ??
        config.principal_slug ??
        config.principal_name,
      management_auth: MANAGEMENT_AUTH_LABELS[auth.management],
      lakehouse_auth: LAKEHOUSE_AUTH_LABELS[auth.lakehouse],
      oauth_expires_at: expiryTimestamp(config.oauth_expiry),
      status: profileStatus(auth, config),
      data_plane: config.api_base,
      control_plane: config.management_api_base,
    };
  });
}

/**
 * Names a profile `<organization>_<environment>[_<service account>]`. Each part
 * comes from the server or a prompt, so it is reduced to safe characters.
 */
export function deriveProfileName(
  organization: string,
  environment: string,
  serviceAccount?: string
): string {
  const parts = [organization, environment, serviceAccount]
    .filter(part => part !== undefined)
    .map(part =>
      part
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/[._-]{2,}/g, '-')
        .replace(/^[._-]+|[._-]+$/g, '')
    );
  if (parts.includes('')) {
    throw new ConfigurationError(
      serviceAccount === undefined
        ? 'Profile auto-naming requires non-empty organization and environment values.'
        : 'Profile auto-naming requires non-empty organization, environment, and service account values.'
    );
  }
  return parts.join('_');
}

export function createEmptyProfile(name: string): void {
  assertSafeProfileName(name);
  ensureProfilesLayout();
  if (profileExists(name)) {
    throw new ConfigurationError(`Profile already exists: ${name}`);
  }
  ensureProfileExists(name);
  touchProfile(name);
}

/** Saves the given settings; undefined values leave the stored ones alone. */
export function updateProfile(name: string, update: ProfileConfig): void {
  ensureProfilesLayout();
  assertProfileExists(name);
  for (const [key, value] of Object.entries(update)) {
    if (value !== undefined) configSet(key as ProfileConfigKey, value, name);
  }
  touchProfile(name);
}

export function touchProfile(name: string): void {
  const now = new Date().toISOString();
  if (!readProfileConfig(name).created_at) configSet('created_at', now, name);
  configSet('updated_at', now, name);
}

type ProfileMutationOperations = {
  renameDirectory(source: string, target: string): void;
  removeDirectory(name: string): void;
  setActive(name: string): void;
};

const PROFILE_MUTATION_OPERATIONS: ProfileMutationOperations = {
  renameDirectory(source, target) {
    renameSync(profileDir(source), profileDir(target));
  },
  removeDirectory(name) {
    rmSync(profileDir(name), { recursive: true, force: true });
  },
  setActive: setActiveProfile,
};

export function renameProfile(
  source: string,
  target: string,
  secrets: SecretStore = secretStore,
  operations: ProfileMutationOperations = PROFILE_MUTATION_OPERATIONS
): void {
  assertSafeProfileName(target);
  ensureProfilesLayout();
  assertProfileExists(source);
  if (source === target) return;
  if (profileExists(target)) {
    throw new ConfigurationError(`Profile already exists: ${target}`);
  }

  const wasActive = getActiveProfileName() === source;
  secrets.migrateProfileSecrets(source);
  operations.renameDirectory(source, target);
  if (!wasActive) return;
  try {
    operations.setActive(target);
  } catch (error) {
    rollBack(error, {
      operation: `Renaming profile "${source}" to "${target}"`,
      advice: 'Inspect both profiles before retrying.',
      steps: [
        [
          'restore profile directory',
          () => operations.renameDirectory(target, source),
        ],
        ['restore active profile', () => operations.setActive(source)],
      ],
    });
  }
}

export function deleteProfile(
  name: string,
  secrets: SecretStore = secretStore,
  operations: ProfileMutationOperations = PROFILE_MUTATION_OPERATIONS
): void {
  ensureProfilesLayout();
  assertProfileExists(name);
  if (name === getActiveProfileName()) {
    throw new ConfigurationError(
      `Cannot delete the active profile "${name}". Switch with: altertable profile switch <name>`
    );
  }

  // Also gives the profile a stable ID, so its config file exists from here on.
  secrets.migrateProfileSecrets(name);
  const savedSecrets = SECRET_KEYS.map(
    key => [key, secrets.secretGet(key, name)] as const
  ).filter(([, value]) => value !== '');
  const savedConfig = readFileSync(profileConfigFile(name));
  const quarantinedName = `.deleting-${randomBytes(8).toString('hex')}`;
  operations.renameDirectory(name, quarantinedName);
  try {
    for (const key of SECRET_KEYS) secrets.secretDelete(key, quarantinedName);
    operations.removeDirectory(quarantinedName);
  } catch (error) {
    rollBack(error, {
      operation: `Deleting profile "${name}"`,
      advice: 'Inspect the profile before retrying.',
      steps: [
        [
          'restore profile directory',
          () => {
            // The deletion may have got far enough to remove the directory.
            if (existsSync(profileDir(quarantinedName))) {
              operations.renameDirectory(quarantinedName, name);
            }
          },
        ],
        [
          'restore profile configuration',
          () => {
            mkdirSync(profileDir(name), { recursive: true });
            writeFileSync(profileConfigFile(name), savedConfig, {
              mode: 0o600,
            });
          },
        ],
        ...savedSecrets.map(([key, value]): RollbackStep => [
          `restore secret ${key}`,
          () => secrets.secretSet(key, value, name),
        ]),
      ],
    });
  }
}

type RollbackStep = [name: string, run: () => void];

/** Runs every step, then rethrows the failure with any step that also failed. */
function rollBack(
  originalError: unknown,
  rollback: { operation: string; advice: string; steps: RollbackStep[] }
): never {
  const failures = rollback.steps.flatMap(([name, run]) => {
    try {
      run();
      return [];
    } catch (error) {
      return [`Rollback failure (${name}): ${errorMessage(error)}`];
    }
  });
  if (failures.length === 0) throw originalError;
  throw new ConfigurationError(
    `${rollback.operation} failed and automatic rollback was incomplete. ${rollback.advice}`,
    {
      cause: originalError,
      details: [
        `Original failure: ${errorMessage(originalError)}`,
        ...failures,
      ].join('\n'),
    }
  );
}

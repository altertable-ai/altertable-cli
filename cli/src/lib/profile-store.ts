import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import {
  configDir,
  configFile,
  kvGet,
  kvInitialize,
  kvRead,
  kvSet,
  kvUnset,
} from '@/lib/config-files.ts';
import { configuredEnvConfig, describeEnvConfig, readEnv } from '@/lib/env.ts';
import { ConfigurationError } from '@/lib/errors.ts';

export const DEFAULT_PROFILE_NAME = 'default';
const PROFILE_ID_KEY = 'profile_id';
const PROFILE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Reserved pseudo-profile: the identity in effect when credentials come from
// environment variables rather than a stored profile. Never a real directory.
export const FROM_ENV_PSEUDOPROFILE_NAME = '_from_env';

export function isFromEnvProfile(name: string): boolean {
  return name === FROM_ENV_PSEUDOPROFILE_NAME;
}

// True when the CLI is configured through environment variables. Any
// profile-configuring var (credentials, endpoints, or environment) isolates the
// active identity to the synthetic `_from_env` profile so no stored profile
// value leaks in. Operational vars (ALTERTABLE_PROFILE, ALTERTABLE_CONFIG_HOME,
// secret backend, OAuth, mock/log) are deliberately excluded.
export function envConfigMode(): boolean {
  return configuredEnvConfig().length > 0;
}

/**
 * Guard for commands that mutate stored-profile state (login, switching,
 * create/delete/rename, configure). While environment variables configure the
 * CLI there is no stored profile to act on, and they would override any change.
 */
export function assertNoEnvConfigMode(): void {
  if (!envConfigMode()) return;
  throw new ConfigurationError(
    [
      "Profile management commands aren't available when configuring through environment variables.",
      '',
      describeEnvConfig(),
    ].join('\n')
  );
}

const PROFILE_CONFIG_KEYS = [
  'user',
  'api_key_env',
  'api_base',
  'management_api_base',
  'organization_slug',
  'organization_name',
  'principal_type',
  'principal_name',
  'principal_email',
  'principal_slug',
  'created_at',
  'updated_at',
  'last_verified_at',
  'oauth_expiry',
  'lakehouse_credential_expiry',
] as const;

export type ProfileConfigKey = (typeof PROFILE_CONFIG_KEYS)[number];

const SAFE_PROFILE_NAME_PATTERN = /^[a-zA-Z0-9._-]+$/;

export function profilesDir(): string {
  return join(configDir(), 'profiles');
}

export function assertSafeProfileName(name: string): void {
  if (name.length === 0) {
    throw new ConfigurationError('Profile name cannot be empty.');
  }
  if (name === '.' || name === '..') {
    throw new ConfigurationError(`Invalid profile name: ${name}`);
  }
  if (!SAFE_PROFILE_NAME_PATTERN.test(name)) {
    throw new ConfigurationError(
      `Invalid profile name: ${name}. Use only letters, digits, dots, underscores, and hyphens.`
    );
  }
  if (isFromEnvProfile(name)) {
    throw new ConfigurationError(`Profile name is reserved: ${name}`);
  }
}

export function profileDir(name: string): string {
  assertSafeProfileName(name);
  return join(profilesDir(), name);
}

export function profileConfigFile(name: string): string {
  return join(profileDir(name), 'config');
}

export function profileExists(name: string): boolean {
  // The env pseudo-profile has no directory; never a real stored profile.
  if (isFromEnvProfile(name)) {
    return false;
  }
  return existsSync(profileDir(name));
}

export function assertProfileExists(name: string): void {
  assertSafeProfileName(name);
  if (!profileExists(name)) {
    throw new ConfigurationError(`Profile not found: ${name}`);
  }
}

export function getProfileId(name: string): string | undefined {
  if (!profileExists(name)) return undefined;
  const id = kvGet(profileConfigFile(name), PROFILE_ID_KEY);
  return PROFILE_ID_PATTERN.test(id) ? id : undefined;
}

export function ensureProfileId(name: string): string {
  mkdirSync(profileDir(name), { recursive: true });
  const existingId = getProfileId(name);
  if (existingId) return existingId;
  // Secrets are stored under the ID, so parallel first runs must agree on one.
  return kvInitialize(
    profileConfigFile(name),
    PROFILE_ID_KEY,
    randomUUID(),
    stored => PROFILE_ID_PATTERN.test(stored)
  );
}

export function ensureProfilesLayout(): void {
  if (!existsSync(profilesDir())) {
    ensureProfileId(DEFAULT_PROFILE_NAME);
  }
  if (kvGet(configFile(), 'active_profile').length === 0) {
    kvSet(configFile(), 'active_profile', DEFAULT_PROFILE_NAME);
  }
}

export function getActiveProfileName(): string {
  if (envConfigMode()) return FROM_ENV_PSEUDOPROFILE_NAME;
  const active = kvGet(configFile(), 'active_profile');
  return active && profileExists(active) ? active : DEFAULT_PROFILE_NAME;
}

export function setActiveProfile(name: string): void {
  ensureProfilesLayout();
  assertProfileExists(name);
  kvSet(configFile(), 'active_profile', name);
}

/** The profile commands act on. Creates the profile layout on first use. */
export function resolveWorkingProfile(override?: string): string {
  const selected = selectedProfile(override);
  if (selected === FROM_ENV_PSEUDOPROFILE_NAME) return selected;

  ensureProfilesLayout();
  if (selected === undefined) return getActiveProfileName();
  assertProfileExists(selected);
  return selected;
}

/** The same profile for diagnostics, which must not write to disk. */
export function resolveProfileReference(override?: string): string {
  const selected = selectedProfile(override);
  if (selected === FROM_ENV_PSEUDOPROFILE_NAME) return selected;
  if (selected !== undefined) {
    // The default profile is only created by the first command that writes.
    if (selected !== DEFAULT_PROFILE_NAME) assertProfileExists(selected);
    return selected;
  }

  const active = kvGet(configFile(), 'active_profile');
  if (active.length > 0) {
    assertSafeProfileName(active);
    return active;
  }
  return DEFAULT_PROFILE_NAME;
}

/** The profile named by --profile, ALTERTABLE_PROFILE, or environment configuration. */
function selectedProfile(override: string | undefined): string | undefined {
  const explicit = override ?? readEnv('ALTERTABLE_PROFILE') ?? '';
  if (envConfigMode()) {
    // Env configuration isolates the active identity; an explicit selection
    // alongside it is a contradiction, so refuse it rather than pick a side.
    if (explicit) throw profileSelectionInEnvModeError(explicit, override);
    return FROM_ENV_PSEUDOPROFILE_NAME;
  }
  if (!explicit) return undefined;
  assertSafeProfileName(explicit);
  return explicit;
}

function profileSelectionInEnvModeError(
  explicit: string,
  override: string | undefined
): ConfigurationError {
  const selector = override ? '--profile' : 'ALTERTABLE_PROFILE';
  return new ConfigurationError(
    [
      `Cannot select profile "${explicit}" through ${selector}: environment configuration is active, so stored profiles are ignored.`,
      '',
      describeEnvConfig(),
      '',
      'Unset these variables to use stored profiles, or drop the profile selection.',
    ].join('\n')
  );
}

export function listProfileNames(): string[] {
  ensureProfilesLayout();
  return readdirSync(profilesDir(), { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();
}

export function ensureProfileExists(name: string): void {
  // The env pseudo-profile is never materialized on disk.
  if (isFromEnvProfile(name)) return;
  ensureProfilesLayout();
  ensureProfileId(name);
}

export function configGet(key: ProfileConfigKey, profileName: string): string {
  // Env config never reads stored values — the whole point of the isolation.
  if (isFromEnvProfile(profileName)) {
    return '';
  }
  return kvGet(profileConfigFile(profileName), key);
}

/** Saves a value; an empty one removes the key. */
export function configSet(
  key: ProfileConfigKey,
  value: string,
  profileName: string
): void {
  // The env pseudo-profile has no directory. Profile-mutating commands are
  // refused in env mode; the only writes that reach here are internal caches
  // (e.g. lakehouse credential expiry), which are simply ephemeral — drop them.
  if (isFromEnvProfile(profileName)) {
    return;
  }
  const filePath = profileConfigFile(profileName);
  if (value) kvSet(filePath, key, value);
  else kvUnset(filePath, key);
}

export type ProfileConfig = Partial<Record<ProfileConfigKey, string>>;

export function readProfileConfig(name: string): ProfileConfig {
  const stored = kvRead(profileConfigFile(name));
  return Object.fromEntries(
    PROFILE_CONFIG_KEYS.flatMap(key => {
      const value = stored.get(key);
      return value ? [[key, value]] : [];
    })
  );
}

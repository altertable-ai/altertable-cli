import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';

import {
  configDir,
  credentialsFile,
  kvGet,
  kvSet,
  kvUnset,
} from '@/lib/config-files.ts';
import { readEnv } from '@/lib/env.ts';
import { CliError } from '@/lib/errors.ts';
import {
  assertSafeProfileName,
  ensureProfileId,
  getProfileId,
  isFromEnvProfile,
} from '@/lib/profile-store.ts';
import { writeCliWarning } from '@/lib/warnings.ts';
import {
  createWindowsCredentialStore,
  fileCredentialRevision,
} from '@/lib/windows-credentials.ts';

export const SECRET_KEYS = [
  'api-key',
  'lakehouse/password',
  'lakehouse/basic-token',
  'oauth/access-token',
  'oauth/refresh-token',
] as const;

export type SecretKey = (typeof SECRET_KEYS)[number];

export type SecretSetOptions = {
  fromArgv?: boolean;
};

export type SecretStore = {
  secretSet: (
    key: SecretKey,
    value: string,
    profileName: string,
    options?: SecretSetOptions
  ) => void;
  secretGet: (key: SecretKey, profileName: string) => string;
  secretExists: (key: SecretKey, profileName: string) => boolean;
  secretDelete: (key: SecretKey, profileName: string) => void;
  /** Moves secrets stored under the profile's name to its stable ID. */
  migrateProfileSecrets: (profileName: string) => void;
  secretStoreDisplay: () => string;
};

/** The store for this machine. Tests build their own with `createSecretStore`. */
export const secretStore = createSecretStore();

export const {
  secretSet,
  secretGet,
  secretExists,
  secretDelete,
  secretStoreDisplay,
} = secretStore;

type SecretProcess = {
  platform: NodeJS.Platform;
  /** Finds an executable without starting it. */
  which(command: string): string | null;
  spawnSync(
    command: string,
    args: string[],
    options: SpawnSyncOptions
  ): SecretProcessResult;
};

type SecretProcessResult = {
  status: number | null;
  stdout: string | Buffer;
  stderr?: string | Buffer;
  error?: Error;
};

/** A credential vault provided by the operating system. */
type NativeVault = {
  name: string;
  get(account: string): string | null;
  exists(account: string): boolean;
  set(account: string, value: string): void;
  delete(account: string): void;
};

/**
 * Secrets live in the system vault when there is one. The credentials file
 * holds them otherwise, and still holds values written before the vault was
 * available, so reads fall back to it.
 */
export function createSecretStore(
  secretProcess: SecretProcess = {
    platform: process.platform,
    which: Bun.which,
    spawnSync,
  }
): SecretStore {
  const { platform } = secretProcess;
  let fileBackendWarned = false;
  let keychainAvailable: boolean | undefined;

  const macosKeychain = reuseRecentReads(createMacosKeychain(secretProcess));
  const windowsVault: NativeVault = {
    name: 'Windows Credential Manager',
    ...createWindowsCredentialStore(
      secretProcess.spawnSync.bind(secretProcess),
      fileCredentialRevision(() =>
        join(configDir(), 'credential-manager.revision')
      )
    ),
  };

  function hasKeychain(): boolean {
    keychainAvailable ??=
      platform === 'darwin' && secretProcess.which('security') !== null;
    return keychainAvailable;
  }

  function nativeVault(): NativeVault | undefined {
    const override = readEnv('ALTERTABLE_SECRET_BACKEND');
    if (override === 'file') return undefined;
    if (override === 'windows' && platform !== 'win32') {
      throw new CliError(
        'ALTERTABLE_SECRET_BACKEND=windows requires Windows Credential Manager.'
      );
    }
    if (override === 'keychain' && !hasKeychain()) {
      throw new CliError(
        'ALTERTABLE_SECRET_BACKEND=keychain but the macOS keychain is unavailable.'
      );
    }
    if (platform === 'win32') return windowsVault;
    return hasKeychain() ? macosKeychain : undefined;
  }

  function readFromFile(account: string): string {
    requireSafeCredentialsFile(platform);
    return kvGet(credentialsFile(), account);
  }

  function readStored(account: string): string {
    const vault = nativeVault();
    const value = vault?.get(account);
    if (value) return value;

    const fileValue = readFromFile(account);
    if (vault === windowsVault && fileValue !== '') {
      writeStored(account, fileValue, vault);
    }
    return fileValue;
  }

  function existsStored(account: string): boolean {
    return nativeVault()?.exists(account) || readFromFile(account) !== '';
  }

  function writeStored(
    account: string,
    value: string,
    vault: NativeVault | undefined
  ): void {
    if (vault) {
      vault.set(account, value);
      kvUnset(credentialsFile(), account);
    } else {
      kvSet(credentialsFile(), account, value);
    }
  }

  function deleteStored(account: string): void {
    nativeVault()?.delete(account);
    kvUnset(credentialsFile(), account);
  }

  function warnFileBackendOnce(): void {
    if (fileBackendWarned) return;
    fileBackendWarned = true;
    const protection =
      platform === 'win32' ? 'Windows ACLs are not validated' : 'chmod 600';
    writeCliWarning({
      code: 'plaintext_secret_storage',
      message: `Storing secrets in plaintext at ${credentialsFile()} (${protection}). Prefer environment variables in CI.`,
    });
  }

  return {
    secretSet(key, value, profileName, options) {
      // Env config isolates to `_from_env`, which has no store. Profile-mutating
      // commands are refused in env mode; in-process caches are deliberately dropped.
      if (isFromEnvProfile(profileName)) return;

      const account = secretAccount(key, ensureProfileId(profileName));
      const vault = nativeVault();
      // `security` takes the value as a process argument, so a secret that
      // already leaked through argv must not be exposed there a second time.
      const useFile = vault === macosKeychain && options?.fromArgv;
      writeStored(account, value, useFile ? undefined : vault);
      if (!vault) warnFileBackendOnce();
    },

    secretGet(key, profileName) {
      if (isFromEnvProfile(profileName)) return '';
      for (const account of candidateAccounts(key, profileName)) {
        const value = readStored(account);
        if (value !== '') return value;
      }
      return '';
    },

    secretExists(key, profileName) {
      if (isFromEnvProfile(profileName)) return false;
      return candidateAccounts(key, profileName).some(existsStored);
    },

    secretDelete(key, profileName) {
      if (isFromEnvProfile(profileName)) return;
      candidateAccounts(key, profileName).forEach(deleteStored);
    },

    migrateProfileSecrets(profileName) {
      const profileId = ensureProfileId(profileName);
      const legacySecrets = SECRET_KEYS.flatMap(key => {
        const legacyAccount = secretAccount(key, profileName);
        const value = readStored(legacyAccount);
        return value === ''
          ? []
          : [{ legacyAccount, account: secretAccount(key, profileId), value }];
      });
      // Copy every secret before deleting any, so a failure loses nothing.
      for (const { account, value } of legacySecrets) {
        if (!existsStored(account)) {
          writeStored(account, value, nativeVault());
        }
      }
      for (const { legacyAccount } of legacySecrets) {
        deleteStored(legacyAccount);
      }
    },

    secretStoreDisplay() {
      return nativeVault()?.name ?? credentialsFile();
    },
  };
}

function secretAccount(key: SecretKey, profile: string): string {
  return `profile/${profile}/${key}`;
}

/** The account under the profile's stable ID, then the one from before IDs existed. */
function candidateAccounts(key: SecretKey, profileName: string): string[] {
  assertSafeProfileName(profileName);
  const profileId = getProfileId(profileName);
  const legacyAccount = secretAccount(key, profileName);
  return profileId
    ? [secretAccount(key, profileId), legacyAccount]
    : [legacyAccount];
}

function requireSafeCredentialsFile(platform: NodeJS.Platform): void {
  // Windows mode bits do not describe the file's ACL permissions.
  if (platform === 'win32') return;
  const filePath = credentialsFile();
  const mode =
    (statSync(filePath, { throwIfNoEntry: false })?.mode ?? 0) & 0o777;
  if (mode & 0o077) {
    throw new CliError(
      `Refusing to read ${filePath}: permissions ${mode.toString(8)} are too open (group/other access). Run: chmod 600 ${filePath}`
    );
  }
}

const READ_REUSE_MS = 1_000;

/**
 * Every keychain read starts a process and blocks the event loop, and auth is
 * resolved per request, so a burst of requests shares one read. The window is
 * short because other processes can change the keychain unannounced.
 */
function reuseRecentReads(vault: NativeVault): NativeVault {
  const reads = new Map<string, { value: string | null; readAt: number }>();

  function recentRead(account: string) {
    const read = reads.get(account);
    return read && performance.now() - read.readAt < READ_REUSE_MS
      ? read
      : undefined;
  }

  return {
    name: vault.name,
    get(account) {
      const recent = recentRead(account);
      if (recent) return recent.value;
      const value = vault.get(account);
      reads.set(account, { value, readAt: performance.now() });
      return value;
    },
    exists(account) {
      const recent = recentRead(account);
      return recent ? recent.value !== null : vault.exists(account);
    },
    set(account, value) {
      reads.delete(account);
      vault.set(account, value);
    },
    delete(account) {
      reads.delete(account);
      vault.delete(account);
    },
  };
}

// `security` returns errSecItemNotFound (-25300) modulo 256 as its process status.
const KEYCHAIN_ITEM_NOT_FOUND_STATUS = 44;

function createMacosKeychain(secretProcess: SecretProcess): NativeVault {
  /** Runs `security`; returns undefined when the item does not exist. */
  function run(
    action: string,
    account: string,
    failure: string,
    extraArgs: string[] = []
  ): string | undefined {
    const result = secretProcess.spawnSync(
      'security',
      [action, '-s', 'altertable', '-a', account, ...extraArgs],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
    if (
      result.status === KEYCHAIN_ITEM_NOT_FOUND_STATUS &&
      action !== 'add-generic-password'
    ) {
      return undefined;
    }
    if (result.status !== 0) throw new CliError(`${failure} (${account}).`);
    return String(result.stdout);
  }

  return {
    name: 'MacOS keychain',
    get: account =>
      run(
        'find-generic-password',
        account,
        'Failed to read secret from macOS keychain',
        ['-w']
      )?.trim() ?? null,
    exists: account =>
      run(
        'find-generic-password',
        account,
        'Failed to inspect secret in macOS keychain'
      ) !== undefined,
    set(account, value) {
      const failure = 'Failed to store secret in macOS keychain';
      run('add-generic-password', account, failure, ['-U', '-w', value]);
    },
    delete(account) {
      run(
        'delete-generic-password',
        account,
        'Failed to delete secret from macOS keychain'
      );
    },
  };
}

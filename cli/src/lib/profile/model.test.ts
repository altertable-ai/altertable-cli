import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { credentialsFile, kvGet, kvSet } from '@/lib/config.ts';
import { ConfigurationError } from '@/lib/errors.ts';
import { configureRunSet } from '@/lib/profile-configure-core.ts';
import {
  getActiveProfileName,
  getProfileId,
  ensureProfilesLayout,
  profileConfigFile,
  profileDir,
  profileExists,
  setActiveProfile,
} from '@/lib/profile-store.ts';
import {
  createEmptyProfile,
  deleteProfile,
  deriveProfileName,
  deriveServiceAccountProfileName,
  inspectProfile,
  listProfiles,
  renameProfile,
  updateProfile,
} from '@/lib/profile/model.ts';
import { setCliContext } from '@/lib/runtime.ts';
import { secretGet } from '@/lib/secrets.ts';
import { createFakeKeychain } from '@/test-utils/keychain.ts';

let testHome = '';

beforeEach(() => {
  testHome = mkdtempSync(join(tmpdir(), 'altertable-profile-model-test-'));
  process.env.ALTERTABLE_CONFIG_HOME = testHome;
  process.env.ALTERTABLE_SECRET_BACKEND = 'file';
  setCliContext({ debug: false, json: false, agent: false });
});

afterEach(() => {
  rmSync(testHome, { recursive: true, force: true });
  delete process.env.ALTERTABLE_CONFIG_HOME;
  delete process.env.ALTERTABLE_SECRET_BACKEND;
});

describe('profile model', () => {
  test('derives safe profile names from organization and environment', () => {
    expect(deriveProfileName('Brightfold Inc.', 'Production')).toBe(
      'brightfold-inc_production'
    );
    expect(deriveProfileName('brightfold', 'prod/eu')).toBe(
      'brightfold_prod-eu'
    );
  });

  test('derives service account profile names from org, environment, and slug', () => {
    expect(
      deriveServiceAccountProfileName('Altertable', 'production', 'my-service')
    ).toBe('altertable_production_my-service');
  });

  test('rejects service account profile names with an unusable part', () => {
    expect(() =>
      deriveServiceAccountProfileName('altertable', 'production', '')
    ).toThrow(ConfigurationError);
    expect(() =>
      deriveServiceAccountProfileName('altertable', 'production', '---')
    ).toThrow(ConfigurationError);
    expect(() =>
      deriveServiceAccountProfileName('', 'production', 'my-service')
    ).toThrow(ConfigurationError);
  });

  test('normalizes a server-supplied slug instead of letting it escape the profiles directory', () => {
    expect(
      deriveServiceAccountProfileName('altertable', 'production', '../../etc')
    ).toBe('altertable_production_etc');
  });

  test('creates and updates profile metadata without credentials', () => {
    createEmptyProfile('brightfold_prod');
    const profile = updateProfile('brightfold_prod', {
      organizationSlug: 'brightfold',
      organizationName: 'Brightfold Inc',
      environment: 'production',
      dataPlane: 'https://api.example.com',
      controlPlane: 'https://app.example.com',
    });

    expect(profile).toMatchObject({
      name: 'brightfold_prod',
      status: 'partial',
      organization: { slug: 'brightfold', name: 'Brightfold Inc' },
      environment: 'production',
      endpoints: {
        data_plane: 'https://api.example.com',
        control_plane: 'https://app.example.com',
      },
    });
  });

  test('inspects profile-scoped credentials and expiry metadata', async () => {
    await configureRunSet({
      profile: 'brightfold_prod',
      apiKey: 'atm_prod',
      env: 'production',
    });
    await configureRunSet({
      profile: 'brightfold_prod',
      user: 'brightfold_prod',
      password: 'secret',
    });

    const profile = inspectProfile('brightfold_prod');
    expect(profile.status).toBe('configured');
    expect(profile.auth).toEqual({
      management: 'api_key',
      lakehouse: 'username_password',
    });
    expect(profile.timestamps.created_at).toBeTruthy();
  });

  test('lists profiles with the active profile marked', async () => {
    await configureRunSet({ apiKey: 'atm_a', env: 'prod' });
    await configureRunSet({
      profile: 'staging',
      apiKey: 'atm_b',
      env: 'staging',
    });
    setActiveProfile('staging');

    const profiles = listProfiles();
    expect(profiles.find(profile => profile.name === 'staging')?.active).toBe(
      true
    );
    expect(profiles.find(profile => profile.name === 'default')?.active).toBe(
      false
    );
  });

  test('refuses to delete the active profile but deletes an inactive profile', async () => {
    await configureRunSet({ apiKey: 'atm_a', env: 'prod' });
    await configureRunSet({
      profile: 'staging',
      apiKey: 'atm_b',
      env: 'staging',
    });
    setActiveProfile('staging');

    expect(() => deleteProfile('staging')).toThrow(
      'Cannot delete the active profile'
    );
    deleteProfile('default');

    expect(profileExists('default')).toBe(false);
    expect(profileExists('staging')).toBe(true);
  });

  test('deletes stored Keychain secrets before removing a profile', () => {
    createEmptyProfile('staging');
    process.env.ALTERTABLE_SECRET_BACKEND = 'keychain';
    const keychain = createFakeKeychain();
    keychain.store.secretSet('api-key', 'atm_staging', 'staging');
    keychain.store.secretSet(
      'lakehouse/password',
      'lakehouse-secret',
      'staging'
    );
    const profileId = getProfileId('staging');

    deleteProfile('staging', keychain.store);

    expect(profileExists('staging')).toBe(false);
    expect(keychain.store.secretGet('api-key', 'staging')).toBe('');
    expect(keychain.store.secretGet('lakehouse/password', 'staging')).toBe('');
    expect(
      keychain.calls.some(
        args =>
          args.includes('delete-generic-password') &&
          args.includes(`profile/${profileId}/api-key`)
      )
    ).toBe(true);
  });

  test('keeps the profile when Keychain secret deletion fails', () => {
    createEmptyProfile('staging');
    process.env.ALTERTABLE_SECRET_BACKEND = 'keychain';
    const keychain = createFakeKeychain();
    keychain.store.secretSet('api-key', 'atm_staging', 'staging');
    keychain.failingDeletes.add(`profile/${getProfileId('staging')}/api-key`);

    expect(() => deleteProfile('staging', keychain.store)).toThrow(
      'Failed to delete secret from macOS keychain'
    );

    expect(profileExists('staging')).toBe(true);
    expect(keychain.store.secretGet('api-key', 'staging')).toBe('atm_staging');
  });

  test('restores profile config and secrets when directory deletion fails', () => {
    createEmptyProfile('staging');
    updateProfile('staging', {
      organizationSlug: 'brightfold',
      environment: 'staging',
    });
    const originalConfig = readFileSync(profileConfigFile('staging'));
    const keychain = createFakeKeychain();
    keychain.store.secretSet('api-key', 'atm_staging', 'staging');

    expect(() =>
      deleteProfile('staging', keychain.store, {
        renameDirectory(source, target) {
          renameSync(profileDir(source), profileDir(target));
        },
        removeDirectory(name) {
          rmSync(profileConfigFile(name));
          throw new Error('simulated partial remove failure');
        },
        setActive: setActiveProfile,
      })
    ).toThrow('simulated partial remove failure');

    expect(profileExists('staging')).toBe(true);
    expect(readFileSync(profileConfigFile('staging'))).toEqual(originalConfig);
    expect(keychain.store.secretGet('api-key', 'staging')).toBe('atm_staging');
  });

  test('restores a legacy configless profile with a stable identity after deletion fails', () => {
    mkdirSync(profileDir('configless'), { recursive: true });
    const keychain = createFakeKeychain();

    expect(() =>
      deleteProfile('configless', keychain.store, {
        renameDirectory(source, target) {
          renameSync(profileDir(source), profileDir(target));
        },
        removeDirectory(name) {
          rmSync(profileDir(name), { recursive: true });
          throw new Error('simulated remove-then-fail');
        },
        setActive: setActiveProfile,
      })
    ).toThrow('simulated remove-then-fail');

    expect(profileExists('configless')).toBe(true);
    expect(getProfileId('configless')).toMatch(/^[0-9a-f-]{36}$/);
  });

  test('reports incomplete recovery after profile deletion fails', () => {
    createEmptyProfile('staging');
    const keychain = createFakeKeychain();
    keychain.store.secretSet('api-key', 'atm_staging', 'staging');
    const secrets = {
      ...keychain.store,
      secretSet() {
        throw new Error('simulated secret restore failure');
      },
    };

    let thrown: unknown;
    try {
      deleteProfile('staging', secrets, {
        renameDirectory(source, target) {
          renameSync(profileDir(source), profileDir(target));
        },
        removeDirectory() {
          throw new Error('simulated deletion failure');
        },
        setActive: setActiveProfile,
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ConfigurationError);
    expect((thrown as ConfigurationError).message).toContain(
      'rollback was incomplete'
    );
    expect((thrown as ConfigurationError).cause).toBeInstanceOf(Error);
    expect(((thrown as ConfigurationError).cause as Error).message).toBe(
      'simulated deletion failure'
    );
    expect((thrown as ConfigurationError).details).toContain(
      'Rollback failure (restore secret api-key): simulated secret restore failure'
    );
  });

  test('renames profile config, active selection, and secrets', async () => {
    await configureRunSet({
      profile: 'staging',
      apiKey: 'atm_staging',
      env: 'staging',
    });
    setActiveProfile('staging');
    const profileId = getProfileId('staging');

    renameProfile('staging', 'brightfold_staging');

    expect(profileExists('staging')).toBe(false);
    expect(profileExists('brightfold_staging')).toBe(true);
    expect(getActiveProfileName()).toBe('brightfold_staging');
    expect(getProfileId('brightfold_staging')).toBe(profileId);
    expect(secretGet('api-key', 'brightfold_staging')).toBe('atm_staging');
    expect(secretGet('api-key', 'staging')).toBe('');
  });

  test('renames a profile without rewriting Keychain secrets', () => {
    createEmptyProfile('staging');
    process.env.ALTERTABLE_SECRET_BACKEND = 'keychain';
    const keychain = createFakeKeychain();
    keychain.store.secretSet('api-key', 'atm_staging', 'staging');
    keychain.store.secretSet(
      'lakehouse/password',
      'lakehouse-secret',
      'staging'
    );
    const profileId = getProfileId('staging');
    const callsBeforeRename = keychain.calls.length;

    renameProfile('staging', 'brightfold_staging', keychain.store);

    expect(getProfileId('brightfold_staging')).toBe(profileId);
    expect(keychain.store.secretGet('api-key', 'brightfold_staging')).toBe(
      'atm_staging'
    );
    expect(
      keychain.store.secretGet('lakehouse/password', 'brightfold_staging')
    ).toBe('lakehouse-secret');
    const renameCalls = keychain.calls.slice(callsBeforeRename);
    expect(
      renameCalls.some(args => args.includes('add-generic-password'))
    ).toBe(false);
    expect(
      renameCalls.some(args => args.includes('delete-generic-password'))
    ).toBe(false);
  });

  test('migrates legacy name-keyed secrets before renaming a profile', () => {
    ensureProfilesLayout();
    mkdirSync(profileDir('legacy'), { recursive: true });
    kvSet(credentialsFile(), 'profile/legacy/api-key', 'atm_legacy');

    renameProfile('legacy', 'renamed');

    const profileId = getProfileId('renamed');
    expect(profileId).toBeTruthy();
    expect(secretGet('api-key', 'renamed')).toBe('atm_legacy');
    expect(kvGet(credentialsFile(), 'profile/legacy/api-key')).toBe('');
    expect(kvGet(credentialsFile(), `profile/${profileId}/api-key`)).toBe(
      'atm_legacy'
    );
  });

  test('rolls back config and secrets when switching the renamed active profile fails', () => {
    createEmptyProfile('staging');
    setActiveProfile('staging');
    const keychain = createFakeKeychain();
    keychain.store.secretSet('api-key', 'atm_staging', 'staging');

    expect(() =>
      renameProfile('staging', 'brightfold_staging', keychain.store, {
        renameDirectory(source, target) {
          renameSync(profileDir(source), profileDir(target));
        },
        removeDirectory(name) {
          rmSync(profileDir(name), { recursive: true, force: true });
        },
        setActive(name) {
          if (name === 'brightfold_staging') {
            throw new Error('simulated active-profile failure');
          }
          setActiveProfile(name);
        },
      })
    ).toThrow('simulated active-profile failure');

    expect(profileExists('staging')).toBe(true);
    expect(profileExists('brightfold_staging')).toBe(false);
    expect(getActiveProfileName()).toBe('staging');
    expect(keychain.store.secretGet('api-key', 'staging')).toBe('atm_staging');
    expect(keychain.store.secretGet('api-key', 'brightfold_staging')).toBe('');
  });

  test('reports incomplete recovery after profile rename fails', () => {
    createEmptyProfile('staging');
    setActiveProfile('staging');
    const keychain = createFakeKeychain();

    let thrown: unknown;
    try {
      renameProfile('staging', 'brightfold_staging', keychain.store, {
        renameDirectory(source, target) {
          renameSync(profileDir(source), profileDir(target));
        },
        removeDirectory(name) {
          rmSync(profileDir(name), { recursive: true, force: true });
        },
        setActive(name) {
          throw new Error(
            name === 'brightfold_staging'
              ? 'simulated rename completion failure'
              : 'simulated active restore failure'
          );
        },
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ConfigurationError);
    expect((thrown as ConfigurationError).message).toContain(
      'rollback was incomplete'
    );
    expect(((thrown as ConfigurationError).cause as Error).message).toBe(
      'simulated rename completion failure'
    );
    expect((thrown as ConfigurationError).details).toContain(
      'Rollback failure (restore active profile): simulated active restore failure'
    );
  });

  test('rejects a no-op rename when the source profile does not exist', () => {
    expect(() => renameProfile('missing', 'missing')).toThrow(
      'Profile not found: missing'
    );
  });
});

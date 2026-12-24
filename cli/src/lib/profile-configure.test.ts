import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { configureProfile } from '@/lib/profile-configure.ts';
import { profileExists, configGet, configSet } from '@/lib/profile-store.ts';
import { createCliRuntime } from '@/lib/runtime.ts';
import { secretGet } from '@/lib/secrets.ts';
import { runWithCliRuntime } from '@/test-utils/runtime.ts';

let testHome = '';

async function captureErrorMessage(
  operation: () => Promise<unknown>
): Promise<string> {
  try {
    await operation();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('Expected operation to fail');
}

beforeEach(() => {
  testHome = mkdtempSync(join(tmpdir(), 'altertable-configure-test-'));
  process.env.ALTERTABLE_CONFIG_HOME = testHome;
  process.env.ALTERTABLE_SECRET_BACKEND = 'file';
});

afterEach(() => {
  rmSync(testHome, { recursive: true, force: true });
  delete process.env.ALTERTABLE_CONFIG_HOME;
  delete process.env.ALTERTABLE_SECRET_BACKEND;
});

describe('configureProfile', () => {
  test('accumulates management and lakehouse credentials across invocations', async () => {
    await configureProfile({ apiKey: 'atm_test', env: 'development' });
    await configureProfile({
      user: 'brightfold_prod',
      password: 'lakehouse-secret',
    });

    expect(secretGet('api-key', 'default')).toBe('atm_test');
    expect(configGet('api_key_env', 'default')).toBe('development');
    expect(secretGet('lakehouse/password', 'default')).toBe('lakehouse-secret');
    expect(configGet('user', 'default')).toBe('brightfold_prod');
  });

  test('writes configuration and credentials to a named profile', async () => {
    await configureProfile({
      profile: 'staging',
      apiKey: 'atm_staging',
      env: 'staging',
    });

    expect(profileExists('staging')).toBe(true);
    expect(configGet('api_key_env', 'staging')).toBe('staging');
    expect(secretGet('api-key', 'staging')).toBe('atm_staging');
  });

  test('rejects mixed authentication mechanisms with actionable messages', async () => {
    const mixedPlanes = await captureErrorMessage(() =>
      configureProfile({
        user: 'u',
        password: 'p',
        apiKey: 'atm_x',
        env: 'prod',
      })
    );
    const mixedLakehouseCredentials = await captureErrorMessage(() =>
      configureProfile({ user: 'u', password: 'p', basicToken: 'dG9rZW4=' })
    );

    expect(mixedPlanes).toContain(
      'single authentication mechanism per configure invocation'
    );
    expect(mixedLakehouseCredentials).toContain(
      'single lakehouse authentication mechanism'
    );
  });

  test('warns on stderr when a password is passed on argv', async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    runtime.output.writeHuman = line => stdout.push(line);
    runtime.output.writeStderr = line => stderr.push(line);

    await runWithCliRuntime(runtime, () =>
      configureProfile({
        user: 'brightfold_prod',
        password: 'test-password-value',
      })
    );

    expect(stderr).toEqual([
      '[WARN] Secrets passed on the command line are visible in process listings. Prefer --password-stdin or --api-key-stdin.',
    ]);
    expect(stdout.join('\n')).not.toContain('process listings');
  });

  test('sets a data plane URL alone and keeps everything else', async () => {
    await configureProfile({ apiKey: 'atm_test', env: 'staging' });
    await configureProfile({ dataPlaneUrl: 'https://data.example.com' });

    expect(configGet('api_base', 'default')).toBe('https://data.example.com');
    expect(secretGet('api-key', 'default')).toBe('atm_test');
    expect(configGet('api_key_env', 'default')).toBe('staging');
    expect(configGet('management_api_base', 'default')).toBe('');
  });

  test('a new credential resets endpoints that were not given with it', async () => {
    await configureProfile({
      apiKey: 'atm_test',
      env: 'staging',
      dataPlaneUrl: 'https://data.example.com',
      controlPlaneUrl: 'https://app.example.com',
    });
    await configureProfile({ apiKey: 'atm_new', env: 'staging' });

    expect(configGet('api_base', 'default')).toBe('');
    expect(configGet('management_api_base', 'default')).toBe('');
  });

  test('rejects a control plane URL without a credential', async () => {
    expect(
      configureProfile({ controlPlaneUrl: 'https://app.example.com' })
    ).rejects.toThrow(
      '--control-plane-url must be set together with a credential.'
    );
  });

  test('rejects an empty request without creating the profile', async () => {
    expect(configureProfile({ profile: 'staging' })).rejects.toThrow(
      'Nothing to configure'
    );
    expect(profileExists('staging')).toBe(false);
  });

  test('keeps the stored credential when the new one cannot be saved', async () => {
    await configureProfile({ user: 'brightfold_prod', password: 'original' });

    const message = await captureErrorMessage(() =>
      configureProfile({ user: 'brightfold_prod', password: 'two\nlines' })
    );

    expect(message).toContain('the value contains a line break');
    expect(secretGet('lakehouse/password', 'default')).toBe('original');
    expect(configGet('user', 'default')).toBe('brightfold_prod');
  });

  test('replaces one lakehouse mechanism with the other', async () => {
    await configureProfile({ user: 'brightfold_prod', password: 'secret' });
    await configureProfile({ basicToken: 'dG9rZW4=' });
    expect(secretGet('lakehouse/password', 'default')).toBe('');
    expect(configGet('user', 'default')).toBe('');

    await configureProfile({ user: 'brightfold_prod', password: 'secret' });
    expect(secretGet('lakehouse/basic-token', 'default')).toBe('');
    expect(secretGet('lakehouse/password', 'default')).toBe('secret');
  });

  test('a new management key drops only a provisioned lakehouse credential', async () => {
    await configureProfile({ basicToken: 'bWFudWFs' });
    await configureProfile({ apiKey: 'atm_first', env: 'production' });
    expect(secretGet('lakehouse/basic-token', 'default')).toBe('bWFudWFs');

    configSet('lakehouse_credential_expiry', '4102444800000', 'default');
    await configureProfile({ apiKey: 'atm_second', env: 'production' });
    expect(secretGet('lakehouse/basic-token', 'default')).toBe('');
    expect(configGet('lakehouse_credential_expiry', 'default')).toBe('');
  });
});

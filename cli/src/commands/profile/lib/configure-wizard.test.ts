import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runConfigureWizard } from '@/commands/profile/lib/configure-wizard.ts';
import { ConfigurationError } from '@/lib/errors.ts';
import { configureProfile } from '@/lib/profile-configure.ts';
import { configGet, configSet } from '@/lib/profile-store.ts';
import { createCliRuntime, type CliContext } from '@/lib/runtime.ts';
import { secretGet, secretSet } from '@/lib/secrets.ts';
import { runWithCliRuntime } from '@/test-utils/runtime.ts';
import type { SelectOption } from '@/ui/prompts.ts';

const profileName = 'default';
const originalIsTTY = process.stdin.isTTY;
let testHome = '';

beforeEach(() => {
  testHome = mkdtempSync(join(tmpdir(), 'altertable-profile-configure-test-'));
  process.env.ALTERTABLE_CONFIG_HOME = testHome;
  process.env.ALTERTABLE_SECRET_BACKEND = 'file';
  setStdinIsTTY(true);
});

afterEach(() => {
  rmSync(testHome, { recursive: true, force: true });
  delete process.env.ALTERTABLE_CONFIG_HOME;
  delete process.env.ALTERTABLE_SECRET_BACKEND;
  setStdinIsTTY(originalIsTTY);
});

function setStdinIsTTY(value: boolean): void {
  Object.defineProperty(process.stdin, 'isTTY', { value, configurable: true });
}

type Answers = {
  selects?: string[];
  confirms?: boolean[];
  lines?: string[];
  passwords?: string[];
};

/** Runs the wizard with scripted answers; an unscripted prompt gets its default. */
async function runWizard(
  options: Parameters<typeof runConfigureWizard>[0],
  answers: Answers = {},
  context: Partial<CliContext> = {}
): Promise<{ selects: SelectOption[][]; metadata: string }> {
  const { selects = [], confirms = [], lines = [], passwords = [] } = answers;
  const shownSelects: SelectOption[][] = [];
  const metadata: string[] = [];
  const runtime = createCliRuntime({
    debug: false,
    json: false,
    agent: false,
    ...context,
  });
  runtime.output.writeHuman = () => {};
  runtime.output.writeMetadata = written => metadata.push(...written);

  await runWithCliRuntime(runtime, () =>
    runConfigureWizard({
      ...options,
      sink: runtime.output,
      prompts: {
        writePrompt() {},
        async readSelect(_title, choices, defaultValue) {
          shownSelects.push([...choices]);
          return selects.shift() ?? defaultValue ?? '';
        },
        readConfirm: async (_prompt, defaultYes) =>
          confirms.shift() ?? defaultYes ?? true,
        readLine: async () => lines.shift() ?? '',
        readPassword: async () => passwords.shift() ?? '',
      },
    })
  );
  return { selects: shownSelects, metadata: metadata.join('\n') };
}

describe('runConfigureWizard', () => {
  test('stores management credentials when scope is management', async () => {
    const { metadata } = await runWizard(
      { scope: 'management' },
      { lines: ['staging'], passwords: ['atm_test_key'] }
    );

    expect(secretGet('api-key', profileName)).toBe('atm_test_key');
    expect(configGet('api_key_env', profileName)).toBe('staging');
    expect(metadata).toContain('management API key');
    expect(metadata).toContain('altertable profile show');
    expect(metadata).not.toContain('lakehouse');
    expect(metadata).not.toContain('atm_test_key');
  });

  test('stores lakehouse credentials when scope is lakehouse', async () => {
    const { metadata } = await runWizard(
      { scope: 'lakehouse' },
      { lines: ['brightfold_prod'], passwords: ['lake-secret'] }
    );

    expect(configGet('user', profileName)).toBe('brightfold_prod');
    expect(secretGet('lakehouse/password', profileName)).toBe('lake-secret');
    expect(metadata).toContain('lakehouse username/password');
    expect(metadata).toContain('altertable query "SELECT 1"');
    expect(metadata).not.toContain('--password-stdin');
  });

  test('stores a lakehouse Basic token', async () => {
    const { metadata } = await runWizard(
      { scope: 'lakehouse' },
      { selects: ['basic-token'], passwords: ['dG9rZW4='] }
    );

    expect(secretGet('lakehouse/basic-token', profileName)).toBe('dG9rZW4=');
    expect(metadata).toContain('lakehouse Basic token');
  });

  test('stores a custom endpoint only when the default is declined', async () => {
    await runWizard(
      { scope: 'management' },
      {
        lines: ['', 'https://app.example.com'],
        passwords: ['atm_test_key'],
        confirms: [false],
      }
    );

    expect(configGet('api_key_env', profileName)).toBe('production');
    expect(configGet('management_api_base', profileName)).toBe(
      'https://app.example.com'
    );
  });

  test('uses the requested profile for interactive defaults', async () => {
    await configureProfile({ user: 'active-user', password: 'active-secret' });
    await configureProfile({
      profile: 'target',
      user: 'target-user',
      password: 'target-secret',
    });

    await runWizard({ scope: 'lakehouse', profile: 'target' });

    expect(configGet('user', 'target')).toBe('target-user');
    expect(secretGet('lakehouse/password', 'target')).toBe('target-secret');
  });

  test('auto profile stores both planes in derived org_env profile', async () => {
    await runWizard(
      { profile: 'auto' },
      {
        selects: ['both', 'user-password'],
        lines: ['production', 'Brightfold', 'brightfold_prod'],
        passwords: ['atm_test_key', 'lake-secret'],
      }
    );

    const derived = 'brightfold_production';
    expect(secretGet('api-key', derived)).toBe('atm_test_key');
    expect(configGet('api_key_env', derived)).toBe('production');
    expect(configGet('organization_slug', derived)).toBe('Brightfold');
    expect(configGet('user', derived)).toBe('brightfold_prod');
    expect(secretGet('lakehouse/password', derived)).toBe('lake-secret');
  });

  test('keeps an existing management API key when requested', async () => {
    await configureProfile({ apiKey: 'atm_existing', env: 'production' });

    await runWizard({ scope: 'management' }, { confirms: [true] });

    expect(secretGet('api-key', profileName)).toBe('atm_existing');
    expect(configGet('api_key_env', profileName)).toBe('production');
  });

  test('offers both planes first on an empty profile', async () => {
    const { selects } = await runWizard(
      {},
      { lines: ['', 'u'], passwords: ['atm_x', 'p'] }
    );

    expect(selects[0]).toEqual([
      { value: 'both', label: 'Both' },
      { value: 'management', label: 'Management not set' },
      { value: 'lakehouse', label: 'Lakehouse not set' },
    ]);
  });

  test('offers the missing plane first and describes the configured one', async () => {
    secretSet('api-key', 'atm_leftover', profileName);
    secretSet('oauth/access-token', 'tok', profileName);
    configSet('api_key_env', 'production', profileName);

    const { selects } = await runWizard(
      {},
      { lines: ['brightfold_prod'], passwords: ['lake-secret'] }
    );

    expect(selects[0]).toEqual([
      { value: 'lakehouse', label: 'Lakehouse not set' },
      { value: 'management', label: 'Management OAuth login (production)' },
    ]);
  });

  test('rejects non-TTY interactive configure', async () => {
    setStdinIsTTY(false);

    expect(runWizard({})).rejects.toThrow(ConfigurationError);
  });

  test.each([{ json: true }, { agent: true }])(
    'rejects interactive configure with %o',
    async context => {
      expect(runWizard({}, {}, context)).rejects.toThrow(
        /does not support --json or --agent/
      );
    }
  );
});

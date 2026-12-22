import { afterEach, beforeEach, expect, test } from 'bun:test';

import { assertAppScope } from '@/commands/app/lib/scope.ts';
import {
  configSet,
  ensureProfileExists,
  FROM_ENV_PSEUDOPROFILE_NAME,
} from '@/lib/profile-store.ts';
import { createLakehouseTestWorkspace } from '@/test-utils/lakehouse.ts';

const KEYS = ['ALTERTABLE_CONFIG_HOME', 'ALTERTABLE_ENV'] as const;
let workspace: ReturnType<typeof createLakehouseTestWorkspace>;
let saved: (string | undefined)[];

beforeEach(() => {
  saved = KEYS.map(key => process.env[key]);
  workspace = createLakehouseTestWorkspace('app-scope');
  process.env.ALTERTABLE_CONFIG_HOME = workspace.home;
  delete process.env.ALTERTABLE_ENV;
});

afterEach(() => {
  workspace.cleanup();
  for (const [index, key] of KEYS.entries()) {
    const value = saved[index];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test('live apps require the selected organization and environment before querying', () => {
  const profile = 'brightfold_production';
  ensureProfileExists(profile);
  configSet('organization_slug', 'brightfold', profile);
  configSet('organization_name', 'Brightfold', profile);
  configSet('api_key_env', 'production', profile);

  for (const organization of ['brightfold', 'Brightfold']) {
    expect(() =>
      assertAppScope({ organization, environment: 'production' }, profile)
    ).not.toThrow();
  }
  for (const scope of [
    undefined,
    {},
    { organization: 'other', environment: 'production' },
    { organization: 'Brightfold', environment: 'staging' },
  ]) {
    expect(() => assertAppScope(scope, profile)).toThrow('does not match');
  }
});

test('environment-only credentials verify only the scope metadata they provide', () => {
  const scope = { organization: 'brightfold', environment: 'production' };
  expect(() =>
    assertAppScope(scope, FROM_ENV_PSEUDOPROFILE_NAME)
  ).not.toThrow();
  process.env.ALTERTABLE_ENV = 'staging';
  expect(() => assertAppScope(scope, FROM_ENV_PSEUDOPROFILE_NAME)).toThrow(
    'does not match'
  );
});

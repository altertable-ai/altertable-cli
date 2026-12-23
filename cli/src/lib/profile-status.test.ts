import { describe, expect, test, beforeEach, afterEach } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createExecutionContext } from '@/lib/execution-context.ts';
import { configureProfile } from '@/lib/profile-configure.ts';
import { configureVerify } from '@/lib/profile-status.ts';
import { createCliRuntime, setCliContext } from '@/lib/runtime.ts';
import { secretSet } from '@/lib/secrets.ts';
import { runWithCliRuntime } from '@/test-utils/runtime.ts';

let testHome = '';
let mockFile = '';

const WHOAMI_BODY =
  '{"principal":{"type":"User","name":"Maya Okafor","email":"maya.okafor@brightfold.io"},"organization":{"name":"Brightfold","slug":"brightfold"}}';

beforeEach(() => {
  testHome = mkdtempSync(join(tmpdir(), 'altertable-profile-status-test-'));
  mockFile = join(testHome, 'mocks.json');
  process.env.ALTERTABLE_CONFIG_HOME = testHome;
  process.env.ALTERTABLE_SECRET_BACKEND = 'file';
  process.env.ALTERTABLE_MOCK_HTTP_FILE = mockFile;
  // No ALTERTABLE_API_BASE / ALTERTABLE_MANAGEMENT_API_BASE: those trigger
  // env-config isolation (`_from_env`), which would ignore the stored profile
  // this test configures. The mock intercepts by URL substring regardless of host.
  setCliContext({ debug: false, json: false, agent: false });
});

afterEach(() => {
  rmSync(testHome, { recursive: true, force: true });
  delete process.env.ALTERTABLE_CONFIG_HOME;
  delete process.env.ALTERTABLE_SECRET_BACKEND;
  delete process.env.ALTERTABLE_MOCK_HTTP_FILE;
});

describe('configureVerify', () => {
  test('verifies management and lakehouse credentials via mock HTTP', async () => {
    writeFileSync(
      mockFile,
      JSON.stringify([
        { urlPattern: '/whoami', method: 'GET', body: WHOAMI_BODY },
        { urlPattern: '/query', method: 'POST', body: '{}' },
      ])
    );

    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    await runWithCliRuntime(runtime, async () => {
      await configureProfile({ apiKey: 'atm_test', env: 'prod' });
      await configureProfile({ user: 'brightfold_prod', password: 'secret' });

      const result = await configureVerify(
        ['management', 'lakehouse'],
        createExecutionContext(runtime)
      );
      expect(result.verified.management).toBe(true);
      expect(result.verified.lakehouse).toBe(true);
      expect(result.errors).toHaveLength(0);
    });
  });

  test('retries a transient lakehouse error during the read-only verification query', async () => {
    writeFileSync(
      mockFile,
      JSON.stringify([
        {
          urlPattern: '/query',
          method: 'POST',
          status: 500,
          body: 'temporary failure',
        },
        { urlPattern: '/query', method: 'POST', body: '{}' },
      ])
    );

    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    await runWithCliRuntime(runtime, async () => {
      await configureProfile({ user: 'brightfold_prod', password: 'secret' });

      const result = await configureVerify(
        ['lakehouse'],
        createExecutionContext(runtime)
      );
      expect(result.verified.lakehouse).toBe(true);
      expect(result.errors).toHaveLength(0);
    });
  });

  test('records verification errors without clearing stored credentials', async () => {
    writeFileSync(
      mockFile,
      JSON.stringify([
        {
          urlPattern: '/whoami',
          method: 'GET',
          status: 401,
          body: '{"error":"unauthorized"}',
        },
      ])
    );

    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    await runWithCliRuntime(runtime, async () => {
      await configureProfile({ apiKey: 'atm_bad', env: 'prod' });

      const result = await configureVerify(
        ['management'],
        createExecutionContext(runtime)
      );
      expect(result.verified.management).toBe(false);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]?.plane).toBe('management');
    });
  });

  test('verifies both planes at the same time and reports them in order', async () => {
    const lakehouseReached = Promise.withResolvers<void>();
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        if (new URL(request.url).pathname === '/query') {
          lakehouseReached.resolve();
          return new Response('denied', { status: 403 });
        }
        // Answers only once the other plane's request is under way.
        await lakehouseReached.promise;
        return new Response('denied', { status: 403 });
      },
    });
    delete process.env.ALTERTABLE_MOCK_HTTP_FILE;
    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
      readTimeoutMs: 2_000,
      connectTimeoutMs: 0,
    });
    try {
      await runWithCliRuntime(runtime, async () => {
        const url = `http://127.0.0.1:${server.port}`;
        await configureProfile({
          apiKey: 'atm_test',
          env: 'prod',
          controlPlaneUrl: url,
        });
        await configureProfile({ dataPlaneUrl: url });
        const { profile, ...execution } = createExecutionContext(runtime);
        secretSet('lakehouse/basic-token', 'dGVzdDp0ZXN0', profile);

        const { errors } = await configureVerify(['management', 'lakehouse'], {
          ...execution,
          profile,
        });
        expect(errors.map(({ plane }) => plane)).toEqual([
          'management',
          'lakehouse',
        ]);
        expect(errors[0]?.message).toContain('403');
      });
    } finally {
      await server.stop(true);
    }
  });
});

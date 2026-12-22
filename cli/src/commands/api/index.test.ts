import { describe, expect, test, beforeEach, afterEach } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildMainCommand } from '@/cli.ts';
import { apiCommand } from '@/commands/api/index.ts';
import { buildCompletionSpec } from '@/commands/completion/lib/spec.ts';
import { OPENAPI_OPERATIONS } from '@/generated/openapi-operations.ts';
import { executeCommand } from '@/lib/command-parser.ts';
import type { Command } from '@/lib/command.ts';
import {
  createCliRuntime,
  getCliRuntime,
  setCliContext,
  setCliRuntime,
} from '@/lib/runtime.ts';
import { runCommandWithTestRuntime } from '@/test-utils/cli.ts';

describe('api', () => {
  beforeEach(() => {
    setCliContext({ debug: false, json: false, agent: false });
  });

  afterEach(() => {
    setCliContext({ debug: false, json: false, agent: false });
  });

  test('api spec prints YAML containing Altertable Management API', async () => {
    const result = await runCommandWithTestRuntime(['api', 'spec'], {
      debug: false,
      json: false,
      agent: false,
    });
    const output = result.stdout.join('');
    expect(output).toContain('Altertable Management API');
    expect(output).toContain('openapi: 3.1.0');
    expect(output).not.toContain('AUTO-GENERATED');
  });

  test('api spec with JSON context prints parseable JSON with openapi 3.1.0', async () => {
    const result = await runCommandWithTestRuntime(['api', 'spec'], {
      debug: false,
      json: true,
      agent: false,
    });
    const output = result.stdout.join('');
    const document = JSON.parse(output) as {
      openapi?: string;
      info?: { title?: string };
    };
    expect(document.openapi).toBe('3.1.0');
    expect(document.info?.title).toBe('Altertable Management API');
  });

  test('api spec subcommand runs without ENDPOINT validation errors', async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    runtime.output.writeHuman = text => {
      stdout.push(text);
    };
    runtime.output.writeRaw = body => {
      stdout.push(body);
    };
    runtime.output.writeStderr = line => {
      stderr.push(line);
    };
    runtime.output.writeMetadata = lines => {
      stderr.push(...lines);
    };

    const previousRuntime = getCliRuntime();
    setCliRuntime(runtime);

    try {
      await executeCommand(buildMainCommand(), ['api', 'spec']);
    } finally {
      setCliRuntime(previousRuntime);
    }

    const output = stdout.join('');
    const errorOutput = stderr.join('');
    expect(errorOutput).not.toContain('ENDPOINT');
    expect(output).toContain('openapi: 3.1.0');
    expect(output).not.toContain('AUTO-GENERATED');
  });

  test('OPENAPI_OPERATIONS lists createDatabase', () => {
    expect(
      OPENAPI_OPERATIONS.some(
        operation => operation.operationId === 'createDatabase'
      )
    ).toBe(true);
  });

  test('api route inspects one operation in human mode', async () => {
    const result = await runCommandWithTestRuntime(
      ['api', 'route', 'createDatabase'],
      {
        debug: false,
        json: false,
        agent: false,
      }
    );
    const output = result.stdout.join('');
    expect(output).toContain('createDatabase');
    expect(output).toContain('Path:');
    expect(output).toContain('/environments/{environment_id}/databases');
    expect(output).toContain('environment_id');
  });

  test('api route lists whole routes, one group per path root', async () => {
    const result = await runCommandWithTestRuntime(['api', 'route'], {
      debug: false,
      json: false,
      agent: false,
    });
    const lines = result.stdout.join('').split('\n');

    expect(lines[0]).toMatch(/^METHOD +PATH +OPERATION +SUMMARY *$/);
    expect(lines.filter(Boolean)).toHaveLength(OPENAPI_OPERATIONS.length + 1);
    expect(lines.join('\n')).not.toContain('…');
    const roots = lines
      .slice(1)
      .map(line => /\/(\w+)/.exec(line)?.[1])
      .filter((root, index, all) => index === 0 || root !== all[index - 1]);
    // A blank line separates every change of root.
    expect(
      roots.every((root, index) => (root === undefined) === (index % 2 === 1))
    ).toBe(true);
  });

  test('api route operation detail includes path parameters in JSON mode', async () => {
    const result = await runCommandWithTestRuntime(
      ['api', 'route', 'createServiceAccountCredential'],
      { debug: false, json: true, agent: false }
    );
    const output = result.stdout.join('');
    const operation = JSON.parse(output) as {
      operationId?: string;
      parameters?: string[];
    };
    expect(operation.operationId).toBe('createServiceAccountCredential');
    expect(operation.parameters).toEqual([
      'service_account_id',
      'environment_id',
    ]);
  });

  test('buildMainCommand top-level names include api and exclude connections', () => {
    const topLevelNames =
      buildCompletionSpec(buildMainCommand()).root.subcommands;
    expect(topLevelNames).toContain('api');
    expect(topLevelNames).not.toContain('connections');
    expect(topLevelNames).not.toContain('service-accounts');
    expect(topLevelNames).not.toContain('databases');
    expect(topLevelNames).not.toContain('credentials');
  });

  test('api command tree exposes spec and route subcommands', () => {
    const subcommands = apiCommand.subcommands as Record<string, Command>;
    expect(subcommands.spec?.run).toBeDefined();
    expect(subcommands.route?.run).toBeDefined();
  });

  test('api routes remains a callable hidden alias', async () => {
    const result = await runCommandWithTestRuntime([
      'api',
      'routes',
      'createDatabase',
    ]);
    expect(result.stdout.join('')).toContain('createDatabase');
  });

  describe('api HTTP invoker', () => {
    let testHome = '';
    let mockFile = '';
    let logFile = '';

    beforeEach(() => {
      testHome = mkdtempSync(join(tmpdir(), 'altertable-api-test-'));
      mockFile = join(testHome, 'mocks.json');
      logFile = join(testHome, 'http.log');
      process.env.ALTERTABLE_MOCK_HTTP_FILE = mockFile;
      process.env.ALTERTABLE_HTTP_LOG = logFile;
      process.env.ALTERTABLE_MANAGEMENT_API_BASE = 'https://app.example.com';
      process.env.ALTERTABLE_API_KEY = 'atm_test';
    });

    afterEach(() => {
      rmSync(testHome, { recursive: true, force: true });
      delete process.env.ALTERTABLE_MOCK_HTTP_FILE;
      delete process.env.ALTERTABLE_HTTP_LOG;
      delete process.env.ALTERTABLE_MANAGEMENT_API_BASE;
      delete process.env.ALTERTABLE_API_KEY;
    });

    test('endpoint path without method issues a single HTTP request', async () => {
      writeFileSync(
        mockFile,
        JSON.stringify([
          {
            urlPattern: '/whoami',
            method: 'GET',
            body: '{"user":{"email":"dev@example.com"}}',
          },
        ])
      );

      await runCommandWithTestRuntime(['api', '/whoami']);

      const logContent = readFileSync(logFile, 'utf8');
      expect(logContent).toContain('/rest/v1/whoami');
      expect(logContent).toContain('METHOD=GET');
    });

    function mock(method: string, urlPattern: string, body: string): void {
      writeFileSync(mockFile, JSON.stringify([{ urlPattern, method, body }]));
    }
    const human = { debug: false, json: false, agent: false };

    test('prints a table for people and the exact body for --json', async () => {
      const body = '{"environments":[{"name":"production"}]}';
      mock('GET', '/environments', body);

      const table = await runCommandWithTestRuntime(
        ['api', '/environments'],
        human
      );
      expect(table.stdout.join('')).toContain('│ production │');

      const csv = await runCommandWithTestRuntime(
        ['api', '/environments', '--format', 'csv'],
        human
      );
      expect(csv.stdout).toEqual(['name\nproduction']);

      const json = await runCommandWithTestRuntime(['api', '/environments']);
      expect(json.stdout).toEqual([body]);
    });

    test('reports an empty DELETE response only in JSON', async () => {
      mock('DELETE', '/service_accounts/sa_1', '');
      const args = ['api', '/service_accounts/sa_1', '-X', 'DELETE'];

      const json = await runCommandWithTestRuntime(args);
      expect(json.stdout).toEqual(['{"deleted":true}']);
      const text = await runCommandWithTestRuntime(args, human);
      expect(text.stdout).toEqual([]);
    });

    test('encodes path segments but not the query string', async () => {
      const encoded = '/service_accounts/foo%2Bbar?label=CI%20Bot';
      mock('GET', encoded, '{}');

      await runCommandWithTestRuntime([
        'api',
        '/service_accounts/foo+bar?label=CI%20Bot',
      ]);

      expect(readFileSync(logFile, 'utf8')).toContain(
        `URL=https://app.example.com/rest/v1${encoded}`
      );
    });

    test('-X POST issues a single HTTP request', async () => {
      writeFileSync(
        mockFile,
        JSON.stringify([
          {
            urlPattern: '/service_accounts',
            method: 'POST',
            body: '{"service_account":{"id":"sa_1","label":"CI Bot","slug":"ci-bot"}}',
          },
        ])
      );

      await runCommandWithTestRuntime([
        'api',
        '/service_accounts',
        '-X',
        'POST',
        '-f',
        'label=CI Bot',
      ]);

      const logContent = readFileSync(logFile, 'utf8');
      const payloadLines = logContent.match(/^PAYLOAD=.*$/gm) ?? [];
      expect(payloadLines).toHaveLength(1);
      expect(logContent).toContain('/rest/v1/service_accounts');
      expect(logContent).not.toContain('/rest/v1/POST');
    });
  });
});

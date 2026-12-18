import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runCommandWithTestRuntime } from '@/test-utils/cli.ts';
import {
  createLakehouseTestWorkspace,
  type LakehouseTestWorkspace,
} from '@/test-utils/lakehouse.ts';

const QUERY_RESPONSE = ['{"statement":"SELECT 1"}', '["id"]', '[1]'].join('\n');
let workspace: LakehouseTestWorkspace;

beforeEach(() => {
  workspace = createLakehouseTestWorkspace('query-command');
});

afterEach(() => workspace.cleanup());

describe('query command', () => {
  test('treats flag-shaped SQL after -- as an operand', async () => {
    workspace.writeMocks([
      { urlPattern: '/query', method: 'POST', body: QUERY_RESPONSE },
    ]);

    await runCommandWithTestRuntime(
      ['query', '--session-id', 'session-1', '--', '--compute-size'],
      { debug: false, json: true, agent: true }
    );

    expect(JSON.parse(workspace.readPayloads()[0] ?? '')).toEqual({
      statement: '--compute-size',
      session_id: 'session-1',
    });
  });

  test('rejects a non-integer maximum column width', () => {
    expect(
      runCommandWithTestRuntime(['query', 'SELECT 1', '--max-width', '12.5'])
    ).rejects.toThrow('--max-width must be an integer');
  });

  test('sends statement identifiers and default compute size', async () => {
    workspace.writeMocks([
      { urlPattern: '/query', method: 'POST', body: QUERY_RESPONSE },
    ]);

    await runCommandWithTestRuntime([
      'query',
      'SELECT 1',
      '--query-id',
      'query-1',
      '--dialect',
      'snowflake',
      '--catalog',
      'analytics',
      '--schema',
      'main',
    ]);

    expect(JSON.parse(workspace.readPayloads()[0] ?? '')).toEqual({
      statement: 'SELECT 1',
      query_id: 'query-1',
      compute_size: 'AUTO',
      dialect: 'snowflake',
      catalog: 'analytics',
      schema: 'main',
    });
  });

  test('omits compute size with session unless an explicit size is set', async () => {
    workspace.writeMocks([
      { urlPattern: '/query', method: 'POST', body: QUERY_RESPONSE },
      { urlPattern: '/query', method: 'POST', body: QUERY_RESPONSE },
    ]);

    await runCommandWithTestRuntime([
      'query',
      'SELECT 1',
      '--session-id',
      'session-1',
    ]);
    expect(JSON.parse(workspace.readPayloads()[0] ?? '')).toEqual({
      statement: 'SELECT 1',
      session_id: 'session-1',
    });

    await runCommandWithTestRuntime([
      'query',
      'SELECT 1',
      '--session-id',
      'session-1',
      '--compute-size',
      'S',
    ]);
    expect(JSON.parse(workspace.readPayloads()[1] ?? '')).toEqual({
      statement: 'SELECT 1',
      session_id: 'session-1',
      compute_size: 'S',
    });
  });

  test('sends explicit AUTO compute size with a session to the API', async () => {
    workspace.writeMocks([
      { urlPattern: '/query', method: 'POST', body: QUERY_RESPONSE },
    ]);

    await runCommandWithTestRuntime([
      'query',
      'SELECT 1',
      '--session-id',
      'session-1',
      '--compute-size',
      'AUTO',
    ]);
    expect(JSON.parse(workspace.readPayloads()[0] ?? '')).toEqual({
      statement: 'SELECT 1',
      session_id: 'session-1',
      compute_size: 'AUTO',
    });
  });

  test('sends the session time zone in its canonical IANA spelling', async () => {
    workspace.writeMocks([
      { urlPattern: '/query', method: 'POST', body: QUERY_RESPONSE },
    ]);

    await runCommandWithTestRuntime([
      'query',
      'SELECT 1',
      '--timezone',
      'europe/paris',
    ]);

    expect(JSON.parse(workspace.readPayloads()[0] ?? '')).toEqual({
      statement: 'SELECT 1',
      compute_size: 'AUTO',
      timezone: 'Europe/Paris',
    });
  });

  test.each(['Mars/Olympus', '+01:00'])(
    'rejects %s as a time zone before sending a request',
    async timezone => {
      workspace.writeMocks([]);

      const error = await runCommandWithTestRuntime([
        'query',
        'SELECT 1',
        '--timezone',
        timezone,
      ]).then(
        () => undefined,
        (thrown: unknown) => thrown
      );

      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(
        `Unknown time zone: ${timezone}. Pass an IANA name, e.g. --timezone Europe/Paris.`
      );
      expect(existsSync(join(workspace.home, 'http.log'))).toBe(false);
    }
  );

  test('streams API-native csv bytes instead of client-rendered CSV', async () => {
    const apiCsv = 'id,name\n9,from-api\n';
    workspace.writeMocks([
      { urlPattern: '/query', method: 'POST', body: apiCsv },
    ]);

    const harness = await runCommandWithTestRuntime(
      ['query', 'SELECT 1', '--format', 'csv'],
      {
        debug: false,
        json: false,
        agent: false,
      }
    );

    expect(JSON.parse(workspace.readPayloads()[0] ?? '')).toEqual({
      statement: 'SELECT 1',
      compute_size: 'AUTO',
      format: 'csv',
    });
    expect(harness.stdout.join('')).toContain('9,from-api');
  });

  test('writes API-native output to --output', async () => {
    const outputDir = mkdtempSync(join(tmpdir(), 'altertable-query-output-'));
    const outputPath = join(outputDir, 'result.csv');
    try {
      workspace.writeMocks([
        { urlPattern: '/query', method: 'POST', body: 'id\n42\n' },
      ]);

      await runCommandWithTestRuntime(
        ['query', 'SELECT 1', '--format', 'csv', '--output', outputPath],
        { debug: false, json: false, agent: false }
      );

      expect(readFileSync(outputPath, 'utf8')).toContain('42');
    } finally {
      rmSync(outputDir, { recursive: true, force: true });
    }
  });

  test('keeps markdown as client-rendered NDJSON output', async () => {
    workspace.writeMocks([
      { urlPattern: '/query', method: 'POST', body: QUERY_RESPONSE },
    ]);

    const harness = await runCommandWithTestRuntime(
      ['query', 'SELECT 1', '--format', 'markdown'],
      {
        debug: false,
        json: false,
        agent: false,
      }
    );

    expect(JSON.parse(workspace.readPayloads()[0] ?? '')).toEqual({
      statement: 'SELECT 1',
      compute_size: 'AUTO',
    });
    expect(harness.stdout.join('')).toContain('|');
  });

  test('rejects API-native format with --json', async () => {
    expect(
      runCommandWithTestRuntime(['query', 'SELECT 1', '--format', 'parquet'], {
        debug: false,
        json: true,
        agent: false,
      })
    ).rejects.toThrow('cannot be combined with --json or --agent');
  });

  test('dispatches show and cancel without run arguments', async () => {
    const queryId = '11111111-2222-3333-4444-555555555555';
    const showBody = {
      uuid: queryId,
      worker: {
        slug: 'api-worker-s-example',
        compute_size: 'S',
        threads: 4,
        memory_limit_bytes: 8589934592,
        memory_usage_bytes: 123456,
        memory_by_tag: [
          {
            tag: 'BASE_TABLE',
            memory_usage_bytes: 0,
            temporary_storage_bytes: 0,
          },
        ],
      },
    };
    workspace.writeMocks([
      {
        urlPattern: `/query/${queryId}`,
        method: 'GET',
        body: JSON.stringify(showBody),
      },
      {
        urlPattern: `/query/${queryId}`,
        method: 'DELETE',
        body: '{"cancelled":true}',
      },
    ]);

    const show = await runCommandWithTestRuntime(['query', 'show', queryId]);
    await runCommandWithTestRuntime(['query', 'cancel', queryId]);

    expect(JSON.parse(show.stdout.join(''))).toEqual(showBody);
    const log = workspace.readHttpLog();
    expect(log).toContain(
      `METHOD=GET\nURL=https://example.com/query/${queryId}`
    );
    expect(log).toContain(
      `METHOD=DELETE\nURL=https://example.com/query/${queryId}`
    );
  });

  test('lists running queries as a table', async () => {
    const queries = {
      queries: [
        {
          id: '11111111-2222-3333-4444-555555555555',
          started_at: '2026-11-05T17:49:18Z',
        },
        {
          id: '22222222-3333-4444-5555-666666666666',
          started_at: '2026-11-05T17:50:00Z',
        },
      ],
    };
    workspace.writeMocks([
      {
        urlPattern: '/queries',
        method: 'GET',
        body: JSON.stringify(queries),
      },
    ]);

    const harness = await runCommandWithTestRuntime(['query', 'list'], {
      debug: false,
      json: false,
      agent: false,
    });

    expect(workspace.readHttpLog()).toContain(
      'METHOD=GET\nURL=https://example.com/queries'
    );
    const output = harness.stdout.join('');
    expect(output.indexOf('11111111-2222-33')).toBeLessThan(
      output.indexOf('22222222-3333-44')
    );
    expect(output).toContain('2026-11-05T17:49:18Z');
    expect(output).toContain('2026-11-05T17:50:00Z');
    expect(output).toContain('started_at');
  });

  test('prints a message when no queries are running', async () => {
    workspace.writeMocks([
      {
        urlPattern: '/queries',
        method: 'GET',
        body: '{"queries":[]}',
      },
    ]);

    const harness = await runCommandWithTestRuntime(['query', 'list'], {
      debug: false,
      json: false,
      agent: false,
    });

    expect(harness.stdout.join('')).toBe('No running queries.');
  });

  test('passes through the running query list as JSON', async () => {
    const queries = {
      queries: [
        {
          id: '11111111-2222-3333-4444-555555555555',
          started_at: '2026-11-05T17:49:18Z',
        },
      ],
    };
    workspace.writeMocks([
      {
        urlPattern: '/queries',
        method: 'GET',
        body: JSON.stringify(queries),
      },
    ]);

    const harness = await runCommandWithTestRuntime(['query', 'list']);

    expect(JSON.parse(harness.stdout.join(''))).toEqual(queries);
  });

  test('requires a query id for show instead of running bare show as SQL', async () => {
    expect(runCommandWithTestRuntime(['query', 'show'])).rejects.toThrow(
      'Missing required argument: query-id.'
    );
  });

  test('sends a statement read from @file', async () => {
    const sqlPath = workspace.writeFile(
      'report.sql',
      'SELECT id FROM analytics.main.users\n'
    );
    workspace.writeMocks([
      { urlPattern: '/query', method: 'POST', body: QUERY_RESPONSE },
    ]);

    await runCommandWithTestRuntime(['query', `@${sqlPath}`]);

    expect(JSON.parse(workspace.readPayloads()[0] ?? '')).toEqual({
      statement: 'SELECT id FROM analytics.main.users\n',
      compute_size: 'AUTO',
    });
  });
  test('ignores the deprecated cancel session id with a warning', async () => {
    const queryId = 'query-1';
    workspace.writeMocks([
      {
        urlPattern: `/query/${queryId}`,
        method: 'DELETE',
        body: '{"cancelled":true}',
      },
    ]);

    const result = await runCommandWithTestRuntime([
      'query',
      'cancel',
      queryId,
      '--session-id',
      'session-1',
    ]);

    expect(JSON.parse(result.stdout.join(''))).toEqual({ cancelled: true });
    expect(result.stderr.map(line => JSON.parse(line))).toEqual([
      {
        warning: true,
        code: 'deprecated',
        message:
          '--session-id is deprecated. It has no effect: queries are cancelled by id alone. Remove it.',
      },
    ]);
    expect(workspace.readHttpLog()).toContain(
      `METHOD=DELETE\nURL=https://example.com/query/${queryId}\n`
    );
  });

  test('URL-encodes query identifiers', async () => {
    const queryId = 'query/id+special';
    const encodedQueryId = encodeURIComponent(queryId);
    workspace.writeMocks([
      {
        urlPattern: `/query/${encodedQueryId}`,
        method: 'DELETE',
        body: '{"cancelled":true}',
      },
    ]);

    await runCommandWithTestRuntime(['query', 'cancel', queryId]);

    expect(workspace.readHttpLog()).toContain(
      `URL=https://example.com/query/${encodedQueryId}`
    );
  });
});

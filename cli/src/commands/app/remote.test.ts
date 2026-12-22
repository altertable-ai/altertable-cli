import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { runCommandWithTestRuntime } from '@/test-utils/cli.ts';
import {
  createLakehouseTestWorkspace,
  type LakehouseTestWorkspace,
} from '@/test-utils/lakehouse.ts';

let workspace: LakehouseTestWorkspace;

beforeEach(() => {
  workspace = createLakehouseTestWorkspace('app-remote');
  process.env.ALTERTABLE_API_KEY = 'atm_test';
  process.env.ALTERTABLE_ENV = 'env-1';
  process.env.ALTERTABLE_MANAGEMENT_API_BASE = 'https://app.example.com';
});

afterEach(() => {
  delete process.env.ALTERTABLE_API_KEY;
  delete process.env.ALTERTABLE_ENV;
  delete process.env.ALTERTABLE_MANAGEMENT_API_BASE;
  workspace.cleanup();
});

const INDEX_TSX =
  'export default function App() { return <div>Hello</div>; }\n';

function writeAppFile() {
  return workspace.writeFile('index.tsx', INDEX_TSX);
}

describe('app validate', () => {
  test('treats null diagnostics as none', async () => {
    const file = writeAppFile();
    workspace.writeMocks([
      {
        urlPattern: '/data_apps/validate',
        method: 'POST',
        body: '{"errors":null,"warnings":null}',
      },
    ]);

    const result = await runCommandWithTestRuntime(
      ['app', 'validate', '--file', file],
      { debug: false, json: false, agent: false }
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout.join('')).toContain('Data app is valid.');
  });

  test('posts the source from disk and exits non-zero when the API returns errors', async () => {
    const file = writeAppFile();
    workspace.writeMocks([
      {
        urlPattern: '/data_apps/validate',
        method: 'POST',
        body: JSON.stringify({
          errors: [
            {
              message: 'Unexpected token',
              line: 3,
              column: 7,
              source: 'esbuild',
            },
          ],
          warnings: [],
        }),
      },
    ]);

    const result = await runCommandWithTestRuntime(
      ['app', 'validate', '--file', file],
      {
        debug: false,
        json: true,
        agent: false,
      }
    );

    expect(result.exitCode).toBe(6);
    expect(JSON.parse(result.stdout[0]!)).toEqual({
      errors: [
        { message: 'Unexpected token', line: 3, column: 7, source: 'esbuild' },
      ],
      warnings: [],
    });
    expect(JSON.parse(workspace.readPayloads()[0]!)).toEqual({
      index_tsx: INDEX_TSX,
    });
  });

  test('reports a valid app', async () => {
    const file = writeAppFile();
    workspace.writeMocks([
      {
        urlPattern: '/data_apps/validate',
        method: 'POST',
        body: JSON.stringify({ errors: [], warnings: [] }),
      },
    ]);

    const result = await runCommandWithTestRuntime(
      ['app', 'validate', '--file', file],
      {
        debug: false,
        json: false,
        agent: false,
      }
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout.join('\n')).toContain('Data app is valid.');
  });
});

describe('app publish', () => {
  test('creates a data app from source', async () => {
    const file = writeAppFile();
    workspace.writeMocks([
      {
        urlPattern: '/environments/env-1/data_apps',
        method: 'POST',
        body: JSON.stringify({
          data_app: {
            slug: 'APP-1',
            url: 'https://app.example.com/apps/APP-1',
            title: 'Revenue explorer',
          },
        }),
      },
    ]);

    const result = await runCommandWithTestRuntime(
      ['app', 'publish', '--title', 'Revenue explorer', '--file', file],
      { debug: false, json: true, agent: false }
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout[0]!)).toEqual({
      slug: 'APP-1',
      url: 'https://app.example.com/apps/APP-1',
    });
    expect(JSON.parse(workspace.readPayloads()[0]!)).toMatchObject({
      title: 'Revenue explorer',
      index_tsx: INDEX_TSX,
    });
  });
});

describe('app pull', () => {
  function mockDataApp() {
    workspace.writeMocks([
      {
        urlPattern: '/environments/env-1/data_apps/APP-1',
        method: 'GET',
        body: JSON.stringify({
          data_app: {
            slug: 'APP-1',
            url: 'https://app.example.com/apps/APP-1',
            title: 'Revenue explorer',
            index_tsx: INDEX_TSX,
          },
        }),
      },
    ]);
  }

  test('writes the source of a data app to a file, creating its directory', async () => {
    mockDataApp();
    const file = join(workspace.home, 'apps', 'revenue.tsx');

    const result = await runCommandWithTestRuntime(
      ['app', 'pull', 'APP-1', '--file', file],
      { debug: false, json: true, agent: false }
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout[0]!)).toEqual({
      slug: 'APP-1',
      title: 'Revenue explorer',
      url: 'https://app.example.com/apps/APP-1',
      file,
    });
    expect(readFileSync(file, 'utf8')).toBe(INDEX_TSX);
  });

  test('keeps an existing file unless --force is passed', async () => {
    mockDataApp();
    const file = workspace.writeFile('index.tsx', 'local edits\n');

    const error = await runCommandWithTestRuntime([
      'app',
      'pull',
      'APP-1',
      '--file',
      file,
    ]).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      `${file} already exists. Pass --force to overwrite it, or --file to write elsewhere.`
    );
    expect(readFileSync(file, 'utf8')).toBe('local edits\n');

    const result = await runCommandWithTestRuntime(
      ['app', 'pull', 'APP-1', '--file', file, '--force'],
      { debug: false, json: false, agent: false }
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout.join('\n')).toContain(
      `Pulled Revenue explorer (APP-1) to ${file}.`
    );
    const hints = result.stderr.join('\n');
    expect(hints).toContain(`altertable app dev --file ${file}`);
    expect(hints).toContain(`altertable app update APP-1 --file ${file}`);
    expect(readFileSync(file, 'utf8')).toBe(INDEX_TSX);
  });

  test('names the app and environment when the app does not exist', async () => {
    workspace.writeMocks([
      {
        urlPattern: '/environments/env-1/data_apps/APP-404',
        method: 'GET',
        status: 404,
        body: JSON.stringify({ error: 'Not found' }),
      },
    ]);
    const file = join(workspace.home, 'index.tsx');

    const error = await runCommandWithTestRuntime([
      'app',
      'pull',
      'APP-404',
      '--file',
      file,
    ]).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'Data app APP-404 was not found in environment env-1.'
    );
    expect(existsSync(file)).toBe(false);
  });

  test('prints the source to stdout with --file -', async () => {
    mockDataApp();

    const result = await runCommandWithTestRuntime(
      ['app', 'pull', 'APP-1', '--file', '-'],
      { debug: false, json: false, agent: false }
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout.join('')).toBe(INDEX_TSX);
  });
});

describe('app update', () => {
  test('rejects an app URL where a slug is required', async () => {
    const error = await runCommandWithTestRuntime([
      'app',
      'update',
      'https://app.example.com/apps/APP-1',
      '--title',
      'Stories',
    ]).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'Provide a data app slug, e.g. APP-1.'
    );
  });

  test('patches only the provided fields', async () => {
    const file = writeAppFile();
    workspace.writeMocks([
      {
        urlPattern: '/data_apps/APP-1',
        method: 'PATCH',
        body: JSON.stringify({
          data_app: {
            slug: 'APP-1',
            url: 'https://app.example.com/apps/APP-1',
            title: 'Stories',
          },
        }),
      },
    ]);

    const result = await runCommandWithTestRuntime(
      ['app', 'update', 'APP-1', '--file', file],
      {
        debug: false,
        json: true,
        agent: false,
      }
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout[0]!)).toEqual({
      slug: 'APP-1',
      url: 'https://app.example.com/apps/APP-1',
    });
    expect(JSON.parse(workspace.readPayloads()[0]!)).toEqual({
      index_tsx: INDEX_TSX,
    });
  });

  test('requires at least one field to change', async () => {
    const error = await runCommandWithTestRuntime([
      'app',
      'update',
      'APP-1',
    ]).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'Provide at least one of --title, --description, or --file.'
    );
  });
});

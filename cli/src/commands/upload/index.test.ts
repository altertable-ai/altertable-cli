import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';

import { runCommandWithTestRuntime } from '@/test-utils/cli.ts';
import {
  createLakehouseTestWorkspace,
  type LakehouseTestWorkspace,
} from '@/test-utils/lakehouse.ts';

let workspace: LakehouseTestWorkspace;

beforeEach(() => {
  workspace = createLakehouseTestWorkspace('upload-command');
});

afterEach(() => workspace.cleanup());

describe('upload command', () => {
  test('sends the mode without logging file contents', async () => {
    const uploadFile = workspace.writeFile(
      'data.csv',
      'id,name\n1,Harbor Studio'
    );
    workspace.writeMocks([
      { urlPattern: '/upload', method: 'POST', body: '{"ok":true}' },
    ]);

    await runCommandWithTestRuntime([
      'upload',
      uploadFile,
      '--to',
      'memory.main.users',
      '--mode',
      'overwrite',
    ]);

    const log = workspace.readHttpLog();
    expect(log).toContain('URL=https://example.com/upload?');
    expect(log).toContain('mode=overwrite');
    expect(log).toContain('PAYLOAD=@blob');
    expect(log).not.toContain('id,name');
  });

  test('sends the content type of the file extension or --format', async () => {
    const contentTypes: (string | null)[] = [];
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request) {
        contentTypes.push(request.headers.get('content-type'));
        return Response.json({ ok: true });
      },
    });
    delete process.env.ALTERTABLE_MOCK_HTTP_FILE;
    process.env.ALTERTABLE_API_BASE = server.url.origin;
    const upload = (name: string, ...flags: string[]) =>
      runCommandWithTestRuntime([
        'upload',
        workspace.writeFile(name, 'content'),
        '--to',
        'memory.main.users',
        ...flags,
      ]);
    try {
      await upload('data.CSV');
      await upload('data.JSON');
      await upload('data.parquet');
      await upload('data.txt', '--format', 'csv');
      expect(upload('data.xml')).rejects.toThrow(
        'Could not infer the input format'
      );
    } finally {
      await server.stop(true);
    }

    expect(contentTypes).toEqual([
      'text/csv',
      'application/json',
      'application/vnd.apache.parquet',
      'text/csv',
    ]);
  });

  test('rejects missing files and directories', async () => {
    const directory = workspace.createDirectory('directory');
    const baseArgs = ['upload'];

    const belowFile = join(workspace.writeFile('data.csv', ''), 'nested.csv');

    for (const file of [
      `${workspace.home}/missing.csv`,
      directory,
      belowFile,
    ]) {
      try {
        await runCommandWithTestRuntime([
          ...baseArgs,
          file,
          '--to',
          'memory.main.users',
        ]);
        throw new Error('Expected upload to reject an invalid file');
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toContain('File not found');
      }
    }
  });
});

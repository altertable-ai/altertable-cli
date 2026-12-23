import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { runCommandWithTestRuntime } from '@/test-utils/cli.ts';
import {
  createLakehouseTestWorkspace,
  type LakehouseTestWorkspace,
} from '@/test-utils/lakehouse.ts';

const human = { debug: false, json: false, agent: false };
const agent = { debug: false, json: false, agent: true };

const spec = {
  type: 'chart',
  x: 'day',
  series: [{ id: 'revenue', label: 'Revenue', value: 'revenue', mark: 'bar' }],
};
const rows = [
  ['2026-11-01', 1200],
  ['2026-11-02', 1350.5],
];

let workspace: LakehouseTestWorkspace;
let specPath: string;
let outputPath: string;

beforeEach(() => {
  workspace = createLakehouseTestWorkspace('query-visualization');
  specPath = workspace.writeFile('spec.json', JSON.stringify(spec));
  outputPath = join(workspace.home, 'revenue.html');
});

afterEach(() => workspace.cleanup());

function mockResult(
  resultRows: readonly (readonly unknown[])[],
  metadata: Record<string, unknown> = { rows_limit: null }
): void {
  const columns = [
    { name: 'day', type: 'DATE' },
    { name: 'revenue', type: 'DOUBLE' },
  ];
  workspace.writeMocks([
    {
      urlPattern: '/query',
      method: 'POST',
      body: [metadata, columns, ...resultRows]
        .map(line => JSON.stringify(line))
        .join('\n'),
    },
  ]);
}

function visualize(args: string[], context = human) {
  return runCommandWithTestRuntime(
    ['query', 'SELECT 1', '--visualization', specPath, ...args],
    context
  );
}

describe('query --visualization', () => {
  test.each([
    ['human', human],
    ['agent', agent],
  ])('writes the chart to --output in %s mode', async (_mode, context) => {
    mockResult(rows);

    const harness = await visualize(
      ['--title', 'Daily revenue', '--output', outputPath],
      context
    );

    expect(harness.stdout).toEqual([]);
    expect(harness.stderr).toEqual([]);
    const html = readFileSync(outputPath, 'utf8');
    expect(html).toStartWith('<!doctype html>');
    expect(html).toContain('Daily revenue');
    expect(html).toContain('{"day":"2026-11-02","revenue":1350.5}');
  });

  test.each([
    ['light by default', [], 'light'],
    ['light with --theme=light', ['--theme=light'], 'light'],
    ['dark with --theme=dark', ['--theme=dark'], 'dark'],
    ['dark with --theme dark', ['--theme', 'dark'], 'dark'],
  ])('draws the page %s', async (_name, args, theme) => {
    mockResult(rows);

    await visualize([...args, '--output', outputPath]);

    expect(readFileSync(outputPath, 'utf8')).toContain(`"theme":"${theme}"`);
  });

  test('draws a result below the row limit of the server', async () => {
    mockResult(rows, { rows_limit: 3 });

    await visualize(['--output', outputPath]);

    expect(existsSync(outputPath)).toBe(true);
  });

  test.each([
    {
      name: 'a result cut at the row limit',
      result: rows,
      metadata: { rows_limit: 2 },
      message: 'The server limited the result to 2 rows',
    },
    {
      name: 'an empty result',
      result: [],
      message: 'The query returned no rows to draw.',
    },
    {
      name: 'a column of the wrong kind',
      result: [['2026-11-01', 'a lot']],
      message: 'series.0.value: Expected a measure column named "revenue"',
    },
  ])(
    'refuses $name and writes no file',
    async ({ result, metadata, message }) => {
      mockResult(result, metadata);

      expect(visualize(['--output', outputPath])).rejects.toThrow(message);
      expect(existsSync(outputPath)).toBe(false);
    }
  );

  test('names an unknown column and lists those of the result', async () => {
    mockResult(rows);
    workspace.writeFile('spec.json', JSON.stringify({ ...spec, x: 'date' }));

    expect(visualize(['--output', outputPath])).rejects.toMatchObject({
      message: expect.stringContaining('column named "date"'),
      details: 'Result columns: day (DATE), revenue (DOUBLE)',
      exitCode: 1,
    });
  });

  describe('before running the query', () => {
    afterEach(() => {
      expect(existsSync(join(workspace.home, 'http.log'))).toBe(false);
    });

    test.each([
      ['malformed JSON', '{', 'Cannot read the visualization spec: '],
      [
        'an incomplete spec',
        '{"type":"chart","x":"day"}',
        'The visualization spec is invalid: series:',
      ],
      ['an unknown type', '{"type":"radar"}', 'received "radar"'],
    ])('rejects %s', async (_name, content, message) => {
      workspace.writeFile('spec.json', content);

      expect(visualize(['--output', outputPath])).rejects.toThrow(message);
    });

    test('rejects a missing spec file', async () => {
      specPath = join(workspace.home, 'missing.json');

      expect(visualize(['--output', outputPath])).rejects.toThrow(
        `Cannot read the visualization spec: ${specPath}`
      );
    });

    test.each(['revenue.png', 'revenue.PNG'])(
      'rejects %s as the output',
      async output => {
        expect(visualize(['--output', output])).rejects.toThrow(
          'PNG is not supported yet'
        );
      }
    );

    test.each([
      ['--format', 'csv'],
      ['--format', 'markdown'],
      ['--layout', 'table'],
      ['--columns', 'day'],
      ['--max-width', '20'],
      ['--pager', 'never'],
    ])('rejects %s %s', async (flag, value) => {
      expect(visualize([flag, value])).rejects.toThrow(
        `${flag} cannot be used with --visualization.`
      );
    });

    test('requires --output', async () => {
      expect(visualize([])).rejects.toThrow(
        '--visualization requires --output, e.g. --output chart.html.'
      );
    });

    test.each([
      ['--title', 'Revenue'],
      ['--theme', 'light'],
    ])('rejects %s without --visualization', async (flag, value) => {
      expect(
        runCommandWithTestRuntime(['query', 'SELECT 1', flag, value])
      ).rejects.toThrow(`${flag} requires --visualization.`);
    });

    test('rejects an unknown theme', async () => {
      expect(
        visualize(['--theme=auto', '--output', outputPath])
      ).rejects.toThrow('--theme must be one of: light, dark.');
    });

    test('rejects an empty --visualization path', async () => {
      specPath = '';

      expect(visualize([])).rejects.toThrow(
        '--visualization requires a file path.'
      );
    });
  });
});

import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parseLakehouseQueryResponse } from '@/lib/lakehouse-ndjson.ts';
import { defaultDisplayOptions } from '@/lib/query-format.ts';
import { renderQueryOutput, writeQueryOutput } from '@/lib/query-output.ts';
import { createCliRuntime } from '@/lib/runtime.ts';

function csv(columns: string[], rows: unknown[][]): string {
  return renderQueryOutput(
    { metadata: {}, columns, rows },
    'csv',
    defaultDisplayOptions()
  );
}

describe('CSV', () => {
  test('starts with a header row', () => {
    const result = parseLakehouseQueryResponse(
      ['{}', '["id","name"]', '[1,"Harbor Studio"]', '[2,null]'].join('\n')
    );
    expect(renderQueryOutput(result, 'csv', defaultDisplayOptions())).toBe(
      'id,name\n1,Harbor Studio\n2,'
    );
  });

  test('takes the header from object rows without declared columns', () => {
    const rows = [{ id: 1, name: 'Harbor Studio' }];
    expect(
      renderQueryOutput(
        { metadata: {}, columns: [], rows },
        'csv',
        defaultDisplayOptions()
      )
    ).toBe('id,name\n1,Harbor Studio');
  });

  test('quotes commas, quotes, and line breaks', () => {
    expect(csv(['a,b'], [['say "hi",\nworld — café'], ['plain']])).toBe(
      '"a,b"\n"say ""hi"",\nworld — café"\nplain'
    );
  });

  test('keeps nested values whole', () => {
    const value = { key: 'x'.repeat(500), nested: { deep: true } };
    const cell = csv(['payload'], [[value]]).split('\n')[1] ?? '';
    expect(JSON.parse(cell.slice(1, -1).replaceAll('""', '"'))).toEqual(value);
  });
});

test('--output receives the whole result as text with a final line break', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'altertable-query-output-'));
  const outputPath = join(directory, 'result');
  const result = {
    metadata: { init_time_ms: 42 },
    columns: ['payload'],
    rows: [{ payload: { value: 'x'.repeat(500) } }],
  };
  async function write(json: boolean): Promise<string> {
    const { output } = createCliRuntime({ debug: false, json, agent: false });
    await writeQueryOutput(result, output, {
      format: 'markdown',
      displayOptions: defaultDisplayOptions(),
      pagerMode: 'never',
      outputPath,
    });
    return readFileSync(outputPath, 'utf8');
  }
  try {
    const json = await write(true);
    expect(JSON.parse(json)).toEqual(result);
    expect(json).toEndWith('}\n');
    expect(await write(false)).toEndWith('<!-- 1 row in 42ms -->\n');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

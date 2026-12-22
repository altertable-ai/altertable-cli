import { describe, expect, test } from 'bun:test';

import { CliError } from '@/lib/errors.ts';
import { parseQueryOutputOptions } from '@/lib/query-output-args.ts';

describe('parseQueryOutputOptions', () => {
  test('composes explicit query presentation settings', () => {
    const options = parseQueryOutputOptions(
      {
        layout: 'line',
        columns: 'id, name',
        'max-width': '24',
        pager: 'never',
      },
      {
        agent: false,
        explicitOptions: new Set(['max-width', 'pager']),
      }
    );

    expect(options).toMatchObject({
      displayOptions: {
        layout: 'line',
        columns: ['id', 'name'],
        maxColumnWidth: 24,
      },
      pagerMode: 'never',
    });
  });

  test('rejects incompatible or out-of-range presentation settings', () => {
    for (const run of [
      () =>
        parseQueryOutputOptions(
          {},
          { agent: true, explicitOptions: new Set(['layout']) }
        ),
      () =>
        parseQueryOutputOptions(
          { 'max-width': '4' },
          { agent: false, explicitOptions: new Set(['max-width']) }
        ),
    ]) {
      expect(run).toThrow(CliError);
    }
  });
});

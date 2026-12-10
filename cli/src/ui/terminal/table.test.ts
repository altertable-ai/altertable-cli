import { afterEach, describe, expect, test } from 'bun:test';

import { formatApiRoutes } from '@/commands/api/lib/render.ts';
import { brightfold } from '@/test-utils/world.ts';
import { span } from '@/ui/document.ts';
import {
  setTerminalColorMode,
  getVisibleTextWidth,
} from '@/ui/terminal/styles.ts';
import { renderFixedTable } from '@/ui/terminal/table.ts';

const originalAltertableColor = process.env.ALTERTABLE_COLOR;
const originalOscHyperlink = process.env.OSC_HYPERLINK;
const originalStdoutIsTTY = process.stdout.isTTY;

afterEach(() => {
  setTerminalColorMode(undefined);
  if (originalAltertableColor === undefined) {
    delete process.env.ALTERTABLE_COLOR;
  } else {
    process.env.ALTERTABLE_COLOR = originalAltertableColor;
  }
  if (originalOscHyperlink === undefined) {
    delete process.env.OSC_HYPERLINK;
  } else {
    process.env.OSC_HYPERLINK = originalOscHyperlink;
  }
  Object.defineProperty(process.stdout, 'isTTY', {
    value: originalStdoutIsTTY,
    configurable: true,
  });
});

describe('renderFixedTable', () => {
  test('computes column widths from header and cell values', () => {
    const output = renderFixedTable(
      [{ name: brightfold.accounts[0].name, role: 'admin' }],
      [
        { header: 'NAME', cell: row => row.name },
        { header: 'ROLE', cell: row => row.role },
      ]
    );
    expect(output).toBe('NAME           ROLE \nHarbor Studio  admin');
  });

  test('pads columns to minWidth', () => {
    const output = renderFixedTable(
      [{ label: 'ab', value: 'x' }],
      [
        { header: 'LABEL', cell: row => row.label, minWidth: 8 },
        { header: 'VALUE', cell: row => row.value },
      ]
    );
    expect(output).toBe('LABEL     VALUE\nab        x    ');
  });

  test('truncates cells when maxWidth is set', () => {
    const output = renderFixedTable(
      [{ label: 'abcdefghijklmnopqrstuvwxyz' }],
      [{ header: 'LABEL', cell: row => row.label, maxWidth: 10 }]
    );
    expect(output).toContain('abcdefghi…');
    expect(output).not.toContain('abcdefghijklmnopqrstuvwxyz');
  });

  test('sizes and truncates semantic spans by visible text', () => {
    setTerminalColorMode('always');
    const output = renderFixedTable(
      [{ label: 'abcdefghijklmnopqrstuvwxyz' }],
      [
        {
          header: 'LABEL',
          cell: row => [span(row.label, 'accent')],
          maxWidth: 10,
        },
      ]
    );

    expect(output).toContain('\u001b[96mabcdefghi…');
    expect(getVisibleTextWidth(output.split('\n')[1] ?? '')).toBe(10);
  });

  test('measures the rendered fallback for labeled links', () => {
    setTerminalColorMode('never');
    process.env.OSC_HYPERLINK = '0';
    const output = renderFixedTable(
      [{ label: 'Docs', url: 'https://example.com' }],
      [{ header: 'LINK', cell: row => [span(row.label, 'accent', row.url)] }]
    );

    expect(output.split('\n')[1]).toBe('Docs (https://example.com)');
  });

  test('returns empty message for no rows', () => {
    expect(
      renderFixedTable([], [{ header: 'ID', cell: () => '' }], 'No rows.')
    ).toBe('No rows.');
  });

  test('inserts a blank line between grouped rows', () => {
    const output = renderFixedTable(
      [
        { group: 'a', name: 'first' },
        { group: 'a', name: 'second' },
        { group: 'b', name: 'third' },
      ],
      [{ header: 'NAME', cell: row => row.name }],
      'No rows.',
      { groupBy: row => row.group }
    );
    const lines = output.split('\n');
    expect(lines).toEqual(['NAME  ', 'first ', 'second', '', 'third ']);
  });

  test('shrinks flex columns when the table exceeds terminal width', () => {
    const output = renderFixedTable(
      [{ label: 'abcdefghijklmnopqrstuvwxyz', code: '1234' }],
      [
        { header: 'LABEL', cell: row => row.label, flex: true },
        { header: 'CODE', cell: row => row.code },
      ],
      'No rows.',
      { terminalWidth: 20 }
    );
    expect(output).toContain('…');
    expect(output).toContain('1234');
  });

  test('keeps natural widths when horizontal scrolling is enabled', () => {
    const output = renderFixedTable(
      [{ label: 'abcdefghijklmnopqrstuvwxyz', code: '1234' }],
      [
        { header: 'LABEL', cell: row => row.label, flex: true },
        { header: 'CODE', cell: row => row.code },
      ],
      'No rows.',
      { terminalWidth: 20, horizontalScroll: true }
    );
    expect(output).toContain('abcdefghijklmnopqrstuvwxyz');
    expect(output).not.toContain('…');
  });

  test('sizes columns using visible width for wide characters', () => {
    const output = renderFixedTable(
      [{ label: '日本語', code: 'x' }],
      [
        { header: 'L', cell: row => row.label, flex: true },
        { header: 'C', cell: row => row.code },
      ],
      'No rows.',
      { terminalWidth: 7 }
    );
    for (const line of output.split('\n')) {
      expect(getVisibleTextWidth(line)).toBeLessThanOrEqual(7);
    }
  });
});

describe('formatApiRoutes', () => {
  test('renders method, path, operation, and summary columns', () => {
    const output = formatApiRoutes([
      {
        method: 'POST',
        path: '/environments',
        operationId: 'createEnvironment',
        summary: 'Create an environment',
      },
    ]);

    expect(output).toContain('METHOD');
    expect(output).toContain('PATH');
    expect(output).toContain('OPERATION');
    expect(output).toContain('SUMMARY');
    expect(output).toContain('POST');
    expect(output).toContain('/environments');
    expect(output).toContain('createEnvironment');
    expect(output).toContain('Create an environment');
  });

  test('colorizes HTTP methods when terminal color is enabled', () => {
    process.env.ALTERTABLE_COLOR = 'always';
    setTerminalColorMode('always');
    Object.defineProperty(process.stdout, 'isTTY', {
      value: true,
      configurable: true,
    });
    const output = formatApiRoutes([
      {
        method: 'DELETE',
        path: '/items',
        operationId: 'deleteItem',
        summary: 'Delete an item',
      },
    ]);
    expect(output).toContain('\u001b[31mDELETE\u001b[39m');
  });

  test('keeps long routes on one horizontally scrollable row', () => {
    const output = formatApiRoutes(
      [
        {
          method: 'POST',
          path: '/service_accounts/{service_account_id}/environments/{environment_id}/credentials',
          operationId: 'createServiceAccountCredential',
          summary:
            'Create a credential for a service account (returns the password once)',
        },
      ],
      'No operations found.',
      { terminalWidth: 80 }
    );

    const lines = output.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(
      '/service_accounts/{service_account_id}/environments/{environment_id}/credentials'
    );
    expect(lines[1]).toContain('createServiceAccountCredential');
    expect(lines[1]).toContain('Create a credential for a service account');
  });

  test('does not truncate long paths on very narrow terminals', () => {
    const output = formatApiRoutes(
      [
        {
          method: 'DELETE',
          path: '/service_accounts/{service_account_id}/environments/{environment_id}/credentials/{id}',
          operationId: 'revokeServiceAccountCredential',
          summary: "Revoke a service account's credential",
        },
      ],
      'No operations found.',
      { terminalWidth: 40 }
    );

    expect(output).not.toContain('…');
    expect(output).toContain(
      '/service_accounts/{service_account_id}/environments/{environment_id}/credentials/{id}'
    );
    expect(output).toContain('revokeServiceAccountCredential');
  });

  test('inserts a blank line between routes with different path roots', () => {
    const output = formatApiRoutes([
      {
        method: 'GET',
        path: '/environments/{id}',
        operationId: 'getEnvironment',
        summary: 'Get an environment by ID or slug',
      },
      {
        method: 'POST',
        path: '/service_accounts',
        operationId: 'createServiceAccount',
        summary: 'Create a service account',
      },
    ]);

    const lines = output.split('\n');
    const environmentSummaryIndex = lines.findIndex(line =>
      line.includes('Get an environment by ID or slug')
    );
    const serviceAccountMethodIndex = lines.findIndex(line =>
      line.includes('/service_accounts')
    );
    expect(environmentSummaryIndex).toBeGreaterThanOrEqual(0);
    expect(serviceAccountMethodIndex).toBeGreaterThan(environmentSummaryIndex);
    expect(lines[serviceAccountMethodIndex - 1]).toBe('');
  });

  test('wraps route list without a section title', () => {
    const output = formatApiRoutes([
      {
        method: 'GET',
        path: '/whoami',
        operationId: 'whoami',
        summary: 'Identify the authenticated principal',
      },
    ]);
    expect(output).not.toContain('API ROUTES');
    expect(output).toContain('METHOD');
    expect(output).toContain('/whoami');
  });
});

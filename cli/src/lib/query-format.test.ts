import { describe, expect, test, beforeEach, afterEach } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { configFile, kvSet } from '@/lib/config-files.ts';
import { parseLakehouseQueryResponse } from '@/lib/lakehouse-ndjson.ts';
import {
  defaultDisplayOptions,
  renderQueryHumanOutput,
  renderQueryMarkdown,
} from '@/lib/query-format.ts';
import {
  forceTerminalColorForTests,
  restoreTerminalState,
  snapshotTerminalState,
  type TerminalTestState,
} from '@/test-utils/terminal.ts';
import { getVisibleTextWidth } from '@/ui/terminal/styles.ts';

let terminalState: TerminalTestState | undefined;

function enableTerminalColorForTests(): void {
  terminalState = snapshotTerminalState();
  forceTerminalColorForTests();
}

function restoreTerminalColorForTests(): void {
  if (terminalState === undefined) {
    return;
  }
  restoreTerminalState(terminalState);
  terminalState = undefined;
}

const SAMPLE_NDJSON = [
  '{"statement":"SELECT 1","session_id":"abc","query_id":"def"}',
  '["id","name"]',
  '[1,"Harbor Studio"]',
  '[2,"Juniper Labs"]',
].join('\n');

const WIDE_RESULT = {
  metadata: {
    init_time_ms: 285,
    query_id: '019ee8e4-1d79-77d9-8693-1f67732b184d',
  },
  columns: ['uuid', 'event', 'input', 'timestamp', 'success', 'duration'],
  rows: [
    {
      uuid: '019ee8e4-1d79-77d9-8693-1f67732b184d',
      event: 'list_catalogs',
      input: '{"filter":"all","include_metadata":true}',
      timestamp: '2026-06-25T12:00:00Z',
      success: true,
      duration: 42,
    },
  ],
};

const AGENT_EVENTS_RESULT = {
  metadata: { init_time_ms: 137 },
  columns: [
    'uuid',
    'event',
    'timestamp',
    'duration_ms',
    'success',
    'error_message',
    'author_type',
    'author_id',
    'tool_name',
    'input',
  ],
  rows: [
    {
      uuid: '019ee8e4-1d79-77d9-8693-1f67732b184d',
      event: 'mcp_tool_call',
      timestamp: '2026-06-21T06:35:24.409Z',
      duration_ms: 285,
      success: true,
      error_message: null,
      author_type: 'Agent',
      author_id: '019c6610-ebab-784d-b72b-b89c44804e38',
      tool_name: 'list_catalogs',
      input:
        '{"catalog_names":["altertable","sample_data"],"level":"overview"}',
    },
  ],
};

const UUID = '019ee8e4-1d79-77d9-8693-1f67732b184d';

/** The text of one cell, without the truncation and padding of a table. */
function cellText(value: unknown): string {
  const markdown = renderQueryMarkdown({
    metadata: {},
    columns: ['value'],
    rows: [[value]],
  });
  return /^\| value \|\n\| --- \|\n\| (.*) \|/s.exec(markdown)?.[1] ?? '';
}

/** One value in a table whose column is `width` wide. */
function tableCell(value: unknown, width: number, name = 'v'): string {
  const table = renderQueryHumanOutput(
    { metadata: {}, columns: [name], rows: [[value]] },
    { layout: 'table', maxColumnWidth: width, terminalWidth: 80 }
  );
  return table.split('\n')[3]?.slice(2, -2) ?? '';
}

describe('cell values', () => {
  test('names missing and empty values', () => {
    expect(cellText(null)).toBe('NULL');
    expect(cellText(undefined)).toBe('NULL');
    expect(cellText('')).toBe('""');
  });

  test('keeps long values whole outside of tables', () => {
    const json =
      '{"catalog_names":["altertable","sample_data"],"level":"overview"}';
    expect(cellText(json)).toBe(json);
    expect(cellText(UUID)).toBe(UUID);
  });

  test('truncates table cells, and identifiers in the middle', () => {
    expect(tableCell('hello world', 8)).toBe('hello w…');
    expect(tableCell('{"level":"overview"}', 10)).toBe('{"level":…');
    expect(tableCell('{}', 10)).toBe('{}');
    expect(tableCell('日本語です', 8)).toBe('日本語…');
    expect(tableCell(UUID, 16)).toBe('019ee8e4…32b184d');
  });

  test('widens a column to show NULL and empty values', () => {
    expect(tableCell(null, 8, 'id')).toBe('NULL');
    expect(tableCell('', 8, 'v')).toBe('""');
  });

  test('redacts sensitive keys inside JSON string cells', () => {
    expect(
      cellText(
        '{"password":"secret","nested":{"access_token":"token-value"},"id":9007199254740993,"name":"safe"}'
      )
    ).toBe(
      '{"password":"[REDACTED]","nested":{"access_token":"[REDACTED]"},"id":9007199254740993,"name":"safe"}'
    );
  });

  test('replaces partial password masking with a fixed placeholder', () => {
    expect(cellText('password:********************************dfcd8')).toBe(
      'password: [MASKED]'
    );
  });

  test('escapes terminal controls', () => {
    expect(cellText('safe\u001b]0;spoofed\u0007\nnext')).toBe(
      'safe\\x1b]0;spoofed\\x07\\x0anext'
    );
  });

  test('colors values by type', () => {
    enableTerminalColorForTests();
    try {
      expect(tableCell(false, 8)).toContain('\u001b[90mfalse');
      expect(tableCell(true, 8)).toContain('\u001b[35mtrue');
      expect(tableCell('', 8)).toContain('\u001b[90m""');
      expect(
        tableCell('{"key":"value","n":42,"ok":true,"no":null}', 80)
      ).toContain(
        '{\u001b[96m"key"\u001b[39m:\u001b[34m"value"\u001b[39m,' +
          '\u001b[96m"n"\u001b[39m:\u001b[33m42\u001b[39m,' +
          '\u001b[96m"ok"\u001b[39m:\u001b[35mtrue\u001b[39m,' +
          '\u001b[96m"no"\u001b[39m:\u001b[90mnull\u001b[39m}'
      );
    } finally {
      restoreTerminalColorForTests();
    }
  });
});

describe('renderQueryHumanOutput', () => {
  const parsedResult = parseLakehouseQueryResponse(SAMPLE_NDJSON);
  let savedNoColor: string | undefined;

  beforeEach(() => {
    savedNoColor = process.env.NO_COLOR;
    process.env.NO_COLOR = '1';
  });

  afterEach(() => {
    if (savedNoColor === undefined) {
      delete process.env.NO_COLOR;
    } else {
      process.env.NO_COLOR = savedNoColor;
    }
  });

  test('narrow table unchanged for Harbor Studio/Juniper Labs sample', () => {
    const output = renderQueryHumanOutput(parsedResult, {
      layout: 'table',
      maxColumnWidth: 32,
      terminalWidth: 80,
    });
    expect(output).toContain('┌');
    expect(output).toContain('│');
    expect(output).toContain('id');
    expect(output).toContain('name');
    expect(output).toContain('Harbor Studio');
    expect(output).toContain('Juniper Labs');
  });

  test('truncates long string columns in table layout', () => {
    const result = {
      metadata: {},
      columns: ['label'],
      rows: [{ label: 'abcdefghijklmnopqrstuvwxyz' }],
    };
    const output = renderQueryHumanOutput(result, {
      layout: 'table',
      maxColumnWidth: 10,
      terminalWidth: 80,
    });
    expect(output).toContain('abcdefghi…');
    expect(output).not.toContain('abcdefghijklmnopqrstuvwxyz');
  });

  test('truncates UUID columns from the middle in table layout', () => {
    const output = renderQueryHumanOutput(
      {
        metadata: {},
        columns: ['uuid'],
        rows: [{ uuid: '019ee8e4-1d79-77d9-8693-1f67732b184d' }],
      },
      {
        layout: 'table',
        maxColumnWidth: 16,
        terminalWidth: 80,
      }
    );
    expect(output).toContain('019ee8e4…32b184d');
  });

  test('right-aligns numeric columns in table layout', () => {
    const result = {
      metadata: {},
      columns: ['event', 'duration_ms'],
      rows: [{ event: 'query', duration_ms: 42 }],
    };
    const output = renderQueryHumanOutput(result, {
      layout: 'table',
      maxColumnWidth: 32,
      terminalWidth: 80,
    });
    expect(output).toContain('│ query │          42 │');
  });

  test('keeps wide cells inside the rendered table frame', () => {
    const output = renderQueryHumanOutput(
      { metadata: {}, columns: ['値'], rows: [{ 値: '日本語' }] },
      { layout: 'table', maxColumnWidth: 4, terminalWidth: 80 }
    );

    const tableLines = output.split('\n').filter(line => /^[┌├│└]/u.test(line));
    expect(tableLines.some(line => line.includes('日…'))).toBe(true);
    expect(new Set(tableLines.map(getVisibleTextWidth)).size).toBe(1);
  });

  test('pads expanded labels by terminal width', () => {
    const output = renderQueryHumanOutput(
      {
        metadata: {},
        columns: ['日本語', 'id'],
        rows: [{ 日本語: 'value', id: 1 }],
      },
      { layout: 'line', maxColumnWidth: 32, terminalWidth: 80 }
    );

    expect(output).toContain('日本語: value');
    expect(output).toContain('id:     1');
  });

  test('auto layout picks line output when wider than terminal', () => {
    const output = renderQueryHumanOutput(WIDE_RESULT, {
      layout: 'auto',
      maxColumnWidth: 32,
      terminalWidth: 60,
    });
    expect(output).not.toContain('-[ record 1 ]-');
    expect(output).toContain('event:');
    expect(output).toContain('list_catalogs');
  });

  test('box mode renders wider than the terminal for horizontal scrolling', () => {
    const terminalWidth = 60;
    const output = renderQueryHumanOutput(AGENT_EVENTS_RESULT, {
      layout: 'table',
      maxColumnWidth: 32,
      terminalWidth,
    });
    expect(output).toContain('┌');
    expect(output.split('\n').some(line => line.length > terminalWidth)).toBe(
      true
    );
  });

  test('auto layout picks table output when terminal is wide enough', () => {
    const output = renderQueryHumanOutput(WIDE_RESULT, {
      layout: 'auto',
      maxColumnWidth: 32,
      terminalWidth: 200,
    });
    expect(output).toContain('uuid');
    expect(output).toContain('event');
    expect(output).not.toContain('-[ record 1 ]-');
  });

  test('column selection filters displayed columns', () => {
    const output = renderQueryHumanOutput(WIDE_RESULT, {
      layout: 'table',
      maxColumnWidth: 32,
      terminalWidth: 200,
      columns: ['uuid', 'event'],
    });
    expect(output).toContain('uuid');
    expect(output).toContain('event');
    expect(output).not.toContain('input');
    expect(output).not.toContain('timestamp');
  });

  test('column selection sets the order and ignores unknown names', () => {
    const result = {
      metadata: {},
      columns: ['a', 'b', 'c'],
      rows: [[1, 2, 3]],
    };
    expect(renderQueryMarkdown(result, ['c', 'x', 'a'])).toStartWith(
      '| c | a |\n| --- | --- |\n| 3 | 1 |'
    );
    expect(renderQueryMarkdown(result, ['x'])).toStartWith('| a | b | c |');
  });

  test('shows all columns by default on wide results', () => {
    const output = renderQueryHumanOutput(AGENT_EVENTS_RESULT, {
      layout: 'table',
      maxColumnWidth: 32,
      terminalWidth: 200,
    });
    expect(output).toContain('event');
    expect(output).toContain('tool_name');
    expect(output).toContain('author_id');
    expect(output).not.toContain('columns hidden');
  });

  test('renders all columns in table layout when terminal is wide enough', () => {
    const terminalWidth = 400;
    const output = renderQueryHumanOutput(AGENT_EVENTS_RESULT, {
      layout: 'table',
      maxColumnWidth: 32,
      terminalWidth,
    });
    expect(output).toContain('tool_name');
    expect(output).toContain('author_id');
    for (const line of output.split('\n')) {
      expect(getVisibleTextWidth(line)).toBeLessThanOrEqual(terminalWidth);
    }
  });

  test('line mode shows full values', () => {
    const output = renderQueryHumanOutput(AGENT_EVENTS_RESULT, {
      layout: 'line',
      maxColumnWidth: 32,
      terminalWidth: 120,
    });
    expect(output).toContain('author_id');
    expect(output).toContain('catalog_names');
  });

  test('line mode includes relative timestamps', () => {
    const timestamp = '2026-06-21T06:35:24.409Z';
    const nowMs = Date.parse('2026-06-27T12:00:00.000Z');
    const originalNow = Date.now;
    Date.now = () => nowMs;
    try {
      const output = renderQueryHumanOutput(
        {
          metadata: {},
          columns: ['event', 'timestamp'],
          rows: [{ event: 'mcp_tool_call', timestamp }],
        },
        {
          layout: 'line',
          maxColumnWidth: 80,
          terminalWidth: 120,
        }
      );
      expect(output).toContain(`${timestamp} 6 days ago`);
    } finally {
      Date.now = originalNow;
    }
  });

  test('colorizes line-mode labels and values when enabled', () => {
    enableTerminalColorForTests();
    try {
      const output = renderQueryHumanOutput(WIDE_RESULT, {
        layout: 'line',
        maxColumnWidth: 32,
        terminalWidth: 80,
      });
      expect(output).toContain('\u001b[2m');
      expect(output).toContain('\u001b[35m');
      expect(output).toContain('\u001b[33m');
      expect(output).toContain('\u001b[34m');
      expect(output).toContain('\u001b[96m');
      expect(output).toContain('\u001b[90m');
      expect(output).toContain('event');
      expect(output).toContain('list_catalogs');
    } finally {
      restoreTerminalColorForTests();
    }
  });

  test('keeps array row values aligned when columns are filtered', () => {
    const result = {
      metadata: {},
      columns: ['uuid', 'event', 'timestamp', 'author_id', 'input'],
      rows: [
        [
          '019ee8e4-1d79-77d9-8693-1f67732b184d',
          'mcp_tool_call',
          '2026-06-21T06:35:24.409Z',
          '019c6610-ebab-784d-b72b-b89c44804e38',
          '{}',
        ],
      ],
    };
    const output = renderQueryHumanOutput(result, {
      layout: 'line',
      maxColumnWidth: 80,
      terminalWidth: 120,
    });
    expect(output).toContain('event:');
    expect(output).toContain('mcp_tool_call');
    expect(output).toContain('timestamp:');
    expect(output).toContain('2026-06-21T06:35:24.409Z');
    expect(output).not.toMatch(/event:.*019ee8e4/);
  });

  test('uses row number separators instead of blank lines for multiple line-mode rows', () => {
    const result = {
      metadata: {},
      columns: ['event', 'timestamp', 'tool_name'],
      rows: [
        {
          event: 'mcp_tool_call',
          timestamp: '2026-06-21T06:35:24.409Z',
          tool_name: 'list_catalogs',
        },
        {
          event: 'mcp_tool_call',
          timestamp: '2026-06-21T06:35:25.518Z',
          tool_name: 'get_catalog',
        },
      ],
    };
    const output = renderQueryHumanOutput(result, {
      layout: 'line',
      maxColumnWidth: 80,
      terminalWidth: 120,
    });
    const ansiEscapePattern = new RegExp(
      `${String.fromCharCode(27)}\\[[0-9;]*m`,
      'g'
    );
    const plain = output.replace(ansiEscapePattern, '');
    expect(plain).toMatch(/#1\nevent:/);
    expect(plain).toMatch(/tool_name: list_catalogs\n#2\nevent:/);
  });

  test('omits row numbers for a single line-mode row', () => {
    const result = {
      metadata: {},
      columns: ['event', 'timestamp'],
      rows: [{ event: 'mcp_tool_call', timestamp: '2026-06-21T06:35:24.409Z' }],
    };
    const output = renderQueryHumanOutput(result, {
      layout: 'line',
      maxColumnWidth: 80,
      terminalWidth: 120,
    });
    expect(output).toContain('event:');
    expect(output).not.toContain('#1');
  });

  test('colorizes each scalar data type in line output', () => {
    enableTerminalColorForTests();
    try {
      const result = {
        metadata: {},
        columns: [
          'event',
          'timestamp',
          'success',
          'duration',
          'error_message',
          'input',
        ],
        rows: [
          {
            event: 'mcp_tool_call',
            timestamp: '2026-06-21T06:35:24.409Z',
            success: true,
            duration: 285,
            error_message: null,
            input: '{"catalog_names":["altertable"]}',
          },
        ],
      };
      const output = renderQueryHumanOutput(result, {
        layout: 'line',
        maxColumnWidth: 80,
        terminalWidth: 120,
      });
      expect(output).toContain('\u001b[34m');
      expect(output).toContain('\u001b[35m');
      expect(output).toContain('\u001b[33m');
      expect(output).toContain('\u001b[90m');
    } finally {
      restoreTerminalColorForTests();
    }
  });
});

describe('renderQueryMarkdown', () => {
  test('renders a pipe table with a summary comment', () => {
    expect(
      renderQueryMarkdown({
        metadata: { init_time_ms: 285, query_id: 'query-1' },
        columns: ['id', 'label'],
        rows: [{ id: 1, label: 'a|b|c' }],
      })
    ).toBe(
      [
        '| id | label |',
        '| --- | --- |',
        '| 1 | a\\|b\\|c |',
        '',
        '<!-- 1 row in 285ms  query_id: query-1 -->',
      ].join('\n')
    );
  });

  test('keeps very long strings inside JSON cells', () => {
    const long = 'x'.repeat(3_000_000);
    const result = {
      metadata: {},
      columns: ['payload'],
      rows: [[{ id: 1, long, last: 2 }]],
    };

    const output = renderQueryMarkdown(result);

    expect(output.includes(`{"id":1,"long":"${long}","last":2}`)).toBe(true);
  });

  test('keeps a markdown header on one line', () => {
    const output = renderQueryMarkdown({
      metadata: {},
      columns: ['first\nsecond'],
      rows: [[1]],
    });

    expect(output).toStartWith('| first second |\n| --- |');
  });

  test('sanitizes query IDs', () => {
    const result = {
      metadata: { query_id: 'query\u001b]0;spoofed\u0007' },
      columns: [],
      rows: [],
    };
    const queryId = 'query_id: query\\x1b]0;spoofed\\x07';

    expect(renderQueryMarkdown(result)).toBe(`<!-- 0 rows  ${queryId} -->`);
    expect(
      renderQueryHumanOutput(result, {
        layout: 'table',
        maxColumnWidth: 32,
        terminalWidth: 80,
      })
    ).toBe(`(no rows)\n\n0 rows  ${queryId}`);
  });
});

describe('defaultDisplayOptions', () => {
  let testHome = '';

  beforeEach(() => {
    testHome = mkdtempSync(join(tmpdir(), 'altertable-query-format-test-'));
    process.env.ALTERTABLE_CONFIG_HOME = testHome;
  });

  afterEach(() => {
    rmSync(testHome, { recursive: true, force: true });
    delete process.env.ALTERTABLE_CONFIG_HOME;
  });

  test('merges config defaults when present', () => {
    kvSet(configFile(), 'query_max_width', '24');
    kvSet(configFile(), 'query_layout', 'table');
    const options = defaultDisplayOptions();
    expect(options.maxColumnWidth).toBe(24);
    expect(options.layout).toBe('table');
  });
});

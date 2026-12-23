import {
  queryDefaultLayout,
  queryDefaultMaxColumnWidth,
  type QueryLayout,
} from '@/lib/config.ts';
import type {
  LakehouseQueryResult,
  LakehouseRow,
} from '@/lib/lakehouse-ndjson.ts';
import { pluralizeLabel } from '@/lib/pluralize.ts';
import {
  isTimestampValue,
  queryDataType,
  sqlDataType,
  type QueryDataType,
} from '@/lib/query-column-types.ts';
import {
  jsonTokens,
  redactPasswordFieldInText,
  redactSensitiveJsonText,
} from '@/lib/redact.ts';
import { formatRelativeTimestamp } from '@/lib/relative-time.ts';
import {
  span,
  type DisplaySpan,
  type DisplayTextStyle,
} from '@/ui/document.ts';
import {
  getTerminalWidth,
  getVisibleTextWidth,
  padVisibleText,
  renderDisplayText,
  truncateTerminalText,
  truncateTerminalTextMiddle,
  type TerminalTextAlignment,
} from '@/ui/terminal/styles.ts';

export type QueryDisplayOptions = {
  layout: QueryLayout;
  maxColumnWidth: number;
  terminalWidth: number;
  /** Names of the columns to show, in order; every column when omitted. */
  columns?: readonly string[];
};

export function defaultDisplayOptions(): QueryDisplayOptions {
  return {
    layout: queryDefaultLayout(),
    maxColumnWidth: queryDefaultMaxColumnWidth(),
    terminalWidth: getTerminalWidth(),
  };
}

export function renderQueryHumanOutput(
  result: LakehouseQueryResult,
  options: QueryDisplayOptions
): string {
  const body = renderQueryBody(
    result.rows,
    selectColumns(queryColumns(result), options.columns),
    options
  );
  const footer = queryFooter(result);
  return footer
    ? `${body}\n\n${renderDisplayText([span(footer, 'subtle')])}`
    : body;
}

export function renderQueryMarkdown(
  result: LakehouseQueryResult,
  selected?: readonly string[]
): string {
  const footer = queryFooter(result);
  const comment = footer && `<!-- ${renderDisplayText(footer)} -->`;
  const columns = selectColumns(queryColumns(result), selected);
  if (columns.length === 0 && result.rows.length === 0) {
    return comment || '(no rows)';
  }
  const table = [
    markdownRow(
      columns.map(({ name }) => renderDisplayText(name.replaceAll('\n', ' ')))
    ),
    markdownRow(columns.map(() => '---')),
    ...result.rows.map(row =>
      markdownRow(
        columns.map(column => {
          const spans = cellSpans(queryCellValue(row, column), column.type);
          return renderDisplayText(spans.map(({ text }) => text).join(''));
        })
      )
    ),
  ].join('\n');
  return comment ? `${table}\n\n${comment}` : table;
}

function markdownRow(cells: readonly string[]): string {
  return `| ${cells.map(cell => cell.replaceAll('|', '\\|')).join(' | ')} |`;
}

export type QueryColumn = { name: string; type?: string; index: number };

/** Columns the server declared, or the shape of the first row without them. */
export function queryColumns({
  columns,
  rows: [firstRow],
}: LakehouseQueryResult): QueryColumn[] {
  if (columns.length > 0) {
    return columns.map((column, index) => {
      if (typeof column === 'string') return { name: column, index };
      const { name, type } = column;
      return { name: name || `column_${index + 1}`, type, index };
    });
  }
  if (firstRow === undefined) return [];
  const names = Array.isArray(firstRow)
    ? firstRow.map((_value, index) => `column_${index + 1}`)
    : Object.keys(firstRow);
  return names.map((name, index) => ({ name, index }));
}

export function queryCellValue(
  row: LakehouseRow,
  { name, index }: QueryColumn
): unknown {
  return Array.isArray(row) ? row[index] : row[name];
}

/** Ignores unknown names, and the selection itself when nothing matches. */
function selectColumns(
  columns: QueryColumn[],
  selected: readonly string[] = []
): QueryColumn[] {
  const matches = selected.flatMap(
    name => columns.find(column => column.name === name) ?? []
  );
  return matches.length > 0 ? matches : columns;
}

function queryFooter({ metadata, rows }: LakehouseQueryResult): string {
  const { init_time_ms: initTimeMs, query_id: queryId } = metadata;
  const hasInitTime = typeof initTimeMs === 'number';
  if (rows.length === 0 && !hasInitTime && !queryId) return '';
  const count = pluralizeLabel(rows.length, 'row');
  return [
    hasInitTime ? `${count} in ${initTimeMs}ms` : count,
    ...(queryId ? [`query_id: ${queryId}`] : []),
  ].join('  ');
}

function renderQueryBody(
  rows: readonly LakehouseRow[],
  columns: readonly QueryColumn[],
  { layout, maxColumnWidth, terminalWidth }: QueryDisplayOptions
): string {
  const table =
    layout === 'line'
      ? undefined
      : renderQueryTable(
          rows,
          columns,
          maxColumnWidth,
          layout === 'table' ? Infinity : terminalWidth
        );
  return table ?? renderQueryRecords(rows, columns);
}

/** Returns undefined as soon as the table is known to exceed `maxTableWidth`. */
function renderQueryTable(
  rows: readonly LakehouseRow[],
  columns: readonly QueryColumn[],
  maxColumnWidth: number,
  maxTableWidth: number
): string | undefined {
  if (rows.length === 0 && columns.length === 0) return '(no rows)';
  const header = columns.map(({ name }) =>
    truncateTerminalText(
      renderDisplayText([span(name, 'accent')]),
      maxColumnWidth
    )
  );
  const widths = header.map(getVisibleTextWidth);
  // Each column has a space on both sides and a border on its right.
  const exceedsWidth = () =>
    widths.reduce((sum, width) => sum + width + 3, 1) > maxTableWidth;
  if (exceedsWidth()) return undefined;

  const cells: string[][] = [];
  for (const row of rows) {
    const rowCells = columns.map(column =>
      renderTableCell(queryCellValue(row, column), column.type, maxColumnWidth)
    );
    let grew = false;
    for (const [index, cell] of rowCells.entries()) {
      const width = getVisibleTextWidth(cell);
      if (width <= (widths[index] ?? 0)) continue;
      widths[index] = width;
      grew = true;
    }
    if (grew && exceedsWidth()) return undefined;
    cells.push(rowCells);
  }
  const alignments = columns.map(column => columnAlignment(rows, column));

  function rule(left: string, separator: string, right: string): string {
    const segments = widths.map(width => '─'.repeat(width + 2));
    return tableChrome(`${left}${segments.join(separator)}${right}`);
  }
  const border = tableChrome('│');
  function line(lineCells: readonly string[]): string {
    const padded = lineCells.map(
      (cell, index) =>
        ` ${padVisibleText(cell, widths[index] ?? 0, alignments[index])} `
    );
    return `${border}${padded.join(border)}${border}`;
  }

  return [
    rule('┌', '┬', '┐'),
    line(header),
    rule('├', '┼', '┤'),
    ...cells.map(line),
    rule('└', '┴', '┘'),
  ].join('\n');
}

function tableChrome(text: string): string {
  return renderDisplayText([span(text, 'subtle')]);
}

function renderTableCell(
  value: unknown,
  sqlType: string | undefined,
  maxWidth: number
): string {
  let spans = cellSpans(value, sqlType);
  if (spans.length === 1 && queryDataType(value, sqlType) === 'uuid') {
    // Both ends of an identifier help to tell it apart.
    spans = spans.map(item => ({
      ...item,
      text: truncateTerminalTextMiddle(item.text, maxWidth),
    }));
  }
  return truncateTerminalText(renderDisplayText(spans), maxWidth);
}

function columnAlignment(
  rows: readonly LakehouseRow[],
  column: QueryColumn
): TerminalTextAlignment {
  const sampleRow = rows.find(
    row => (queryCellValue(row, column) ?? null) !== null
  );
  const sample = sampleRow && queryCellValue(sampleRow, column);
  const dataType =
    sample === undefined
      ? sqlDataType(column.type ?? '')
      : queryDataType(sample, column.type);
  if (dataType === 'number') return 'right';
  return dataType === 'boolean' ? 'center' : 'left';
}

function renderQueryRecords(
  rows: readonly LakehouseRow[],
  columns: readonly QueryColumn[]
): string {
  if (rows.length === 0) return '(no rows)';
  const labels = columns.map(({ name }) => `${renderDisplayText(name)}:`);
  const labelWidth = Math.max(0, ...labels.map(getVisibleTextWidth));

  return rows
    .flatMap((row, rowIndex) => [
      ...(rows.length > 1 ? [tableChrome(`#${rowIndex + 1}`)] : []),
      ...columns.map((column, index) => {
        const value = queryCellValue(row, column);
        const label = padVisibleText(labels[index] ?? '', labelWidth);
        return renderDisplayText([
          span(label, 'muted'),
          span(' '),
          ...cellSpans(value, column.type),
          ...relativeTimeSpans(value, column.type),
        ]);
      }),
    ])
    .join('\n');
}

function relativeTimeSpans(value: unknown, sqlType?: string): DisplaySpan[] {
  if (typeof value !== 'string' || !isTimestampValue(value)) return [];
  if (queryDataType(value, sqlType) !== 'timestamp') return [];
  const relative = formatRelativeTimestamp(value);
  return relative === null ? [] : [span(` ${relative}`, 'subtle')];
}

const DATA_TYPE_STYLES: Record<QueryDataType, DisplayTextStyle> = {
  null: 'subtle',
  boolean: 'boolean',
  number: 'number',
  uuid: 'accent',
  string: 'string',
  timestamp: 'string',
};

function cellSpans(value: unknown, sqlType?: string): DisplaySpan[] {
  if (value === null || value === undefined) return [span('NULL', 'subtle')];
  if (value === false) return [span('false', 'subtle')];
  if (typeof value === 'object') return jsonSpans(JSON.stringify(value));
  if (value === '') return [span('""', 'subtle')];

  const style = DATA_TYPE_STYLES[queryDataType(value, sqlType)];
  if (typeof value !== 'string') return [span(JSON.stringify(value), style)];
  const json = redactedJson(value);
  return json === undefined
    ? [span(redactPasswordFieldInText(value), style)]
    : jsonSpans(json);
}

function redactedJson(value: string): string | undefined {
  const text = value.trim();
  if (!/^[{[]/.test(text)) return undefined;
  try {
    return redactSensitiveJsonText(text);
  } catch {
    return undefined;
  }
}

function jsonSpans(json: string): DisplaySpan[] {
  return Array.from(jsonTokens(json), ({ token, isKey }) =>
    span(token, isKey ? 'accent' : jsonTokenStyle(token))
  );
}

function jsonTokenStyle(token: string): DisplayTextStyle | undefined {
  if (token.startsWith('"')) return 'string';
  if (token === 'true') return 'boolean';
  if (token === 'false' || token === 'null') return 'subtle';
  return /^[-\d]/.test(token) ? 'number' : undefined;
}

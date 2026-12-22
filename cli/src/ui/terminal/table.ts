import {
  span,
  type DisplayTableColumn,
  type DisplayTableOptions,
} from '@/ui/document.ts';
import {
  getTerminalWidth,
  getVisibleTextWidth,
  padVisibleText,
  renderDisplayText,
  truncateTerminalText,
} from '@/ui/terminal/styles.ts';

const COLUMN_GAP = '  ';
const FLEX_SHRINK_MIN_WIDTH = 4;

export function renderFixedTable<Row>(
  rows: readonly Row[],
  columns: readonly DisplayTableColumn<Row>[],
  emptyMessage = 'No rows.',
  options: DisplayTableOptions<Row> = {}
): string {
  if (rows.length === 0) {
    return renderDisplayText([span(emptyMessage, 'subtle')]);
  }
  const { groupBy } = options;
  const headers = columns.map(column =>
    renderDisplayText(column.header.toUpperCase())
  );
  const cells = rows.map(row =>
    columns.map(column => renderDisplayText(column.cell(row)))
  );
  const widths = fitColumnWidths(columns, [headers, ...cells], options);

  function formatLine(line: readonly string[]): string[] {
    return line.map((cell, index) => {
      const width = widths[index] ?? 0;
      return padVisibleText(truncateTerminalText(cell, width), width);
    });
  }

  const header = formatLine(headers).map(cell =>
    renderDisplayText([span(cell, 'subtle')])
  );
  const groups = groupBy ? rows.map(groupBy) : [];
  const body = cells.flatMap((line, index) => {
    const text = formatLine(line).join(COLUMN_GAP);
    const startsGroup = index > 0 && groups[index] !== groups[index - 1];
    return startsGroup ? ['', text] : [text];
  });
  return [header.join(COLUMN_GAP), ...body].join('\n');
}

function fitColumnWidths<Row>(
  columns: readonly DisplayTableColumn<Row>[],
  lines: readonly (readonly string[])[],
  { terminalWidth, horizontalScroll }: DisplayTableOptions<Row>
): number[] {
  const widths = columns.map(({ minWidth = 1, maxWidth = Infinity }, index) => {
    const contentWidth = lines.reduce(
      (width, line) => Math.max(width, getVisibleTextWidth(line[index] ?? '')),
      minWidth
    );
    return Math.min(contentWidth, maxWidth);
  });
  if (horizontalScroll) return widths;

  const tableWidth = widths.reduce(
    (sum, width) => sum + width,
    (columns.length - 1) * COLUMN_GAP.length
  );
  return shrinkFlexColumns(
    columns,
    widths,
    tableWidth - (terminalWidth ?? getTerminalWidth())
  );
}

/** Takes one cell at a time from each flexible column until the table fits. */
function shrinkFlexColumns<Row>(
  columns: readonly DisplayTableColumn<Row>[],
  widths: readonly number[],
  excess: number
): number[] {
  const shrunk = [...widths];
  let remaining = excess;
  while (remaining > 0) {
    const before = remaining;
    for (const [index, column] of columns.entries()) {
      const width = shrunk[index] ?? 0;
      if (remaining > 0 && column.flex && width > FLEX_SHRINK_MIN_WIDTH) {
        shrunk[index] = width - 1;
        remaining -= 1;
      }
    }
    if (remaining === before) break;
  }
  return shrunk;
}

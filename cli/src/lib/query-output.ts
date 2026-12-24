import type { PagerMode } from '@/lib/config.ts';
import type {
  LakehouseQueryResult,
  LakehouseRow,
} from '@/lib/lakehouse-ndjson.ts';
import { writePagedOutput } from '@/lib/pager.ts';
import { writeOutputFile } from '@/lib/query-destination.ts';
import {
  queryCellValue,
  queryColumns,
  renderQueryHumanOutput,
  renderQueryMarkdown,
  type QueryDisplayOptions,
} from '@/lib/query-format.ts';
import { redactPasswordFieldInText } from '@/lib/redact.ts';
import type { OutputSink } from '@/lib/runtime.ts';

/** Formats the CLI renders itself from a parsed result. */
export type RenderedQueryFormat = 'human' | 'csv' | 'markdown';

type QueryOutputOptions = {
  format: RenderedQueryFormat;
  displayOptions: QueryDisplayOptions;
  pagerMode: PagerMode;
  outputPath?: string;
};

export async function writeQueryOutput(
  result: LakehouseQueryResult,
  sink: OutputSink,
  { format, displayOptions, pagerMode, outputPath }: QueryOutputOptions
): Promise<void> {
  if (outputPath !== undefined) {
    const text = sink.json
      ? JSON.stringify(result, null, 2)
      : renderQueryOutput(result, format, displayOptions);
    await writeOutputFile(outputPath, text.endsWith('\n') ? text : `${text}\n`);
    return;
  }
  if (sink.json) {
    sink.writeJson(result);
    return;
  }
  const text = renderQueryOutput(result, format, displayOptions);
  if (format === 'human') {
    await writePagedOutput(text, sink, pagerMode);
  } else {
    sink.writeHuman(text);
  }
}

export function renderQueryOutput(
  result: LakehouseQueryResult,
  format: RenderedQueryFormat,
  displayOptions: QueryDisplayOptions
): string {
  if (format === 'csv') return renderQueryCsv(result);
  if (format === 'markdown') {
    return renderQueryMarkdown(result, displayOptions.columns);
  }
  return renderQueryHumanOutput(result, displayOptions);
}

function renderQueryCsv(result: LakehouseQueryResult): string {
  const columns = queryColumns(result);
  const readRow = (row: LakehouseRow) =>
    columns.map(column => queryCellValue(row, column));
  const records = [
    ...(columns.length > 0 ? [columns.map(({ name }) => name)] : []),
    ...result.rows.map(readRow),
  ];
  return records.map(record => record.map(csvCell).join(',')).join('\n');
}

function csvCell(value: unknown): string {
  let text = '';
  if (typeof value === 'string') {
    text = redactPasswordFieldInText(value);
  } else if (value !== null && value !== undefined) {
    text = JSON.stringify(value);
  }
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

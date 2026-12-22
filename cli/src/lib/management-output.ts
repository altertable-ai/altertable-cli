import { isRecord } from '@/lib/object.ts';
import { parseApiJson } from '@/lib/parse-api-json.ts';
import { defaultDisplayOptions } from '@/lib/query-format.ts';
import {
  renderQueryOutput,
  type RenderedQueryFormat,
} from '@/lib/query-output.ts';
import { redactSensitiveJsonValue } from '@/lib/redact.ts';

/** Renders any management response as rows, with secrets redacted. */
export function renderManagementOutput(
  body: string,
  format: RenderedQueryFormat = 'human'
): string {
  const rows = extractManagementRows(parseApiJson(body));
  const columns = [...new Set(rows.flatMap(Object.keys))].sort();
  return renderQueryOutput({ metadata: {}, columns, rows }, format, {
    ...defaultDisplayOptions(),
    layout: 'table',
  });
}

export function extractManagementRows(
  data: unknown
): Record<string, unknown>[] {
  if (!isRecord(data)) return [];
  const lists = Object.values(data).filter(Array.isArray);
  const rows =
    lists.length === 1 ? (lists[0] ?? []).filter(isRecord) : resourceRow(data);
  return rows.map(row => redactSensitiveJsonValue(row)).filter(isRecord);
}

/** Merges the wrapped resource with its siblings, such as a new password. */
function resourceRow(data: Record<string, unknown>): Record<string, unknown>[] {
  const row = Object.fromEntries(
    Object.entries(data).flatMap(([key, value]) =>
      isRecord(value) ? Object.entries(value) : [[key, value]]
    )
  );
  return Object.keys(row).length > 0 ? [row] : [];
}

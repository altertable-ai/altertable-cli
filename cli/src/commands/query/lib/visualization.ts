import type { VisualizationSpec } from '@altertable/data-app-visualization/spec';

import { CliError, errorMessage } from '@/lib/errors.ts';
import type { LakehouseQueryResult } from '@/lib/lakehouse-ndjson.ts';
import { queryColumns } from '@/lib/query-format.ts';

/** Reads the spec and checks its shape, so a mistake in it costs no query. */
export async function readVisualizationSpec(
  path: string
): Promise<VisualizationSpec> {
  let spec: unknown;
  try {
    spec = await Bun.file(path).json();
  } catch (error) {
    throw new CliError(`Cannot read the visualization spec: ${path}`, {
      cause: error,
      details: errorMessage(error),
    });
  }

  const { parseVisualizationSpec } =
    await import('@altertable/data-app-visualization/spec');
  try {
    return parseVisualizationSpec(spec);
  } catch (error) {
    throw new CliError(
      `The visualization spec is invalid: ${specErrorMessage(error)}`,
      { cause: error }
    );
  }
}

/** Draws the result as one HTML page that loads nothing else. */
export async function renderVisualization(
  result: LakehouseQueryResult,
  spec: VisualizationSpec,
  options: { title: string | undefined; theme: 'light' | 'dark' }
): Promise<string> {
  const { rows_limit: rowsLimit } = result.metadata;
  if (typeof rowsLimit === 'number' && result.rows.length >= rowsLimit) {
    throw new CliError(
      `The server limited the result to ${rowsLimit} rows, so the chart could be missing data. Aggregate or filter in SQL to return fewer rows.`
    );
  }

  const columns = queryColumns(result);
  // Loaded on use: the page template it holds is about 700 KB.
  const { renderVisualizationHtml } =
    await import('@altertable/data-app-visualization/html');
  try {
    return renderVisualizationHtml(
      { columns, rows: result.rows },
      spec,
      options
    );
  } catch (error) {
    const columnList = columns
      .map(({ name, type }) => (type ? `${name} (${type})` : name))
      .join(', ');
    throw new CliError(
      `Cannot draw the query result: ${specErrorMessage(error)}`,
      { cause: error, details: `Result columns: ${columnList}` }
    );
  }
}

type SpecIssue = { message: string; path?: { key: unknown }[] };

/** Lists every problem the parser found, each with its place in the spec. */
function specErrorMessage(error: unknown): string {
  if (!(error instanceof Error && 'issues' in error)) {
    return errorMessage(error);
  }
  return (error.issues as SpecIssue[])
    .map(({ message, path }) => {
      const place = path?.map(({ key }) => key).join('.');
      return place ? `${place}: ${message}` : message;
    })
    .join('; ');
}

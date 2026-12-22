import { OPENAPI_OPERATIONS } from '@/generated/openapi-operations.ts';
import { CliError } from '@/lib/errors.ts';
import { document, rows, section, span, table } from '@/ui/document.ts';
import { renderDocumentText } from '@/ui/renderers/terminal.ts';

type ApiOperation = {
  operationId: string;
  method: string;
  path: string;
  /** Names of the `{placeholders}` in the path. */
  parameters: string[];
  summary: string;
};

export function findApiOperation(id: string): ApiOperation {
  const operation = OPENAPI_OPERATIONS.find(
    ({ operationId }) => operationId === id
  );
  if (!operation) {
    throw new CliError(`Unknown API operation: ${id}`);
  }
  const { operationId, method, path, summary } = operation;
  const parameters = Array.from(
    path.matchAll(/\{([^}]+)\}/g),
    match => match[1] ?? ''
  );
  return { operationId, method, path, parameters, summary };
}

export function formatApiOperation(operation: ApiOperation): string {
  return renderDocumentText(
    document(
      section(
        rows(
          [
            {
              label: 'Operation:',
              value: [span(operation.operationId, 'accent')],
            },
            { label: 'Method:', value: operation.method },
            { label: 'Path:', value: operation.path },
            {
              label: 'Parameters:',
              value: operation.parameters.join(', ') || '(none)',
            },
            { label: 'Summary:', value: operation.summary },
          ],
          12
        )
      )
    )
  );
}

export function formatApiRoutes(): string {
  return renderDocumentText(
    document(
      section(
        table({
          rows: OPENAPI_OPERATIONS,
          columns: [
            { header: 'METHOD', cell: row => [span(row.method, 'httpMethod')] },
            { header: 'PATH', cell: row => row.path },
            {
              header: 'OPERATION',
              cell: row => [span(row.operationId, 'subtle')],
            },
            { header: 'SUMMARY', cell: row => [span(row.summary, 'muted')] },
          ],
          options: {
            horizontalScroll: true,
            groupBy: row => row.path.split('/')[1] ?? '',
          },
        })
      )
    )
  );
}

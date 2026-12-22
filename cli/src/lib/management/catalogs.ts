import type { ExecutionContext } from '@/lib/execution-context.ts';
import { sendHttp } from '@/lib/http-request.ts';
import type { CatalogRow } from '@/lib/management/model.ts';
import { parseApiJson } from '@/lib/parse-api-json.ts';

type CatalogSummary = {
  name?: string;
  slug?: string;
  engine?: string;
  catalog?: string;
};

export async function fetchManagementCatalogRows(
  environment: string,
  execution: ExecutionContext
): Promise<CatalogRow[]> {
  async function fetchCatalogs(
    kind: 'databases' | 'connections'
  ): Promise<CatalogSummary[]> {
    const response = parseApiJson(
      await sendHttp(
        {
          plane: 'management',
          method: 'GET',
          endpoint: `/environments/${environment}/${kind}`,
        },
        execution
      )
    ) as Partial<Record<typeof kind, CatalogSummary[]>>;
    return response[kind] ?? [];
  }

  const [databases, connections] = await Promise.all([
    fetchCatalogs('databases'),
    fetchCatalogs('connections'),
  ]);
  return [
    ...databases.map(database =>
      toCatalogRow('database', { ...database, engine: 'altertable' })
    ),
    ...connections.map(connection => toCatalogRow('connection', connection)),
  ];
}

function toCatalogRow(
  type: CatalogRow['type'],
  entry: CatalogSummary
): CatalogRow {
  return {
    type,
    name: entry.name ?? '',
    slug: entry.slug ?? '',
    engine: entry.engine ?? '',
    catalog: entry.catalog ?? '',
  };
}

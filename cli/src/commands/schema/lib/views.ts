import type { LakehouseQueryResult } from '@/lib/lakehouse-ndjson.ts';
import { queryCellValue, queryColumns } from '@/lib/query-format.ts';
import { span, type TreeNode, type TreeView } from '@/ui/document.ts';

export function buildSchemaTreeView(
  result: LakehouseQueryResult,
  catalog: string
): TreeView {
  const schemas = [...collectSchemas(result)].sort(([left], [right]) =>
    left < right ? -1 : 1
  );
  return {
    title: [span(`Schemas and tables for ${catalog}`, 'strong')],
    emptyLabel: [span('<no schema>', 'subtle')],
    children: schemas.map(([name, tables]) => ({
      label: [span(name, 'accent')],
      emptyLabel: [span('<no table>', 'subtle')],
      children: [...tables].map(([tableName, table]) =>
        tableNode(tableName, table)
      ),
    })),
  };
}

type SchemaTable = {
  type: string | null;
  comment: string | null;
  columns: SchemaColumn[];
};

type SchemaColumn = {
  name: string;
  dataType: string;
  notNull: boolean;
  comment: string | null;
};

/** Groups rows of one column each; empty schemas and tables have a row too. */
function collectSchemas(
  result: LakehouseQueryResult
): Map<string, Map<string, SchemaTable>> {
  const columns = queryColumns(result);
  const schemas = new Map<string, Map<string, SchemaTable>>();

  for (const row of result.rows) {
    const cells = new Map(
      columns.map(column => [column.name, queryCellValue(row, column)])
    );
    const text = (name: string): string | null => {
      const value = cells.get(name);
      return typeof value === 'string' ? value : null;
    };

    const schemaName = text('schema_name');
    if (schemaName === null) continue;
    const tables = schemas.get(schemaName) ?? new Map<string, SchemaTable>();
    schemas.set(schemaName, tables);

    const tableName = text('table_name');
    if (tableName === null) continue;
    const table = tables.get(tableName) ?? {
      type: text('table_type'),
      comment: text('table_comment'),
      columns: [],
    };
    tables.set(tableName, table);

    const columnName = text('column_name');
    if (columnName === null) continue;
    table.columns.push({
      name: columnName,
      dataType: text('data_type') ?? '',
      notNull: text('is_nullable') === 'NO',
      comment: text('comment'),
    });
  }
  return schemas;
}

function tableNode(name: string, table: SchemaTable): TreeNode {
  const nameWidth = Math.max(
    0,
    ...table.columns.map(column => column.name.length)
  );
  const isView = table.type !== null && table.type !== 'BASE TABLE';
  return {
    label: [
      span(name, 'strong'),
      ...(isView ? [span(' '), span(`(${table.type})`, 'warning')] : []),
      ...commentSpans(table.comment),
    ],
    children: table.columns.map(column => ({
      label: [
        span(`${column.name.padEnd(nameWidth)}  `),
        span(column.dataType, 'number'),
        ...(column.notNull ? [span(' '), span('NOT NULL', 'boolean')] : []),
        ...commentSpans(column.comment),
      ],
    })),
  };
}

function commentSpans(comment: string | null) {
  return comment ? [span('  '), span(`— ${comment}`, 'subtle')] : [];
}

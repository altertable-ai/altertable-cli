import type { CatalogRow } from '@/lib/management/catalogs.ts';
import { pluralizeLabel } from '@/lib/pluralize.ts';
import { document, section, span, table } from '@/ui/document.ts';
import { renderDocumentText } from '@/ui/renderers/terminal.ts';

export function formatCatalogsTable(rows: readonly CatalogRow[]): string {
  return renderDocumentText(
    document(
      section(
        table({
          rows,
          columns: [
            { header: 'SLUG', cell: row => [span(row.slug, 'accent')] },
            {
              header: 'NAME',
              cell: row => [span(row.name, 'strong')],
              flex: true,
            },
            { header: 'ENGINE', cell: row => [span(row.engine, 'muted')] },
            {
              header: 'CATALOG',
              cell: row => [span(row.catalog, 'string')],
              flex: true,
            },
            { header: 'TYPE', cell: row => [span(row.type, 'subtle')] },
          ],
          emptyMessage: 'No catalogs found.',
          options: { groupBy: row => row.type },
        })
      )
    )
  );
}

/** For example `3 catalogs · 2 databases · 1 connection`. */
export function formatCatalogsSummary(rows: readonly CatalogRow[]): string {
  const counts = (['database', 'connection'] as const).flatMap(type => {
    const count = rows.filter(row => row.type === type).length;
    return count > 0 ? [pluralizeLabel(count, type)] : [];
  });
  return [pluralizeLabel(rows.length, 'catalog'), ...counts].join(' · ');
}

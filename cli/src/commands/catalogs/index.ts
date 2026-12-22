import { catalogsCreateCommand } from '@/commands/catalogs/create.ts';
import {
  formatCatalogsSummary,
  formatCatalogsTable,
} from '@/commands/catalogs/lib/views.ts';
import { requireManagementPlane } from '@/lib/auth.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';
import { fetchManagementCatalogRows } from '@/lib/management/catalogs.ts';
import { span } from '@/ui/document.ts';
import { renderDisplayText } from '@/ui/terminal/styles.ts';

export const catalogCommand = defineCommand({
  metadata: {
    name: 'catalog',
    commandGroup: 'platform',
    invocations: ['direct', 'subcommand'],
    description:
      'Manage catalogs (databases and connections) in the current environment.',
    examples: ['altertable catalog', 'altertable catalog create Analytics'],
  },
  subcommands: {
    create: catalogsCreateCommand,
  },
  async run({ execution, sink }) {
    const rows = await fetchManagementCatalogRows(
      requireManagementPlane(execution.profile, {
        requirement: 'Listing catalogs requires the management API',
      }),
      execution
    );
    const summary = rows.length > 0 ? formatCatalogsSummary(rows) : undefined;
    await writeCommandOutput(
      {
        kind: 'normalized',
        data: { catalogs: rows, summary },
        humanText: formatCatalogsTable(rows),
        metadataLines:
          summary === undefined
            ? []
            : ['', renderDisplayText([span(summary, 'subtle')])],
      },
      sink
    );
  },
});

export const catalogsCommand = defineCommand({
  ...catalogCommand,
  metadata: {
    name: 'catalogs',
    hidden: true,
    description: 'Alias for altertable catalog.',
    invocations: ['direct', 'subcommand'],
  },
});

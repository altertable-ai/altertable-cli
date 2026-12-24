import { spawnSync } from 'node:child_process';

import { nonEmptyString } from '@/lib/args.ts';
import {
  getLakehouseCredentialPair,
  requireManagementPlane,
  type LakehouseBasicAuthPair,
} from '@/lib/auth.ts';
import { defineCommand } from '@/lib/command.ts';
import { readEnv } from '@/lib/env.ts';
import {
  ConfigurationError,
  EXIT_GENERIC,
  EXIT_SUCCESS,
} from '@/lib/errors.ts';
import type { ExecutionContext } from '@/lib/execution-context.ts';
import { fetchManagementCatalogRows } from '@/lib/management/catalogs.ts';
import { requireVerifiedPlanes } from '@/lib/profile-status.ts';

export const duckdbCommand = defineCommand({
  metadata: {
    name: 'duckdb',
    commandGroup: 'query',
    description:
      'Open a DuckDB shell attached to lakehouse catalogs (all of them by default).',
    examples: ['altertable duckdb', 'altertable duckdb analytics'],
  },
  args: {
    catalog: {
      type: 'positional',
      description: 'Catalog to attach (defaults to all catalogs)',
      required: false,
    },
  },
  async run({ args, execution }) {
    const duckdb = Bun.which('duckdb', { PATH: readEnv('PATH') });
    if (!duckdb) {
      throw new ConfigurationError(
        'duckdb is not installed. Install it from https://duckdb.org/install/ and try again.'
      );
    }
    const catalog = nonEmptyString(args.catalog);
    const { credentials, catalogs } = catalog
      ? await planSingleCatalog(catalog, execution)
      : await planAllCatalogs(execution);
    const result = spawnSync(
      duckdb,
      ['-cmd', attachScript(credentials, catalogs)],
      { stdio: 'inherit' }
    );
    if (result.error) {
      throw new ConfigurationError(
        `Failed to launch duckdb: ${result.error.message}`
      );
    }
    return { exitCode: result.status === 0 ? EXIT_SUCCESS : EXIT_GENERIC };
  },
});

type AttachPlan = { credentials: LakehouseBasicAuthPair; catalogs: string[] };

// Attaching one named catalog needs only lakehouse credentials; the catalog is
// not validated against the management API and a typo surfaces from DuckDB.
async function planSingleCatalog(
  catalog: string,
  execution: ExecutionContext
): Promise<AttachPlan> {
  await requireVerifiedPlanes(['lakehouse'], execution);
  return {
    credentials: getLakehouseCredentialPair(execution.profile),
    catalogs: [catalog],
  };
}

async function planAllCatalogs(
  execution: ExecutionContext
): Promise<AttachPlan> {
  const env = requireManagementPlane(execution.profile, {
    requirement:
      'Attaching all catalogs requires the management API to list them',
    alternative:
      'attach a single catalog directly: altertable duckdb <catalog>',
  });
  await requireVerifiedPlanes(['management', 'lakehouse'], execution);
  const rows = await fetchManagementCatalogRows(env, execution);
  const catalogs = new Set(rows.map(row => row.catalog).filter(Boolean));
  if (catalogs.size === 0) {
    throw new ConfigurationError('No catalogs found in this environment.');
  }
  return {
    credentials: getLakehouseCredentialPair(execution.profile),
    catalogs: [...catalogs],
  };
}

function attachScript(
  credentials: LakehouseBasicAuthPair,
  catalogs: readonly string[]
): string {
  return [
    'INSTALL altertable FROM community;',
    'LOAD altertable;',
    ...catalogs.map(catalog => attachStatement(credentials, catalog)),
  ].join('\n');
}

function attachStatement(
  { user, password }: LakehouseBasicAuthPair,
  catalog: string
): string {
  const connection = `user=${user} password=${password} catalog=${catalog}`;
  return `ATTACH
'${connection.replaceAll("'", "''")}'
AS "${catalog.replaceAll('"', '""')}" (TYPE ALTERTABLE);`;
}

import { CliError } from '@/lib/errors.ts';

type LakehouseTarget = {
  catalog: string;
  schema: string;
  table: string;
};

export function parseLakehouseTarget(target: string): LakehouseTarget {
  const components = target.split('.');
  if (
    components.length !== 3 ||
    components.some(component => component.length === 0)
  ) {
    throw new CliError('--to must use catalog.schema.table notation.');
  }
  try {
    const [catalog, schema, table] = components.map(component =>
      decodeURIComponent(component)
    );
    if (!catalog || !schema || !table) {
      throw new CliError('--to must use catalog.schema.table notation.');
    }
    return { catalog, schema, table };
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError('Invalid percent encoding in --to target.');
  }
}

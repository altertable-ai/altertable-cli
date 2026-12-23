import { defineArguments } from '@/lib/command.ts';
import { LAKEHOUSE_API_QUERY_FORMATS } from '@/lib/lakehouse/query.ts';
import { queryDisplayArgs, queryPagerArgs } from '@/lib/query-output-args.ts';

export const queryRunArgs = defineArguments({
  statement: {
    type: 'positional',
    description: 'SQL statement to run, or @file (@- for stdin)',
    required: false,
    directRequired: true,
  },
  format: {
    type: 'enum',
    description:
      'Result format: csv, jsonl, and parquet stream from the API; markdown is rendered by the CLI. Use global --json for structured JSON',
    options: [...LAKEHOUSE_API_QUERY_FORMATS, 'markdown'],
  },
  visualization: {
    type: 'string',
    description:
      'JSON visualization spec file; draws the result as a chart in one self-contained HTML page; requires --output',
  },
  title: {
    type: 'string',
    description: 'Title above the chart; requires --visualization',
  },
  theme: {
    type: 'enum',
    description: 'Color theme of the chart page; requires --visualization',
    options: ['light', 'dark'],
    default: 'light',
  },
  ...queryDisplayArgs,
  'compute-size': {
    type: 'string',
    description: 'Compute size for the query',
    default: 'AUTO',
  },
  dialect: {
    type: 'string',
    description:
      'Source SQL dialect to transpile from (server default: DuckDB)',
  },
  catalog: {
    type: 'string',
    description: 'Catalog name (optional; can also come from the session)',
  },
  schema: {
    type: 'string',
    description: 'Schema name (optional; can also come from the session)',
  },
  timezone: {
    type: 'string',
    description:
      'IANA time zone for the query session, e.g. Europe/Paris (server default: UTC)',
  },
  output: {
    type: 'string',
    description: 'Write result bytes/text to this path instead of stdout',
  },
  'query-id': { type: 'string', description: 'Optional stable query id' },
  'session-id': { type: 'string', description: 'Optional session id' },
  ...queryPagerArgs,
});

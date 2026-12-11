import { defineArguments, type ParsedCommandArguments } from '@/lib/command.ts';
import {
  MIN_QUERY_MAX_COLUMN_WIDTH,
  parseQueryMaxColumnWidth,
} from '@/lib/config.ts';
import { CliError } from '@/lib/errors.ts';
import { resolvePagerOptions, type PagerOptions } from '@/lib/pager.ts';
import {
  defaultDisplayOptions,
  type QueryDisplayOptions,
} from '@/lib/query-format.ts';
import type {
  LakehouseApiQueryFormat,
  QueryOutputOptions,
} from '@/lib/query-output.ts';
import { QUERY_LAYOUT_OPTIONS } from '@/ui/layouts/query.ts';

const PRESENTATION_RESULT_FORMAT_OPTIONS = ['csv', 'markdown'] as const;
const QUERY_RESULT_FORMAT_OPTIONS = [
  'csv',
  'jsonl',
  'parquet',
  'markdown',
] as const;
const PAGER_MODE_OPTIONS = ['auto', 'always', 'never'] as const;
const AGENT_INCOMPATIBLE_QUERY_FLAGS = [
  'layout',
  'pager',
  'max-width',
] as const;
const API_NATIVE_INCOMPATIBLE_PRESENTATION_FLAGS = [
  'layout',
  'columns',
  'max-width',
  'pager',
] as const;

/** Client-rendered formats shared by commands like `schema`. */
export const queryResultFormatArgs = defineArguments({
  format: {
    type: 'enum',
    description: 'Serialized output format; use global --json for JSON',
    options: [...PRESENTATION_RESULT_FORMAT_OPTIONS],
  },
});

/** Lakehouse query formats: csv/jsonl/parquet are API-native; markdown is CLI-rendered. */
export const queryApiResultFormatArgs = defineArguments({
  format: {
    type: 'enum',
    description:
      'Result format: csv, jsonl, and parquet stream from the API; markdown is rendered by the CLI. Use global --json for structured JSON',
    options: [...QUERY_RESULT_FORMAT_OPTIONS],
  },
});

export const queryDisplayArgs = defineArguments({
  layout: {
    type: 'enum',
    description: 'Human layout: auto, table, or line',
    options: [...QUERY_LAYOUT_OPTIONS],
  },
  columns: { type: 'string', description: 'Comma-separated columns to show' },
  'max-width': {
    type: 'string',
    description: 'Maximum display width for table columns',
    default: '32',
  },
});

export const queryPagerArgs = defineArguments({
  pager: {
    type: 'enum',
    description: 'Pager mode for human output: auto, always, or never',
    default: 'auto',
    options: [...PAGER_MODE_OPTIONS],
  },
});

/**
 * Output flags a query-like command may declare. Every set is optional, so
 * `schema` can declare formats and a pager without display flags.
 */
type QueryOutputArgs = Partial<
  ParsedCommandArguments<
    typeof queryApiResultFormatArgs &
      typeof queryDisplayArgs &
      typeof queryPagerArgs
  >
>;

type QueryOutputContext = {
  agent: boolean;
  explicitOptions: ReadonlySet<string>;
};

function validateAgentQueryFlags(options: QueryOutputContext): void {
  if (!options.agent) return;

  for (const flag of AGENT_INCOMPATIBLE_QUERY_FLAGS) {
    if (options.explicitOptions.has(flag)) {
      throw new CliError(
        `--${flag} cannot be used with --agent. Agent mode already selects structured JSON output.`
      );
    }
  }
}

export function validateApiNativeFormatFlags(
  format: LakehouseApiQueryFormat,
  options: QueryOutputContext & { json: boolean }
): void {
  if (options.json || options.agent) {
    throw new CliError(
      `--format ${format} cannot be combined with --json or --agent. Those flags expect structured CLI JSON output.`
    );
  }

  for (const flag of API_NATIVE_INCOMPATIBLE_PRESENTATION_FLAGS) {
    if (options.explicitOptions.has(flag)) {
      throw new CliError(`--${flag} cannot be used with --format ${format}.`);
    }
  }
}

function parseDisplayOptions(
  args: QueryOutputArgs,
  explicitOptions: ReadonlySet<string>
): QueryDisplayOptions {
  const defaults = defaultDisplayOptions();
  let maxColumnWidth = defaults.maxColumnWidth;
  if (explicitOptions.has('max-width')) {
    const width = parseQueryMaxColumnWidth(args['max-width'] ?? '');
    if (width === undefined) {
      throw new CliError(
        `--max-width must be an integer >= ${MIN_QUERY_MAX_COLUMN_WIDTH}.`
      );
    }
    maxColumnWidth = width;
  }

  const columnsText = args.columns?.trim() ?? '';
  const columns = columnsText
    ? columnsText
        .split(',')
        .map(name => name.trim())
        .filter(Boolean)
    : undefined;

  return {
    ...defaults,
    layout: args.layout ?? defaults.layout,
    maxColumnWidth,
    columns,
  };
}

function parsePagerOptions(
  args: QueryOutputArgs,
  { agent, explicitOptions }: QueryOutputContext
): PagerOptions {
  if (agent) return { mode: 'never' };
  if (!explicitOptions.has('pager')) return resolvePagerOptions();
  return resolvePagerOptions(args.pager);
}

export function parseQueryOutputOptions(
  args: QueryOutputArgs,
  options: QueryOutputContext
): QueryOutputOptions {
  validateAgentQueryFlags(options);
  return {
    format: args.format ?? 'human',
    displayOptions: parseDisplayOptions(args, options.explicitOptions),
    pagerOptions: parsePagerOptions(args, options),
  };
}

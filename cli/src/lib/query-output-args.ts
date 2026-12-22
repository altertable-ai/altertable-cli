import { defineArguments, type ParsedCommandArguments } from '@/lib/command.ts';
import {
  DEFAULT_QUERY_MAX_COLUMN_WIDTH,
  MIN_QUERY_MAX_COLUMN_WIDTH,
  PAGER_MODES,
  parseQueryMaxColumnWidth,
  QUERY_LAYOUTS,
  queryDefaultPager,
  type PagerMode,
} from '@/lib/config.ts';
import { CliError } from '@/lib/errors.ts';
import {
  defaultDisplayOptions,
  type QueryDisplayOptions,
} from '@/lib/query-format.ts';

export const queryDisplayArgs = defineArguments({
  layout: {
    type: 'enum',
    description: 'Human layout: auto, table, or line',
    options: QUERY_LAYOUTS,
  },
  columns: { type: 'string', description: 'Comma-separated columns to show' },
  'max-width': {
    type: 'string',
    description: 'Maximum display width for table columns',
    default: String(DEFAULT_QUERY_MAX_COLUMN_WIDTH),
  },
});

export const queryPagerArgs = defineArguments({
  pager: {
    type: 'enum',
    description: 'Pager mode for human output: auto, always, or never',
    default: 'auto',
    options: PAGER_MODES,
  },
});

/** Every set of flags is optional: `schema` declares a pager but no layout. */
type QueryOutputArgs = Partial<
  ParsedCommandArguments<typeof queryDisplayArgs & typeof queryPagerArgs>
>;

export function parseQueryOutputOptions(
  args: QueryOutputArgs,
  {
    agent,
    explicitOptions,
  }: { agent: boolean; explicitOptions: ReadonlySet<string> }
): { displayOptions: QueryDisplayOptions; pagerMode: PagerMode } {
  if (agent) {
    for (const flag of ['layout', 'pager', 'max-width']) {
      if (explicitOptions.has(flag)) {
        throw new CliError(
          `--${flag} cannot be used with --agent. Agent mode already selects structured JSON output.`
        );
      }
    }
  }
  // A default from the config file applies only where the flag is absent.
  const defaults = defaultDisplayOptions();
  return {
    displayOptions: {
      ...defaults,
      layout: args.layout ?? defaults.layout,
      maxColumnWidth: explicitOptions.has('max-width')
        ? requireMaxColumnWidth(args['max-width'] ?? '')
        : defaults.maxColumnWidth,
      columns: args.columns
        ?.split(',')
        .map(name => name.trim())
        .filter(Boolean),
    },
    pagerMode:
      explicitOptions.has('pager') && args.pager
        ? args.pager
        : queryDefaultPager(),
  };
}

function requireMaxColumnWidth(value: string): number {
  const width = parseQueryMaxColumnWidth(value);
  if (width === undefined) {
    throw new CliError(
      `--max-width must be an integer >= ${MIN_QUERY_MAX_COLUMN_WIDTH}.`
    );
  }
  return width;
}

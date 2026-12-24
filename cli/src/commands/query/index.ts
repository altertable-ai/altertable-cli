import { queryCancelCommand } from '@/commands/query/cancel.ts';
import { queryRunArgs } from '@/commands/query/lib/args.ts';
import { parseQueryStatement } from '@/commands/query/lib/statement.ts';
import {
  readVisualizationSpec,
  renderVisualization,
} from '@/commands/query/lib/visualization.ts';
import { queryListCommand } from '@/commands/query/list.ts';
import { queryShowCommand } from '@/commands/query/show.ts';
import { queryTopCommand } from '@/commands/query/top.ts';
import { nonEmptyString } from '@/lib/args.ts';
import { defineCommand } from '@/lib/command.ts';
import { CliError } from '@/lib/errors.ts';
import {
  executeLakehouseQuery,
  executeLakehouseQueryBytes,
  type LakehouseQueryInput,
} from '@/lib/lakehouse/query.ts';
import { writeOutputFile, writeQueryStream } from '@/lib/query-destination.ts';
import { parseQueryOutputOptions } from '@/lib/query-output-args.ts';
import { writeQueryOutput } from '@/lib/query-output.ts';

export const queryCommand = defineCommand({
  metadata: {
    name: 'query',
    commandGroup: 'query',
    description: 'Run SQL queries against the lakehouse.',
    examples: [
      'altertable query "SELECT id, email, plan FROM analytics.main.users LIMIT 10"',
      'altertable query "SELECT event, timestamp FROM analytics.main.events ORDER BY timestamp DESC LIMIT 10" --json',
      'altertable query "SELECT 1" --format csv --output results.csv',
      'altertable query @report.sql --format csv --output results.csv',
      'altertable query "SELECT date_trunc(\'day\', now())" --timezone Europe/Paris',
      'altertable query @revenue.sql --visualization spec.json --title "Daily revenue" --output revenue.html',
      'altertable query list',
      'altertable query show <query-id>',
      'altertable query top --watch',
    ],
  },
  args: queryRunArgs,
  subcommands: {
    list: queryListCommand,
    show: queryShowCommand,
    top: queryTopCommand,
    cancel: queryCancelCommand,
  },
  async run({ args, explicitOptions, execution, sink }) {
    const statementArg = nonEmptyString(args.statement);
    if (statementArg === undefined) {
      throw new CliError(
        'Provide a SQL statement, e.g. altertable query "SELECT 1".'
      );
    }
    const statement = parseQueryStatement(statementArg);
    const output = parseQueryOutputOptions(args, {
      agent: execution.cli.agent,
      explicitOptions,
    });
    const outputPath = nonEmptyString(args.output);
    if (explicitOptions.has('output') && outputPath === undefined) {
      throw new CliError('--output requires a file path.');
    }
    const visualizationPath = nonEmptyString(args.visualization);
    if (
      explicitOptions.has('visualization') &&
      visualizationPath === undefined
    ) {
      throw new CliError('--visualization requires a file path.');
    }
    if (visualizationPath === undefined) {
      for (const flag of ['title', 'theme']) {
        if (explicitOptions.has(flag)) {
          throw new CliError(`--${flag} requires --visualization.`);
        }
      }
    }
    const sessionId = nonEmptyString(args['session-id']);
    const input: LakehouseQueryInput = {
      statement,
      queryId: nonEmptyString(args['query-id']),
      sessionId,
      computeSize:
        sessionId?.trim() && !explicitOptions.has('compute-size')
          ? undefined
          : args['compute-size'],
      dialect: nonEmptyString(args.dialect)?.trim(),
      catalog: nonEmptyString(args.catalog)?.trim(),
      schema: nonEmptyString(args.schema)?.trim(),
      timezone: parseTimezone(nonEmptyString(args.timezone)?.trim()),
    };

    if (visualizationPath !== undefined) {
      rejectFlags(
        ['format', ...DISPLAY_FLAGS],
        '--visualization',
        explicitOptions
      );
      if (outputPath === undefined) {
        throw new CliError(
          '--visualization requires --output, e.g. --output chart.html.'
        );
      }
      if (outputPath.toLowerCase().endsWith('.png')) {
        throw new CliError(
          '--visualization writes HTML; PNG is not supported yet. Pass an --output path that ends in .html.'
        );
      }
      const spec = await readVisualizationSpec(visualizationPath);
      const result = await executeLakehouseQuery(input, execution, !sink.json);
      const html = await renderVisualization(result, spec, {
        title: args.title,
        theme: args.theme,
      });
      await writeOutputFile(outputPath, html);
      return;
    }

    if (args.format && args.format !== 'markdown') {
      const { format } = args;
      if (sink.json) {
        throw new CliError(
          `--format ${format} cannot be combined with --json or --agent. Those flags expect structured CLI JSON output.`
        );
      }
      rejectFlags(DISPLAY_FLAGS, `--format ${format}`, explicitOptions);
      const stream = await executeLakehouseQueryBytes(
        { ...input, format },
        execution
      );
      await writeQueryStream(stream, { outputPath, sink });
      return;
    }

    const result = await executeLakehouseQuery(input, execution, !sink.json);
    await writeQueryOutput(result, sink, {
      ...output,
      format: args.format ?? 'human',
      outputPath,
    });
  },
});

const DISPLAY_FLAGS = ['layout', 'columns', 'max-width', 'pager'];

function rejectFlags(
  flags: readonly string[],
  option: string,
  explicitOptions: ReadonlySet<string>
): void {
  for (const flag of flags) {
    if (explicitOptions.has(flag)) {
      throw new CliError(`--${flag} cannot be used with ${option}.`);
    }
  }
}

// The lakehouse session runs in UTC unless the request names a time zone.
// Validate locally so a typo fails before the request, and send the canonical
// IANA spelling (europe/paris becomes Europe/Paris). Intl also accepts UTC
// offsets such as +01:00, which the lakehouse rejects, so refuse those here.
function parseTimezone(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const invalid = new CliError(
    `Unknown time zone: ${value}. Pass an IANA name, e.g. --timezone Europe/Paris.`
  );
  if (/^[+-]/.test(value)) throw invalid;
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: value,
    }).resolvedOptions().timeZone;
  } catch {
    throw invalid;
  }
}

import { parseAppendJsonContent } from '@/commands/append/lib/data.ts';
import { appendStatusCommand } from '@/commands/append/status.ts';
import {
  defineArguments,
  defineCommand,
  type ParsedCommandArguments,
} from '@/lib/command.ts';
import { sendHttp, type HttpRequest } from '@/lib/http-request.ts';
import { parseLakehouseTarget } from '@/lib/lakehouse/target.ts';
import { startProgress } from '@/lib/progress.ts';

const appendArgs = defineArguments({
  data: {
    type: 'positional',
    description: 'JSON object, array, or @file (@- for stdin)',
    required: false,
    directRequired: true,
  },
  to: {
    type: 'string',
    description: 'Destination as catalog.schema.table',
    required: false,
    directRequired: true,
  },
  sync: {
    type: 'boolean',
    description: 'Wait for the append operation to finish before returning',
  },
});

export const appendCommand = defineCommand({
  metadata: {
    name: 'append',
    commandGroup: 'ingest',
    description: 'Append JSON rows to a table.',
    examples: [
      'altertable append \'{"event":"checkout_completed","user_id":"usr_123","revenue":99}\' --to analytics.main.events',
      'altertable append status <append-id>',
    ],
  },
  args: appendArgs,
  subcommands: {
    status: appendStatusCommand,
  },
  async run({ args, execution, sink }) {
    const request = buildAppendRequest(args);
    const stopProgress = args.sync
      ? startProgress('Waiting for append to complete…')
      : undefined;
    let body: string;
    try {
      body = await sendHttp(request, execution);
    } finally {
      stopProgress?.();
    }
    sink.writeRaw(body);
  },
});

function buildAppendRequest(
  args: ParsedCommandArguments<typeof appendArgs>
): HttpRequest {
  const params = new URLSearchParams(parseLakehouseTarget(args.to));
  if (args.sync) params.set('sync', 'true');
  return {
    plane: 'lakehouse',
    method: 'POST',
    endpoint: `/append?${params.toString()}`,
    body: parseAppendJsonContent(args.data),
  };
}

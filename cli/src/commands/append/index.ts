import { appendGroupArgs } from '@/commands/append/lib/args.ts';
import { parseAppendJsonContent } from '@/commands/append/lib/data.ts';
import { appendStatusCommand } from '@/commands/append/status.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand, type ParsedCommandArguments } from '@/lib/command.ts';
import { sendHttp, type HttpRequest } from '@/lib/http-request.ts';
import { parseLakehouseTarget } from '@/lib/lakehouse/args.ts';
import { startProgress } from '@/lib/progress.ts';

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
  args: appendGroupArgs,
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
    await writeCommandOutput({ kind: 'raw_api', body }, sink);
  },
});

function buildAppendRequest(
  args: ParsedCommandArguments<typeof appendGroupArgs>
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

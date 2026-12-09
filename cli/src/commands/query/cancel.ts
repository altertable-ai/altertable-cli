import { optionalStringArg, stringArg } from '@/lib/args.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';
import { sendHttp } from '@/lib/http-request.ts';
import { buildLakehouseQueryCancelRequest } from '@/lib/lakehouse/query.ts';

const SESSION_ID_DEPRECATION_WARNING =
  'Warning: --session-id is deprecated and ignored; queries are cancelled by id alone.';

export const queryCancelCommand = defineCommand({
  metadata: {
    name: 'cancel',
    description: 'Cancel a running query.',
  },
  args: {
    'query-id': {
      type: 'positional',
      description: 'Query id to cancel',
      required: true,
    },
    'session-id': {
      type: 'string',
      description: 'Deprecated and ignored: queries are cancelled by id alone',
    },
  },
  async run({ args, execution, sink }) {
    if (optionalStringArg(args, 'session-id') !== undefined) {
      sink.writeStderr(SESSION_ID_DEPRECATION_WARNING);
    }
    const response = await sendHttp(
      buildLakehouseQueryCancelRequest(stringArg(args, 'query-id')),
      execution
    );
    await writeCommandOutput({ kind: 'raw_api', body: response }, sink);
  },
});

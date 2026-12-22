import { defineCommand } from '@/lib/command.ts';
import { sendHttp } from '@/lib/http-request.ts';
import { buildLakehouseQueryShowRequest } from '@/lib/lakehouse/query.ts';

export const queryShowCommand = defineCommand({
  metadata: {
    name: 'show',
    description: 'Fetch metadata for a completed or running query.',
  },
  args: {
    'query-id': {
      type: 'positional',
      description: 'Query id returned by the API',
      required: true,
    },
  },
  async run({ args, execution, sink }) {
    const response = await sendHttp(
      buildLakehouseQueryShowRequest(args['query-id']),
      execution
    );
    sink.writeRaw(response);
  },
});

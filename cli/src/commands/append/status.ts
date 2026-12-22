import { defineCommand } from '@/lib/command.ts';
import { sendHttp } from '@/lib/http-request.ts';

export const appendStatusCommand = defineCommand({
  metadata: {
    name: 'status',
    description: 'Fetch status for an append operation.',
  },
  args: {
    'append-id': {
      type: 'positional',
      description: 'Append id returned by append',
      required: true,
    },
  },
  async run({ args, execution, sink }) {
    const response = await sendHttp(
      {
        plane: 'lakehouse',
        method: 'GET',
        endpoint: `/tasks/${encodeURIComponent(args['append-id'])}`,
        retry: true,
      },
      execution
    );
    sink.writeRaw(response);
  },
});

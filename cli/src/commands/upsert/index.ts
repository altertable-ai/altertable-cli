import { defineCommand } from '@/lib/command.ts';
import { lakehouseFileArgs, sendLakehouseFile } from '@/lib/lakehouse/file.ts';

export const upsertCommand = defineCommand({
  metadata: {
    name: 'upsert',
    commandGroup: 'ingest',
    description: 'Upload a file and match existing rows by primary key.',
    examples: [
      'altertable upsert users.csv --to analytics.main.users --key id',
    ],
  },
  args: {
    ...lakehouseFileArgs,
    key: {
      type: 'string',
      description: 'Column name used to match existing rows',
      required: true,
    },
  },
  async run({ args, execution, sink }) {
    const body = await sendLakehouseFile(
      {
        endpoint: '/upsert',
        filePath: args.file,
        target: args.to,
        format: args.format,
        params: { primary_key: args.key },
      },
      execution
    );
    sink.writeRaw(body);
  },
});

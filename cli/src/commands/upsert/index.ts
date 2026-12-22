import { upsertArgs } from '@/commands/upsert/lib/args.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';
import { sendLakehouseFile } from '@/lib/lakehouse/file.ts';

export const upsertCommand = defineCommand({
  metadata: {
    name: 'upsert',
    commandGroup: 'ingest',
    description: 'Upload a file and match existing rows by primary key.',
    examples: [
      'altertable upsert users.csv --to analytics.main.users --key id',
    ],
  },
  args: upsertArgs,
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
    await writeCommandOutput({ kind: 'raw_api', body }, sink);
  },
});

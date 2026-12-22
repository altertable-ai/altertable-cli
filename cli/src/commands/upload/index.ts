import { uploadArgs } from '@/commands/upload/lib/args.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';
import { sendLakehouseFile } from '@/lib/lakehouse/file.ts';

export const uploadCommand = defineCommand({
  metadata: {
    name: 'upload',
    commandGroup: 'ingest',
    description: 'Upload a file to create, append to, or overwrite a table.',
    examples: [
      'altertable upload users.csv --to analytics.main.users',
      'altertable upload orders.parquet --to analytics.main.orders --mode overwrite',
    ],
  },
  args: uploadArgs,
  async run({ args, execution, sink }) {
    const body = await sendLakehouseFile(
      {
        endpoint: '/upload',
        filePath: args.file,
        target: args.to,
        format: args.format,
        params: { mode: args.mode },
      },
      execution
    );
    await writeCommandOutput({ kind: 'raw_api', body }, sink);
  },
});

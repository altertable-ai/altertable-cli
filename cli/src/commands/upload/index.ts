import { uploadArgs } from '@/commands/upload/lib/args.ts';
import { nonEmptyString } from '@/lib/args.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';
import { sendHttp } from '@/lib/http-request.ts';
import { createLakehouseUploadRequest } from '@/lib/lakehouse-transport.ts';
import {
  parseLakehouseFileContentType,
  parseLakehouseTarget,
} from '@/lib/lakehouse/args.ts';
import { getFileSizeBytes } from '@/lib/lakehouse/file.ts';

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
    const mode = args.mode;
    const filePath = args.file;
    const fileSizeBytes = getFileSizeBytes(filePath);
    const target = parseLakehouseTarget(args.to);

    const scope = createLakehouseUploadRequest({
      ...target,
      mode,
      filePath,
      fileSizeBytes,
      contentType: parseLakehouseFileContentType(
        nonEmptyString(args.format),
        filePath
      ),
    });
    try {
      const response = await sendHttp(scope.request, execution);
      await writeCommandOutput({ kind: 'raw_api', body: response }, sink);
    } finally {
      scope.release();
    }
  },
});

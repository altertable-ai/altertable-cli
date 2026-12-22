import { statSync } from 'node:fs';

import { CliError } from '@/lib/errors.ts';
import type { ExecutionContext } from '@/lib/execution-context.ts';
import { sendHttp } from '@/lib/http-request.ts';
import {
  parseLakehouseFileContentType,
  parseLakehouseTarget,
} from '@/lib/lakehouse/args.ts';
import {
  createUploadProgressReporter,
  shouldShowProgress,
} from '@/lib/progress.ts';

type LakehouseFileRequest = {
  endpoint: '/upload' | '/upsert';
  filePath: string;
  target: string;
  format: string | undefined;
  /** Query parameters specific to the endpoint. */
  params: Record<string, string>;
};

/** Sends a local file into a table, with progress on an interactive terminal. */
export async function sendLakehouseFile(
  { endpoint, filePath, target, format, params }: LakehouseFileRequest,
  execution: ExecutionContext
): Promise<string> {
  const fileSizeBytes = getFileSizeBytes(filePath);
  const query = new URLSearchParams({
    ...parseLakehouseTarget(target),
    ...params,
  });
  const contentType = parseLakehouseFileContentType(format, filePath);
  const file = Bun.file(filePath);
  const progress =
    fileSizeBytes > 0 && shouldShowProgress()
      ? createUploadProgressReporter(fileSizeBytes)
      : undefined;
  try {
    return await sendHttp(
      {
        plane: 'lakehouse',
        method: 'POST',
        endpoint: `${endpoint}?${query.toString()}`,
        body: progress
          ? file.stream().pipeThrough(byteCounter(progress.report))
          : file,
        contentType,
      },
      execution
    );
  } finally {
    progress?.clear();
  }
}

function getFileSizeBytes(filePath: string): number {
  const stats = statSync(filePath, { throwIfNoEntry: false });
  if (!stats?.isFile()) throw new CliError(`File not found: ${filePath}`);
  return stats.size;
}

function byteCounter(
  onBytesSent: (sentBytes: number) => void
): TransformStream<Uint8Array, Uint8Array> {
  let sentBytes = 0;
  return new TransformStream({
    transform(chunk, controller) {
      sentBytes += chunk.byteLength;
      onBytesSent(sentBytes);
      controller.enqueue(chunk);
    },
  });
}

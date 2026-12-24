import { statSync } from 'node:fs';
import { extname } from 'node:path';

import { defineArguments } from '@/lib/command.ts';
import { CliError } from '@/lib/errors.ts';
import type { ExecutionContext } from '@/lib/execution-context.ts';
import { sendHttp } from '@/lib/http-request.ts';
import { parseLakehouseTarget } from '@/lib/lakehouse/target.ts';
import {
  createUploadProgressReporter,
  shouldShowProgress,
} from '@/lib/progress.ts';

const CONTENT_TYPES = {
  csv: 'text/csv',
  json: 'application/json',
  parquet: 'application/vnd.apache.parquet',
} as const;

type LakehouseFileFormat = keyof typeof CONTENT_TYPES;

const FILE_FORMATS = Object.keys(CONTENT_TYPES) as LakehouseFileFormat[];

export const lakehouseFileArgs = defineArguments({
  file: {
    type: 'positional',
    description: 'Local file to upload',
    required: true,
    completion: 'file',
  },
  to: {
    type: 'string',
    description: 'Destination as catalog.schema.table',
    required: true,
  },
  format: {
    type: 'enum',
    description: 'Input format; inferred from the filename when omitted',
    options: FILE_FORMATS,
  },
});

type LakehouseFileRequest = {
  endpoint: '/upload' | '/upsert';
  filePath: string;
  target: string;
  format: LakehouseFileFormat | undefined;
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
  const contentType = CONTENT_TYPES[format ?? inferFileFormat(filePath)];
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
          ? () => file.stream().pipeThrough(byteCounter(progress.report))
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
  try {
    const stats = statSync(filePath);
    if (stats.isFile()) return stats.size;
  } catch {
    // Missing, unreadable, and not-a-directory paths all fail below.
  }
  throw new CliError(`File not found: ${filePath}`);
}

function inferFileFormat(filePath: string): LakehouseFileFormat {
  const extension = extname(filePath).slice(1).toLowerCase();
  const format = FILE_FORMATS.find(candidate => candidate === extension);
  if (!format) {
    throw new CliError(
      'Could not infer the input format. Use a .csv, .json, or .parquet filename, or pass --format.'
    );
  }
  return format;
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

import type { ExecutionContext } from '@/lib/execution-context.ts';
import {
  sendHttp,
  sendHttpStream,
  type HttpRequest,
} from '@/lib/http-request.ts';
import {
  parseLakehouseQueryResponse,
  parseLakehouseQueryStream,
  type LakehouseQueryResult,
} from '@/lib/lakehouse-ndjson.ts';

/** Encodings the server produces itself. */
export const LAKEHOUSE_API_QUERY_FORMATS = ['csv', 'jsonl', 'parquet'] as const;
export type LakehouseApiQueryFormat =
  (typeof LAKEHOUSE_API_QUERY_FORMATS)[number];

export type LakehouseQueryInput = {
  statement: string;
  queryId?: string;
  sessionId?: string;
  computeSize?: string;
  format?: LakehouseApiQueryFormat;
  dialect?: string;
  catalog?: string;
  schema?: string;
  timezone?: string;
};

function buildQueryPayload(input: LakehouseQueryInput): Record<string, string> {
  const payload: Record<string, string> = { statement: input.statement };
  if (input.queryId) payload.query_id = input.queryId;
  if (input.sessionId) payload.session_id = input.sessionId;
  if (input.computeSize) payload.compute_size = input.computeSize;
  if (input.format) payload.format = input.format;
  if (input.dialect) payload.dialect = input.dialect;
  if (input.catalog) payload.catalog = input.catalog;
  if (input.schema) payload.schema = input.schema;
  if (input.timezone) payload.timezone = input.timezone;
  return payload;
}

export function buildLakehouseQueryRequest(
  input: LakehouseQueryInput,
  streaming: boolean
): HttpRequest {
  return {
    plane: 'lakehouse',
    method: 'POST',
    endpoint: '/query',
    json: buildQueryPayload(input),
    ...(streaming ? { retry: false } : {}),
  };
}

export async function executeLakehouseQuery(
  input: LakehouseQueryInput,
  execution: ExecutionContext,
  streaming: boolean
): Promise<LakehouseQueryResult> {
  const request = buildLakehouseQueryRequest(input, streaming);
  if (streaming) {
    return parseLakehouseQueryStream(await sendHttpStream(request, execution));
  }
  return parseLakehouseQueryResponse(await sendHttp(request, execution));
}

export async function executeLakehouseQueryBytes(
  input: LakehouseQueryInput,
  execution: ExecutionContext
): Promise<ReadableStream<Uint8Array>> {
  return sendHttpStream(buildLakehouseQueryRequest(input, true), execution);
}

export function buildLakehouseQueryListRequest(): HttpRequest {
  return {
    plane: 'lakehouse',
    method: 'GET',
    endpoint: '/queries',
    retry: true,
  };
}

export function buildLakehouseQueryShowRequest(queryId: string): HttpRequest {
  return {
    plane: 'lakehouse',
    method: 'GET',
    endpoint: `/query/${encodeURIComponent(queryId)}`,
    retry: true,
  };
}

export function buildLakehouseQueryCancelRequest(queryId: string): HttpRequest {
  return {
    plane: 'lakehouse',
    method: 'DELETE',
    endpoint: `/query/${encodeURIComponent(queryId)}`,
  };
}

export function buildLakehouseVerifyRequest(): HttpRequest {
  return {
    ...buildLakehouseQueryRequest({ statement: 'SELECT 1' }, false),
    retry: true,
  };
}

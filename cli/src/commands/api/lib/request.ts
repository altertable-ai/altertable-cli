import { readFileSync } from 'node:fs';

import { CliError, ParseError } from '@/lib/errors.ts';
import { readFileArgument } from '@/lib/file-argument.ts';
import type { HttpRequest } from '@/lib/http-request.ts';

export type ApiRequestArgs = {
  method?: string;
  endpoint?: string;
  input?: string;
  env?: string;
  'raw-field'?: readonly string[];
  field?: readonly string[];
};

const BODY_METHODS = ['POST', 'PATCH', 'PUT'];

/** Fields fill the body, or the query string when there is a body or cannot be one. */
export function buildApiRequest(args: ApiRequestArgs): HttpRequest {
  const endpoint = resolveEndpoint(args);
  const fields = [
    ...(args['raw-field'] ?? []).map(parseRawField),
    ...(args.field ?? []).map(parseTypedField),
  ];
  const method =
    args.method ?? (args.input || fields.length > 0 ? 'POST' : 'GET');

  if (args.input && !BODY_METHODS.includes(method)) {
    throw new CliError(
      `${method} requests do not accept a body. Use ${BODY_METHODS.join(', ')} for --input.`
    );
  }
  if (args.input) {
    return jsonRequest(
      method,
      withQuery(endpoint, fields),
      readJsonInput(args.input)
    );
  }
  if (fields.length > 0 && BODY_METHODS.includes(method)) {
    return jsonRequest(method, endpoint, serializeFields(fields));
  }
  return {
    plane: 'management',
    method,
    endpoint: withQuery(endpoint, fields),
  };
}

function jsonRequest(
  method: string,
  endpoint: string,
  body: string
): HttpRequest {
  return {
    plane: 'management',
    method,
    endpoint,
    body,
    contentType: 'application/json',
  };
}

function resolveEndpoint({ endpoint = '', env }: ApiRequestArgs): string {
  const path = endpoint.trim();
  if (!path) {
    throw new CliError('Endpoint path is required, e.g. /whoami.');
  }
  if (/^https?:\/\//i.test(path)) {
    throw new CliError('Pass a path relative to /rest/v1, not a full URL.');
  }
  const absolute = path.startsWith('/') ? path : `/${path}`;
  return env ? absolute.replaceAll('{environment_id}', env) : absolute;
}

/** Keeps the JSON source of a value, so large integers stay exact. */
type ApiField = { key: string; text: string; json: string };

function parseRawField(entry: string): ApiField {
  const [key, text] = splitField(entry);
  return { key, text, json: JSON.stringify(text) };
}

function parseTypedField(entry: string): ApiField {
  const [key, value] = splitField(entry);
  if (['true', 'false', 'null'].includes(value)) {
    return { key, text: value, json: value };
  }
  if (/^-?\d+$/.test(value)) {
    const integer = String(BigInt(value));
    return { key, text: integer, json: integer };
  }
  const text = readFileArgument(value);
  return { key, text, json: JSON.stringify(text) };
}

function splitField(entry: string): [key: string, value: string] {
  const separatorIndex = entry.indexOf('=');
  if (separatorIndex <= 0) {
    throw new CliError(
      `Invalid field ${JSON.stringify(entry)}. Expected key=value.`
    );
  }
  return [entry.slice(0, separatorIndex), entry.slice(separatorIndex + 1)];
}

function withQuery(endpoint: string, fields: readonly ApiField[]): string {
  if (fields.length === 0) return endpoint;
  const query = new URLSearchParams();
  for (const { key, text } of fields) query.append(key, text);
  return `${endpoint}${endpoint.includes('?') ? '&' : '?'}${query.toString()}`;
}

/** The last value wins when a key repeats. */
function serializeFields(fields: readonly ApiField[]): string {
  const values = new Map(fields.map(({ key, json }) => [key, json]));
  const properties = Array.from(
    values,
    ([key, json]) => `${JSON.stringify(key)}:${json}`
  );
  return `{${properties.join(',')}}`;
}

function readJsonInput(input: string): string {
  const body = readInput(input);
  try {
    JSON.parse(body);
  } catch (cause) {
    throw new ParseError('Invalid JSON body.', { cause });
  }
  return body;
}

function readInput(input: string): string {
  if (input === '-') return readFileSync(0, 'utf8');
  try {
    return readFileSync(input, 'utf8');
  } catch {
    throw new CliError(`File not found: ${input}`);
  }
}

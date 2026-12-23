import { appendFileSync } from 'node:fs';

import { readEnv } from '@/lib/env.ts';
import {
  CliError,
  HttpError,
  NetworkError,
  TimeoutError,
  type AuthPlane,
} from '@/lib/errors.ts';
import {
  delayBeforeHttpRetry,
  MAX_RETRY_ATTEMPTS,
  shouldRetryHttpRequest,
} from '@/lib/http-retry.ts';
import { logDebug } from '@/lib/log.ts';
import {
  redactBody,
  redactSensitiveJsonValue,
  truncateBodySnippet,
} from '@/lib/redact.ts';
import { getCliContext, getOutputSink } from '@/lib/runtime.ts';
import {
  DEFAULT_CONNECT_TIMEOUT_MS,
  DEFAULT_READ_TIMEOUT_MS,
  STREAM_READ_TIMEOUT_MS,
} from '@/lib/transport-defaults.ts';
import { writeCliWarning } from '@/lib/warnings.ts';
import { USER_AGENT } from '@/version.ts';

export type HttpSendOptions = {
  method: string;
  url: string;
  /** `Authorization` header value; omitted for unauthenticated requests. */
  authorization?: string;
  body?: string | Blob | ArrayBuffer | ReadableStream;
  contentType?: string;
  extraHeaders?: Record<string, string>;
  connectTimeoutMs?: number;
  readTimeoutMs?: number;
  retry?: boolean;
  maxAttempts?: number;
  authPlane?: AuthPlane;
};

type MockHttpEntry = {
  urlPattern: string;
  method?: string;
  authPattern?: string;
  status?: number;
  body: string;
  chunked?: boolean;
  retryAfter?: string;
};

export function shouldIgnoreSslErrors(): boolean {
  return (
    getCliContext().ignoreSslErrors === true ||
    readEnv('ALTERTABLE_IGNORE_SSL_ERRORS') === true
  );
}

let insecureTlsWarned = false;

function warnInsecureTlsOnce(): void {
  if (insecureTlsWarned) {
    return;
  }
  insecureTlsWarned = true;
  writeCliWarning({
    code: 'insecure_tls',
    message:
      'TLS certificate verification is disabled (--ignore-ssl-errors); connections are not protected against interception.',
  });
}

/**
 * Bun otherwise aborts a response that stays silent for 300s, which kills
 * long-running queries whatever `--read-timeout` says. The connect and read
 * timeouts are enforced through `signal` instead.
 */
export function buildFetchInit(
  options: HttpSendOptions,
  headers: Record<string, string>,
  signal: AbortSignal
): RequestInit {
  const ignoreSslErrors = shouldIgnoreSslErrors();
  if (ignoreSslErrors) {
    warnInsecureTlsOnce();
  }

  return {
    method: options.method,
    headers,
    body: options.body,
    signal,
    timeout: false,
    ...(ignoreSslErrors ? { tls: { rejectUnauthorized: false } } : {}),
  } as RequestInit;
}

function resolveConnectTimeoutMs(options: HttpSendOptions): number {
  return (
    options.connectTimeoutMs ??
    getCliContext().connectTimeoutMs ??
    DEFAULT_CONNECT_TIMEOUT_MS
  );
}

export function resolveReadTimeoutMs(
  options: HttpSendOptions,
  streamDefault = DEFAULT_READ_TIMEOUT_MS
): number {
  return (
    options.readTimeoutMs ?? getCliContext().readTimeoutMs ?? streamDefault
  );
}

export function resolveFetchTimeoutMs(options: HttpSendOptions): number {
  return resolveConnectTimeoutMs(options) + resolveReadTimeoutMs(options);
}

/** Flatten an Error's `cause` chain into a readable detail (e.g. fetch failed -> TLS reason). */
function unwrapErrorDetail(error: unknown): string {
  const messages: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current instanceof Error && depth < 4; depth += 1) {
    if (current.message && !messages.includes(current.message)) {
      messages.push(current.message);
    }
    current = (current as { cause?: unknown }).cause;
  }
  return messages.join(': ');
}

/** Which CLI-side limit an abort came from, so the error can name the flag to raise. */
type TimeoutBudget = {
  flags: string;
  durationMs: number;
  waitingFor: string;
};

function formatDuration(durationMs: number): string {
  return durationMs % 1_000 === 0
    ? `${durationMs / 1_000}s`
    : `${durationMs}ms`;
}

function timeoutError(
  options: HttpSendOptions,
  budget: TimeoutBudget,
  cause: unknown
): TimeoutError {
  return new TimeoutError(
    `CLI timed out after ${formatDuration(budget.durationMs)} ${budget.waitingFor}: ${options.method} ${options.url}`,
    {
      cause,
      details: [
        `This limit is enforced by the CLI (${budget.flags}), not reported by the server; the request may still be running server-side.`,
        'A slow network or a long-running request can both trigger it.',
        `Raise it with ${budget.flags.replace(' + ', ' or ')} <seconds>.`,
      ].join('\n'),
    }
  );
}

function connectionError(
  options: HttpSendOptions,
  cause: unknown
): NetworkError {
  const detail = unwrapErrorDetail(cause);
  const suffix = detail ? ` (${detail})` : '';
  return new NetworkError(
    `Request failed (network error): ${options.method} ${options.url}${suffix}`,
    { cause }
  );
}

function transportError(
  options: HttpSendOptions,
  signal: AbortSignal,
  budget: () => TimeoutBudget,
  cause: unknown
): NetworkError {
  return signal.aborted
    ? timeoutError(options, budget(), cause)
    : connectionError(options, cause);
}

function wrapResponseStream(
  stream: ReadableStream<Uint8Array>,
  clearTimeoutAfterRead: () => void,
  signal: AbortSignal,
  budget: () => TimeoutBudget,
  options: HttpSendOptions
): ReadableStream<Uint8Array> {
  const reader = stream.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          clearTimeoutAfterRead();
          reader.releaseLock();
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        clearTimeoutAfterRead();
        reader.releaseLock();
        controller.error(transportError(options, signal, budget, error));
      }
    },
    async cancel(reason) {
      clearTimeoutAfterRead();
      try {
        await reader.cancel(reason);
      } finally {
        reader.releaseLock();
      }
    },
  });
}

function findMatchingMock(
  mocks: MockHttpEntry[],
  options: HttpSendOptions,
  attemptIndex: number
): MockHttpEntry | undefined {
  const matchingMocks = mocks.filter(mock => {
    const urlMatches = options.url.includes(mock.urlPattern);
    const methodMatches = !mock.method || mock.method === options.method;
    const authMatches =
      !mock.authPattern || options.authorization?.includes(mock.authPattern);
    return urlMatches && methodMatches && authMatches;
  });

  if (matchingMocks.length === 0) {
    return undefined;
  }

  return matchingMocks[Math.min(attemptIndex, matchingMocks.length - 1)];
}

async function readMockResponse(
  mockFile: string,
  options: HttpSendOptions,
  attemptIndex: number
): Promise<MockHttpEntry> {
  const mocks = JSON.parse(await Bun.file(mockFile).text()) as MockHttpEntry[];
  logHttpRequest(options);

  const match = findMatchingMock(mocks, options, attemptIndex);
  if (!match) {
    throw new CliError(
      `No mock HTTP response for ${options.method} ${options.url}`
    );
  }

  const status = match.status ?? 200;
  if (status >= 200 && status < 300) return match;

  throw httpError(options, status, match.body, match.retryAfter ?? null);
}

function streamMockResponse({
  body,
  chunked,
}: MockHttpEntry): ReadableStream<Uint8Array> {
  const chunks = chunked ? body.split(/(?<=\n)/) : [body];
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

export function redactHeaderValue(
  headerName: string,
  headerValue: string
): string {
  if (headerName.toLowerCase() === 'authorization') {
    return '[REDACTED]';
  }
  return headerValue;
}

function logHttpRequest(options: HttpSendOptions): void {
  const logPath = readEnv('ALTERTABLE_HTTP_LOG');
  if (!logPath) {
    return;
  }

  let payload = '';
  if (typeof options.body === 'string') {
    payload = redactBody(options.body);
  } else if (options.body instanceof Blob) {
    payload = '@blob';
  } else if (options.body !== undefined) {
    payload = '@stream';
  }

  const auth = options.authorization ? 'Authorization: [REDACTED]' : '';
  appendFileSync(
    logPath,
    `METHOD=${options.method}\nURL=${options.url}\nAUTH=${auth}\nPAYLOAD=${payload}\n---\n`
  );
}

function httpExtractBodyDetail(body: string): string | undefined {
  const trimmed = body.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(body) as {
        error?: { message?: string } | string;
        message?: string;
      };
      const detail =
        (typeof parsed.error === 'object' && parsed.error?.message) ||
        (typeof parsed.message === 'string' ? parsed.message : '') ||
        (typeof parsed.error === 'string' ? parsed.error : '');
      if (detail) {
        return detail;
      }
      return `Response: ${JSON.stringify(redactSensitiveJsonValue(parsed))}`;
    } catch {
      return getCliContext().debug
        ? `Response: ${redactBody(body, 2)}`
        : `Response: ${truncateBodySnippet(body)}`;
    }
  }
  if (trimmed && getCliContext().debug) {
    return `Response body: ${redactBody(body, 2)}`;
  }
  return undefined;
}

function httpError(
  options: HttpSendOptions,
  status: number,
  body: string,
  retryAfterHeader: string | null
): HttpError {
  return new HttpError({
    status,
    body,
    method: options.method,
    url: options.url,
    details:
      httpExtractBodyDetail(body) ??
      (options.authPlane === 'lakehouse' && body.trim()
        ? truncateBodySnippet(body)
        : undefined),
    authPlane: options.authPlane,
    retryAfterHeader,
  });
}

export function buildRequestHeaders(
  options: HttpSendOptions
): Record<string, string> {
  const headers: Record<string, string> = {};

  if (options.authorization) headers.Authorization = options.authorization;
  headers['User-Agent'] = USER_AGENT;
  Object.assign(headers, options.extraHeaders);

  if (options.contentType) {
    headers['Content-Type'] = options.contentType;
  } else if (typeof options.body === 'string' && options.body.length > 0) {
    headers['Content-Type'] = 'application/json';
  }

  return headers;
}

function logHttpDebug(lines: string[]): void {
  if (!getCliContext().debug) {
    return;
  }
  const sink = getOutputSink();
  for (const line of lines) {
    sink.writeStderr(line);
  }
}

async function executeLiveRequest(options: HttpSendOptions): Promise<string> {
  const headers = buildRequestHeaders(options);
  const timeoutMs = resolveFetchTimeoutMs(options);
  const signal = AbortSignal.timeout(timeoutMs);
  const budget = (): TimeoutBudget => ({
    flags:
      resolveReadTimeoutMs(options) > 0
        ? '--connect-timeout + --read-timeout'
        : '--connect-timeout',
    durationMs: timeoutMs,
    waitingFor: 'waiting for the server',
  });

  const trace = [
    `> ${options.method} ${options.url}`,
    ...Object.entries(headers).map(
      ([key, value]) => `> ${key}: ${redactHeaderValue(key, value)}`
    ),
  ];
  const response = await openResponse(options, headers, signal, budget, trace);
  const body = await readResponseText(response, options, signal, budget);
  // Redacting parses and reprints the whole body, so only debug mode pays for it.
  if (getCliContext().debug) {
    logHttpDebug([
      `< HTTP/${response.status}`,
      ...(body ? [redactBody(body, 2)] : []),
    ]);
  }

  if (response.ok) return body;
  throw httpError(
    options,
    response.status,
    body,
    response.headers.get('Retry-After')
  );
}

async function executeLiveStream(
  options: HttpSendOptions
): Promise<ReadableStream<Uint8Array>> {
  const readTimeoutMs = resolveReadTimeoutMs(options, STREAM_READ_TIMEOUT_MS);
  const abortController = new AbortController();
  const { signal } = abortController;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let activeBudget: TimeoutBudget = {
    flags: '--connect-timeout',
    durationMs: resolveConnectTimeoutMs(options),
    waitingFor: 'waiting for the server to respond',
  };
  const budget = () => activeBudget;
  const clearActiveTimeout = () => clearTimeout(timeout);
  const startTimeout = (next: TimeoutBudget) => {
    activeBudget = next;
    timeout = setTimeout(() => abortController.abort(), next.durationMs);
  };

  startTimeout(activeBudget);
  let response: Response;
  try {
    response = await openResponse(
      options,
      buildRequestHeaders(options),
      signal,
      budget
    );
  } finally {
    clearActiveTimeout();
  }

  if (response.ok && !response.body) {
    throw new NetworkError('Response body is missing.');
  }
  if (readTimeoutMs > 0) {
    startTimeout({
      flags: '--read-timeout',
      durationMs: readTimeoutMs,
      waitingFor: 'reading the response',
    });
  }
  if (response.ok && response.body) {
    return wrapResponseStream(
      response.body,
      clearActiveTimeout,
      signal,
      budget,
      options
    );
  }

  let body: string;
  try {
    body = await readResponseText(response, options, signal, budget);
  } finally {
    clearActiveTimeout();
  }
  throw httpError(
    options,
    response.status,
    body,
    response.headers.get('Retry-After')
  );
}

async function openResponse(
  options: HttpSendOptions,
  headers: Record<string, string>,
  signal: AbortSignal,
  budget: () => TimeoutBudget,
  trace: string[] = []
): Promise<Response> {
  logHttpRequest(options);
  logDebug(`Request: ${options.method} ${options.url}`);
  logHttpDebug(trace);
  try {
    return await fetch(options.url, buildFetchInit(options, headers, signal));
  } catch (error) {
    throw transportError(options, signal, budget, error);
  }
}

async function readResponseText(
  response: Response,
  options: HttpSendOptions,
  signal: AbortSignal,
  budget: () => TimeoutBudget
): Promise<string> {
  try {
    return await response.text();
  } catch (error) {
    throw transportError(options, signal, budget, error);
  }
}

async function sendWithRetries<T>(
  options: HttpSendOptions,
  sendLive: (options: HttpSendOptions) => Promise<T>,
  formatMockResponse: (response: MockHttpEntry) => T
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? MAX_RETRY_ATTEMPTS;
  const mockFile = readEnv('ALTERTABLE_MOCK_HTTP_FILE');

  for (let attemptIndex = 0; ; attemptIndex += 1) {
    try {
      return mockFile
        ? formatMockResponse(
            await readMockResponse(mockFile, options, attemptIndex)
          )
        : await sendLive(options);
    } catch (error) {
      if (
        !(error instanceof HttpError) ||
        !shouldRetryHttpRequest(
          options,
          error.status,
          attemptIndex,
          maxAttempts
        )
      ) {
        throw error;
      }
      await delayBeforeHttpRetry(attemptIndex, error.retryAfterHeader ?? null);
    }
  }
}

export function httpSend(options: HttpSendOptions): Promise<string> {
  return sendWithRetries(
    options,
    executeLiveRequest,
    response => response.body
  );
}

export function httpSendStream(
  options: HttpSendOptions
): Promise<ReadableStream<Uint8Array>> {
  return sendWithRetries(options, executeLiveStream, streamMockResponse);
}

/**
 * Stable exit codes for scripting — do not renumber without a major version bump.
 *
 * | Code | Constant           | Meaning                          |
 * |------|--------------------|----------------------------------|
 * | 0    | EXIT_SUCCESS       | Success                          |
 * | 1    | EXIT_GENERIC       | Usage, validation, unexpected    |
 * | 2    | EXIT_AUTH          | HTTP 401                         |
 * | 3    | EXIT_FORBIDDEN     | HTTP 403                         |
 * | 4    | EXIT_NOT_FOUND     | HTTP 404                         |
 * | 5    | EXIT_CONFLICT      | HTTP 409                         |
 * | 6    | EXIT_VALIDATION    | HTTP 422 / ParseError            |
 * | 7    | EXIT_RATE_LIMIT    | HTTP 429                         |
 * | 8    | EXIT_SERVER        | HTTP 5xx                         |
 * | 9    | EXIT_NETWORK       | NetworkError, TimeoutError       |
 * | 10   | EXIT_CONFIG        | ConfigurationError               |
 */
export const EXIT_SUCCESS = 0;
export const EXIT_GENERIC = 1;
export const EXIT_AUTH = 2;
const EXIT_FORBIDDEN = 3;
export const EXIT_NOT_FOUND = 4;
const EXIT_CONFLICT = 5;
export const EXIT_VALIDATION = 6;
const EXIT_RATE_LIMIT = 7;
export const EXIT_SERVER = 8;
export const EXIT_NETWORK = 9;
export const EXIT_CONFIG = 10;

export type CliErrorOptions = {
  exitCode?: number;
  cause?: unknown;
  details?: string;
};

/** The message of a thrown value, whether or not it is an `Error`. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Whether a Node.js system error carries this errno code, e.g. `ENOENT`. */
export function isErrnoError(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

export class CliError extends Error {
  exitCode: number;
  details?: string;

  constructor(message: string, options: CliErrorOptions = {}) {
    super(
      message,
      options.cause === undefined ? undefined : { cause: options.cause }
    );
    this.name = 'CliError';
    this.exitCode = options.exitCode ?? EXIT_GENERIC;
    this.details = options.details;
  }
}

export function assertRetrieved<T>(
  value: T | null | undefined,
  operation: string,
  path: string
): T {
  if (value === undefined || value === null || value === '') {
    throw new CliError(
      `${operation} failed: assertion failed retrieving ${path}`
    );
  }
  return value;
}

/** The command line itself is malformed; the CLI answers with usage help. */
export class CommandParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CommandParseError';
  }
}

export class ConfigurationError extends CliError {
  constructor(message: string, options: CliErrorOptions = {}) {
    super(message, { ...options, exitCode: options.exitCode ?? EXIT_CONFIG });
    this.name = 'ConfigurationError';
  }
}

type HttpStatusKind = { code: string; exitCode: number };

const HTTP_STATUS_KINDS: Record<number, HttpStatusKind> = {
  401: { code: 'auth_failed', exitCode: EXIT_AUTH },
  403: { code: 'forbidden', exitCode: EXIT_FORBIDDEN },
  404: { code: 'not_found', exitCode: EXIT_NOT_FOUND },
  409: { code: 'conflict', exitCode: EXIT_CONFLICT },
  422: { code: 'validation_error', exitCode: EXIT_VALIDATION },
  429: { code: 'rate_limited', exitCode: EXIT_RATE_LIMIT },
};

function httpStatusKind(status: number): HttpStatusKind {
  if (status >= 500) return { code: 'server_error', exitCode: EXIT_SERVER };
  return (
    HTTP_STATUS_KINDS[status] ?? { code: 'http_error', exitCode: EXIT_GENERIC }
  );
}

export class HttpError extends CliError {
  status: number;
  body: string;
  method: string;
  url: string;
  parsedDetail?: string;
  retryAfterHeader?: string | null;

  constructor(options: {
    status: number;
    body: string;
    method: string;
    url: string;
    parsedDetail?: string;
    exitCode?: number;
    authPlane?: AuthPlane;
    retryAfterHeader?: string | null;
    messageOverride?: string;
    detailsOverride?: string;
  }) {
    super(`Request failed with status ${options.status}.`, {
      exitCode: options.exitCode ?? httpStatusKind(options.status).exitCode,
      details: options.detailsOverride ?? options.parsedDetail,
    });
    this.name = 'HttpError';
    this.status = options.status;
    this.body = options.body;
    this.method = options.method;
    this.url = options.url;
    this.parsedDetail = options.parsedDetail;
    this.retryAfterHeader = options.retryAfterHeader;
    this.message =
      options.messageOverride ??
      httpStatusMessage(options.status, options.authPlane);
  }
}

export class NetworkError extends CliError {
  constructor(
    message = 'Request failed (network error).',
    options: CliErrorOptions = {}
  ) {
    super(message, { ...options, exitCode: options.exitCode ?? EXIT_NETWORK });
    this.name = 'NetworkError';
  }
}

export class TimeoutError extends NetworkError {
  constructor(message = 'Request timed out.', options: CliErrorOptions = {}) {
    super(message, options);
    this.name = 'TimeoutError';
  }
}

export class ParseError extends CliError {
  constructor(message: string, options: CliErrorOptions = {}) {
    super(message, {
      ...options,
      exitCode: options.exitCode ?? EXIT_VALIDATION,
    });
    this.name = 'ParseError';
  }
}

export class QueryError extends CliError {
  constructor(message: string, options?: CliErrorOptions) {
    super(`Query failed: ${message}`, options);
    this.name = 'QueryError';
  }
}

export type AuthPlane = 'lakehouse' | 'management';

export function httpStatusMessage(
  status: number,
  authPlane?: AuthPlane
): string {
  if (status === 401) {
    if (authPlane === 'lakehouse') {
      return 'Authentication failed (401). Check lakehouse credentials (username/password or Basic token).';
    }
    if (authPlane === 'management') {
      return 'Authentication failed (401). Check your management API key.';
    }
    return 'Authentication failed (401). Check your credentials.';
  }
  if (status === 403) {
    return 'Permission denied (403).';
  }
  if (status === 404) {
    return 'Not found (404).';
  }
  if (status === 429) {
    return 'Rate limited (429). Try again later.';
  }
  if (status >= 500) {
    return `Server error (${status}). Try again later.`;
  }
  return `Request failed with status ${status}.`;
}

export type CliErrorJson = {
  error: true;
  code: string;
  message: string;
  exit_code: number;
  details?: string;
  status?: number;
};

export function errorCodeFromError(error: unknown): string {
  if (error instanceof HttpError) {
    return httpStatusKind(error.status).code;
  }
  if (error instanceof QueryError) {
    return 'query_error';
  }
  if (error instanceof ConfigurationError) {
    return 'configuration_error';
  }
  if (error instanceof ParseError) {
    return 'parse_error';
  }
  if (error instanceof TimeoutError) {
    return 'timeout_error';
  }
  if (error instanceof NetworkError) {
    return 'network_error';
  }
  if (error instanceof CliError) {
    return 'cli_error';
  }
  if (error instanceof CommandParseError) {
    return 'usage_error';
  }
  return 'unexpected_error';
}

export function serializeCliError(error: unknown): CliErrorJson {
  const details =
    error instanceof HttpError
      ? error.parsedDetail
      : error instanceof CliError
        ? error.details
        : undefined;
  return {
    error: true,
    code: errorCodeFromError(error),
    message: publicErrorMessage(error),
    exit_code: getCliExitCode(error),
    ...(details ? { details } : {}),
    ...(error instanceof HttpError ? { status: error.status } : {}),
  };
}

/** Only errors the CLI raised itself carry a message meant for users. */
export function publicErrorMessage(error: unknown): string {
  return error instanceof CliError || error instanceof CommandParseError
    ? error.message
    : 'Unexpected error.';
}

export function getCliExitCode(error: unknown): number {
  return error instanceof CliError ? error.exitCode : EXIT_GENERIC;
}

/** Usage mistakes show examples; failures from the network or the server do not. */
export function shouldShowCommandExamplesOnError(error: unknown): boolean {
  return (
    error instanceof CliError &&
    !(error instanceof HttpError || error instanceof QueryError) &&
    error.exitCode === EXIT_GENERIC
  );
}

import {
  getLakehouseAuthHeader,
  getManagementAuthHeader,
  optionalAuth,
} from '@/lib/auth.ts';
import { resolveApiBase, resolveManagementApiBase } from '@/lib/config.ts';
import { HttpError, type AuthPlane } from '@/lib/errors.ts';
import type { ExecutionContext } from '@/lib/execution-context.ts';
import { httpSend, httpSendStream, type HttpSendOptions } from '@/lib/http.ts';
import {
  canRecoverLakehouseAuth,
  hasManagementCredentials,
  provisionLakehouseCredential,
} from '@/lib/lakehouse-provision.ts';
import { encodeManagementEndpoint } from '@/lib/management/request.ts';
import { ensureFreshAccessToken } from '@/lib/oauth-profile.ts';

/**
 * A request body: `json` for a value the transport serializes as
 * `application/json`, or raw `body` bytes with their own `contentType`.
 */
type HttpRequestBody =
  | {
      json?: undefined;
      body?: string | Blob | ArrayBuffer | ReadableStream;
      contentType?: string;
    }
  | { json: unknown; body?: undefined; contentType?: undefined };

export type HttpRequest = HttpRequestBody & {
  plane: AuthPlane;
  method: string;
  endpoint: string;
  extraHeaders?: Record<string, string>;
  connectTimeoutMs?: number;
  readTimeoutMs?: number;
  retry?: boolean;
  maxAttempts?: number;
  /**
   * Disable token refresh, lakehouse credential provisioning, and 401 recovery.
   * Intended for read-only diagnostics that must not mutate authentication state.
   */
  authRecovery?: boolean;
};

function resolvePlaneUrl(request: HttpRequest, profile: string): string {
  return request.plane === 'lakehouse'
    ? `${resolveApiBase(profile)}${request.endpoint}`
    : `${resolveManagementApiBase(profile)}${encodeManagementEndpoint(request.endpoint)}`;
}

async function resolveRequestAuthHeader(
  request: HttpRequest,
  context: ExecutionContext
): Promise<string> {
  if (request.plane === 'management') {
    if (request.authRecovery !== false) {
      await ensureFreshAccessToken(context.profile);
    }
    return getManagementAuthHeader(context.profile);
  }
  const existing = optionalAuth(() => getLakehouseAuthHeader(context.profile));
  if (existing) {
    return existing;
  }
  if (
    request.authRecovery !== false &&
    hasManagementCredentials(context.profile)
  ) {
    // In env config mode this throws instead of minting a credential.
    return provisionLakehouseCredential(context);
  }
  return getLakehouseAuthHeader(context.profile);
}

async function toHttpSendOptions(
  request: HttpRequest,
  context: ExecutionContext
): Promise<HttpSendOptions> {
  return {
    method: request.method,
    url: resolvePlaneUrl(request, context.profile),
    authorization: await resolveRequestAuthHeader(request, context),
    ...(request.json === undefined
      ? { body: request.body, contentType: request.contentType }
      : { body: JSON.stringify(request.json) }),
    extraHeaders: request.extraHeaders,
    connectTimeoutMs: request.connectTimeoutMs,
    readTimeoutMs: request.readTimeoutMs,
    retry: request.retry,
    maxAttempts: request.maxAttempts,
    authPlane: request.plane,
  };
}

function isRecoverableLakehouseAuthFailure(
  request: HttpRequest,
  error: unknown,
  profileName: string
): boolean {
  return (
    error instanceof HttpError &&
    error.status === 401 &&
    request.plane === 'lakehouse' &&
    request.authRecovery !== false &&
    // A stream body was consumed by the failed attempt and cannot be resent.
    !(request.body instanceof ReadableStream) &&
    canRecoverLakehouseAuth(profileName)
  );
}

async function sendWithAuthRecovery<T>(
  request: HttpRequest,
  context: ExecutionContext,
  send: (options: HttpSendOptions) => Promise<T>
): Promise<T> {
  const options = await toHttpSendOptions(request, context);
  try {
    return await send(options);
  } catch (error) {
    if (!isRecoverableLakehouseAuthFailure(request, error, context.profile)) {
      throw error;
    }
    // The server can invalidate a provisioned credential (revocation, restart)
    // before the locally stored expiry: mint a fresh one and retry once.
    const latest = optionalAuth(() => getLakehouseAuthHeader(context.profile));
    const authorization =
      latest && latest !== options.authorization
        ? latest
        : await provisionLakehouseCredential(context);
    return send({ ...options, authorization });
  }
}

export async function sendHttp(
  request: HttpRequest,
  context: ExecutionContext
): Promise<string> {
  return sendWithAuthRecovery(request, context, httpSend);
}

export async function sendHttpStream(
  request: HttpRequest,
  context: ExecutionContext
): Promise<ReadableStream<Uint8Array>> {
  return sendWithAuthRecovery(request, context, httpSendStream);
}

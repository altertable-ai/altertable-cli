import type { components } from '@/generated/openapi-types.ts';
import {
  assertRetrieved,
  ConfigurationError,
  HttpError,
} from '@/lib/errors.ts';
import { sendManagementRequest } from '@/lib/management/request.ts';

export type ServiceAccountAccessMode = 'ro' | 'rw';

// A bare mode applies to every catalog; the map form restricts per catalog.
export type ServiceAccountScope =
  | ServiceAccountAccessMode
  | Record<string, ServiceAccountAccessMode>;

export type ServiceAccountRoleAssignment =
  components['schemas']['RoleAssignment'];

// The spec leaves `service_oauth_token` optional because the endpoint only issues
// one when asked; this module always asks and rejects a response without it.
export type EnvironmentServiceAccountResponse =
  components['schemas']['EnvironmentServiceAccountResponse'] & {
    service_oauth_token: string;
  };

/** The environment and freshly minted session a login provisions with. */
export type LoginSession = {
  managementApiBase: string;
  accessToken: string;
  environment: string;
};

type CatalogIdentity = { id?: string; slug?: string; name?: string };

export type EnvironmentCatalog = { name: string; slug: string };

export function parseServiceAccountScope(value: string): ServiceAccountScope {
  const bareMode = value.trim().toLowerCase();
  if (bareMode === 'ro' || bareMode === 'rw') {
    return bareMode;
  }

  const scope: Record<string, ServiceAccountAccessMode> = {};
  for (const rawEntry of value.split(',')) {
    const entry = rawEntry.trim();
    const separatorIndex = entry.lastIndexOf(':');
    if (separatorIndex === -1) {
      throw new ConfigurationError(
        `Invalid --scope entry "${entry}": expected ro, rw, catalog:ro or catalog:rw.`
      );
    }

    const catalog = entry.slice(0, separatorIndex).trim();
    const mode = entry
      .slice(separatorIndex + 1)
      .trim()
      .toLowerCase();
    if (!catalog) {
      throw new ConfigurationError(
        `Invalid --scope entry "${entry}": catalog name is required.`
      );
    }
    if (mode !== 'ro' && mode !== 'rw') {
      throw new ConfigurationError(
        `Invalid --scope entry "${entry}": mode must be ro or rw.`
      );
    }
    if (scope[catalog] !== undefined) {
      throw new ConfigurationError(
        `Invalid --scope entry "${entry}": catalog "${catalog}" is duplicated.`
      );
    }
    scope[catalog] = mode;
  }
  return scope;
}

export async function provisionEnvironmentServiceAccount(
  session: LoginSession,
  { label, scope }: { label: string; scope?: ServiceAccountScope }
): Promise<EnvironmentServiceAccountResponse> {
  let created: components['schemas']['EnvironmentServiceAccountResponse'];
  try {
    created = (await sendEnvironmentRequest(
      session,
      'POST',
      'service_accounts',
      {
        label,
        with_service_oauth_token: true,
        caveats: scope,
      }
    )) as typeof created;
  } catch (error) {
    throw withServiceAccountRequestContext(error);
  }

  const token = assertRetrieved(
    created.service_oauth_token,
    'login',
    'service_account.service_oauth_token'
  );
  assertRetrieved(
    created.service_account?.slug,
    'login',
    'service_account.slug'
  );

  return { ...created, service_oauth_token: token };
}

/** Adds the operation and the request line to an HTTP failure. */
function withServiceAccountRequestContext(error: unknown): unknown {
  if (!(error instanceof HttpError)) return error;
  const { status, body, method, url, retryAfterHeader } = error;
  const request = `${method} ${url}`;
  return new HttpError({
    status,
    body,
    method,
    url,
    retryAfterHeader,
    message: `Failed to create environment service account: ${error.message}`,
    details: error.details ? `${error.details}\n${request}` : request,
  });
}

/**
 * Maps catalog ids to their names so role assignments can be reported with
 * catalog names instead of raw ids. Best effort: the service account already
 * exists by the time this runs, so a failed lookup must not fail the login.
 */
export async function fetchEnvironmentCatalogs(
  session: LoginSession
): Promise<Map<string, EnvironmentCatalog>> {
  const entries = await Promise.all(
    (['databases', 'connections'] as const).map(async kind => {
      try {
        const response = (await sendEnvironmentRequest(
          session,
          'GET',
          kind
        )) as Record<string, CatalogIdentity[] | undefined>;
        return response[kind] ?? [];
      } catch {
        return [];
      }
    })
  );
  return new Map(
    entries.flat().flatMap(({ id, name, slug }) => {
      const label = name ?? slug;
      return id && label ? [[id, { name: label, slug: slug ?? '' }]] : [];
    })
  );
}

function sendEnvironmentRequest(
  { managementApiBase, accessToken, environment }: LoginSession,
  method: string,
  collection: string,
  json?: unknown
): Promise<unknown> {
  return sendManagementRequest({
    apiBase: managementApiBase,
    authorization: `Bearer ${accessToken}`,
    method,
    endpoint: `/environments/${environment}/${collection}`,
    json,
  });
}

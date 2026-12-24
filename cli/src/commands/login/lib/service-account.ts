import type { components } from '@/generated/openapi-types.ts';
import {
  assertRetrieved,
  ConfigurationError,
  HttpError,
} from '@/lib/errors.ts';
import { clearProvisionedLakehouseCredential } from '@/lib/lakehouse-provision.ts';
import { sendManagementRequest } from '@/lib/management/request.ts';
import type { WhoamiResponse } from '@/lib/management/whoami.ts';
import { clearOAuthTokens } from '@/lib/oauth-profile.ts';
import { deriveProfileName, updateProfile } from '@/lib/profile/model.ts';
import type { OutputSink } from '@/lib/runtime.ts';
import { secretSet } from '@/lib/secrets.ts';
import { document, section, span, table } from '@/ui/document.ts';
import { renderDocumentText } from '@/ui/renderers/terminal.ts';
import { renderDisplayText } from '@/ui/terminal/styles.ts';

/** A freshly authenticated user, not yet stored in any profile. */
export type LoginSession = {
  /** Control-plane root, without the `/rest/v1` or `/oauth` suffix. */
  controlPlane: string;
  dataPlane?: string;
  accessToken: string;
  whoami: WhoamiResponse;
  environment: string;
};

type ServiceAccountRequest = { label: string; scope?: ServiceAccountScope };

export function parseServiceAccountRequest(args: {
  'service-account'?: string;
  scope?: string;
  'replace-profile'?: boolean;
}): ServiceAccountRequest | undefined {
  const { 'service-account': label, scope } = args;
  if (label === undefined) {
    if (scope === undefined) return undefined;
    throw new ConfigurationError('--scope requires --service-account.');
  }
  if (args['replace-profile']) {
    throw new ConfigurationError(
      '--service-account cannot be combined with --replace-profile; a service account always gets its own profile.'
    );
  }
  if (label.trim() === '') {
    throw new ConfigurationError(
      '--service-account requires a non-empty label.'
    );
  }
  return {
    label: label.trim(),
    scope: scope === undefined ? undefined : parseServiceAccountScope(scope),
  };
}

type AccessMode = 'ro' | 'rw';

// A bare mode applies to every catalog; the map form restricts per catalog.
type ServiceAccountScope = AccessMode | Record<string, AccessMode>;

export function parseServiceAccountScope(value: string): ServiceAccountScope {
  const bareMode = value.trim().toLowerCase();
  if (bareMode === 'ro' || bareMode === 'rw') {
    return bareMode;
  }

  const scope: Record<string, AccessMode> = {};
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

/** Creates a service account and stores its token in a profile of its own. */
export async function loginServiceAccount(
  session: LoginSession,
  request: ServiceAccountRequest,
  activateProfile: (name: string) => void,
  sink: OutputSink
): Promise<void> {
  const { environment, whoami } = session;
  const organizationSlug = assertRetrieved(
    whoami.organization?.slug,
    'login',
    'whoami.organization.slug'
  );
  const created = await createServiceAccount(session, request);
  const { label, slug } = created.service_account;

  const profileName = deriveProfileName(organizationSlug, environment, slug);
  activateProfile(profileName);
  updateProfile(profileName, {
    api_key_env: environment,
    organization_slug: organizationSlug,
    organization_name: whoami.organization?.name,
    principal_type: 'ServiceAccount',
    principal_name: label,
    principal_slug: slug,
    api_base: session.dataPlane,
    management_api_base: session.controlPlane,
  });
  clearOAuthTokens(profileName);
  clearProvisionedLakehouseCredential(profileName);
  secretSet('oauth/access-token', created.service_oauth_token, profileName);

  sink.writeHuman(
    renderDisplayText([
      span('✓', 'success'),
      span(
        ` Created service account "${label}" — profile "${profileName}" is now active; environment "${environment}".`
      ),
    ])
  );
  const catalogs = await fetchEnvironmentCatalogs(session);
  const catalogAccess = summarizeCatalogAccess(created, catalogs);
  if (catalogAccess.length > 0) {
    sink.writeHuman('');
    sink.writeHuman(renderDisplayText([span('Catalog access', 'subtle')]));
    sink.writeHuman(formatCatalogAccessTable(catalogAccess));
  }
  if (request.scope && !created.role_assignments?.length) {
    sink.writeHuman(
      renderDisplayText([
        span(
          "! The server reported no role assignments, so the requested restriction could not be confirmed. Check the service account's access before using this token.",
          'warning'
        ),
      ])
    );
  }
}

// The spec leaves `service_oauth_token` optional because the endpoint only issues
// one when asked; this module always asks and rejects a response without it.
type ServiceAccountResponse =
  components['schemas']['EnvironmentServiceAccountResponse'] & {
    service_oauth_token: string;
  };

async function createServiceAccount(
  session: LoginSession,
  { label, scope }: ServiceAccountRequest
): Promise<ServiceAccountResponse> {
  let created: components['schemas']['EnvironmentServiceAccountResponse'];
  try {
    created = (await sendEnvironmentRequest(
      session,
      'POST',
      'service_accounts',
      { label, with_service_oauth_token: true, caveats: scope }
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

type EnvironmentCatalog = { name: string; slug: string };

/**
 * Maps catalog ids to their names so role assignments can be reported with
 * catalog names instead of raw ids. Best effort: the service account already
 * exists by the time this runs, so a failed lookup must not fail the login.
 */
async function fetchEnvironmentCatalogs(
  session: LoginSession
): Promise<Map<string, EnvironmentCatalog>> {
  const entries = await Promise.all(
    (['databases', 'connections'] as const).map(async kind => {
      try {
        const response = (await sendEnvironmentRequest(
          session,
          'GET',
          kind
        )) as Record<
          string,
          Partial<EnvironmentCatalog & { id: string }>[] | undefined
        >;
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
  { controlPlane, accessToken, environment }: LoginSession,
  method: string,
  collection: string,
  json?: unknown
): Promise<unknown> {
  return sendManagementRequest({
    apiBase: `${controlPlane}/rest/v1`,
    authorization: `Bearer ${accessToken}`,
    method,
    endpoint: `/environments/${environment}/${collection}`,
    json,
  });
}

type CatalogAccessRow = {
  name: string;
  slug: string;
  access: AccessMode;
};

/**
 * Lists the catalogs the service account can reach, by name. Role assignments
 * carry ids only, and assignments whose catalog is not in the lookup (or whose
 * role is not a catalog role) are dropped rather than printed as raw ids.
 */
function summarizeCatalogAccess(
  created: ServiceAccountResponse,
  catalogs: Map<string, EnvironmentCatalog>
): CatalogAccessRow[] {
  const rows = new Map<string, CatalogAccessRow>();
  for (const assignment of created.role_assignments ?? []) {
    const access = catalogAccessMode(assignment);
    const catalog = catalogs.get(assignment.resource_id);
    if (!access || !catalog) continue;
    const existing = rows.get(assignment.resource_id);
    if (!existing || access === 'rw') {
      rows.set(assignment.resource_id, { ...catalog, access });
    }
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function catalogAccessMode(
  assignment: components['schemas']['RoleAssignment']
): AccessMode | null {
  if (assignment.role === 'catalog:writer') return 'rw';
  if (assignment.role === 'catalog:reader') return 'ro';
  return null;
}

function formatCatalogAccessTable(rows: CatalogAccessRow[]): string {
  return renderDocumentText(
    document(
      section(
        table({
          rows,
          columns: [
            {
              header: 'CATALOG',
              cell: row => [span(row.name, 'strong')],
              flex: true,
            },
            { header: 'SLUG', cell: row => [span(row.slug, 'accent')] },
            { header: 'ACCESS', cell: row => [span(row.access, 'subtle')] },
          ],
          emptyMessage: '',
        })
      )
    )
  );
}

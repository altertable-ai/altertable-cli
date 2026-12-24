import type { components } from '@/generated/openapi-types.ts';
import {
  basicAuthHeader,
  basicAuthToken,
  getManagementAuthHeader,
  optionalAuth,
  requireManagementEnv,
} from '@/lib/auth.ts';
import { resolveManagementApiBase } from '@/lib/config.ts';
import { ConfigurationError } from '@/lib/errors.ts';
import type { ExecutionContext } from '@/lib/execution-context.ts';
import { sendManagementRequest } from '@/lib/management/request.ts';
import { ensureFreshAccessToken } from '@/lib/oauth-profile.ts';
import { isFromEnvProfile, configGet, configSet } from '@/lib/profile-store.ts';
import { secretDelete, secretSet } from '@/lib/secrets.ts';
import { singleFlight } from '@/lib/single-flight.ts';
import { span } from '@/ui/document.ts';
import { renderDisplayText } from '@/ui/terminal/styles.ts';
import { USER_AGENT } from '@/version.ts';

const CREDENTIAL_TTL_MS = 2 * 60 * 60 * 1000;
const PRINCIPAL_CREDENTIAL_COLLECTIONS = new Map([
  ['User', 'users'],
  ['ServiceAccount', 'service_accounts'],
]);

export function hasManagementCredentials(profileName: string): boolean {
  // optionalAuth only swallows ConfigurationError ("not configured");
  // real failures (e.g. keychain errors) propagate to the user.
  return optionalAuth(() => getManagementAuthHeader(profileName)) !== undefined;
}

/**
 * A lakehouse 401 is recoverable only when the credential in use is one we
 * provisioned (never env vars or manually configured credentials — a 401 on
 * those must surface) and management credentials exist to mint a new one.
 */
export function canRecoverLakehouseAuth(profileName: string): boolean {
  return (
    !isFromEnvProfile(profileName) &&
    configGet('lakehouse_credential_expiry', profileName) !== '' &&
    hasManagementCredentials(profileName)
  );
}

/**
 * Forgets a credential minted for the management identity, which must not
 * outlive that identity in the profile. Credentials configured by hand stay.
 */
export function clearProvisionedLakehouseCredential(profileName: string): void {
  if (!configGet('lakehouse_credential_expiry', profileName)) return;
  secretDelete('lakehouse/basic-token', profileName);
  configSet('lakehouse_credential_expiry', '', profileName);
}

/** Concurrent requests share one new credential per profile. */
export const provisionLakehouseCredential = singleFlight(
  createLakehouseCredential,
  context => context.profile
);

async function createLakehouseCredential(
  context: ExecutionContext
): Promise<string> {
  if (isFromEnvProfile(context.profile)) {
    throw new ConfigurationError(
      'Lakehouse credentials are not auto-provisioned while environment configuration is active. Set ALTERTABLE_BASIC_AUTH_TOKEN or ALTERTABLE_LAKEHOUSE_USERNAME/PASSWORD.'
    );
  }
  context.output.writeMetadata([
    renderDisplayText([span('Refreshing lakehouse credentials...', 'muted')]),
  ]);
  const env = requireManagementEnv(context.profile);
  await ensureFreshAccessToken(context.profile);
  const credentials = {
    apiBase: resolveManagementApiBase(context.profile),
    authorization: getManagementAuthHeader(context.profile),
  };
  const whoami = (await sendManagementRequest({
    ...credentials,
    method: 'GET',
    endpoint: '/whoami',
  })) as components['schemas']['WhoamiResponse'];
  const principal = whoami.principal;
  const principalCollection = PRINCIPAL_CREDENTIAL_COLLECTIONS.get(
    principal?.type ?? ''
  );
  if (!principal?.id || !principalCollection) {
    throw new ConfigurationError(
      "Cannot auto-create lakehouse credentials for this identity. Run 'altertable profile configure'."
    );
  }

  const expiresAt = new Date(Date.now() + CREDENTIAL_TTL_MS).toISOString();
  const created = (await sendManagementRequest({
    ...credentials,
    method: 'POST',
    endpoint: `/${principalCollection}/${principal.id}/environments/${env}/credentials`,
    json: { label: USER_AGENT, expires_at: expiresAt },
  })) as components['schemas']['CreateCredentialResponse'];

  const username = created.credential?.username;
  const password = created.password;
  if (!username || !password) {
    throw new ConfigurationError(
      'Credential creation response was missing a username or password.'
    );
  }

  const expiryMs = Date.parse(created.credential?.expires_at ?? '');
  if (Number.isNaN(expiryMs)) {
    throw new ConfigurationError(
      'Credential creation response was missing an expiry.'
    );
  }

  const token = basicAuthToken(username, password);
  // The expiry marks the credential as provisioned. Without it, an interrupted
  // save would leave a token that looks configured by hand and is never renewed.
  configSet('lakehouse_credential_expiry', String(expiryMs), context.profile);
  secretSet('lakehouse/basic-token', token, context.profile);
  return basicAuthHeader(token);
}
